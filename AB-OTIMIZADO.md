# A/B do prompt v2 — resultado fechado

**Pergunta:** otimizar o prompt do agente e reduzir `max_messages` (15 → 10)
melhora taxa de sucesso e progresso?

**Resposta curta:** **não.** O comportamento mudou exatamente como projetado, mas
o desfecho não melhorou — e o tempo de execução subiu.

- Braço A (`principal`): prompt v1, `max_messages` 15 — baseline.
- Braço B (`otimizado`): prompt v2, `max_messages` 10.
- 30 runs no braço B: 2 modelos (`luna`, `deepseek`) × 3 tarefas × seeds 1–5, 600 s.
- Comparação **pareada** nas células comuns (17 pares), McNemar exato + bootstrap.

## 1. Sucesso

| | pares | sucesso |
|---|---|---|
| baseline | 17 | 10 (58,8%) |
| otimizado | 17 | 7 (41,2%) |

- só o otimizado acertou: **1**
- só o baseline acertou: **4**
- **McNemar exato: p = 0,375** → sem evidência de diferença. O sinal, se algo, é negativo.

No total do braço (30 runs): 14 sucessos (**46,7%**), IC95% Wilson [30,2%; 63,9%].

## 2. Progresso parcial (0–1)

| | média |
|---|---|
| baseline | 0,667 |
| otimizado | 0,566 |
| diferença | **−0,101** · IC95% [−0,263; +0,050] |

Também não melhora — e o intervalo é largo o bastante para não afirmar piora.

## 3. Custo e tempo

| métrica | baseline | otimizado | diferença (IC95%) |
|---|---|---|---|
| comandos/run | 45,5 | 52,9 | +7,4 [−6,4; +24,4] |
| tempo de execução (s) | 468 | 527 | **+59,0 [+0,3; +122,4]** |
| custo/run (US$) | 0,01 | 0,02 | +0,00 [+0,00; +0,01] |

O tempo de execução é o único intervalo que exclui zero: o braço otimizado
**demora mais** para o mesmo teto de 600 s, porque planeja mais (abaixo).

## 4. Por tarefa

| tarefa | baseline | otimizado | p (McNemar) |
|---|---|---|---|
| `iron_pickaxe` | 5/6 | 4/6 | 1,000 |
| `book` | 2/6 | 2/6 | 1,000 |
| `flower_pot` | 3/5 | 1/5 | 0,500 |

Dentro do braço otimizado, a diferença entre tarefas passou a ser significativa
(qui-quadrado **p = 0,016**): `iron_pickaxe` 7/10 (70%), `book` 6/10 (60%),
`flower_pot` **1/10 (10%)**. A regra de "segurança na água" não evitou o
afogamento — piorou em relação ao baseline (3/5 → 1/5), ainda que sem
significância com n=5.

## 5. O comportamento mudou como pedido — e não ajudou

Comandos por execução, dos logs:

| comando | baseline | otimizado | efeito |
|---|---|---|---|
| `!inventory` | 3,1 | 0,6 | **−80%** (regra 3 cumprida) |
| `!nearbyBlocks` | 0,4 | 0,0 | eliminado |
| `!getCraftingPlan` | 2,8 | 7,2 | **+157%** (regra 1 cumprida) |
| `!moveAway` | 4,3 | 1,1 | menos errância |
| `!collectBlocks` | 5,1 | 5,2 | igual |
| `!craftRecipe` | 11,9 | 12,4 | igual |

O prompt foi obedecido. O efeito líquido foi trocar leitura de estado por
planejamento — e o plano extra consumiu turnos do teto de 600 s sem virar ação.

## 6. O achado que se replicou

Na amostra do A/B, de novo:

- comandos em runs com **sucesso**: 35,4
- comandos em runs com **falha**: 51,2
- diferença **+15,8**, IC95% bootstrap **[+2,5; +31,0]** (não cruza zero)

É a segunda amostra independente em que "falhar gasta mais comando". Esse é o
resultado robusto do projeto, e ele sobreviveu a uma mudança de prompt.

## 7. Limitações

- Baseline tem 17 células pareadas (seeds 1–3); seeds 4–5 do baseline ainda serão
  preenchidas pela grade principal, permitindo repetir com 30 pares.
- n=30 no braço otimizado: IC de 30% a 64% — não dá para excluir ganho pequeno.
- Uma única rodada de prompt; variação estocástica entre amostras não é desprezível.

## 8. O que a próxima iteração deve atacar

O resultado desloca a hipótese: **o gargalo não é falta de plano nem de leitura
de estado, é execução/grounding**. Ações candidatas:

1. limitar `getCraftingPlan` a 2 chamadas por run (`blocked_actions` dinâmico);
2. substituir "planeje primeiro" por "aja primeiro quando o plano já é conhecido";
3. tarefa `flower_pot`: instrução específica de coleta rasa + `!collectBlocks` com
   raio pequeno, ou tratar água como obstáculo e não como fonte;
4. braço de 900 s para separar "falta tempo" de "falta capacidade".
