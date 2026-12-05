"""Validação do painel de modelos contra o catálogo do OpenRouter.

Por que isso existe: o estudo pode durar dias e um slug deprecado no meio da
grade invalidaria metade das execuções. A checagem falha cedo, registra o
catalogo resolvido em `infra/config/models.lock.json` e alerta quando:

  * o slug não existe;
  * o slug é um alias móvel (`~vendor/modelo-latest`), que troca de build;
  * o preço configurado divergiu do preço publicado (custo deixa de ser previsível).

Uso:
    python -m orchestrator.models check
    python -m orchestrator.models check --write-lock
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import ROOT, load_config

CATALOG_URL = "https://openrouter.ai/api/v1/models"
LOCK_PATH = ROOT / "infra" / "config" / "models.lock.json"
PRICE_TOLERANCE = 0.02  # US$ por 1M tokens


def fetch_catalog(timeout: float = 30.0) -> dict[str, dict[str, Any]]:
    req = urllib.request.Request(CATALOG_URL, headers={"User-Agent": "tcc2-minecraft-harness"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
        payload = json.load(resp)
    return {m["id"]: m for m in payload.get("data", [])}


def _per_million(value: Any) -> float | None:
    try:
        return round(float(value) * 1_000_000, 6)
    except (TypeError, ValueError):
        return None


def check(write_lock: bool = False) -> int:
    cfg = load_config()
    try:
        catalog = fetch_catalog()
    except Exception as exc:  # noqa: BLE001 - queremos a mensagem crua
        print(f"ERRO: não foi possível consultar o OpenRouter ({exc})", file=sys.stderr)
        return 2

    problems: list[str] = []
    warnings: list[str] = []
    locked: list[dict[str, Any]] = []

    print(f"{'modelo':<12} {'id resolvido':<48} {'ctx':>9}  {'in':>7} {'out':>7}")
    print("-" * 92)

    for entry in cfg["models"]:
        key = entry["key"]
        configured = entry["model"]
        vendor_id = configured.split("/", 1)[1] if configured.startswith("openrouter/") else configured

        if vendor_id.startswith("~") or ":batch" in vendor_id or ":tee" in vendor_id:
            problems.append(
                f"{key}: '{vendor_id}' é alias/lote e não é reprodutível; use o id concreto"
            )

        live = catalog.get(vendor_id)
        if live is None:
            problems.append(f"{key}: '{vendor_id}' não existe no catálogo do OpenRouter")
            print(f"{key:<12} {vendor_id:<48} {'AUSENTE':>9}")
            continue

        pricing = live.get("pricing") or {}
        live_in = _per_million(pricing.get("prompt"))
        live_out = _per_million(pricing.get("completion"))
        ctx = live.get("context_length")

        if live_in is not None and abs(live_in - entry["price_in_usd_per_mtok"]) > PRICE_TOLERANCE:
            warnings.append(
                f"{key}: preço de entrada mudou "
                f"({entry['price_in_usd_per_mtok']:.3f} → {live_in:.3f} US$/1M)"
            )
        if live_out is not None and abs(live_out - entry["price_out_usd_per_mtok"]) > PRICE_TOLERANCE:
            warnings.append(
                f"{key}: preço de saída mudou "
                f"({entry['price_out_usd_per_mtok']:.3f} → {live_out:.3f} US$/1M)"
            )

        print(
            f"{key:<12} {vendor_id:<48} {str(ctx):>9}  {live_in:7.3f} {live_out:7.3f}"
        )
        locked.append(
            {
                "key": key,
                "label": entry.get("label", key),
                "model": configured,
                "resolved_id": vendor_id,
                "context_length": ctx,
                "price_in_usd_per_mtok": live_in,
                "price_out_usd_per_mtok": live_out,
            }
        )

    for msg in warnings:
        print(f"AVISO: {msg}", file=sys.stderr)

    if problems:
        for msg in problems:
            print(f"ERRO: {msg}", file=sys.stderr)
        return 1

    if write_lock:
        LOCK_PATH.write_text(
            json.dumps(
                {
                    "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "catalog": CATALOG_URL,
                    "models": locked,
                },
                indent=2,
                ensure_ascii=False,
            )
            + "\n",
            encoding="utf-8",
        )
        print(f"\nlock gravado em {LOCK_PATH.relative_to(ROOT)}")

    print(f"\n{len(locked)} modelos válidos.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.models")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_check = sub.add_parser("check", help="valida o painel contra o catálogo")
    p_check.add_argument("--write-lock", action="store_true", help="grava models.lock.json")
    args = parser.parse_args(argv)

    if args.cmd == "check":
        return check(write_lock=args.write_lock)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
