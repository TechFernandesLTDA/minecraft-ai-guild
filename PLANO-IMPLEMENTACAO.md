# Plano de implementação — infraestrutura experimental do TCC2

**Referência:** `TCC2__Oswaldo_Beltrani_Neto_8.pdf` — *Investigação das capacidades cognitivas de Large Language Models em mundos virtuais dinâmicos* (UTFPR Medianeira, 2026).
**Objetivo deste repositório:** reconstruir, de forma executável e reproduzível, o sistema experimental usado no TCC — agora rodando no Mac, sem automação de interface gráfica.

---

## 1. O que o TCC fez (resumo operacional)

| Item | O que foi feito |
|---|---|
| Ambiente | Minecraft Java, mundo aberto, 3 tarefas de *crafting* |
| Camada de integração | **MindCraft** (Node.js) como middleware LLM ↔ ambiente |
| Controle motor | **Mineflayer** (API JS de bot) |
| Núcleo cognitivo | 3 LLMs: `gpt-4o-mini`, `gemini-3.1-flash-lite`, `qwen3.5-plus` |
| Embeddings | `text-embedding-3-small` (OpenAI), `Gemini Embedding 1`, `text-embedding-v4` (Qwen) |
| Tarefas | `iron_pickaxe` (alta), `book` (média/exploração), `flower_pot` (média/híbrida) |
| Delineamento | 30 *seeds* de mundo, reutilizadas entre modelos; 3 tarefas × 30 execuções × 3 modelos = **270 runs** |
| Timeout | 600 s por execução |
| Orquestração | Camada própria em **Python** (PyAutoGUI, PyGetWindow, Pyperclip, subprocess, regex) controlando cliente do jogo + abertura de LAN |
| Coleta | `log_parser.py`: regex sobre log texto do MindCraft → 11 métricas (Quadro 5) → planilha consolidada |
| Validação de sucesso | Evidência no log **+** segunda checagem no inventário final do agente |
| Memória | Perfis isolados por modelo, com `memory.json` + *skill library* persistentes (acumulam entre runs) |
| Resultado | 13/270 sucessos (4,81%); Gemini 11,11%, Qwen 3,33%, GPT-4o-mini 0% |

Métricas do Quadro 5 (todas obrigatórias): `execution_time`, `goal_completion_time`, `total_resources`, `unique_resources`, `total_crafts`, `craft_attempts`, `total_commands`, `unique_commands`, `craft_errors`, `mining_errors`, `api_errors`.

Prompt do agente (Figura 8) tem duas partes: (a) instrução de comportamento — *"You are an autonomous agent… if progress stalls, move in a consistent direction for a fixed number of blocks…"*; (b) objetivo — *"…while continuing toward your objective: Craft a iron pickaxe."*

---

## 2. O que muda ao implementar aqui (decisões de arquitetura)

O TCC rodava no Windows, com cliente gráfico + "Open to LAN" + PyAutoGUI. **Isso não se replica bem no macOS** (`pygetwindow` não existe, cliques são frágeis e quebram com atualização). A adaptação muda a camada de orquestração, **não o protocolo científico**.

### D1 — Servidor dedicado *headless* em vez de cliente + LAN
- Java 21 já instalado; servidor Minecraft 1.21.6 sem interface (vanilla ou Paper).
- Bots conectam em `localhost:25565`, `online-mode=false`, `auth: offline` no MindCraft.
- Ganhos: determinismo, paralelismo, zero cliques, sobrevive a update do launcher.
- O `Minecraft.app` deixa de participar dos experimentos.

### D2 — Mundo pré-gerado e congelado por seed
- As 30 seeds são geradas **uma vez**, o mundo é criado (`level-seed`), fechado e guardado como *tarball* imutável em `infra/worlds/seeds/<seed>.tar.zst`.
- Cada execução extrai o mundo limpo → nenhum resíduo da run anterior, nenhuma mineração de mundo anterior contaminando o cenário.
- Fixar também: `time=6000`, `doDaylightCycle=false`, `doWeatherCycle=false`, `randomTickSpeed`, `difficulty`, `spawn-monsters` (configurável — o TCC tinha mortes por afogamento/ataques).

### D3 — RCON como fonte de verdade
- `enable-rcon=true` no `server.properties`, usado para: iniciar/parar, `/time set`, `/gamerule`, teleportar o bot para o spawn, limpar inventário e **ler o inventário final** (`data get entity <bot> Inventory`).
- Sucesso = item-alvo presente no inventário no fim **e/ou** evento de craft no log (as duas checagens, como no TCC).
- Bônus: detectar morte (`deathCount`), que o TCC só viu qualitativamente.

### D4 — Instrumentação estruturada + parser regex (os dois)
- **Patch no MindCraft** para emitir `events.jsonl` (um evento JSON por linha: `command`, `collected`, `crafted`, `error`, `llm_call`, `state`).
- Manter o `log_parser.py` com regex sobre o log texto — é o que o TCC mediu, e preserva comparabilidade.
- Divergência entre as duas fontes vira métrica de qualidade do parser.

