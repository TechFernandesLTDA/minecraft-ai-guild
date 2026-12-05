#!/usr/bin/env python3
"""Gera o conjunto congelado de seeds do experimento (idempotente).

As seeds são geradas uma única vez, com RNG determinístico, e gravadas em
`infra/worlds/seeds.json`. A partir daí o arquivo é a fonte de verdade: as
trinta seeds são reutilizadas por todos os modelos (PLANO §5).

Uso:
    python infra/worlds/generate_seeds.py            # cria se não existir
    python infra/worlds/generate_seeds.py --force    # regrava (invalida mundos)
"""
from __future__ import annotations

import argparse
import json
import random
from datetime import date
from pathlib import Path

RNG_SEED = 20261205
COUNT = 30
SEEDS_FILE = Path(__file__).with_name("seeds.json")


def build() -> dict:
    rng = random.Random(RNG_SEED)
    seeds: list[int] = []
    while len(seeds) < COUNT:
        value = rng.randint(1, 2**31 - 1)
        if value not in seeds:
            seeds.append(value)
    return {
        "version": 1,
        "generated_on": str(date.today()),
        "generator": {
            "file": "infra/worlds/generate_seeds.py",
            "rng_seed": RNG_SEED,
            "range": [1, 2**31 - 1],
        },
        "minecraft_version": "1.21.6",
        "seeds": [{"index": i + 1, "seed": s} for i, s in enumerate(seeds)],
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    if SEEDS_FILE.exists() and not args.force:
        data = json.loads(SEEDS_FILE.read_text())
        print(f"{SEEDS_FILE} já existe com {len(data['seeds'])} seeds (use --force para regravar)")
        return

    data = build()
    SEEDS_FILE.write_text(json.dumps(data, indent=2) + "\n")
    print(f"gravadas {len(data['seeds'])} seeds em {SEEDS_FILE}")


if __name__ == "__main__":
    main()
