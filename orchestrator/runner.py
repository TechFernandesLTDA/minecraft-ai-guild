"""Executa UMA run experimental completa.

Fluxo (PLANO §4, F3):
  extrai o mundo congelado da seed → sobe servidor → aplica gamerules →
  executa o MindCraft com log prefixado por tempo → monitora sucesso (RCON)
  e timeout → derruba tudo → parseia métricas → grava `metrics.json` e uma
  linha em `results.csv`.

Uso:
    python -m orchestrator.runner --model luna --task iron_pickaxe --seed-index 1
    python -m orchestrator.runner --model luna --task book --seed-index 4 --timeout 90
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import ROOT, api_key, load_config, models_by_key, resolve
from .metrics import Metrics, parse_log
from .progress import evaluate as evaluate_progress
from .coach import Coach
from .server import MinecraftServer

CSV_FIELDS = [
    "experiment", "model", "task", "seed_index", "seed", "success", "progress",
    "execution_time", "goal_completion_time", "total_resources", "unique_resources",
    "total_crafts", "craft_attempts", "total_commands", "unique_commands",
    "craft_errors", "mining_errors", "api_errors", "deaths",
    "tokens_in", "tokens_out", "cost_usd",
    "exit_reason", "inventory_target", "model_id", "started_at", "run_dir",
]
FOUND_RE = re.compile(r"Found\s+(\d+)\s+matching item", re.IGNORECASE)


@dataclass
class RunResult:
    experiment: str
    model_key: str
    task_id: str
    seed_index: int
    seed: int
    run_dir: Path
    exit_reason: str = "unknown"
    execution_time: float = 0.0
    success: bool = False
    inventory_target: int = 0
    metrics: Metrics | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    def row(self) -> dict[str, Any]:
        m = self.metrics or Metrics()
        return {
            "experiment": self.experiment,
            "model": self.model_key,
            "task": self.task_id,
            "seed_index": self.seed_index,
            "seed": self.seed,
            "success": int(self.success),
            "progress": self.extra.get("progress", ""),
            "execution_time": round(self.execution_time, 2),
            "goal_completion_time": m.goal_completion_time,
            "total_resources": m.total_resources,
            "unique_resources": m.unique_resources,
            "total_crafts": m.total_crafts,
            "craft_attempts": m.craft_attempts,
            "total_commands": m.total_commands,
            "unique_commands": m.unique_commands,
            "craft_errors": m.craft_errors,
            "mining_errors": m.mining_errors,
            "api_errors": m.api_errors,
            "deaths": m.deaths,
            "tokens_in": self.extra.get("tokens_in", ""),
            "tokens_out": self.extra.get("tokens_out", ""),
            "cost_usd": self.extra.get("cost_usd", ""),
            "exit_reason": self.exit_reason,
            "inventory_target": self.inventory_target,
            "model_id": self.extra.get("model_id", ""),
            "started_at": self.extra.get("started_at", ""),
            "run_dir": str(self.run_dir.relative_to(ROOT)),
        }


def _pump(stream: Any, log_path: Path, t0: float, stop: threading.Event) -> None:
    """Lê o stdout do bot e grava com prefixo [+segundos]."""
    with open(log_path, "w", encoding="utf-8", buffering=1) as fh:
        for raw in iter(stream.readline, b""):
            if stop.is_set():
                break
            line = raw.decode("utf-8", "replace").rstrip("\n")
            fh.write(f"[+{time.monotonic() - t0:8.2f}s] {line}\n")
    stream.close()


def inventory_count(server: MinecraftServer, player: str, item: str) -> tuple[int, str]:
    """Conta itens no inventário sem removê-los (`clear <player> <item> 0`).

    Devolve (quantidade, resposta crua). A resposta crua vai para o
    `metrics.json` para auditoria: a taxa de sucesso é o número principal do
    estudo e precisa ser rastreável.
    """
    try:
        out = server.rcon(f"clear {player} {item} 0")
    except Exception as exc:  # noqa: BLE001
        return 0, f"rcon_error: {type(exc).__name__}"
    match = FOUND_RE.search(out)
    return (int(match.group(1)) if match else 0), out.strip()[:200]


def _port_free(port: int) -> bool:
    """Porta livre tanto em IPv4 quanto em IPv6 (o MindServer escuta em ::1)."""
    for family, addr in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            with socket.socket(family, socket.SOCK_STREAM) as sock:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                sock.bind((addr, port))
        except OSError:
            return False
    return True


def _free_port(start: int, attempts: int = 30) -> int:
    for port in range(start, start + attempts):
        if _port_free(port):
            return port
    raise RuntimeError(f"nenhuma porta livre a partir de {start}")


def _node_binary() -> Path:
    candidates = sorted((Path.home() / ".nvm" / "versions" / "node").glob("v20*/bin/node"))
    if candidates:
        return candidates[-1]
    which = shutil.which("node")
    if not which:
        raise RuntimeError("node não encontrado (instale via nvm: `nvm install 20`)")
    return Path(which)


def run_one(
    model_key: str,
    task_id: str,
    seed_index: int,
    *,
    experiment: str = "principal",
    timeout_s: int | None = None,
    port_offset: int = 0,
    keep_world: bool = False,
    overwrite: bool = False,
) -> RunResult:
    cfg = load_config()
    models = models_by_key(cfg)
    if model_key not in models:
        raise SystemExit(f"modelo '{model_key}' fora do painel: {', '.join(models)}")
    model = models[model_key]

    task_cfg = next((t for t in cfg["tasks"] if t["id"] == task_id), None)
    if task_cfg is None:
        raise SystemExit(f"task '{task_id}' não está no experiment.yaml")

    seeds = json.loads((ROOT / "infra" / "worlds" / "seeds.json").read_text())["seeds"]
    seed_entry = next((s for s in seeds if s["index"] == seed_index), None)
    if seed_entry is None:
        raise SystemExit(f"seed_index {seed_index} não existe (1..{len(seeds)})")
    seed = int(seed_entry["seed"])

    run_dir = ROOT / "runs" / experiment / model_key / task_id / f"seed_{seed_index:02d}"
    metrics_file = run_dir / "metrics.json"
    if metrics_file.exists() and not overwrite:
        print(f"[skip] {run_dir.relative_to(ROOT)} já tem metrics.json")
        return RunResult(experiment, model_key, task_id, seed_index, seed, run_dir,
                         exit_reason="skipped")

    run_dir.mkdir(parents=True, exist_ok=True)
    profile = json.loads(resolve(f"profiles/{model_key}.json").read_text())
    bot_name = profile["name"]

    mc = cfg["minecraft"]
    server = MinecraftServer(
        workdir=run_dir / "server",
        seed=seed,
        cfg=cfg,
        port=int(mc["port"]) + port_offset,
        rcon_port=int(mc["rcon"]["port"]) + port_offset,
    )
    server.prepare()
    archive = ROOT / "infra" / "worlds" / "seeds" / f"{seed}.tar.gz"
    server.extract_world(archive)

    bot_log = run_dir / "mindcraft.log"
    timeout_s = int(timeout_s or cfg["protocol"]["timeout_s"])
    started_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    result = RunResult(experiment, model_key, task_id, seed_index, seed, run_dir)
    result.extra = {"model_id": model["model"], "started_at": started_at}

    t0 = time.monotonic()
    proc: subprocess.Popen[bytes] | None = None
    pump_stop = threading.Event()
    pump_thread: threading.Thread | None = None

    try:
        server.start()
        boot = server.wait_ready()
        server.apply_experiment_gamerules()
        print(f"[{model_key}/{task_id}/seed {seed_index}] servidor pronto em {boot:.1f}s")

        settings = {
            "host": "127.0.0.1",
            "port": server.port,
            "minecraft_version": str(mc["version"]),
            "auth": "offline",
            "profiles": [str(resolve(f'profiles/{model_key}.json'))],
            "auto_open_ui": False,
            "render_bot_view": False,
            "chat_ingame": False,
            "narrate_behavior": bool(cfg["mindcraft"]["narrate_behavior"]),
            "allow_insecure_coding": False,
            "allow_vision": False,
            "max_messages": int(cfg["mindcraft"]["max_messages"]),
            "num_examples": int(cfg["mindcraft"]["num_examples"]),
            "log_all_prompts": True,
            "mindserver_port": _free_port(8090 + port_offset),
            "spawn_timeout": 90,
        }
        env = os.environ.copy()
        env["OPENROUTER_API_KEY"] = api_key(required=not bool(env.get("OPENROUTER_BASE_URL"))) or "agy-local-bridge"
        mindserver_port = int(settings["mindserver_port"])
        env["SETTINGS_JSON"] = json.dumps(settings)
        usage_file = run_dir / "usage.jsonl"
        if usage_file.exists():
            usage_file.unlink()
        env["USAGE_LOG"] = str(usage_file)
        if cfg.get("motor_fix") or os.environ.get("MINDCRAFT_MOTOR_FIX") == "1":
            env["MINDCRAFT_MOTOR_FIX"] = "1"
        if cfg.get("adaptive_move") or os.environ.get("MINDCRAFT_ADAPTIVE_MOVE") == "1":
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            env["MINDCRAFT_WORLD_ID"] = f"seed_{seed}"

        proc = subprocess.Popen(  # noqa: S603
            [str(_node_binary()), "main.js", "--task_path", str(resolve(task_cfg["file"])),
             "--task_id", task_id],
            cwd=ROOT / "mindcraft",
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        t0 = time.monotonic()
        pump_thread = threading.Thread(
            target=_pump, args=(proc.stdout, bot_log, t0, pump_stop), daemon=True
        )
        pump_thread.start()

        coach = None
        if cfg.get("coach") or os.environ.get("COACH") == "1":
            coach = Coach(server, bot_name, task_id, bot_log, mindserver_port=mindserver_port)
            coach.start()

        deadline = t0 + timeout_s
        result.exit_reason = "timeout"
        confirmed = 0
        while time.monotonic() < deadline:
            time.sleep(2)
            count, raw = inventory_count(server, bot_name, task_cfg["item"])
            result.extra["inventory_raw"] = raw
            if count > 0:
                # Exige duas leituras positivas consecutivas: uma leitura
                # isolada em RCON já se mostrou ambígua (run que terminou
                # esperando a API e ainda assim "encontrou" o item).
                confirmed += 1
                result.inventory_target = max(result.inventory_target, count)
                if confirmed >= 2:
                    result.exit_reason = "success_inventory"
                    break
            else:
                confirmed = 0
            if proc.poll() is not None:
                result.exit_reason = "bot_exited"
                break
            if _credit_exhausted(usage_file):
                result.exit_reason = "error: insufficient_credits"
                break
    except Exception as exc:  # noqa: BLE001
        result.exit_reason = f"error: {type(exc).__name__}"
        result.extra["error"] = str(exc)[:500]
        print(f"[{model_key}/{task_id}/seed {seed_index}] ERRO: {exc}")
    finally:
        result.execution_time = time.monotonic() - t0
        if proc is not None and proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGTERM)
                proc.wait(timeout=10)
            except Exception:  # noqa: BLE001
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except Exception:  # noqa: BLE001
                    pass
        if coach is not None:
            coach.stop()
            result.extra["coach_interventions"] = coach.interventions
        pump_stop.set()
        if pump_thread is not None:
            pump_thread.join(timeout=5)
        # O bot já foi morto: a checagem final pode falhar. Nunca rebaixar um
        # sucesso já detectado durante a execução.
        try:
            final_count, final_raw = inventory_count(server, bot_name, task_cfg["item"])
            result.extra.setdefault("inventory_raw_final", final_raw)
            result.inventory_target = max(result.inventory_target, final_count)
        except Exception:  # noqa: BLE001
            pass
        server.stop()

    time.sleep(0.2)
    result.metrics = parse_log(bot_log, task_cfg["item"])
    result.success = bool(result.inventory_target > 0 or result.metrics.success_log)
    if result.metrics.task_finished and result.exit_reason in {"bot_exited", "success_inventory"}:
        result.exit_reason = "task_finished"

    _attach_usage(result, run_dir / "usage.jsonl", model)

    progress = evaluate_progress(bot_log, task_id)
    result.extra["progress"] = round(progress.score, 3)
    result.extra["progress_reached"] = progress.reached
    result.extra["milestones"] = progress.milestones
    result.metrics.target_crafted = max(result.metrics.target_crafted, result.inventory_target)

    if result.exit_reason == "error: insufficient_credits":
        if not keep_world:
            for sub in ("world", "libraries", "versions"):
                shutil.rmtree(run_dir / "server" / sub, ignore_errors=True)
        print(
            f"[{model_key}/{task_id}/seed {seed_index}] ABORTADO (HTTP 402: créditos insuficientes no OpenRouter) "
            "— metrics.json não gravado para permitir retomada limpa."
        )
        return result

    payload = result.row() | {
        "progress": result.extra.get("progress"),
        "metrics": result.metrics.as_dict(),
        "extra": result.extra,
        "bot_log": str(bot_log.relative_to(ROOT)),
    }
    metrics_file.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
    append_csv(result)
    if not keep_world:
        for sub in ("world", "libraries", "versions"):
            shutil.rmtree(run_dir / "server" / sub, ignore_errors=True)

    status = "OK" if result.success else result.exit_reason
    print(
        f"[{model_key}/{task_id}/seed {seed_index}] {status} · "
        f"{result.execution_time:.0f}s · crafts={result.metrics.total_crafts} "
        f"cmds={result.metrics.total_commands}"
    )
    return result


_CSV_LOCK = threading.Lock()


def _credit_exhausted(usage_file: Path, min_hits: int = 2) -> bool:
    """Detecta HTTP 402 (falta de créditos no OpenRouter) durante a execução.

    Na rodada `coach` (seed_05), o saldo acabou às 03:25 AM e 6 runs rodaram 600 s
    vazias, gravando falso timeout cognitivo. Abortar cedo evita contaminar o CSV.
    """
    if not usage_file.exists():
        return False
    hits = 0
    for line in usage_file.read_text(errors="replace").splitlines():
        if '"status":402' in line or '"status": 402' in line or "402 This request requires more credits" in line:
            hits += 1
            if hits >= min_hits:
                return True
    return False


def _attach_usage(result: RunResult, usage_file: Path, model: dict[str, Any]) -> None:
    """Soma tokens do usage.jsonl e converte em custo com o preço do painel."""
    if not usage_file.exists():
        return
    tokens_in = tokens_out = calls = errors = 0
    for line in usage_file.read_text(errors="replace").splitlines():
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue
        if entry.get("error"):
            errors += 1
            continue
        calls += 1
        tokens_in += int(entry.get("prompt_tokens") or 0)
        tokens_out += int(entry.get("completion_tokens") or 0)
    cost = (
        tokens_in / 1_000_000 * float(model["price_in_usd_per_mtok"])
        + tokens_out / 1_000_000 * float(model["price_out_usd_per_mtok"])
    )
    result.extra.update(
        {
            "tokens_in": tokens_in,
            "tokens_out": tokens_out,
            "cost_usd": round(cost, 6),
            "llm_calls": calls,
            "llm_errors": errors,
        }
    )


def append_csv(result: RunResult) -> None:
    """Anexa uma linha; header só quando o arquivo está vazio.

    A checagem é feita por tamanho e sob lock: com 2 slots paralelos,
    `path.exists()` sozinho fazia as duas threads escreverem o header.
    """
    path = ROOT / "runs" / result.experiment / "results.csv"
    path.parent.mkdir(parents=True, exist_ok=True)
    with _CSV_LOCK:
        need_header = (not path.exists()) or path.stat().st_size == 0
        with open(path, "a", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=CSV_FIELDS)
            if need_header:
                writer.writeheader()
            writer.writerow(result.row())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.runner")
    parser.add_argument("--model", required=True)
    parser.add_argument("--task", required=True)
    parser.add_argument("--seed-index", type=int, default=1)
    parser.add_argument("--experiment", default="principal")
    parser.add_argument("--timeout", type=int, default=None)
    parser.add_argument("--port-offset", type=int, default=0)
    parser.add_argument("--keep-world", action="store_true")
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args(argv)

    res = run_one(
        args.model,
        args.task,
        args.seed_index,
        experiment=args.experiment,
        timeout_s=args.timeout,
        port_offset=args.port_offset,
        keep_world=args.keep_world,
        overwrite=args.overwrite,
    )
    return 0 if (res.success or res.exit_reason in {"timeout", "bot_exited", "skipped"}) else 1


if __name__ == "__main__":
    raise SystemExit(main())