### D5 — Perfis isolados, memória com política explícita
- `profiles/luna.json`, `profiles/haiku.json`, `profiles/deepseek.json`, `profiles/qwen4.json`: modelo, prompt, `host/port`, `auth: offline`, `allow_insecure_coding=false` (sem `embedding`, conforme D7).
- Memória/skill library separadas por perfil (`bots/<profile>/memory.json`).
- **Flag `memory_mode`**: `accumulate` (fiel ao TCC, ordem fixa de execução) ou `reset_per_run` (ablação). Protocolo principal usa `accumulate`, com a ordem registrada em `manifest.json`.

### D6 — Versões pinadas de ponta a ponta
`Minecraft 1.21.6` · `PaperMC build #X` · `MindCraft @ <commit>` (MIT; usar `develop` no commit do dia 1 e não atualizar) · `Node 20` (via nvm — a doc do MindCraft alerta sobre Node 24+; a máquina tem 22) · `Python 3.11` em venv · `package-lock.json` + `requirements.txt` travados.

### D7 — Provider único: OpenRouter para inferência, embeddings equalizados
- Os três modelos passam pelo **OpenRouter** (`openrouter/<vendor>/<model>`), com uma única `OPENROUTER_API_KEY`. Vantagens: um só contrato de API, *usage*/custo por chamada já vem na resposta, e trocar de modelo é só string.
- **Correção de confundidor:** o TCC usou um embedding diferente por modelo (`text-embedding-3-small`, `Gemini Embedding 1`, `text-embedding-v4`). Isso mistura "capacidade do modelo" com "qualidade do retrieval". Como o MindCraft **não suporta embeddings via OpenRouter** (só `openai`, `google`, `replicate`, `huggingface`, `novita`), há duas opções honestas:
  - **(a) mesmo embedding para todos** — exige uma chave `HUGGINGFACE_API_KEY` (ou OpenAI) só para embeddings; é a opção metodologicamente superior.
  - **(b) sem embedding nativo para ninguém** — o MindCraft cai no fallback determinístico por sobreposição de palavras, idêntico para os três modelos. Zero dependência extra, totalmente reprodutível.
- **Decisão padrão do plano: (b)**, com `embedding` omitido em todos os perfis; `(a)` fica como ablação documentada. Em qualquer um dos casos, **todos os modelos usam a mesma configuração de memória/retrieval**, e isso vira um desvio explicitado no texto da monografia.
- Validação na inicialização: `run_experiment.py` consulta `GET /api/v1/models` do OpenRouter e falha cedo se o *slug* do modelo não existir (evita run perdida por nome errado).

---

## 3. Arquitetura alvo

```
                    ┌───────────────────────────────┐
   keys/.env  ────► │ Perfis MindCraft (N modelos) │
                    │  model / embedding / prompt   │
                    └──────────────┬────────────────┘
                                   │ Node 20 + Mineflayer
                                   ▼
┌──────────────┐   localhost   ┌───────────────┐   RCON    ┌──────────────────┐
│ Java server  │◄─────────────►│  MindCraft    │◄─────────►│                  │
│ 1.21.6       │   25565       │  (bot)        │           │  Orquestrador    │
│ world(seed)  │               └───────────────┘           │  Python          │
└──────┬───────┘                                           │  · matriz N×90   │
       │                                                   │  · timeout 600s  │
       │  eventos.jsonl + log texto                        │  · resume/retry  │
       └──────────────────────────────────────────────────►│  · parser        │
                                                           │  · CSV/XLSX      │
                                                           └──────────────────┘
```

Estrutura de diretórios proposta:

```
Minecraft/
├── PLANO-IMPLEMENTACAO.md
├── tcc/                        # PDF original + tcc-texto.txt (extraído)
├── .env.example                # OPENAI_API_KEY, GEMINI_API_KEY, QWEN_API_KEY
├── .nvmrc                      # 20
├── Makefile                    # setup, worlds, pilot, run-all, report
├── infra/
│   ├── server/                 # server.jar pinado, server.properties.tmpl, eula.txt
│   ├── worlds/seeds.json       # 30 seeds + metadados (versão, data, hash)
│   ├── worlds/build_worlds.py  # cria e congela os mundos
│   └── rcon.py                 # cliente RCON mínimo
├── mindcraft/                  # clone pinado + patches/ + tasks custom
├── profiles/                   # 4 perfis do painel + template de prompt
├── tasks/                      # iron_pickaxe.json, book.json, flower_pot.json
├── orchestrator/
│   ├── matrix.py               # N×90 combinações, idempotente e retomável
│   ├── run_experiment.py       # CLI: --model --task --seed
│   ├── server_manager.py
│   ├── agent_runner.py
│   ├── metrics/log_parser.py
│   ├── metrics/validators.py   # inventário via RCON
│   └── consolidate.py          # CSV → XLSX + tabelas .tex
├── runs/<modelo>/<tarefa>/seed_NN/   # log, events.jsonl, metrics.json (gitignore)
└── analysis/                   # figuras, Tabela 27-like, estatística
    ├── figures/                # PNG/SVG para o TCC
    └── latex/                  # tabelas .tex (booktabs) e snippets
```

O fluxo de perfis com OpenRouter:

