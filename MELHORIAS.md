# 33 melhorias na estratégia

Lista viva. Regra de ouro: **mudança que altera o protocolo só entra em um novo
`experiment`** — aplicar no meio da grade mistura tratamentos e invalida a
comparação com o TCC.

Legenda — **Muda protocolo?** `não` (só ferramenta/análise) · `sim` (precisa de
experimento novo) · `parcial` (dá para aplicar agora e documentar o efeito).

## A. Medição e validação (a parte mais frágil)

| # | Melhoria | Impacto | Muda protocolo? | Estado |
|---|---|---|---|---|
| 1 | Sucesso só com evidência dupla (log de craft **ou** `Task successful` **+** 2 leituras RCON) | alto | não | feito |
| 2 | Guardar resposta crua do RCON (`inventory_raw`) em cada run | alto | não | feito |
| 3 | Separar coleta de classificação (`reparse`), para corrigir sem gastar API | alto | não | feito |
| 4 | Excluir loot de baú: registrar abertura de container e não contar item de baú como produção | alto | sim | — |
| 5 | Métrica de **progresso parcial** (mesa → fornalha → picareta de pedra) em vez de binário | alto | não | **feito** (`orchestrator/progress.py`, coluna `progress`) |
| 6 | Medir morte por RCON (`scoreboard`/gamerule) em vez de regex de log | médio | não | — |
| 7 | Registrar distância percorrida e área explorada (amostragem de posição) | alto | não | — |
| 8 | Eventos em JSONL no MindCraft (patch) e não regex sobre texto | alto | parcial | — |
| 9 | Golden files de log real + testes unitários do parser | alto | não | **feito** (`tests/test_parser.py` + correção de `deaths`/`craft_errors`/`reparse.py`) |

## B. Protocolo experimental

| # | Melhoria | Impacto | Muda protocolo? | Estado |
|---|---|---|---|---|
| 10 | IC de Wilson + Fisher + bootstrap pré-registrados | alto | não | feito |
| 11 | Braço de 900 s para testar a hipótese do timeout (limitação citada no TCC) | alto | sim | — |
| 12 | Ablação memória `reset_per_run` vs `accumulate` | alto | sim | — |
| 13 | Ablação de embedding (word-overlap vs embedding único) | médio | sim | — |
| 14 | Ordem de execução randomizada (não seed-major) para eliminar viés de aprendizado/ordem | alto | sim | — |
| 15 | Análise pareada por seed (McNemar) em vez de comparar taxas agregadas | alto | não | — |
| 16 | Critério de parada pré-registrado (não olhar p-valor no meio) | alto | não | — |
| 17 | Tarefa controle trivial (ex.: craft de tábua) para calibrar piso do harness | médio | sim | — |
| 18 | Repetir a mesma seed 3× em uma célula para estimar variância do modelo | alto | sim | — |

## C. Ambiente e determinismo

| # | Melhoria | Impacto | Muda protocolo? | Estado |
|---|---|---|---|---|
| 19 | Mundo congelado por seed em tar + SHA-256 | alto | não | feito |
| 20 | Gamerules/hora fixas em arquivo versionado e hash no `manifest.json` | alto | não | feito |
| 21 | Verificar integridade do tar antes de cada run | médio | não | — |
| 22 | Registrar SHA-256 do server.jar (além do SHA-1 da Mojang) | baixo | não | — |
| 23 | Congelar também as decisões ambíguas do TCC (dificuldade, mobs, keepInventory) com justificativa | alto | não | feito |
| 24 | Snapshot opcional do mundo ao fim da run para auditoria | médio | não | — |

## D. Custo e eficiência

| # | Melhoria | Impacto | Muda protocolo? | Estado |
|---|---|---|---|---|
| 25 | `usage.jsonl` por run + `tokens_in/out` e `cost_usd` no CSV | alto | não | feito |
| 26 | Custo por **sucesso** por modelo e por tarefa | alto | não | feito |
| 27 | Abort automático do lote ao estourar orçamento (`budget.max_usd_total`) ou saldo OpenRouter (`HTTP 402`) | alto | não | **feito** (`runner.py`, `matrix.py`, `doctor.py`, `openrouter.js`) |
| 28 | Truncar histórico (`max_messages` 15→10) e medir efeito em custo e sucesso | médio | sim | **testado junto com o prompt v2** (efeito não separável neste desenho) |
| 29 | Aproveitar cache de prompt do provedor quando disponível | médio | não | — |

