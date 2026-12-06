"""Grade de execuções do experimento (retomável e paralela).

Experimentos:
  principal — 4 modelos × 3 tarefas × 30 seeds = 360 runs
  pilot     — modelos/tarefas/seed-range indicados na linha de comando

Uso:
    python -m orchestrator.matrix --experiment principal --dry-run
    python -m orchestrator.matrix --experiment principal --parallel 2
    python -m orchestrator.matrix --experiment triage --models luna,haiku \
        --tasks iron_pickaxe --seeds 1-3 --parallel 2
"""
from __future__ import annotations

import argparse
import queue
import threading
import time
from dataclasses import dataclass

from .config import ROOT, load_config
from .runner import run_one

# Cada slot paralelo usa uma faixa própria. Precisa ser > distância entre a
# porta do jogo e a do RCON (25565 → 25575), senão a porta do slot 1 cai no
# RCON do slot 0.
BASE_PORT_STEP = 100


@dataclass(frozen=True)
class Cell:
    model: str
    task: str
    seed_index: int

    def __str__(self) -> str:
        return f"{self.model}/{self.task}/seed_{self.seed_index:02d}"


def parse_seed_range(value: str | None, total: int) -> list[int]:
    if not value:
        return list(range(1, total + 1))
    out: list[int] = []
    for part in value.split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            out.extend(range(int(a), int(b) + 1))
        else:
            out.append(int(part))
    return sorted({s for s in out if 1 <= s <= total})


def build_cells(experiment: str, models: list[str], tasks: list[str], seeds: list[int]) -> list[Cell]:
    cfg = load_config()
    order = cfg["protocol"].get("execute_order", "seed_major")
    if experiment == "principal":
        # seed-major: cada seed é comparada entre todos os modelos antes de avançar
        if order == "model_major":
            return [Cell(m, t, s) for m in models for t in tasks for s in seeds]
        return [Cell(m, t, s) for s in seeds for t in tasks for m in models]
    return [Cell(m, t, s) for s in seeds for t in tasks for m in models]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.matrix")
    parser.add_argument("--experiment", default="principal")
    parser.add_argument("--models", default=None, help="lista separada por vírgula (default: painel)")
    parser.add_argument("--tasks", default=None, help="lista separada por vírgula (default: todas)")
    parser.add_argument("--seeds", default=None, help="ex: 1-30 ou 1,4,7")
    parser.add_argument("--parallel", type=int, default=1)
    parser.add_argument("--timeout", type=int, default=None, help="sobrescreve o timeout do protocolo")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--overwrite", action="store_true")
    parser.add_argument(
        "--fresh-memory",
        action="store_true",
        help="arquiva a memória dos bots antes de começar (evita contaminação entre experimentos)",
    )
    args = parser.parse_args(argv)

    cfg = load_config()
    panel = [m["key"] for m in cfg["models"]]
    models = [m.strip() for m in args.models.split(",")] if args.models else panel
    tasks = [t.strip() for t in args.tasks.split(",")] if args.tasks else [t["id"] for t in cfg["tasks"]]

    unknown = [m for m in models if m not in panel]
    if unknown:
        print(f"ERRO: modelos fora do painel: {unknown} (painel: {panel})")
        return 2

    _, _, total_seeds = (
        cfg["protocol"]["runs_per_task"],
        cfg["protocol"]["timeout_s"],
        cfg["protocol"]["seeds"],
    )
    seeds = parse_seed_range(args.seeds, total_seeds)
    cells = build_cells(args.experiment, models, tasks, seeds)

    pending = [
        c for c in cells
        if args.overwrite
        or not (ROOT / "runs" / args.experiment / c.model / c.task / f"seed_{c.seed_index:02d}" / "metrics.json").exists()
    ]

    print(f"experimento : {args.experiment}")
    print(f"células     : {len(cells)} (pendentes: {len(pending)})")
    print(f"modelos     : {', '.join(models)}")
    print(f"tarefas     : {', '.join(tasks)}")
    print(f"seeds       : {seeds[0]}..{seeds[-1]} ({len(seeds)})")
    print(f"paralelismo : {args.parallel}")
    if args.dry_run:
        for cell in pending[:10]:
            print(f"  - {cell}")
        if len(pending) > 10:
            print(f"  … e mais {len(pending) - 10}")
        return 0

    if not pending:
        print("nada a fazer.")
        return 0

    if args.fresh_memory:
        from .memory import reset

        moved = reset(args.experiment)
        print(f"memória zerada: {', '.join(moved) if moved else 'já estava limpa'}")

    work: queue.Queue[Cell] = queue.Queue()
    for cell in pending:
        work.put(cell)

    results: list[dict] = []
    lock = threading.Lock()
    abort = threading.Event()
    abort_reason = ""
    failures = 0
    max_usd = float(cfg.get("budget", {}).get("max_usd_total", 25.0))
    spent_usd = 0.0
    csv_existing = ROOT / "runs" / args.experiment / "results.csv"
    if csv_existing.exists():
        import csv as _csv

        with open(csv_existing, encoding="utf-8") as fh:
            for row in _csv.DictReader(fh):
                try:
                    spent_usd += float(row.get("cost_usd") or 0.0)
                except ValueError:
                    pass

    def worker(slot: int) -> None:
        nonlocal failures, spent_usd, abort_reason
        while not abort.is_set():
            try:
                cell = work.get_nowait()
            except queue.Empty:
                return
            try:
                res = run_one(
                    cell.model,
                    cell.task,
                    cell.seed_index,
                    experiment=args.experiment,
                    timeout_s=args.timeout,
                    port_offset=slot * BASE_PORT_STEP,
                    overwrite=args.overwrite,
                )
                with lock:
                    if res.exit_reason == "error: insufficient_credits":
                        failures += 1
                        abort_reason = (
                            "HTTP 402: créditos insuficientes no OpenRouter. "
                            "Recarregue em https://openrouter.ai/settings/credits e rode o comando novamente para retomar."
                        )
                        abort.set()
                        return
                    results.append(res.row())
                    spent_usd += float(res.extra.get("cost_usd") or 0.0)
                    if res.exit_reason.startswith("error"):
                        failures += 1
                    if spent_usd >= max_usd:
                        abort_reason = f"teto de orçamento atingido (US$ {spent_usd:.2f} >= US$ {max_usd:.2f})"
                        abort.set()
                        return
            except Exception as exc:  # noqa: BLE001
                with lock:
                    failures += 1
                print(f"ERRO em {cell}: {exc}")
            finally:
                work.task_done()

    started = time.monotonic()
    threads = [
        threading.Thread(target=worker, args=(slot,), daemon=True)
        for slot in range(max(1, args.parallel))
    ]
    for t in threads:
        t.start()
    try:
        for t in threads:
            while t.is_alive():
                t.join(timeout=5)
    except KeyboardInterrupt:
        print("\ninterrompido — runs em andamento foram finalizadas; use --dry-run para ver o restante")

    elapsed = time.monotonic() - started
    ok = sum(1 for r in results if r["success"])
    if abort_reason:
        print(f"\nLOTE INTERROMPIDO AUTOMATICAMENTE: {abort_reason}")
    print(
        f"\nfim: {len(results)} runs em {elapsed / 3600:.1f} h "
        f"({ok} sucessos, {failures} falhas de infraestrutura)"
    )
    print(f"resultados: {(ROOT / 'runs' / args.experiment / 'results.csv').relative_to(ROOT)}")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
