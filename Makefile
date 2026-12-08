SHELL := /bin/bash
PYTHON ?= 3.11
NODE_VERSION := 20
VENV := .venv
PY := $(VENV)/bin/python
MINDCRAFT_REPO := https://github.com/MindCraft-bots/MindCraft.git
MINDCRAFT_SHA := e1c1fc3
MINDCRAFT_LOCK := infra/mindcraft/package-lock.json
NVM := export NVM_DIR="$$HOME/.nvm" && . "$$NVM_DIR/nvm.sh" && nvm use $(NODE_VERSION) >/dev/null

.PHONY: help setup venv mindcraft server models-check seeds pilot run-all report doctor test clean-check agents-audit agents-archive agents-clean

help:
	@echo "make setup          venv + MindCraft (commit pinado, Node 20) + validação do painel + seeds"
	@echo "make models-check   confere os 4 slugs do painel no catálogo do OpenRouter"
	@echo "make server         baixa e verifica o server.jar da versão pinada"
	@echo "make seeds          gera as 30 seeds (idempotente)"
	@echo "make doctor         checa toolchain, chave, disco e versões"
	@echo "make pilot          piloto F4b: 4 modelos x 3 tarefas x seed 1, 600 s"
	@echo "make run-all        executa a grade principal (360 runs, 2 em paralelo)"
	@echo "make report         consolida CSV/XLSX, figuras e trechos LaTeX"
	@echo "make agents-audit   audita agentes efêmeros (turn #N) vs os 5 agentes fixos da Guilda"
	@echo "make agents-archive arquiva agentes efêmeros antigos no Antigravity IDE (reversível)"
	@echo "make agents-clean   remove permanentemente agentes efêmeros antigos (turn #N)"

setup: venv mindcraft models-check seeds

venv:
	@command -v uv >/dev/null || { echo "uv nao encontrado: https://docs.astral.sh/uv/"; exit 1; }
	uv venv $(VENV) --python $(PYTHON)
	uv pip install --python $(PY) -r requirements.txt

mindcraft:
	@if [ ! -d mindcraft/.git ]; then git clone $(MINDCRAFT_REPO) mindcraft; fi
	@cd mindcraft && git fetch --depth 1 origin $(MINDCRAFT_SHA) 2>/dev/null || true
	@cd mindcraft && git checkout -q $(MINDCRAFT_SHA)
	@if [ -d infra/mindcraft/patches ]; then \
		mkdir -p mindcraft/patches && cp -f infra/mindcraft/patches/*.patch mindcraft/patches/; fi
	@if [ -d infra/mindcraft/overrides ]; then \
		cd infra/mindcraft/overrides && find . -type f | while read -r f; do \
			mkdir -p "../../../mindcraft/$$(dirname "$$f")"; \
			cp -f "$$f" "../../../mindcraft/$$f"; \
		done; fi
	@if [ -f $(MINDCRAFT_LOCK) ]; then cp $(MINDCRAFT_LOCK) mindcraft/package-lock.json; fi
	@cd mindcraft && $(NVM) && { test -d node_modules/.bin || { \
		if [ -f package-lock.json ]; then npm ci --include=dev --no-audit --no-fund; \
		else npm install --include=dev --no-audit --no-fund; fi; }; }
	@if [ ! -f $(MINDCRAFT_LOCK) ] && [ -f mindcraft/package-lock.json ]; then \
		mkdir -p infra/mindcraft && cp mindcraft/package-lock.json $(MINDCRAFT_LOCK); \
		echo "lock do MindCraft gravado em $(MINDCRAFT_LOCK)"; fi
	@echo "MindCraft em $$(cd mindcraft && git rev-parse --short HEAD) · node $$(cd mindcraft && $(NVM) && node -v)"

server:
	@$(PY) infra/server/fetch_server.py

worlds:
	@$(PY) infra/worlds/build_worlds.py

smoke:
	@$(PY) -m orchestrator.smoke --seconds 150

memory:
	@$(PY) -m orchestrator.memory status

memory-reset:
	@$(PY) -m orchestrator.memory reset --experiment $(or $(EXP),principal)

memory-pause:
	@$(PY) -m orchestrator.memory pause --experiment $(or $(EXP),principal)

memory-resume:
	@$(PY) -m orchestrator.memory resume --experiment $(or $(EXP),principal)

pilot:
	@$(PY) -m orchestrator.matrix --experiment pilot \
		--models $${MODELS:-luna,haiku,deepseek,qwen4} \
		--tasks iron_pickaxe,book,flower_pot --seeds 1 --parallel 2 --fresh-memory

models-check:
	@$(PY) -m orchestrator.models check

seeds:
	@$(PY) infra/worlds/generate_seeds.py

doctor:
	@$(PY) -m orchestrator.doctor

test:
	@$(PY) -m unittest discover -s tests -v

run-all:
	@$(PY) -m orchestrator.matrix --experiment principal --parallel 2

report:
	@$(PY) -m orchestrator.consolidate --experiment principal
	@$(PY) -m orchestrator.stats --experiment principal

compare:
	@$(PY) -m orchestrator.compare --a $(or $(A),principal) --b $(or $(B),otimizado)

blog-snapshot:
	@$(PY) -m orchestrator.blog snapshot --experiment $(or $(EXP),principal)

clean-check:
	@find . -path ./mindcraft -prune -o -path ./.venv -prune -o -name '*.pyc' -print -delete

agents-audit:
	@$(PY) scripts/manage_project_agents.py --mode audit

agents-archive:
	@$(PY) scripts/manage_project_agents.py --mode archive

agents-clean:
	@$(PY) scripts/manage_project_agents.py --mode delete
