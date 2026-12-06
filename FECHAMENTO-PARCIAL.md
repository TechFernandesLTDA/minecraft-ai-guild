# Fechamento parcial da F5

**Data:** 06/12/2026 · **Base:** 59 de 360 runs (16,4%), seeds 1–5 (falta apenas
`qwen4/flower_pot/seed_05` para fechar 60 runs), grade pausada com memória preservada.
**Uso:** leitura intermediária verificada em `runs/principal/results.csv`. **Não**
substitui o fechamento com as 30 seeds.

---

## 1. Números

| Indicador | Valor |
|---|---|
| Runs | 59 / 360 |
| Sucessos | 28 (47,5%) · IC95% Wilson **[35,3%; 60,0%]** |
| Custo medido | US$ 0,97 (US$ 0,0164/run) |
| Custo por sucesso | US$ 0,0346 |
| Falhas de infraestrutura | 0 |
| Seeds com ≥1 sucesso | 5 / 5 (dispersão 12,8 p.p.) |

### Por tarefa

| tarefa | sucessos | taxa | IC95% | progresso médio |
|---|---|---|---|---|
| `iron_pickaxe` | 13/20 | 65,0% | [43,3%; 81,9%] | 0,74 |
| `book` | 11/20 | 55,0% | [34,2%; 74,2%] | 0,63 |
| `flower_pot` | 4/19 | **21,1%** | [8,5%; 43,3%] | **0,30** |

Qui-quadrado tarefa × sucesso: **$\chi^2 = 8{,}24$, gl = 2, p = 0,016**.
Diferente do corte em n=32 (p = 0,264), com n=59 **a diferença entre tarefas já é
estatisticamente significativa**: `flower_pot` descolou para baixo (4/19) porque
nas seeds 4 e 5 os quatro modelos falharam ao coletar argila submersa.

### Por modelo

| modelo | sucessos | taxa | IC95% | comandos/run | US$/sucesso |
|---|---|---|---|---|---|
| deepseek | 9/15 | 60,0% | [35,7%; 80,2%] | 35,1 | **0,0084** |
| luna | 8/15 | 53,3% | [30,1%; 75,2%] | 45,5 | 0,0334 |
| haiku | 6/15 | 40,0% | [19,8%; 64,3%] | 49,3 | 0,0738 |
| qwen4 | 5/14 | 35,7% | [16,3%; 61,2%] | 42,6 | 0,0368 |

Fisher exato entre todos os pares: **p ≥ 0,272**. Com ~15 runs por modelo, o
ranking de eficácia continua indistinguível de ruído amostral. O diferencial de
custo permanece robusto: `deepseek` entrega cada acerto por **8,8× menos** que
`haiku` e **4,0× menos** que `luna`.

---

## 2. Anatomia das falhas (após correção do parser em 06/12/2026)

Na leitura de n=32 (05/12/2026), o parser contava `drowned` também nos resumos de
`memory.json` (`Memory updated to:` / `Loaded memory:`), inflando mortes em ~6× e
omitindo os erros reais de `craftRecipe`. Com o parser restrito a `^Agent died:`
e às mensagens reais do `skills.js`:

| tarefa | comandos | recursos | crafts | erros de craft | erros de mineração | mortes reais/run |
|---|---|---|---|---|---|---|
| `iron_pickaxe` | 51,1 | 18,7 | 10,7 | **9,45** | 1,35 | 0,15 |
| `book` | 39,2 | **6,9** | **3,2** | 1,20 | 0,00 | 0,20 |
| `flower_pot` | 38,9 | 7,3 | 4,6 | 2,84 | **4,00** | **1,11** |

Três assinaturas distintas emergem dos números limpos:

1. **`flower_pot` trava no motor de coleta, não só em afogamento**: são 1,11 morte
   real por run (7× `iron_pickaxe`), mas o indicador dominante é **4,00 erros de
   mineração por run** (`Failed to collect clay: Timeout: Took to long to decide
   path to goal!`). Em `skills.js:collectBlock`, `movements.dontCreateFlow = true`
   combinado com `unsafeBlocks = ['obsidian']` (sem `clay`) faz o bot rejeitar
   argila exposta na água e tentar escavar blocos soterrados no fundo do rio.
2. **`book` continua sendo gargalo puro de exploração**: quase zero erro de
   mineração (0,00) ou morte (0,20), porém só 6,9 recursos coletados — quando não
   encontra cana e vacas cedo, expira caminhando.
3. **`iron_pickaxe` concentra erros de receita (`9,45/run`)**, mas converte 65%:
   o modelo tenta craftar antes de ter tábuas/gravetos suficientes, lê a mensagem
   `You do not have the resources to craft...` e corrige no turno seguinte.

### Comandos em sucesso vs falha

- sucesso: **37,2** comandos/run · falha: **48,5** comandos/run
- diferença em n=59: **+11,2**, IC95% bootstrap **[−0,4; +24,0]** (porque falhas de
  timeout de pathfinding em `flower_pot` nas seeds 4–5 gastam 30 s por comando e
  reduzem o total de turnos).

---

## 3. O que este fechamento NÃO permite afirmar

1. **Ranking entre os 4 modelos** — Fisher p ≥ 0,272.
2. **Que `iron_pickaxe` > `book`** — 13/20 vs 11/20 estão amplamente sobrepostos.
3. **Efeito líquido da memória acumulada** — depende das seeds 6–30.

## 4. Próximos passos da F5

1. Restaurar memória pausada (`make memory-resume EXP=principal`) antes de retomar.
2. Fechar as 301 runs restantes (~18–20 h com 2 slots; armazenamento já blindado
   com `-DbundlerRepoDir`, ocupando <100 MB adicionais).
3. Rodar `reparse` → `consolidate` → `stats` → `blog-snapshot` no fechamento.