```
profiles/luna.json     → "model": "openrouter/openai/gpt-6-luna"
profiles/haiku.json    → "model": "openrouter/anthropic/claude-haiku-5.5"
profiles/deepseek.json → "model": "openrouter/deepseek/deepseek-v4.1-flash-1017"
profiles/qwen4.json    → "model": "openrouter/qwen/qwen4-35b-a3b"
                          (slugs conferidos em runtime contra /api/v1/models)
```

---

## 4. Fases de execução

Estimativas em dias de trabalho (não incluem tempo de máquina das 270–360 runs).

### F0 — Preparação do ambiente (0,5 dia)
- Liberar **≥ 50 GB** de disco (hoje: 23 GB livres de 926 GB — insuficiente para 30 mundos + runs + logs).
- `git init`, `.gitignore` (`runs/`, `infra/worlds/`, `keys.json`, `.env`, `node_modules`).
- Instalar `nvm` + Node 20; venv Python 3.11 com `pandas`, `openpyxl`, `matplotlib`, `python-dotenv`, `mcrcon`/`rcon`.
- Chaves: **só `OPENROUTER_API_KEY`** (já existe `~/.config/brazuka/openrouter.env`) + limites de crédito por modelo no painel; opcional `HUGGINGFACE_API_KEY` apenas se a ablação (a) de embeddings for rodada.
- Smoke test de provider: um `POST /chat/completions` por modelo, medindo latência e custo real, antes de qualquer run.
- **Aceite:** `node -v` = 20.x, `java -version` = 21, `python -c "import pandas"` ok, shortlist de 6 modelos respondendo via OpenRouter com latência e custo medidos, 1 bot executando `!getCraftingPlan`.

### F1 — Servidor determinístico e 30 mundos (1 dia)
- `infra/worlds/build_worlds.py`: para cada seed, subir servidor, esperar `Done (Xs)!`, desligar, empacotar o mundo.
- `server_manager.py`: extrai mundo da seed, sobe com `--nogui`, espera pronta, aplica gamerules, expõe RCON, derruba em < 5 s.
- Medir tempo de startup por run (meta: < 20 s com mundo pré-gerado).
- **Aceite:** `python infra/server_manager.py --seed 7` sobe e desce limpo 3× seguidas, mundo idêntico (hash do `.tar`).

### F2 — Integração MindCraft: perfis, tasks e prompt (1–2 dias)
- Clonar MindCraft no commit pinado; `npm ci`; `patch-package` já é usado pelo projeto.
- 4 perfis (um por modelo do painel) com `model: "openrouter/..."` (sem `embedding`, conforme D7), `host: 127.0.0.1`, `port: 25565`, `auth: offline`.
- 3 task JSON (`type: techtree`, `target`, `number_of_target: 1`, `initial_inventory: {}`, `timeout: 600`, `requires_ctable` conforme receita).
- Prompt v1: instrução de exploração da Figura 8 + objetivo por tarefa (versionar em `prompts/`).
- Patch de eventos: `src/utils/` → `events.jsonl` com `run_id`, `ts`, `type`, payload.
- **Aceite:** `node main.js --profiles ./profiles/luna.json --task_path tasks/iron_pickaxe.json --task_id iron_pickaxe` conecta, recebe prompt e executa comandos.

### F3 — Orquestrador e coleta (1–2 dias)
- `run_experiment.py`: prepara `runs/.../`, extrai mundo, sobe servidor, valida `list`, dispara MindCraft, acompanha `events.jsonl`/log, aplica timeout 600 s, mata o bot, desliga servidor, valida inventário via RCON, roda parser, grava `metrics.json`.
- `matrix.py`: gera as N×90 células, marca `done/failed`, permite `--resume`, `--only-model`, `--shard`.
- Incremento em `results.csv` a cada run; log do orquestrador em `runs/orchestrator.log`.
- **Aceite:** 3 runs seguidas do mesmo par modelo/tarefa/seed produzem métricas coerentes; `--resume` não repete run concluída.

### F4 — Piloto, triagem de modelos e calibração (1–2 dias)
- **F4a — triagem (18 runs):** 6 candidatos da shortlist × `iron_pickaxe` × 3 seeds. Corta quem não emite comando válido, quem zera progresso nas 3 seeds ou estoura custo/run. Define o painel oficial (3 ou 4 modelos) com registro dos cortados e do motivo.
- **F4b — piloto do pipeline (9 runs):** 1 tarefa por vez, 3 seeds, nos modelos aprovados. Comparar sucesso por log vs. sucesso por inventário; conferir as 11 métricas manualmente em 1 log.
- Calibrar: timeout (600 s mantido), temperatura, formato do prompt, `/time set day`, teleporte ao spawn.
- **Aceite:** ≥ 8/9 runs do piloto com `metrics.json` completo, nenhuma inconsistência log↔inventário sem explicação, painel final congelado em `experiment.yaml`.

### F5 — Execução completa (360 runs, ~6,5 dias de máquina)
- 2 mundos em paralelo (24 GB de RAM; o próprio MindCraft recomenda começar conservador: 1–2).
- Ordem: seed-major (seed 1 em todos os modelos, depois seed 2…), garantindo pareamento correto.
- Monitoramento: alerta de `api_errors` acima de limiar, taxa de runs falhas por infra (não por agente).
- **Aceite:** 100% das runs da grade com status `ok|timeout|error` registrado; nenhuma execução perdida.

