"""Snapshot de resultados para o acervo de blog (`blog/diario.md`).

A ideia é que a história seja registrada no momento em que acontece, sem
depender de memória depois. Cada snapshot é uma entrada datada, com números
tirados direto do `results.csv` e o IC de Wilson — nunca de estimativa.

Uso:
    python -m orchestrator.blog snapshot --experiment principal
"""
from __future__ import annotations

import argparse
import shutil
from datetime import datetime

import pandas as pd

from .config import ROOT
from .stats import wilson

DIARIO = ROOT / "blog" / "diario.md"
ASSETS = ROOT / "blog" / "assets"
MARKER = "<!-- snapshots automáticos abaixo -->"


def snapshot(experiment: str) -> str:
    csv_path = ROOT / "runs" / experiment / "results.csv"
    if not csv_path.exists():
        raise SystemExit(f"sem resultados: {csv_path.relative_to(ROOT)}")
    df = pd.read_csv(csv_path)
    n, k = len(df), int(df["success"].sum())
    lo, hi = wilson(k, n)
    cost = float(df.get("cost_usd", pd.Series(dtype=float)).fillna(0).sum())
    now = datetime.now().strftime("%d/%m/%Y %H:%M")

    lines = [
        "",
        f"### {now} — snapshot `{experiment}`",
        "",
        f"- runs: **{n}** · sucessos: **{k} ({100 * k / n:.1f}%)** · IC95% [{100 * lo:.1f}%; {100 * hi:.1f}%]",
        f"- custo: US$ {cost:.2f} · por run US$ {cost / n:.4f} · por sucesso US$ {cost / k:.4f}"
        if k
        else f"- custo: US$ {cost:.2f} · por run US$ {cost / n:.4f}",
    ]

    tasks = df.groupby("task")["success"].agg(["sum", "size"]).sort_values("sum", ascending=False)
    parts = [f"{t} {int(r['sum'])}/{int(r['size'])}" for t, r in tasks.iterrows()]
    lines.append("- por tarefa: " + " · ".join(parts))

    models = df.groupby("model")["success"].agg(["sum", "size"]).sort_values("sum", ascending=False)
    parts = [f"{m} {int(r['sum'])}/{int(r['size'])}" for m, r in models.iterrows()]
    lines.append("- por modelo: " + " · ".join(parts))

    if {"total_commands", "success"} <= set(df.columns):
        ok = df[df.success == 1]["total_commands"].mean()
        bad = df[df.success == 0]["total_commands"].mean()
        if pd.notna(ok) and pd.notna(bad):
            lines.append(f"- comandos: sucesso {ok:.1f} vs falha {bad:.1f}")

    entry = "\n".join(lines) + "\n"

    if DIARIO.exists():
        text = DIARIO.read_text(encoding="utf-8")
        text = text.replace(MARKER, MARKER + "\n" + entry) if MARKER in text else text + entry
        DIARIO.write_text(text, encoding="utf-8")
    else:
        DIARIO.parent.mkdir(parents=True, exist_ok=True)
        DIARIO.write_text(f"# Diário de bordo\n{MARKER}\n{entry}", encoding="utf-8")

    figs = ROOT / "analysis" / "out" / experiment / "figs"
    if figs.is_dir():
        ASSETS.mkdir(parents=True, exist_ok=True)
        for src in figs.glob("*"):
            dest = ASSETS / f"{src.stem}-n{n}{src.suffix}"
            shutil.copy2(src, dest)

    print(entry)
    print(f"diário atualizado: {DIARIO.relative_to(ROOT)}")
    return entry


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.blog")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_snap = sub.add_parser("snapshot")
    p_snap.add_argument("--experiment", default="principal")
    args = parser.parse_args(argv)

    if args.cmd == "snapshot":
        snapshot(args.experiment)
        return 0
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
