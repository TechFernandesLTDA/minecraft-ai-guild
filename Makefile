SHELL := /bin/bash
PYTHON ?= 3.11
VENV := .venv
PY := $(VENV)/bin/python
MINDCRAFT_REPO := https://github.com/MindCraft-bots/MindCraft.git
MINDCRAFT_SHA := e1c1fc3

.PHONY: help setup venv mindcraft models-check seeds world-check pilot run-all report clean-check

help:
	@echo "make setup        cria venv, clona o MindCraft no commit pinado e valida os modelos"
	@echo "make models-check testa os 4 slugs do painel contra o OpenRouter"
	@echo "make seeds        gera as 30 seeds (idempotente) em infra/worlds/seeds.json"
	@echo "make pilot        roda a triagem (F4a) + piloto do pipeline (F4b)"
	@echo "make run-all      executa a grade principal (270-360 runs)"
	@echo "make report       consolida CSV/XLSX, figuras e trechos LaTeX"

setup: venv mindcraft models-check seeds

venv:
	@command -v uv >/dev/null || { echo "uv nao encontrado: https://docs.astral.sh/uv/"; exit 1; }
	uv venv $(VENV) --python $(PYTHON)
	uv pip install --python $(PY) -r requirements.txt

mindcraft:
	@if [ ! -d mindcraft/.git ]; then \
		git clone $(MINDCRAFT_REPO) mindcraft; \
	fi
	@cd mindcraft && git fetch --depth 1 origin $(MINDCRAFT_SHA) 2>/dev/null || true
	@cd mindcraft && git checkout -q $(MINDCRAFT_SHA)
	@cd mindcraft && test -d node_modules || npm ci
	@echo "MindCraft em $$(cd mindcraft && git rev-parse --short HEAD)"

models-check:
	@$(PY) -m orchestrator.models check

seeds:
	@$(PY) infra/worlds/generate_seeds.py

pilot:
	@$(PY) -m orchestrator.matrix --experiment pilot --dry-run

run-all:
	@$(PY) -m orchestrator.matrix --experiment principal --parallel 2

report:
	@$(PY) -m orchestrator.consolidate --experiment principal

clean-check:
	@find . -path ./mindcraft -prune -o -name '*.pyc' -print -delete