### F6 — Análise e entrega (1–2 dias)
- `consolidate.py` gera: tabela por modelo × tarefa (média ± desvio), Tabela 27-like, taxa de sucesso, gráficos de barras/boxplot.
- Exportar `.xlsx`, `.csv` e **trechos `.tex` prontos** (`booktabs`, `tabularx`, `\begin{figure}` com `caption`/`label` já no padrão do TCC) em `analysis/latex/`.
- Figuras em SVG + PNG 300 dpi, com nomes estáveis (`fig_sucesso_por_modelo.svg`) para não quebrar `\includegraphics`.
- `analysis/README.md` com como reproduzir; `manifest.json` de cada run (git SHA, commit do MindCraft, versão do MC, models, seed).

### F7 — Rodadas complementares (opcionais, depois do painel principal)
Sempre reportadas em seção separada, com `experiment.yaml` próprio, para não contaminar a comparação entre si:
- **Braço "replicação literal":** os 3 modelos originais do TCC (`gpt-4o-mini`, `gemini-3.1-flash-lite`, `qwen/qwen3.5-plus-20260420`) sob o mesmo protocolo. Custo ≈ US$ 16 e 5 dias de máquina — responde "quanto o desempenho mudou em um ano".
- **Braço "piso de capacidade":** modelos que a triagem cortou, rodados com 10 seeds × 3 tarefas (30 runs cada) para documentar *por que* cortaram — ex.: `upstage/solar-mini-4-5` (0,01 / 0,04), `google/gemma-4-26b-a4b-it` (0,068 / 0,225), `minimax/minimax-m3.1-flash` (0,075 / 0,30). Custo total < US$ 2.
- **Ablação de timeout:** 900 s em subconjunto pareado (10 seeds × 3 tarefas × 3 modelos = 90).
- **Ablação de memória:** `reset_per_run` vs. `accumulate` nas mesmas 10 seeds.
- **Ablação de embedding:** D7 (a) com um embedding único para os três modelos.
- O consolidado mantém uma coluna `experimento` (`principal` / `replicacao-literal` / `ultra-barato` / `ablacao-*`), então nenhuma tabela mistura braços.

**Esforço total:** ~2 semanas de trabalho + tempo de máquina.

---

## 5. Protocolo experimental (congelado em código)

| Dimensão | Valor (protocolo fixo; painel de modelos atualizado) |
|---|---|
| Provider | OpenRouter (chave única), `openrouter/<vendor>/<model>` |
| Modelos (slugs verificados) | `openai/gpt-6-luna` · `anthropic/claude-haiku-5.5` · `deepseek/deepseek-v4.1-flash-1017` · `qwen/qwen4-35b-a3b` |
| Embeddings | omitido → fallback determinístico por sobreposição de palavras, igual para os 3 (D7b) |
| Tarefas | `iron_pickaxe`, `book`, `flower_pot` (alvo = 1 unidade) |
| Inventário inicial | vazio |
| Seeds | 30 fixas, iguais para todos os modelos, mundo congelado |
| Execuções | 30 por tarefa por modelo = 90/modelo → **360 (4 modelos)** |
| Timeout | 600 s |
| Paralelismo | 2 mundos simultâneos |
| Gamerules | `doDaylightCycle=false`, `doWeatherCycle=false`, `difficulty`/`spawn-monsters`/`keepInventory` fixados em `experiment.yaml` |
| Memória | `accumulate` (padrão), ordem de execução registrada |
| Parada | sucesso (item no inventário via RCON) ou timeout |

### 5.1 Painel de modelos: desacoplado do trio do TCC

**Primeiro, o dimensionamento do custo.** Em ~240k tokens de entrada e ~10k de saída por run, 90 runs custam entre **US$ 0,60 e US$ 8,70** dependendo do modelo. A diferença inteira do painel é de **poucos dólares**, enquanto a mesma grade custa **~5 dias de máquina**. Ou seja: escolher modelo pelo preço por token é otimizar a variável errada; o critério deve ser *sinal científico por hora de máquina*.

O que realmente importa para selecionar um modelo aqui:
1. **Piso de capacidade** — consegue emitir comando no formato esperado (`!craft(...)`, `!collectBlocks(...)`) e não trava em loop de texto? Modelo que não emite comando gera 0% de sucesso por motivo bobo e arruína a comparação.
2. **Coerência em 600 s** — sobrevive a 20–40 turnos sem colapsar em repetição.
3. **Estabilidade do slug** — nada de alias `~vendor/modelo-latest` (muda de versão no meio do estudo), nada de `:batch` (latência de lote) ou `:tee`/`-preview`/`-contributor`.

#### Shortlist barata (verificada em 05/12/2026)

