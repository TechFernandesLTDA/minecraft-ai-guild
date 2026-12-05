"""Gestão da memória persistente dos bots do MindCraft.

O MindCraft grava `./bots/<Nome>/memory.json` (memória + histórico) e a
reutiliza entre execuções. Isso é desejado **dentro** de um experimento
(política `accumulate` do protocolo), mas não entre experimentos: a triagem
não pode "aquecer" os modelos da grade principal.

Uso:
    python -m orchestrator.memory status
    python -m orchestrator.memory reset --experiment principal
"""
from __future__ import annotations

import argparse
import json
import shutil
from datetime import datetime
from pathlib import Path

from .config import ROOT

BOTS = ROOT / "mindcraft" / "bots"


def status() -> list[dict]:
    if not BOTS.is_dir():
        return []
    out = []
    for path in sorted(BOTS.iterdir()):
        mem = path / "memory.json"
        if not path.is_dir():
            continue
        out.append(
            {
                "bot": path.name,
                "memory_bytes": mem.stat().st_size if mem.exists() else 0,
                "last_modified": datetime.fromtimestamp(mem.stat().st_mtime).isoformat(timespec="seconds")
                if mem.exists()
                else None,
            }
        )
    return out


def reset(experiment: str, names: list[str] | None = None) -> list[str]:
    """Move as pastas dos bots para um backup do experimento e limpa o estado."""
    if not BOTS.is_dir():
        return []
    targets = names or [p.name for p in BOTS.iterdir() if p.is_dir()]
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = ROOT / "runs" / experiment / f"memory_backup_{stamp}"
    moved: list[str] = []
    for name in targets:
        src = BOTS / name
        if src.exists():
            dest.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dest / name))
            moved.append(name)
    if moved:
        (dest / "_meta.json").write_text(
            json.dumps({"experiment": experiment, "bots": moved, "at": stamp}, indent=2) + "\n"
        )
    return moved


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m orchestrator.memory")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    p_reset = sub.add_parser("reset")
    p_reset.add_argument("--experiment", default="principal")
    args = parser.parse_args(argv)

    if args.cmd == "status":
        rows = status()
        if not rows:
            print("nenhum bot com estado salvo")
        for row in rows:
            print(f"{row['bot']:<10} {row['memory_bytes']:>6} B  {row['last_modified'] or '-'}")
        return 0

    moved = reset(args.experiment)
    print(f"memória arquivada: {', '.join(moved) if moved else 'nada a mover'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
