"""Estatística dos resultados experimentais.

Com 30 seeds por célula, as taxas de sucesso precisam de intervalo de confiança
e testes — comparar percentuais crus é o erro mais comum em trabalhos deste tipo.
Aqui ficam os cálculos usados no fechamento:

  * IC de Wilson para proporções (robusto com n pequeno, ao contrário do normal)
  * teste exato de Fisher 2x2 (dois modelos) e qui-quadrado (tarefa x sucesso)
  * bootstrap de diferença de médias para métricas contínuas (comandos, custo)

Uso:
    python -m orchestrator.stats --experiment principal
"""
from __future__ import annotations

import argparse
import math

import numpy as np
import pandas as pd
from scipy import stats as sps

from .config import ROOT


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    denom = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, center - half), min(1.0, center + half))


def bootstrap_diff(a: np.ndarray, b: np.ndarray, n_boot: int = 5000, seed: int = 42) -> tuple[float, float, float]:
    rng = np.random.default_rng(seed)
    a = a[~np.isnan(a)]
    b = b[~np.isnan(b)]
    if len(a) < 2 or len(b) < 2:
        return (float("nan"), float("nan"), float("nan"))
    diffs = np.empty(n_boot)
    for i in range(n_boot):
        diffs[i] = rng.choice(a, len(a), replace=True).mean() - rng.choice(b, len(b), replace=True).mean()
    return float(a.mean() - b.mean()), float(np.percentile(diffs, 2.5)), float(np.percentile(diffs, 97.5))


def report(experiment: str) -> None:
    path = ROOT / "runs" / experiment / "results.csv"
    df = pd.read_csv(path)
    n, k = len(df), int(df["success"].sum())

    print(f"experimento: {experiment}   n={n}   sucessos={k} ({100 * k / n:.1f}%)")
    lo, hi = wilson(k, n)
    print(f"IC95% (Wilson) da taxa global: [{100 * lo:.1f}%, {100 * hi:.1f}%]")

    print("\npor tarefa (IC95% Wilson):")
    for task, g in df.groupby("task"):
        kk, nn = int(g["success"].sum()), len(g)
        a, b = wilson(kk, nn)
        print(f"  {task:<13} {kk}/{nn} = {100 * kk / nn:5.1f}%  IC=[{100 * a:.1f}%, {100 * b:.1f}%]")

    print("\npor modelo (IC95% Wilson + custo por sucesso):")
    for model, g in df.groupby("model"):
        kk, nn = int(g["success"].sum()), len(g)
        a, b = wilson(kk, nn)
        cost = g["cost_usd"].fillna(0).sum()
        cps = cost / kk if kk else float("nan")
        print(f"  {model:<9} {kk}/{nn} = {100 * kk / nn:5.1f}%  IC=[{100 * a:.1f}%, {100 * b:.1f}%]  US$/sucesso={cps:.4f}")

    ct = pd.crosstab(df["task"], df["success"])
    if ct.shape == (3, 2):
        chi2, p, dof, _ = sps.chi2_contingency(ct)
        print(f"\ntarefa x sucesso: qui-quadrado={chi2:.2f} (dof={dof}), p={p:.3f}")

    models = sorted(df["model"].unique())
    if len(models) >= 2:
        print("\npares de modelos (Fisher exato 2x2):")
        base = models[0]
        for other in models[1:]:
            a = df[df["model"] == base]["success"]
            b = df[df["model"] == other]["success"]
            table = [[int(a.sum()), int(len(a) - a.sum())], [int(b.sum()), int(len(b) - b.sum())]]
            _, p = sps.fisher_exact(table)
            print(f"  {base} vs {other}: p={p:.3f}")

    print("\ncomandos: sucesso vs falha (bootstrap da diferença de médias):")
    ok = df[df["success"] == 1]["total_commands"].to_numpy(float)
    bad = df[df["success"] == 0]["total_commands"].to_numpy(float)
    d, lo_d, hi_d = bootstrap_diff(bad, ok)
    print(f"  falha={bad.mean():.1f}  sucesso={ok.mean():.1f}  dif={d:+.1f} IC95%=[{lo_d:+.1f}, {hi_d:+.1f}]")

    print("\nrobustez por seed (generalizacao):")
    per_seed = df.groupby("seed_index")["success"].agg(["mean", "size"])
    solved = int((per_seed["mean"] > 0).sum())
    print(f"  seeds com pelo menos 1 sucesso: {solved}/{len(per_seed)}")
    print(f"  taxa por seed: min={100 * per_seed['mean'].min():.0f}%  "
          f"mediana={100 * per_seed['mean'].median():.0f}%  max={100 * per_seed['mean'].max():.0f}%")
    print(f"  dispersão (desvio-padrão das taxas por seed): {100 * per_seed['mean'].std(ddof=0):.1f} p.p.")

    if "cost_usd" in df:
        print("\ncusto:")
        print(f"  total=US$ {df.cost_usd.fillna(0).sum():.2f}  médio/run=US$ {df.cost_usd.fillna(0).mean():.4f}")
        print(f"  por sucesso=US$ {df.cost_usd.fillna(0).sum() / max(1, k):.4f}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.stats")
    parser.add_argument("--experiment", default="principal")
    args = parser.parse_args(argv)
    report(args.experiment)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