| Modelo | Slug | In / out (1M) | Ctx | Papel no painel |
|---|---|---|---|---|
| GPT-6 Luna | `openai/gpt-6-luna` | 0,10 / 0,50 | 1,05M | *frontier-lite* de referência |
| Claude Haiku 5.5 | `anthropic/claude-haiku-5.5` | 0,10 / 0,50 | 1,00M | arquitetura/vendor diferente, bom seguimento de instrução |
| DeepSeek V4.1 Flash | `deepseek/deepseek-v4.1-flash-1017` | **0,02 / 0,20** | 1,05M | "barato de fronteira", 1/25 do Gemini por token |
| Qwen4 35B-A3B | `qwen/qwen4-35b-a3b` | 0,06 / 0,36 | 1,05M | MoE pequeno recém-lançado (04/12/2026) |
| Gemini 2.5 Flash Lite | `google/gemini-2.5-flash-lite` | 0,10 / 0,40 | 1,05M | o "Gemini barato": **6× mais barato na saída** que o 3.5 Flash Lite |
| MiniMax M3.1 Flash | `minimax/minimax-m3.1-flash` | 0,075 / 0,30 | 1,05M | vendor novo no painel |
| GLM 5.3 Flash | `z-ai/glm-5.3-flash` | 0,15 / 0,50 | 1,05M | *open-weights* forte em código |
| Gemma 4 26B-A4B | `google/gemma-4-26b-a4b-it` | 0,068 / 0,225 | 262k | *open-weights* barato, para ablação |
| Inkl. 2 Mini | `thinkingmachines/inkling-2-mini` | 0,06 / 0,24 | 1,05M | opção de cauda longa barata |
| Solar Mini 4.5 | `upstage/solar-mini-4-5` | **0,01 / 0,04** | 524k | piso de preço; só entra se passar na triagem |

**Descartados de propósito:** `~z-ai/glm-flash-latest` e `~deepseek/deepseek-flash-latest` (US$ 0,036/0,081 — os mais baratos do catálogo) são **aliases móveis**: o modelo pode trocar de build no meio da grade e você perde a reprodutibilidade. Se quiser usá-los, resolva o id concreto no início e congele no `manifest.json`.

#### Painel oficial (4 modelos, sem relação com o trio do TCC)

| # | Modelo | Por que está no painel |
|---|---|---|
| 1 | `openai/gpt-6-luna` | teto de capacidade barato; referência de "melhor caso" |
| 2 | `anthropic/claude-haiku-5.5` | segundo vendor grande, comportamento distinto; testa se a conclusão é específica da OpenAI |
| 3 | `deepseek/deepseek-v4.1-flash-1017` | barato de fronteira: responde "modelo muito mais barato mantém capacidade?" |
| 4 | `qwen/qwen4-35b-a3b` | modelo pequeno (35B MoE) e o mais novo do catálogo: testa o efeito de escala |

Isso dá **4 modelos × 3 tarefas × 30 seeds = 360 runs** (painel travado). Contingência se o tempo de máquina apertar: cortar o Qwen4 e ficar com 3 modelos (270 runs, ~US$ 5,80) — decisão que precisa ser tomada **antes** da primeira run da grade.

#### Custo estimado

| Painel | Runs | Custo de API | Tempo de máquina (2 em paralelo) |
|---|---|---|---|
| 3 modelos (mínimo) | 270 | **≈ US$ 5,80** | ~5 dias |
| 4 modelos (oficial) | 360 | **≈ US$ 7,45** | ~6,5 dias |
| 4 modelos + triagem (6 candidatos × 3 seeds) | 360 + 18 | ≈ US$ 8,00 | +8 h |
| Antigo (com Gemini 3.5 Flash Lite) | 270 | ≈ US$ 15 | ~5 dias |

Teto recomendado: **US$ 25** (retries, prompts longos, runs de 600 s). O valor real sai do campo `usage` de cada resposta e fica em `results.csv` (`cost_usd`) — custo por modelo/tarefa vira análise, não estimativa.

#### Triagem de modelos antes da grade completa (F4a)

Em vez de decidir no chute, 18 runs baratos decidem o painel:
- 6 candidatos da shortlist × 1 tarefa (`iron_pickaxe`, a que tem cadeia mais informativa) × 3 seeds;
- critérios de corte: emite comando válido em ≥ 80% dos turnos, não zera progresso (`total_crafts > 0`) em nenhuma das 3 seeds, custo/run dentro do teto;
- os 3–4 sobreviventes viram o painel oficial, e o resultado da triagem entra como apêndice metodológico (com os modelos cortados e o motivo).

**Ponto de atenção explícito:** o TCC não descreve com precisão se `keepInventory`/dificuldade/ataques de mobs estavam ativos. Isso muda a taxa de sucesso. O plano trata como **hiperparâmetro documentado**: `infra/config/experiment.yaml` com esses campos, congelado antes do piloto e replicado em todas as runs.

---

## 6. Métricas — origem de cada dado

| Métrica (Quadro 5) | Fonte primária | Fonte de verificação |
|---|---|---|
| `execution_time` | orquestrador (wall clock) | timestamps do `events.jsonl` |
| `goal_completion_time` | evento `crafted` do alvo | primeiro log de sucesso |
| `total_resources` | evento `collected` | regex `Collected X` |
| `unique_resources` | `events.jsonl` (set) | idem |
| `total_crafts` | evento `crafted` | regex `Successfully crafted` |
| `craft_attempts` | evento `craft_attempt` | regex `!getCraftingPlan` + `!craft` |
| `total_commands` | evento `command` | regex `commandName` |
| `unique_commands` | `events.jsonl` (set) | idem |
| `craft_errors` | evento `error.crafting` | regex de erro |
| `mining_errors` | evento `error.mining` | regex de erro |
| `api_errors` | `llm_call` com falha/retry | regex/HTTP status |
| **sucesso** | inventário final via RCON | marcador no log |
| *extras (novos)* | tokens in/out, custo USD, latência, mortes, distância explorada | — |

