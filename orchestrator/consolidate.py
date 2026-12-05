"""Consolidação dos resultados (F6): tabelas, figuras e trechos LaTeX.

Lê `runs/<experimento>/results.csv` e produz, em `analysis/out/<experimento>/`:
  * per_model_task.csv  — média ± desvio por modelo e tarefa
  * consolidated.csv    — Tabela 27-like (por modelo, 90/360 runs)
  * figs/*.png|svg      — taxa de sucesso e comandos por modelo
  * latex/*.tex         — tabelas booktabs prontas para o TCC

Uso:
    python -m orchestrator.consolidate --experiment principal
    python -m orchestrator.consolidate --experiment triage
"""
from __future__ import annotations

import argparse
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402

from .config import ROOT  # noqa: E402

METRICS = [
    "total_resources",
    "unique_resources",
    "total_crafts",
    "craft_attempts",
    "total_commands",
    "unique_commands",
    "craft_errors",
    "mining_errors",
    "api_errors",
]


def load(experiment: str) -> pd.DataFrame:
    path = ROOT / "runs" / experiment / "results.csv"
    if not path.exists():
        raise SystemExit(f"sem resultados ainda: {path.relative_to(ROOT)}")
    df = pd.read_csv(path)
    df["success"] = df["success"].astype(int)
    return df