## E. Engenharia e operação

| # | Melhoria | Impacto | Muda protocolo? | Estado |
|---|---|---|---|---|
| 30 | Log sem buffer (`python -u`) e rotação por experimento | baixo | não | **feito** (execuções a partir de 05/12 19h) |
| 31 | Watchdog que reinicia run travada e mata processos órfãos | alto | não | — |
| 32 | Checar porta livre antes de abrir cada slot (evita colisão) | médio | não | — |
| 33 | Rodar como serviço (launchd/systemd) para sobreviver a logout | alto | não | — |

Extras já entregues fora da numeração: lock próprio do MindCraft + patches
alinhados, overrides versionados, `make doctor`, `make report`, reset de memória
com backup, consolidação em XLSX/figuras/LaTeX.

## Próximas 3 que eu faria (ordem)

1. **#5 progresso parcial** — transforma "50% de sucesso" em curva de progresso e
   mostra *onde* o agente para. É o que mais rende texto no blog e na monografia.
2. **#14 ordem randomizada + #15 análise pareada** — sem isso, o efeito de
   aprendizado acumulado fica confundido com diferença de modelo.
3. **#31 watchdog** — protege 15 h de máquina contra uma run travada.

## F. Otimização de comportamento (novo)

| # | Melhoria | Impacto | Muda protocolo? | Estado |
|---|---|---|---|---|
| 34 | A/B pareado entre experimentos (`orchestrator/compare.py`, McNemar + bootstrap) | alto | não | **feito** |
| 35 | Prompt v2: plano primeiro, anti-repetição de `!inventory`/`!nearbyBlocks`, coleta em lote, segurança na água, lembrete de fundição | alto | sim | **testado: sem ganho** (14/30; pareado 7/17 vs 10/17, p=0,375) — ver `AB-OTIMIZADO.md` |
| 36 | Limitar `!getCraftingPlan` a 2 chamadas/run e bloquear leitura redundante (`blocked_actions`) | **alto** | sim | — (próxima iteração) |
| 37 | Política de "trocar de bioma após 2 buscas falhas" medida por distância percorrida | alto | sim | — |
| 38 | Skill library por tarefa (reaproveitar plano entre seeds) | alto | sim | — |
| 39 | Coach em tempo real via socket (`orchestrator/coach.py`) | alto | sim | **testado (v1): 6/30 (20%)**, p=0,0074 vs baseline — regressão causada por falso positivo em `Example:` + interrupção do `self_prompter` (corrigidos em código) |
| 40 | Correção motora opt-in (`MINDCRAFT_MOTOR_FIX=1`): `clay` em `unsafeBlocks` + coleta rasa manual em `skills.js` | **alto** | sim | **validado** (`hydrogen` 3/3 = 100%, 21 cmds/run) |
| 41 | Cache compartilhado do Mojang bundler (`-DbundlerRepoDir`) + limpeza de jars por run (−61 MB/run, ~22 GB poupados em 360 runs) | alto | não | **feito** (`orchestrator/server.py`, `orchestrator/runner.py`) |
| 42 | Inteligência Motora Adaptativa (`MINDCRAFT_ADAPTIVE_MOVE=1`, `adaptive_nav.js` + `nav_memory.json`): seletor UCB1-bps de estratégias sem o bug de 40 ms do `getPathTo`, mapa espacial 3D de perigos (`exclusionAreasStep`), waypoints de 18 blocos, Bandit UCB1 anti-stuck sem `cleanKill`, `!pillarUp` e correções de `placeBlock`/`craftRecipe`/`giveToPlayer` | **muito alto** | sim | **feito e ativo no Co-op** (`tests/test_adaptive_nav.py`) |

### Resumo dos experimentos A/B (seeds 1–5, `luna` + `deepseek`)

- `principal` (recorte pareado, 30 runs): **17/30 (56,7%)**, progresso 0,595.
- `otimizado` (prompt v2, 30 runs): **14/30 (46,7%)**, progresso 0,592.
- `otimizado2` (prompt v3, 23 runs): **8/23 (34,8%)**, progresso 0,519.
- `v4` (prompt v1, 3 slots, 30 runs): **13/30 (43,3%)**, progresso 0,480.
- `coach` (intervenções v1, 30 runs): **6/30 (20,0%)**, progresso 0,346.