---

## 7. Riscos e mitigações

| Risco | Impacto | Mitigação |
|---|---|---|
| MindCraft muda e quebra | Alto | commit pinado + `package-lock` + patches versionados; nunca `git pull` no meio do protocolo |
| Node 22 incompatível | Médio | `nvm use 20` obrigatório (`.nvmrc` + checagem no `run_experiment.py`) |
| Disco insuficiente (23 GB) | Alto | liberar ≥ 50 GB; mundos comprimidos; apagar `runs/*/world` após extrair métricas |
| Determinismo do seed | Médio | jar + versão + mundo pré-gerado congelado; hash registrado |
| Memória acumulada enviesa ordem | Médio | ordem fixa e documentada; flag de ablação; análise com/sem |
| Rate limit / custo de API | Médio | retry com backoff, teto de tokens por run, registro de custo por execução |
| Timeout curto demais | Médio | manter 600 s (fidelidade) + rodada exploratória com 900 s em subconjunto |
| Instabilidade do bot (mortes, travamento) | Alto | detecção de morte via RCON, restart do bot, marcação `infra_error` separada de falha cognitiva |
| Sucesso por log ≠ sucesso real | Médio | dupla validação (log + inventário), já prevista |
| Escopo: TCC já tem resultados | — | este repo é reprodução/continuação; deixar claro no README o que é réplica e o que é extensão |
| Slug do modelo muda/desaparece no OpenRouter | Alto | validar `/api/v1/models` no início de cada run; congelar o `model_id` resolvido no `manifest.json`; abortar o lote em vez de trocar de modelo silenciosamente |
| Retrieval sem embedding degrada a memória | Médio | fallback é determinístico e igual para os 3; medir na ablação F7 (a) com um embedding único |

---

## 8. Critérios de aceite gerais

1. `make setup && make worlds && make pilot` funciona do zero em máquina limpa, com apenas as chaves preenchidas.
2. Uma run é reproduzível por comando único e gera `metrics.json` completo.
3. 270–360 runs executáveis com `--resume`, sem perda silenciosa.
4. `make report` gera CSV/XLSX + tabelas comparáveis às do TCC (Tabela 3, 27 etc.).
5. Toda run tem `manifest.json` (versões, seed, modelo, prompt hash, git SHA).
6. Nenhum segredo em log, CSV ou commit.

---

## 9. Decisões fechadas

| # | Decisão | Consequência no plano |
|---|---|---|
| 1 | **Réplica do protocolo + painel atualizado** | F1–F6 mantêm protocolo idêntico (3 tarefas × 30 seeds × 600 s), mas com os sucessores baratos de cada família; F7 roda ablações e, se desejado, o braço com os modelos originais (`replica` vs `atual` vs `melhorada` no consolidado) |
| 1b | **Modelos novos e baratos, sem fidelidade às marcas do TCC** | **painel oficial** = `gpt-6-luna`, `claude-haiku-5.5`, `deepseek-v4.1-flash-1017`, `qwen4-35b-a3b` (slugs validados em 05/12/2026); triagem F4a antes da grade |
| 2 | **OpenRouter para tudo** | D7: uma chave; embeddings omitidos em todos os perfis; falha cedo se o slug não existir |
| 3 | **2 mundos em paralelo** | `matrix.py --parallel 2`; ~5 dias de máquina; RAM monitorada por run |
| 4 | **Harness + análise + LaTeX** | F6 gera `.xlsx`, `.csv`, `figures/*.svg` e `analysis/latex/*.tex` |
| 5 | Minecraft **1.21.6** (recomendação do MindCraft) | mundos congelados nessa versão; mudar depois invalida F1 |

### Desvios em relação ao TCC (para declarar na monografia)

| Dimensão | TCC | Este plano | Por quê |
|---|---|---|---|
| Automação do ambiente | cliente gráfico + LAN + PyAutoGUI | servidor dedicado headless + RCON | reprodutibilidade e independência de GUI/SO |
| Painel de modelos | 3 LLMs de 3 fornecedores | 4 modelos escolhidos por capacidade/preço via triagem (OpenAI, Anthropic, DeepSeek, Qwen) | protocolo idêntico, painel mais barato e sem fidelidade às marcas originais |
| Provider | SDKs nativos de cada vendor | OpenRouter para todos os modelos | contrato único, custo medido por chamada |
| Embeddings | 1 modelo por LLM | ausente (fallback) igual para os 3 | elimina confundidor retrieval × capacidade cognitiva |
| Mundo | recriado por seed a cada run | mundo congelado em tarball por seed | determinismo real (sem resíduo entre runs) |
| Instrumentação | regex sobre log texto | `events.jsonl` + regex (duas fontes) | mede a confiabilidade do parser original |
| Sucesso | log + inventário | inventário via RCON como fonte primária | remove falso positivo de mensagem do agente |
| Paralelismo | sequencial | 2 mundos | tempo total viável |
| Métricas extras | — | tokens, custo, latência, mortes, distância | responde limitações apontadas em 4.1.9 |

