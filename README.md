# Harness experimental — LLMs como agentes no Minecraft

Reprodução e extensão do protocolo experimental do TCC2
(`tcc/TCC2__Oswaldo_Beltrani_Neto_8.pdf`): três tarefas de crafting, 30 seeds
controladas e um painel de LLMs atuando como núcleo cognitivo de agentes
autônomos.

O plano completo, decisões e status vivem em [`PLANO-IMPLEMENTACAO.md`](PLANO-IMPLEMENTACAO.md).

## Como funciona

```
servidor Minecraft 1.21.6 (headless, RCON)      ← mundo congelado por seed
        ↕ localhost
MindCraft (Node 20) + Mineflayer                ← motor do bot
        ↕ OpenRouter
LLM (GPT-6 Luna · Claude Haiku 5.5 · DeepSeek V4.1 Flash · Qwen4 35B-A3B)
        ↑
orquestrador Python (timeout, parsing, validação de inventário, CSV)
```

- **Sem interface gráfica**: servidor dedicado e RCON substituem a automação
  de GUI usada no TCC original.
- **Determinismo**: cada seed vira um `.tar.gz` congelado com SHA-256; toda run
  começa do mesmo estado.
- **Sucesso medido duas vezes**: marcador no log **e** inventário via
  `clear <bot> <item> 0` (conta sem remover).

## Quickstart

```bash
make setup        # venv 3.11, MindCraft pinado + Node 20, painel, seeds
make server       # server.jar 1.21.6 (SHA-1 verificado)
make doctor       # checa toolchain, chave, disco, jar e painel
make smoke        # 1 bot + 1 tarefa, ~2,5 min

make pilot        # 12 runs (4 modelos × 3 tarefas × seed 1), 600 s
make run-all      # grade principal (360 runs, 2 em paralelo)
make report       # CSV/XLSX + figuras + tabelas LaTeX
```

A chave fica em `OPENROUTER_API_KEY` (`.env`, shell ou
`~/.config/brazuka/openrouter.env`). Nenhum segredo é copiado para o repo.

## Estrutura

| Caminho | Papel |
|---|---|
| `orchestrator/config.py` | config congelada + overlay (`TCC2_CONFIG`) |
| `orchestrator/server.py` | ciclo de vida do servidor, RCON, gamerules |
| `orchestrator/runner.py` | uma run completa → `metrics.json` + `results.csv` |
| `orchestrator/matrix.py` | grade retomável e paralela |
| `orchestrator/metrics.py` | as 11 métricas do Quadro 5 (regex) |
| `orchestrator/reparse.py` | reprocessa logs antigos sem gastar API |
| `orchestrator/consolidate.py` | tabelas, figuras e LaTeX |
| `orchestrator/memory.py` | isolamento/backup da memória dos bots |
| `infra/worlds/` | seeds congeladas + gerador de mundos |
| `profiles/`, `tasks/` | perfis por modelo e tarefas JSON |
| `runs/<exp>/...` | saída bruta (ignorada pelo git) |
| `analysis/out/<exp>/` | consolidação (ignorada pelo git) |
| `blog/` | acervo editorial da TechFernandes (diário, rascunhos, figuras) |
| `FECHAMENTO-PARCIAL.md` | leitura de resultados intermediários |
| `MELHORIAS.md` | lista viva de melhorias do protocolo/harness |

## Tarefas

| id | item | perfil cognitivo |
|---|---|---|
| `iron_pickaxe` | `iron_pickaxe` | planejamento sequencial longo |
| `book` | `book` | exploração (cana + couro) |
| `flower_pot` | `flower_pot` | exploração + fornalha |

## Comandos úteis

```bash
python -m orchestrator.matrix --experiment principal --dry-run
python -m orchestrator.runner --model haiku --task book --seed-index 7
python -m orchestrator.reparse --experiment principal     # após mudar o parser
python -m orchestrator.consolidate --experiment principal
python -m orchestrator.memory status
```

## Limites conhecidos

- `git` guarda só código/config/patches: `runs/`, mundos e `node_modules` ficam
  fora (reproduzíveis pelos scripts).
- Custo de API é **medido** por run (`usage.jsonl` → `tokens_in`, `tokens_out`,
  `cost_usd` no CSV); teto em `infra/config/experiment.yaml`.
- O protocolo oficial usa `memory_mode: accumulate`; a memória é zerada
  **entre** experimentos, nunca dentro da grade.
