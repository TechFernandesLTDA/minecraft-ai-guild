# Comparativo de estratégias (2 modelos baratos)

**Atualizado em:** 06/12/2026 · **Status dos braços:** `baseline`, `v2`, `v4` e
`coach` fechados (30 runs cada); `v3` encerrado com 23 runs.

Objetivo do ciclo: **≥50% de eficácia com 2 modelos baratos**, com o motor
resolvendo objetivos em qualquer seed — não só na média.

Modelos fixos: `luna` (`gpt-6-luna`) e `deepseek` (`deepseek-v4.1-flash-1017`).
3 tarefas (`iron_pickaxe`, `book`, `flower_pot`), seeds 1–5, 600 s, validação dupla.

| braço | prompt | decisão extra | runs | sucesso | progresso | seeds ≥1 | pareado vs baseline |
|---|---|---|---|---|---|---|---|
| **baseline** (`principal`) | simples (v1) | 2 slots | 30 | **56,7%** (17/30) | **0,595** | **5/5** | — |
| `otimizado` (v2) | planeje primeiro | `max_messages` 10 | 30 | 46,7% (14/30) | 0,592 | 5/5 | p = 0,375 (17 pares) |
| `otimizado2` (v3) | aja primeiro + água | — | 23 | 34,8% (8/23) | 0,519 | 3/4 | p = 0,180 (23 pares) |
| `v4` | simples (v1) | 3 slots paralelos | 30 | 43,3% (13/30) | 0,480 | 5/5 | p = 0,219 (30 pares) |
| `coach` (v1) | simples (v1) | intervenções via socket | 30 | **20,0%** (6/30) | **0,346** | 3/5 | **p = 0,0074** (vs v4: p = 0,119) |

### Sucesso por tarefa nos braços de 30 runs

| braço | `iron_pickaxe` | `book` | `flower_pot` | custo total |
|---|---|---|---|---|
| **baseline** (`luna`+`deepseek` s1–5) | **9/10** | 5/10 | **3/10** | US$ 0,34 |
| `otimizado` (v2) | 7/10 | **6/10** | 1/10 | US$ 0,41 |
| `v4` (3 slots) | 7/10 | 4/10 | 2/10 | US$ 0,31 |
| `coach` (v1) | 3/10 | 1/10 | 2/10 | US$ 0,34 |

---

## Leitura consolidada

1. **O baseline já cumpre 2 dos 3 critérios no recorte de 5 seeds** (56,7% de
   média e 5/5 seeds com solução), mas falha de forma sistemática em `flower_pot`
   nas seeds 4 e 5 (0/4).
2. **Nenhuma variação de prompt superou o baseline** (`v2` 46,7%, `v3` 34,8%), e
   subir o paralelismo para 3 slots (`v4`, 43,3%) aumentou latência/timeout de
   pathfinding sem ganho estatístico.
3. **Por que o `coach` v1 derrubou a taxa para 20,0% (p = 0,0074 vs baseline)**:
   a auditoria dos logs (`runs/coach/`) revelou **três causas mecânicas** (duas de
   código e uma de infraestrutura de API):
   - *Corte de saldo na `seed_05` (HTTP 402)*: às 03:25 AM, o saldo de US$ 170 do
     OpenRouter esgotou — agravado porque `openrouter.js` omitia `max_tokens` e
     reservava 65k–131k tokens de saída por chamada. **Todas as 6 células da
     `seed_05` falharam por HTTP 402** (3 delas com 0 comandos; em
     `luna/iron_pickaxe/seed_05`, o corte ocorreu aos 323 s logo após o coach
     destravar os 3 lingotes e os gravetos!). Nas seeds 1–4 (24 runs sem erro 402),
     o `coach` marcou **6/24 (25,0%)** contra **13/24 (54,2%)** do baseline.
   - *Falso positivo em few-shot*: a cada chamada, o MindCraft imprime exemplos
     recuperados (`Example: Code output: Could not find any oak_log in 20 blocks.`).
     O `coach.py` lia essas linhas como evento real e mandava o bot caminhar 64
     blocos mesmo depois de já ter coletado madeira (`luna` caiu de 8/15 para 1/15).
   - *Interrupção destrutiva*: mensagens enviadas como usuário externo (`supervisor`)
     acionam `stopping self-prompt loop` em `agent.js` e descartam respostas da LLM
     em voo (`discarding old response`, jogando fora `!craftRecipe("stick", 1)`).
   *(Corrigidos em `orchestrator/coach.py`, `openrouter.js`, `runner.py`,
   `matrix.py` e `doctor.py`: filtro de conversa, espera por `Received.`,
   `max_tokens` explícito e disjuntor automático em HTTP 402 sem sujar o CSV.)*
4. **A verdadeira causa estrutural do `flower_pot` não é cognitiva — está em
   `skills.js:collectBlock`**:
   - Após limpar a inflação de 6× em `deaths` (que lia `drowned` nos resumos de
     `memory.json`), `flower_pot` tem **1,11 morte/run** e **4,00 erros de
     mineração/run** (`Timeout: Took to long to decide path to goal!`).
   - Em `mindcraft/src/agent/library/skills.js` (linhas 447–469),
     `movements.dontCreateFlow = true` e `unsafeBlocks = ['obsidian']` **excluem
     toda argila adjacente à água** (`safeToBreak === false`), forçando o bot a
     buscar apenas blocos soterrados sob areia/cascalho no fundo do rio — onde o
     `mineflayer-collectblock` estoura timeout ou aciona `self_preservation`.

## Próximo braço: `motor` (correção cirúrgica opt-in, sem alterar o protocolo `principal`)

Em vez de mais texto de prompt ou mensagens externas que interrompem o loop:
- **Gating estrito por variável de ambiente** (`MINDCRAFT_MOTOR_FIX=1`, desligado
  por padrão para manter a grade `principal` 100% congelada e fiel ao protocolo);
- Em `collectBlock`: incluir `'clay'` em `unsafeBlocks`, priorizar o bloco de
  argila **mais raso** (`max y`) e coletá-lo manualmente (`goToPosition` a 3
  blocos + `bot.dig` + `pickupNearbyItems` + subida imediata), sem depender do
  planejador subaquático do `mineflayer-collectblock`.

## Critério de aceite do ciclo

- média ≥50% nos 2 modelos baratos (`luna` + `deepseek`, seeds 1–5);
- **≥80% das seeds com pelo menos uma solução** (≥4/5; meta 5/5);
- dispersão entre seeds menor que a do baseline (17,0 p.p. no par `luna`+`deepseek`)
  e `flower_pot` saindo do piso de 20–30%.