### Único ponto ainda aberto
`keepInventory`, `difficulty` e `spawn-monsters` não são descritos no TCC. Serão fixados em `infra/config/experiment.yaml` **antes do piloto** e nunca alterados no meio do protocolo; a escolha fica registrada em `manifest.json` de cada run.

---

## 10. Referências internas

- Extração de texto do TCC: `tcc-texto.txt` (gerado a partir do PDF nesta pasta).
- MindCraft: <https://github.com/mindcraft-bots/mindcraft> (MIT, branch `develop`; usa `patch-package`).
- Mineflayer: <https://github.com/PrismarineJS/mineflayer> (suporte 1.8–1.21.11).
- Documentação de *tasks* e avaliação: `minecollab.md` do MindCraft (task JSON, `timeout`, `initial_inventory`, `target`).

---

## 11. Status da implementação

### F0 — concluída
- [x] `git init` + `.gitignore`; PDF e texto extraído em `tcc/`
- [x] venv Python 3.11 (`uv`) + `requirements.txt` (RCON via `rcon==2.4.9`)
- [x] MindCraft em `e1c1fc3`, Node 20, `package-lock.json` próprio em `infra/mindcraft/`
- [x] 30 seeds congeladas (`infra/worlds/seeds.json`, gerador determinístico)
- [x] Painel de 4 modelos validado + `infra/config/models.lock.json`
- [x] `.env` **sem cópia de segredo**: `orchestrator.config` lê do cofre do usuário
- [x] Disco: 23 GB → **67 GB livres** (Caches + Xcode DerivedData + Lixeira)
- [x] `make doctor` cobre toolchain, painel, seeds, jar, disco e chave

### F1 — concluída
- [x] `server.jar` 1.21.6 baixado do manifesto da Mojang com SHA-1 conferido
- [x] `orchestrator.server`: boot (5–10 s), RCON, gamerules, hora fixa, shutdown
- [x] `infra/worlds/build_worlds.py`: gera e congela um tar por seed + manifesto SHA-256
- [x] 30 mundos congelados em `infra/worlds/seeds/` + `seeds.manifest.json` (SHA-256 por seed)

### F2 — validada de ponta a ponta
- [x] Perfil → MindCraft → Mineflayer → servidor 1.21.6, com OpenRouter
- [x] Smoke reproduziu o fluxo da Figura 8: `!getCraftingPlan("iron_pickaxe", 1)`
      → `!searchForBlock("oak_log", 64)` → `!moveAway(32)` → coleta → craft de tábuas
- [x] `orchestrator.smoke` automatiza o teste e devolve código de saída

### F3 — concluída
- [x] `orchestrator.metrics`: parser das 11 métricas do Quadro 5 sobre log real
- [x] `orchestrator.runner`: run completa (mundo → servidor → bot → timeout →
      validação de inventário via RCON → métricas → `metrics.json` + `results.csv`)
- [x] log prefixado por tempo (`[+  83.85s]`), permitindo `goal_completion_time`
- [x] `orchestrator.matrix`: grade retomável, seed-major, N slots paralelos com
      faixas de porta próprias, `--dry-run` e `--overwrite`
- [x] primeira run real ponta a ponta (`deepseek/iron_pickaxe/seed_01`, 90 s de
      timeout de validação): goal correto, fallback de embedding ativo, CSV gravado
- [ ] `consolidate.py` (tabelas/figuras/LaTeX)

### F4a — triagem concluída (18 runs, 300 s, iron_pickaxe × 3 seeds)

| modelo | runs | recursos/run | comandos/run | sucessos | veredito |
|---|---|---|---|---|---|
| haiku | 3 | 21,3 | 29,3 | 2 | manter |
| deepseek | 3 | 11,3 | 29,7 | 1 | manter |
| minimax | 3 | 8,7 | 28,7 | 1 | manter (reserva F7) |
| qwen4 | 3 | 22,0 | 28,0 | 0 | manter |
| luna | 3 | 10,0 | 34,3 | 0 | manter |
| gemini25 | 3 | 8,3 | 58,7 | 0 | manter (reserva F7) |

- Nenhum candidato falhou no piso de capacidade → **painel oficial permanece o de 4**
  (`luna`, `haiku`, `deepseek`, `qwen4`). Trocar com base em 3 seeds seria *overfitting*.
- 4/18 sucessos (22%) a 300 s, contra 4,81% do TCC a 600 s — diferença compatível com
  uma geração de modelos; vira um dos achados da discussão.
- `gemini25` repetiu o padrão "muita atividade, pouca conversão" (58,7 comandos/run, 0 sucesso).
- Cadeia auditada nos sucessos: mesa → picareta de madeira → pedra → minério → fornalha →
  picareta de ferro. Sem falso positivo.

