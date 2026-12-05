#!/usr/bin/env python3
"""Gera e congela os 30 mundos experimentais (F1).

Para cada seed de `seeds.json`:
  1. sobe um servidor limpo com `level-seed=<seed>`;
  2. espera o chunk inicial ser gerado de fato;
  3. salva e desliga;
  4. empacota o diretório `world/` em `infra/worlds/seeds/<seed>.tar.gz`;
  5. registra tamanho e SHA-256 em `seeds.manifest.json`.

As execuções depois só extraem o tar — começam sempre do mesmo estado, sem
resíduo da run anterior.

Uso:
    python infra/worlds/build_worlds.py                # todas as pendentes
    python infra/worlds/build_worlds.py --only 3,7,12  # seeds específicas
    python infra/worlds/build_worlds.py --force        # regera tudo
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from orchestrator.config import load_config  # noqa: E402
from orchestrator.server import MinecraftServer  # noqa: E402

WORLDS = ROOT / "infra" / "worlds"
SEEDS_FILE = WORLDS / "seeds.json"
ARCHIVES = WORLDS / "seeds"
MANIFEST = WORLDS / "seeds.manifest.json"
WORLDGEN = ROOT / "infra" / "server" / "worldgen"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build_one(seed: int, cfg: dict) -> dict:
    workdir = WORLDGEN / str(seed)
    if workdir.exists():
        shutil.rmtree(workdir)

    started = time.monotonic()
    server = MinecraftServer(workdir=workdir, seed=seed, cfg=cfg)
    server.prepare()
    try:
        server.start()
        server.wait_ready()
        server.apply_experiment_gamerules()
        # força o salvamento de tudo que foi gerado até aqui
        server.rcon("save-all flush")
        server.rcon("save-off")
        server.rcon("save-all")
    finally:
        server.stop()
    boot = time.monotonic() - started

    world = workdir / "world"
    if not world.is_dir():
        raise RuntimeError(f"seed {seed}: diretório world/ não foi criado")

    ARCHIVES.mkdir(parents=True, exist_ok=True)
    archive = ARCHIVES / f"{seed}.tar.gz"
    tmp = archive.with_suffix(".tar.gz.part")
    subprocess.run(  # noqa: S603
        ["tar", "-czf", str(tmp), "-C", str(workdir), "world"],
        check=True,
    )
    tmp.replace(archive)

    size_mb = archive.stat().st_size / 1_048_576
    digest = sha256(archive)
    shutil.rmtree(workdir, ignore_errors=True)
    print(f"  seed {seed:>10}  {boot:5.1f}s  {size_mb:6.1f} MB  {digest[:12]}…")
    return {
        "seed": seed,
        "archive": str(archive.relative_to(ROOT)),
        "bytes": archive.stat().st_size,
        "sha256": digest,
        "build_seconds": round(boot, 1),
        "minecraft_version": cfg["minecraft"]["version"],
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", default=None, help="lista de seeds separada por vírgula")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    cfg = load_config()
    data = json.loads(SEEDS_FILE.read_text())
    seeds = [item["seed"] for item in data["seeds"]]
    if args.only:
        wanted = {int(x) for x in args.only.split(",") if x.strip()}
        seeds = [s for s in seeds if s in wanted]
        unknown = wanted - set(seeds)
        if unknown:
            print(f"AVISO: seeds fora do conjunto congelado: {sorted(unknown)}", file=sys.stderr)

    manifest = {}
    if MANIFEST.exists():
        manifest = json.loads(MANIFEST.read_text())

    pending = []
    for seed in seeds:
        archive = ARCHIVES / f"{seed}.tar.gz"
        entry = manifest.get(str(seed))
        if archive.exists() and entry and not args.force:
            continue
        pending.append(seed)

    if not pending:
        print(f"nada a fazer: {len(seeds)} mundos já congelados")
        return 0

    print(f"gerando {len(pending)} mundo(s)…")
    for seed in pending:
        manifest[str(seed)] = build_one(seed, cfg)
        MANIFEST.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")

    print(f"concluído: {len(manifest)} mundos em {MANIFEST.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
