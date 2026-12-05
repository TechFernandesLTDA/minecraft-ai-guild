"""Orquestração dos experimentos do TCC2 (Minecraft + MindCraft).

Módulos:
    config   — carrega `infra/config/experiment.yaml` e o `.env`
    models   — valida os slugs do painel contra o catálogo do OpenRouter
    matrix   — gera/executa a grade de execuções (a partir da F3)
    server   — sobe/derruba o servidor dedicado e fala RCON (F1)
    metrics  — parsing de log e validação de sucesso (F3)
"""