### Descoberta que mudou o harness
O MindCraft **desliga o MindServer inteiro** quando a tarefa termina
(`agent.checkTaskDone → killAll → serverProxy.shutdown`). Runs bem-sucedidas
apareciam como `bot_exited`. Correções: o parser reconhece `Task finished: Task successful`,
o inventário nunca é rebaixado após o kill do bot, e `orchestrator.reparse` reprocessa
logs antigos sem gastar API (foi assim que 2 runs viraram sucesso).

### F4b — piloto executado (12 runs, 600 s, seed 1, memória zerada)

| tarefa | sucessos / runs | leitura |
|---|---|---|
| `book` | 3/4 | exploração (cana + couro) é o caminho mais curto |
| `iron_pickaxe` | 1/4 | cadeia completa: madeira → pedra → ferro → fornalha |
| `flower_pot` | 0/4 | 1–3 mortes por run; qwen4 com afogamentos repetidos |

Por modelo (3 tarefas cada): qwen4 2/3 · haiku 1/3 · luna 1/3 · deepseek 0/3.
**Taxa oficial: 4/12 (33,3%)** — ainda muito acima dos 4,81% do TCC, com a mesma
assinatura de falha no `flower_pot` (argila submersa). A triagem, recontada com a
mesma regra, fica em **3/18 (16,7%)**.

Ressalva metodológica: o piloto tem 1 seed por célula. As diferenças por modelo
(2/3 vs 0/3) estão dentro do ruído e **não** devem ser lidas como ranking — só a
grade de 30 seeds permite isso.

### Dois erros de medição corrigidos (afetam a taxa de sucesso)

1. **`Task finished: Task timeout reached` contava como sucesso.** O MindCraft usa a
   mesma linha de log para desfecho bom e ruim. Só `Task successful` conta.
   Sem a correção, o piloto reportava 9/12; o número real era 5/12.
2. **Leitura isolada de inventário por RCON é ambígua.** Duas runs foram marcadas
   como sucesso por inventário sem `Successfully crafted <alvo>` no log — uma delas
   terminou enquanto aguardava a resposta da API. Agora o sucesso por inventário
   exige **duas leituras positivas consecutivas**, a resposta crua do RCON é gravada
   no `metrics.json` (`inventory_raw`), e as três células suspeitas foram reexecutadas.
   Duas não se reproduziram (o que **não** prova que eram falsas — LLM é estocástico —
   apenas que não tinham corroboração). A classificação final só aceita evidência dupla.

### Instrumentação de custo (testada)
Override em `src/models/openrouter.js` grava o `usage` de cada chamada em
`usage.jsonl` por run; o orquestrador soma tokens e converte em `cost_usd` usando o
preço do painel. Teste real: 1 chamada = 2.588 tokens de entrada / 60 de saída →
US$ 0,00027 por chamada, US$ 0,0018 numa run de 60 s.

### Estimativa de tempo corrigida
O plano falava em "~6,5 dias" para a F5. Com a medição do piloto (12 runs em 0,8 h
com 2 slots), a grade de **360 runs leva ~24–30 h** — 2 dias no pior caso, com
sucesso encerrando antes do timeout. Custo de API estimado segue na casa de
**US$ 8–15**.

### Próximo
- Fechar a reexecução das 3 células ambíguas (2 do piloto + 1 da triagem)
- F5 — grade principal (360 runs, 2 em paralelo), com `make run-all` e memória zerada
- Checkpoint em ~25% da grade: custo acumulado e taxa de erro de infraestrutura

### Decisões registradas na implementação
- `mcrcon==0.7.2` não existe no PyPI (última é 0.7.0) → `rcon==2.4.9`.
- **PaperMC**: API v2 descontinuada; servidor vanilla 1.21.6 (RCON e gamerules nativos).
- **Patches do MindCraft**: o de `minecraft-data` já foi corrigido a montante (checksum
  `u8` na 3.119) e foi removido; o de `mineflayer` continua necessário
  (`incorrect_for_wooden_tool`) e foi regenerado para `4.39.0`. Os 5 patches aplicam
  limpos a partir de `npm ci`.
- **Lock do MindCraft**: o repositório upstream não versiona `package-lock.json`;
  o lock foi gerado com Node 20 e passou a ser nosso artefato de pin.
- Perfis nomeados por modelo (`luna`, `haiku`, `deepseek`, `qwen4`).
- `narrate_behavior: false` e `chat_ingame: false` reduzem ruído de log sem alterar decisão.

### A/B do prompt v2 — concluído (30 runs)

- Braço otimizado: 14/30 (46,7%); pareado contra o baseline: 7/17 vs 10/17, **p = 0,375**.
- Progresso: 0,566 vs 0,667 (dif −0,101, IC95% [−0,263; +0,050]).
- Tempo: +59 s/run (IC95% [+0,3; +122,4]) — planejar mais consumiu o teto.
- Comportamento mudou como pedido (`!inventory` −80%, `!getCraftingPlan` +157%).
- Achado replicado: falha gasta mais comandos (51,2 vs 35,4; IC95% [+2,5; +31,0]).
- Relatório completo: `AB-OTIMIZADO.md`; narrativa: `blog/07-obedeci-ao-prompt-e-piorei.md`.
