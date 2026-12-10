"""Checagem de ambiente do harness (`make doctor`).

Falha com código != 0 quando algum pré-requisito duro está ausente, para que a
F0/F1 não comece com o ambiente pela metade. Nunca imprime segredos.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

from .config import ROOT, api_key, load_config, resolve
from .toolchain import find_java_binary, find_node_binary

# Antes do cache compartilhado `-DbundlerRepoDir`, 360 runs exigiam ~22 GB só de
# jars duplicados + geração dos 30 mundos (~50 GB de folga na F0). Com mundos já
# congelados e bundler compartilhado, cada run ocupa ~200 KB após limpar `world`:
# 20 GB são folga dura de operação; abaixo de 50 GB fica registrado como aviso.
MIN_FREE_GB = 20
WARN_FREE_GB = 50
REQUIRED_PY = (3, 10)
REQUIRED_PY_MAX = (4, 0)


class Report:
    def __init__(self) -> None:
        self.failures = 0
        self.warnings = 0

    def ok(self, label: str, detail: str = "") -> None:
        print(f"  ok    {label}{' — ' + detail if detail else ''}")

    def warn(self, label: str, detail: str = "") -> None:
        self.warnings += 1
        print(f"  aviso {label}{' — ' + detail if detail else ''}")

    def fail(self, label: str, detail: str = "") -> None:
        self.failures += 1
        print(f"  FALHA {label}{' — ' + detail if detail else ''}")


def _check_python(rep: Report) -> None:
    v = sys.version_info
    if REQUIRED_PY <= (v.major, v.minor) < REQUIRED_PY_MAX:
        rep.ok("python", f"{v.major}.{v.minor}.{v.micro} ({sys.executable})")
    else:
        rep.fail("python", f"{v.major}.{v.minor} fora da faixa 3.11–3.x esperada")


def _check_deps(rep: Report) -> None:
    missing = []
    for mod in ("yaml", "pandas", "dotenv", "rcon", "matplotlib"):
        try:
            __import__(mod)
        except ImportError:
            missing.append(mod)
    if missing:
        rep.fail("dependências python", "faltando: " + ", ".join(missing))
    else:
        rep.ok("dependências python", "yaml, pandas, dotenv, rcon, matplotlib")


def _check_node(rep: Report) -> None:
    node = find_node_binary()
    if node is not None:
        ver = subprocess.run(
            [str(node), "-v"], capture_output=True, text=True, check=False
        ).stdout.strip()
        rep.ok("node.js", f"{ver} ({node})")
    else:
        rep.fail("node.js", "Node >= 18 não encontrado (instale Node 20 LTS em https://nodejs.org/)")

    java_info = find_java_binary(min_major=21)
    if java_info is not None:
        rep.ok("java", f"Java {java_info[1]} ({java_info[0]})")
    else:
        rep.warn("java", "Java >= 21 ausente (o Portal baixa Temurin portátil automaticamente)")


def _makefile_pin() -> str | None:
    mf = ROOT / "Makefile"
    if not mf.exists():
        return None
    m = re.search(r"^MINDCRAFT_SHA\s*:?=\s*(\S+)", mf.read_text(), re.MULTILINE)
    return m.group(1) if m else None


def _check_mindcraft(rep: Report) -> None:
    mc = ROOT / "mindcraft"
    if not (mc / ".git").exists():
        rep.fail("MindCraft", "não clonado (rode `make mindcraft`)")
        return
    sha = subprocess.run(
        ["git", "-C", str(mc), "rev-parse", "--short", "HEAD"],
        capture_output=True, text=True, check=False,
    ).stdout.strip()
    pin = _makefile_pin()
    if pin and sha and not pin.startswith(sha) and not sha.startswith(pin):
        rep.warn("MindCraft commit", f"HEAD {sha} ≠ pin {pin}")
    else:
        rep.ok("MindCraft commit", sha)
    if (mc / "node_modules").is_dir():
        rep.ok("MindCraft node_modules")
    else:
        rep.fail("MindCraft node_modules", "rode `make mindcraft`")


def _check_config(rep: Report) -> None:
    cfg = load_config()
    keys = [m["key"] for m in cfg["models"]]
    if len(keys) == 4:
        rep.ok("painel de modelos", ", ".join(keys))
    else:
        rep.fail("painel de modelos", f"esperado 4, encontrado {len(keys)}")

    seeds_file = ROOT / "infra" / "worlds" / "seeds.json"
    if seeds_file.exists():
        count = len(json.loads(seeds_file.read_text())["seeds"])
        expected = cfg["protocol"]["seeds"]
        if count == expected:
            rep.ok("seeds", f"{count}")
        else:
            rep.fail("seeds", f"{count} gravadas, esperado {expected}")
    else:
        rep.fail("seeds", "infra/worlds/seeds.json ausente (rode `make seeds`)")

    jar = resolve(cfg["minecraft"]["server_jar"])
    if jar.exists() and jar.stat().st_size > 10_000_000:
        rep.ok("server.jar", jar.name)
    else:
        rep.warn("server.jar", "ausente — rode `make server` antes da F1")

    lock = ROOT / "infra" / "config" / "models.lock.json"
    if lock.exists():
        rep.ok("models.lock.json", "presente")
    else:
        rep.warn("models.lock.json", "ausente (rode `make models-check`)")


def _check_key(rep: Report) -> None:
    key = api_key(required=False)
    if not key:
        rep.fail("OPENROUTER_API_KEY", "defina no .env ou em ~/.config/brazuka/openrouter.env")
        return
    rep.ok("OPENROUTER_API_KEY", f"carregada ({len(key)} caracteres)")
    try:
        import urllib.request

        req = urllib.request.Request(
            "https://openrouter.ai/api/v1/credits",
            headers={"Authorization": f"Bearer {key}"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read()).get("data") or {}
        remaining = float(data.get("total_credits", 0)) - float(data.get("total_usage", 0))
        if remaining < 0.25:
            rep.fail(
                "créditos OpenRouter",
                f"saldo esgotado (US$ {remaining:+.2f} de US$ {data.get('total_credits', 0):.0f}) — "
                "recarregue em https://openrouter.ai/settings/credits",
            )
        elif remaining < 5.0:
            rep.warn("créditos OpenRouter", f"US$ {remaining:.2f} disponíveis (recomendado ≥ US$ 6 para 300 runs)")
        else:
            rep.ok("créditos OpenRouter", f"US$ {remaining:.2f} disponíveis")
    except Exception as exc:  # noqa: BLE001
        rep.warn("créditos OpenRouter", f"não foi possível consultar saldo ({type(exc).__name__})")


def _check_disk(rep: Report) -> None:
    free_gb = shutil.disk_usage(ROOT).free / 1_073_741_824
    if free_gb >= WARN_FREE_GB:
        rep.ok("disco", f"{free_gb:.0f} GB livres")
    elif free_gb >= MIN_FREE_GB:
        rep.warn("disco", f"{free_gb:.0f} GB livres (mínimo operacional {MIN_FREE_GB} GB; ideal ≥{WARN_FREE_GB} GB)")
    else:
        rep.fail("disco", f"{free_gb:.0f} GB livres (mínimo {MIN_FREE_GB} GB)")


def _check_jev_keys(rep: Report) -> None:
    jev_file = ROOT / ".secrets" / "jev.env"
    if not jev_file.exists():
        rep.warn("Jev / TypeSafe (.secrets/jev.env)", "ausente (opcional para System-1 Jev 1.14.0)")
        return
    kv: dict[str, str] = {}
    for raw in jev_file.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            kv[k.strip()] = v.strip()
    has_ts = bool(kv.get("TYPESAFE_API_KEY"))
    has_def = bool(kv.get("DEFAPI_API_KEY"))
    if not has_ts and not has_def:
        rep.warn("Jev / TypeSafe", ".secrets/jev.env sem chaves preenchidas")
        return
    providers = [p for p, ok in [("TypeSafe nativo", has_ts), ("Defapi", has_def)] if ok]
    detail = ", ".join(providers)
    if has_def:
        try:
            import urllib.request

            req = urllib.request.Request(
                f"{kv.get('DEFAPI_BASE_URL', 'https://api.defapi.org').rstrip('/')}/api/user",
                headers={
                    "Accept": "application/json",
                    "Authorization": f"Bearer {kv['DEFAPI_API_KEY']}",
                    "User-Agent": "tcc2-minecraft-doctor/1.0",
                },
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            credit = float((body.get("data") or {}).get("credit", 0))
            detail += f" (saldo Defapi: US$ {credit:.2f})"
        except Exception as exc:  # noqa: BLE001
            detail += f" (consulta saldo Defapi falhou: {type(exc).__name__})"
    rep.ok("Jev 1.14.0 (System-1)", detail)


def main() -> int:
    rep = Report()
    print("Ambiente do harness experimental\n")
    _check_python(rep)
    _check_deps(rep)
    _check_node(rep)
    _check_mindcraft(rep)
    _check_config(rep)
    _check_key(rep)
    _check_jev_keys(rep)
    _check_disk(rep)

    print()
    if rep.failures:
        print(f"{rep.failures} falha(s), {rep.warnings} aviso(s).")
        return 1
    print(f"tudo pronto ({rep.warnings} aviso(s)).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
