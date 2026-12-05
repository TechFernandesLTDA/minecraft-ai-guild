#!/usr/bin/env python3
"""Baixa e verifica o server.jar do Minecraft (vanilla) para a versão pinada.

Usa o manifesto oficial da Mojang — sem dependência de API de terceiros — e
confere o SHA-1 publicado antes de deixar o arquivo em `infra/server/jars/`.

Uso:
    python infra/server/fetch_server.py             # versão do experiment.yaml
    python infra/server/fetch_server.py --version 1.21.6
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
JARS = ROOT / "infra" / "server" / "jars"
MANIFEST = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "tcc2-minecraft-harness"})
    with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310
        return json.load(resp)


def default_version() -> str:
    sys.path.insert(0, str(ROOT))
    from orchestrator.config import load_config  # import tardio: evita ciclo

    return str(load_config()["minecraft"]["version"])


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--version", default=None)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    version = args.version or default_version()
    target = JARS / f"server-{version}.jar"
    if target.exists() and not args.force:
        print(f"já existe: {target.relative_to(ROOT)} (use --force para rebaixar)")
        return 0

    manifest = get_json(MANIFEST)
    entry = next((v for v in manifest["versions"] if v["id"] == version), None)
    if entry is None:
        print(f"ERRO: versão {version} não existe no manifesto da Mojang", file=sys.stderr)
        return 1

    meta = get_json(entry["url"])
    server = meta["downloads"]["server"]
    url, expected_sha1, size = server["url"], server["sha1"], server["size"]

    JARS.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".jar.part")
    print(f"baixando {version} ({size / 1_048_576:.0f} MB)…")
    urllib.request.urlretrieve(url, tmp)  # noqa: S310

    digest = hashlib.sha1()
    with open(tmp, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    actual = digest.hexdigest()
    if actual != expected_sha1:
        tmp.unlink(missing_ok=True)
        print(f"ERRO: SHA-1 não confere ({actual} != {expected_sha1})", file=sys.stderr)
        return 1

    tmp.replace(target)
    print(f"ok: {target.relative_to(ROOT)} (sha1 {expected_sha1[:12]}…)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
