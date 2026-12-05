"""Comparação pareada entre dois experimentos (A/B de prompt, timeout etc.).

Só compara células que existem nos dois lados (mesmo modelo, tarefa e seed).
Para sucesso binário usa McNemar exato (teste binomial nos pares discordantes);
para progresso e custo usa bootstrap da diferença de médias pareadas.

Uso:
    python -m orchestrator.compare --a principal --b otimizado
"""
from __future__ import annotations

import argparse

import numpy as np
import pandas as pd
from scipy import stats as sps

from .config import ROOT

KEYS = ["model", "task", "seed_index"]


def load(experiment: str) -> pd.DataFrame:
    path = ROOT / "runs" / experiment / "results.csv"
    if not path.exists():
        raise SystemExit(f"sem resultados: {path.relative_to(ROOT)}")
    df = pd.read_csv(path)
    df["success"] = df["success"].astype(int)
    if "progress" in df:
        df["progress"] = pd.to_numeric(df["progress"], errors="coerce")
    return df


def mcnemar_exact(df: pd.DataFrame, a: str = "success_a", b: str = "success_b") -> tuple[int, int, float]:
    """Retorna (a=1,b=0), (a=0,b=1) e p-valor exato."""
    only_a = int(((df[a] == 1) & (df[b] == 0)).sum())
    only_b = int(((df[a] == 0) & (df[b] == 1)).sum())
    n = only_a + only_b
    p = 1.0 if n == 0 else float(sps.binomtest(only_a, n, 0.5).pvalue)
    return only_a, only_b, p


def boot_paired_diff(diff: np.ndarray, n_boot: int = 5000, seed: int = 42) -> tuple[float, float, float]:
    diff = diff[~np.isnan(diff)]
    if len(diff) < 2:
        return (float("nan"), float("nan"), float("nan"))
    rng = np.random.default_rng(seed)
    means = np.array([rng.choice(diff, len(diff), replace=True).mean() for _ in range(n_boot)])
    return float(diff.mean()), float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.compare")
    parser.add_argument("--a", default="principal", help="experimento de referência (baseline)")
    parser.add_argument("--b", default="otimizado", help="experimento com as otimizações")
    args = parser.parse_args(argv)

    a = load(args.a)
    b = load(args.b)
    merged = a.merge(b, on=KEYS, suffixes=("_a", "_b"))
    if merged.empty:
        print("nenhuma célula em comum entre os dois experimentos")
        return 1

    print(f"células pareadas: {len(merged)}  ({args.a} vs {args.b})")

    sa, sb = int(merged.success_a.sum()), int(merged.success_b.sum())
    only_a, only_b, p = mcnemar_exact(merged)
    print("\nsucesso")
    print(f"  {args.a:<10} {sa}/{len(merged)} ({100 * sa / len(merged):.1f}%)")
    print(f"  {args.b:<10} {sb}/{len(merged)} ({100 * sb / len(merged):.1f}%)")
    print(f"  só melhorou ({args.b} acertou, {args.a} não): {only_b}")
    print(f"  só piorou  ({args.a} acertou, {args.b} não): {only_a}")
    print(f"  McNemar exato: p = {p:.4f}")

    if "progress_a" in merged and "progress_b" in merged:
        diff = (merged.progress_b - merged.progress_a).to_numpy(float)
        d, lo, hi = boot_paired_diff(diff)
        print("\nprogresso parcial (0 a 1)")
        print(f"  {args.a:<10} {merged.progress_a.mean():.3f}")
        print(f"  {args.b:<10} {merged.progress_b.mean():.3f}")
        print(f"  diferença {d:+.3f}  IC95% [{lo:+.3f}, {hi:+.3f}]")

    for col in ("total_commands", "execution_time", "cost_usd"):
        ca, cb = f"{col}_a", f"{col}_b"
        if ca in merged and cb in merged:
            diff = (merged[cb] - merged[ca]).to_numpy(float)
            d, lo, hi = boot_paired_diff(diff)
            print(f"\n{col}")
            print(f"  {args.a:<10} {merged[ca].mean():.2f}")
            print(f"  {args.b:<10} {merged[cb].mean():.2f}")
            print(f"  diferença {d:+.2f}  IC95% [{lo:+.2f}, {hi:+.2f}]")

    print("\npor tarefa (sucesso)")
    for task, group in merged.groupby("task"):
        ka, kb = int(group.success_a.sum()), int(group.success_b.sum())
        _, _, pv = mcnemar_exact(group)
        print(f"  {task:<13} {args.a} {ka}/{len(group)}  →  {args.b} {kb}/{len(group)}   (p={pv:.3f})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
