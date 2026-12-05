"""Smoke test de ponta a ponta do harness (F0/F2).

Sobe o servidor com uma seed, entra com UM bot do MindCraft usando o painel
real e observa, no log: conexão do jogador, primeira resposta da LLM, comando
executado e se a tarefa terminou.

Uso:
    python -m orchestrator.smoke --model luna --task iron_pickaxe --seconds 150
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

from .config import ROOT, api_key, load_config, models_by_key, resolve
from .server import MinecraftServer

CONNECT_RE = ("joined the game", "My name is", "spawned")
LLM_RE = ("Awaiting openrouter", "Received.", "Generated response")
CMD_RE = ("parsed command", "!getCraftingPlan", "!collectBlocks", "!craft", "!goTo")
ERROR_MARKERS = ("API key", "ECONNREFUSED", "Unsupported version", "no such", "Error:")


def tail(path: Path, limit: int = 40) -> list[str]:
    if not path.exists():
        return []
    return path.read_text(errors="replace").splitlines()[-limit:]


def run(model_key: str, task_id: str, seed: int, seconds: int, keep: bool) -> int:
    cfg = load_config()
    models = models_by_key(cfg)
    if model_key not in models:
        print(f"modelo '{model_key}' não está no painel: {', '.join(models)}", file=sys.stderr)
        return 2
    model = models[model_key]

    task_file = resolve(f"tasks/{task_id}.json")
    if not task_file.exists():
        print(f"task não encontrada: {task_file}", file=sys.stderr)
        return 2
    profile = resolve(f"profiles/{model_key}.json")

    stamp = time.strftime("%Y%m%d-%H%M%S")
    run_dir = ROOT / "runs" / "_smoke" / f"{stamp}-{model_key}-{task_id}"
    run_dir.mkdir(parents=True, exist_ok=True)
    bot_log = run_dir / "mindcraft.log"

    server = MinecraftServer(
        workdir=run_dir / "server",
        seed=seed,
        cfg=cfg,
        password="smoke",
    )
    server.prepare()

    print(f"[1/4] subindo servidor (seed {seed})…")
    server.start()
    boot = server.wait_ready()
    server.apply_experiment_gamerules()
    print(f"      pronto em {boot:.1f}s")

    settings = {
        "host": "127.0.0.1",
        "port": int(cfg["minecraft"]["port"]),
        "minecraft_version": str(cfg["minecraft"]["version"]),
        "auth": "offline",
        "profiles": [str(profile)],
        "auto_open_ui": False,
        "render_bot_view": False,
        "chat_ingame": False,
        "narrate_behavior": False,
        "allow_insecure_coding": False,
        "allow_vision": False,
        "max_messages": int(cfg["mindcraft"]["max_messages"]),
        "num_examples": int(cfg["mindcraft"]["num_examples"]),
        "log_all_prompts": True,
        "mindserver_port": 8099,
        "spawn_timeout": 60,
    }
    env = os.environ.copy()
    env["OPENROUTER_API_KEY"] = api_key() or ""
    env["SETTINGS_JSON"] = json.dumps(settings)

    print(f"[2/4] subindo MindCraft ({model['label']}) → {profile.name}")
    cmd = [
        "main.js",
        "--task_path",
        str(task_file),
        "--task_id",
        task_id,
    ]
    node = _node_binary()
    log_handle = open(bot_log, "wb")  # noqa: SIM115
    proc = subprocess.Popen(  # noqa: S603
        [str(node), *cmd],
        cwd=ROOT / "mindcraft",
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=log_handle,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )

    print(f"[3/4] observando por até {seconds}s…")
    connected = False
    llm_seen = False
    command_seen = False
    started = time.monotonic()
    try:
        while time.monotonic() - started < seconds:
            time.sleep(5)
            text = bot_log.read_text(errors="replace") if bot_log.exists() else ""
            connected = connected or any(m in text for m in CONNECT_RE)
            llm_seen = llm_seen or any(m in text for m in LLM_RE)
            command_seen = command_seen or any(m in text for m in CMD_RE)
            if "Task ended" in text or "Task ended with score" in text:
                break
            if proc.poll() is not None:
                break
    finally:
        if proc.poll() is None:
            os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
        log_handle.close()
        server.stop()

    players = "?"
    try:
        players = "?"
    except Exception:  # noqa: BLE001
        pass

    print("[4/4] resultado")
    marks = {
        "bot conectou": connected,
        "LLM respondeu": llm_seen,
        "comando executado": command_seen,
    }
    for label, value in marks.items():
        print(f"      {'ok   ' if value else 'FALHA'} {label}")

    errors = [ln for ln in tail(bot_log, 400) if any(e in ln for e in ERROR_MARKERS)]
    if errors:
        print("      primeiras pistas de erro:")
        for line in errors[:8]:
            print("       ", line[:160])

    print(f"      log do bot: {bot_log.relative_to(ROOT)}")
    print(f"      log do servidor: {(run_dir / 'server' / 'console.log').relative_to(ROOT)}")

    if not keep:
        shutil.rmtree(run_dir / "server" / "world", ignore_errors=True)

    return 0 if all(marks.values()) else 1


def _node_binary() -> Path:
    """Usa o node 20 do nvm, que é o recomendado pelo MindCraft."""
    candidates = sorted((Path.home() / ".nvm" / "versions" / "node").glob("v20*/bin/node"))
    if candidates:
        return candidates[-1]
    which = shutil.which("node")
    if not which:
        raise SystemExit("node não encontrado (instale via nvm: `nvm install 20`)")
    return Path(which)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.smoke")
    parser.add_argument("--model", default="luna")
    parser.add_argument("--task", default="iron_pickaxe")
    parser.add_argument("--seed", type=int, default=None, help="default: primeira seed congelada")
    parser.add_argument("--seconds", type=int, default=150)
    parser.add_argument("--keep", action="store_true", help="mantém o mundo ao final")
    args = parser.parse_args(argv)

    seed = args.seed
    if seed is None:
        seeds = json.loads((ROOT / "infra" / "worlds" / "seeds.json").read_text())["seeds"]
        seed = int(seeds[0]["seed"])
    return run(args.model, args.task, seed, args.seconds, args.keep)


if __name__ == "__main__":
    raise SystemExit(main())