def per_model_task(df: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for (model, task), group in df.groupby(["model", "task"]):
        row = {
            "model": model,
            "task": task,
            "runs": len(group),
            "successes": int(group["success"].sum()),
            "success_rate_pct": round(100 * group["success"].mean(), 2),
            "execution_time_mean": round(group["execution_time"].mean(), 1),
        }
        for metric in METRICS:
            if metric in group:
                row[f"{metric}_mean"] = round(group[metric].mean(), 2)
                row[f"{metric}_sd"] = round(group[metric].std(ddof=1), 2) if len(group) > 1 else 0.0
        rows.append(row)
    return pd.DataFrame(rows).sort_values(["model", "task"]).reset_index(drop=True)


def consolidated(df: pd.DataFrame) -> pd.DataFrame:
    rows = []
    for model, group in df.groupby("model"):
        row = {
            "model": model,
            "runs": len(group),
            "successes": int(group["success"].sum()),
            "success_rate_pct": round(100 * group["success"].mean(), 2),
        }
        for metric in METRICS:
            if metric in group:
                mean = group[metric].mean()
                sd = group[metric].std(ddof=1) if len(group) > 1 else 0.0
                row[f"{metric}_mean"] = round(mean, 2)
                row[f"{metric}_sd"] = round(sd or 0.0, 2)
        rows.append(row)
    return pd.DataFrame(rows).sort_values("success_rate_pct", ascending=False).reset_index(drop=True)


def triage_report(df: pd.DataFrame) -> pd.DataFrame:
    """Aplica os critérios de corte da F4a para cada modelo."""
    rows = []
    for model, group in df.groupby("model"):
        runs = len(group)
        with_command = (group["total_commands"] > 0).sum()
        with_progress = (group["total_resources"] > 0).sum()
        with_craft = (group["total_crafts"] > 0).sum()
        rows.append(
            {
                "model": model,
                "runs": runs,
                "runs_com_comando": int(with_command),
                "runs_com_recurso": int(with_progress),
                "runs_com_craft": int(with_craft),
                "recursos_medios": round(group["total_resources"].mean(), 2),
                "comandos_medios": round(group["total_commands"].mean(), 2),
                "sucessos": int(group["success"].sum()),
                "veredito": "manter" if (with_command >= max(1, runs - 1) and with_progress >= 1) else "cortar",
            }
        )
    return pd.DataFrame(rows).sort_values(
        ["veredito", "recursos_medios"], ascending=[True, False]
    ).reset_index(drop=True)


def _tex(value: object) -> str:
    """Escapa o que quebra o LaTeX (nomes de coluna e valores)."""
    return str(value).replace("\\", r"\textbackslash{}").replace("_", r"\_").replace("%", r"\%")


def latex_table(df: pd.DataFrame, columns: list[str], caption: str, label: str) -> str:
    head = " & ".join(_tex(c) for c in columns) + r" \\"
    lines = [
        r"\begin{table}[htbp]",
        r"\centering",
        rf"\caption{{{caption}}}",
        rf"\label{{{label}}}",
        r"\begin{tabular}{l" + "r" * (len(columns) - 1) + "}",
        r"\toprule",
        head,
        r"\midrule",
    ]
    for _, row in df.iterrows():
        cells = [_tex(row[c]) for c in columns]
        lines.append(" & ".join(cells) + r" \\")
    lines += [r"\bottomrule", r"\end{tabular}", r"\end{table}", ""]
    return "\n".join(lines)


def plots(df: pd.DataFrame, out_dir: Path) -> list[Path]:
    made: list[Path] = []
    fig_dir = out_dir / "figs"
    fig_dir.mkdir(parents=True, exist_ok=True)

    rates = df.groupby("model")["success"].mean().mul(100).sort_values()
    fig, ax = plt.subplots(figsize=(6, 3.4))
    rates.plot(kind="barh", ax=ax, color="#4c7dd8")
    ax.set_xlabel("taxa de sucesso (%)")
    ax.set_ylabel("")
    ax.set_title("Taxa de sucesso por modelo")
    fig.tight_layout()
    for ext in ("png", "svg"):
        path = fig_dir / f"fig_sucesso_por_modelo.{ext}"
        fig.savefig(path, dpi=300)
        made.append(path)
    plt.close(fig)

    cmds = df.groupby("model")[["total_commands", "unique_commands"]].mean()
    fig, ax = plt.subplots(figsize=(6, 3.4))
    cmds.plot(kind="bar", ax=ax, color=["#4c7dd8", "#8fb0e8"])
    ax.set_ylabel("comandos por execução")
    ax.set_title("Atividade operacional por modelo")
    ax.legend(["comandos totais", "comandos únicos"])
    fig.tight_layout()
    for ext in ("png", "svg"):
        path = fig_dir / f"fig_comandos_por_modelo.{ext}"
        fig.savefig(path, dpi=300)
        made.append(path)
    plt.close(fig)
    return made


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.consolidate")
    parser.add_argument("--experiment", default="principal")
    args = parser.parse_args(argv)

    df = load(args.experiment)
    out_dir = ROOT / "analysis" / "out" / args.experiment
    (out_dir / "latex").mkdir(parents=True, exist_ok=True)

    pmt = per_model_task(df)
    cons = consolidated(df)
    pmt.to_csv(out_dir / "per_model_task.csv", index=False)
    cons.to_csv(out_dir / "consolidated.csv", index=False)

    xlsx = out_dir / f"{args.experiment}.xlsx"
    with pd.ExcelWriter(xlsx, engine="openpyxl") as writer:
        pmt.to_excel(writer, sheet_name="por_modelo_tarefa", index=False)
        cons.to_excel(writer, sheet_name="consolidado", index=False)

    figs = plots(df, out_dir)

    cols = ["model", "runs", "successes", "success_rate_pct",
            "total_resources_mean", "total_crafts_mean", "total_commands_mean",
            "unique_commands_mean", "craft_errors_mean", "mining_errors_mean", "api_errors_mean"]
    cols = [c for c in cols if c in cons.columns]
    (out_dir / "latex" / "tab_consolidado.tex").write_text(
        latex_table(cons, cols, "Desempenho consolidado por modelo",
                    f"tab:consolidado-{args.experiment}"),
        encoding="utf-8",
    )

    if args.experiment == "triage":
        tri = triage_report(df)
        tri.to_csv(out_dir / "triage.csv", index=False)
        print("\n== triagem (critérios F4a) ==")
        print(tri.to_string(index=False))

    print("\n== consolidado ==")
    show = [c for c in ("model", "runs", "successes", "success_rate_pct", "total_commands_mean") if c in cons]
    print(cons[show].to_string(index=False))
    print(f"\nsaídas em {out_dir.relative_to(ROOT)}")
    for path in figs:
        print(f"  figura: {path.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
