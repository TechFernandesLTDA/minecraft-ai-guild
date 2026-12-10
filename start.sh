#!/usr/bin/env bash
# Inicializador rápido do Portal Interativo no macOS e Linux.
# Uso:
#   ./start.sh              -> abre o Portal Web no navegador
#   ./start.sh --cli        -> abre o assistente interativo no terminal
set -euo pipefail

cd "$(dirname "$0")"

VENV_PY=".venv/bin/python"

find_system_python() {
  for candidate in python3.12 python3.11 python3.13 python3; do
    if command -v "$candidate" >/dev/null 2>&1; then
      if "$candidate" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" 2>/dev/null; then
        echo "$candidate"
        return 0
      fi
    fi
  done
  return 1
}

if [ ! -x "$VENV_PY" ]; then
  echo "[Portal] Preparando ambiente Python (.venv)..."
  if command -v uv >/dev/null 2>&1; then
    uv venv .venv --python 3.11 || uv venv .venv
    uv pip install --python "$VENV_PY" -r requirements.txt || \
      uv pip install --python "$VENV_PY" PyYAML python-dotenv requests rcon
  else
    SYS_PY="$(find_system_python || true)"
    if [ -z "$SYS_PY" ]; then
      echo "ERRO: Python 3.10+ nao encontrado. Instale em https://www.python.org/downloads/ ou via Homebrew (brew install python@3.11)."
      exit 1
    fi
    "$SYS_PY" -m venv .venv
    "$VENV_PY" -m pip install --upgrade pip >/dev/null
    "$VENV_PY" -m pip install -r requirements.txt || \
      "$VENV_PY" -m pip install PyYAML python-dotenv requests rcon
  fi
fi

# Garante pacotes essenciais do Portal caso o .venv ja existisse incompleto
if ! "$VENV_PY" -c "import yaml, dotenv, rcon, requests" >/dev/null 2>&1; then
  "$VENV_PY" -m pip install PyYAML python-dotenv requests rcon
fi

exec "$VENV_PY" -m orchestrator.portal "$@"
