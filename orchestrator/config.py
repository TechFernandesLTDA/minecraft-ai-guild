"""Carregamento da configuração congelada do experimento."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "infra" / "config" / "experiment.yaml"

# Ordem de busca das credenciais:
#   1. variáveis já exportadas no shell (nunca sobrescritas)
#   2. .env deste repositório
#   3. cofre local do usuário (~/.config/brazuka/openrouter.env)
# A terceira opção evita *copiar* segredo para dentro do repo.
load_dotenv(ROOT / ".env")
if not os.environ.get("OPENROUTER_API_KEY"):
    load_dotenv(Path.home() / ".config" / "brazuka" / "openrouter.env")


def _deep_merge(base: dict[str, Any], overlay: dict[str, Any]) -> dict[str, Any]:
    """Mescla overlays (listas substituem, não concatenam)."""
    out = dict(base)
    for key, value in overlay.items():
        if isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = _deep_merge(out[key], value)
        else:
            out[key] = value
    return out


@lru_cache(maxsize=None)
def load_config(path: str | os.PathLike[str] | None = None) -> dict[str, Any]:
    """Lê o YAML do experimento, opcionalmente com overlay (ex.: triagem).

    `TCC2_CONFIG=infra/config/triage.yaml` aplica um overlay sobre a config
    principal — usado para rodar a triagem sem duplicar a configuração do
    servidor nem tocar no protocolo oficial.
    """
    target = Path(path) if path else CONFIG_PATH
    with open(target, encoding="utf-8") as fh:
        cfg = yaml.safe_load(fh)

    overlay = os.environ.get("TCC2_CONFIG")
    if overlay and Path(overlay).resolve() != target.resolve():
        with open(overlay, encoding="utf-8") as fh:
            cfg = _deep_merge(cfg, yaml.safe_load(fh) or {})

    cfg.setdefault("models", [])
    cfg.setdefault("tasks", [])
    cfg["_root"] = str(ROOT)
    return cfg


def api_key(name: str = "OPENROUTER_API_KEY", required: bool = True) -> str | None:
    value = (os.environ.get(name) or "").strip()
    if required and not value:
        raise SystemExit(
            f"{name} não definida. Copie .env.example para .env e preencha "
            "(ou exporte a variável no shell)."
        )
    return value or None


def resolve(path_like: str) -> Path:
    """Resolve caminho relativo à raiz do repositório."""
    p = Path(path_like)
    return p if p.is_absolute() else ROOT / p


def models_by_key(cfg: dict[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    cfg = cfg or load_config()
    return {m["key"]: m for m in cfg["models"]}
