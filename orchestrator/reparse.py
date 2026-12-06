"""Reconstrói métricas e o results.csv a partir dos logs já existentes.

Serve para aplicar melhorias de parser sem gastar API de novo. Foi criado
depois de descobrir que o MindCraft desliga o servidor inteiro quando a tarefa
termina (`Task finished: Task successful`), o que fazia runs bem-sucedidas
serem classificadas como `bot_exited`.

Uso:
    python -m orchestrator.reparse --experiment triage
"""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

from .config import ROOT, load_config
from .metrics import parse_log
from .progress import evaluate as evaluate_progress
from .runner import CSV_FIELDS


def task_item(task_id: str) -> str:
    for task in load_config()["tasks"]:
        if task["id"] == task_id:
            return task["item"]
    return task_id


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.reparse")
    parser.add_argument("--experiment", default="principal")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    exp_dir = ROOT / "runs" / args.experiment
    if not exp_dir.is_dir():
        raise SystemExit(f"experimento inexistente: {exp_dir.relative_to(ROOT)}")

    rows: list[dict] = []
    changed = 0

    for metrics_file in sorted(exp_dir.glob("*/*/seed_*/metrics.json")):
        payload = json.loads(metrics_file.read_text())
        run_dir = metrics_file.parent
        log_file = run_dir / "mindcraft.log"
        if not log_file.exists():
            print(f"AVISO: sem log em {run_dir.relative_to(ROOT)}")
            continue

        task = payload["task"]
        m = parse_log(log_file, task_item(task))
        inventory = int(payload.get("inventory_target") or 0)
        success = bool(inventory > 0 or m.success_log)
        exit_reason = payload.get("exit_reason", "")

        if success and exit_reason in {"bot_exited", "timeout", "success_inventory"}:
            exit_reason = "task_finished" if m.task_finished else exit_reason
            if exit_reason == "timeout" and success:
                exit_reason = "success_log"

        before = (payload.get("success"), payload.get("metrics", {}).get("success_log"))
        payload["success"] = int(success)
        payload["exit_reason"] = exit_reason
        m_dict = m.as_dict()
        payload["metrics"] = m_dict
        for metric_key in (
            "goal_completion_time", "total_resources", "unique_resources",
            "total_crafts", "craft_attempts", "total_commands", "unique_commands",
            "craft_errors", "mining_errors", "api_errors", "deaths",
        ):
            payload[metric_key] = m_dict[metric_key]
        prog = evaluate_progress(log_file, task)
        payload["progress"] = round(prog.score, 3)
        payload.setdefault("extra", {})["progress"] = round(prog.score, 3)
        payload["extra"]["milestones"] = prog.milestones
        payload["run_dir"] = str(run_dir.relative_to(ROOT))
        if before != (payload["success"], m.success_log):
            changed += 1

        if not args.dry_run:
            metrics_file.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")

        rows.append({key: payload.get(key, "") for key in CSV_FIELDS})

    if not args.dry_run and rows:
        rows.sort(key=lambda r: (str(r["model"]), str(r["task"]), int(r["seed_index"])))
        csv_path = exp_dir / "results.csv"
        with open(csv_path, "w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=CSV_FIELDS)
            writer.writeheader()
            writer.writerows(rows)

    sucessos = sum(int(r["success"] or 0) for r in rows)
    print(f"{len(rows)} runs reprocessadas · {sucessos} sucessos · {changed} classificação(ões) alterada(s)")
    if not args.dry_run and rows:
        print(f"results.csv reescrito em {(exp_dir / 'results.csv').relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
