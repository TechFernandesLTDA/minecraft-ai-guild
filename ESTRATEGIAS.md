# Comparativo de estratégias (2 modelos baratos)

Objetivo do ciclo: **≥50% de eficácia com 2 modelos baratos**, com o motor
resolvendo objetivos em qualquer seed — não só na média.

Modelos fixos: `luna` (gpt-6-luna) e `deepseek` (v4.1-flash). 3 tarefas
(`iron_pickaxe`, `book`, `flower_pot`), seeds 1–5, 600 s, validação dupla.

| braço | prompt | decisão extra | runs | sucesso | progresso | pareado vs baseline |
|---|---|---|---|---|---|---|
| **baseline** | simples (v1) | — | 30 pares | **56,7%** (17/30) | 0,622 | — |
| v2 | planeje primeiro | `max_messages` 10 | 30 | 46,7% | 0,592 | 7/17 · p=0,375 |
| v3 | aja primeiro + regras de água | — | 23 | 34,8% | 0,519 | 8/23 · p=0,180 |
| v4 | simples (v1) | — (3 slots) | 30 | 43,3% | 0,480 | 13/30 · p=0,219 |
| coach | simples (v1) | **intervenções em jogo** | em curso | — | — | vs v4 |

## Leitura

1. **Nenhuma variação de prompt superou o baseline.** v2, v3 e v4 ficaram abaixo
   (todas sem significância individual, mas consistentes na direção).
2. **O comportamento obedeceu ao prompt sem converter em resultado** — v2 reduziu
   `!inventory` em 80%, mas gastou +59 s/run; v3 suprimiu o planejamento
   (`getCraftingPlan` 2,8 → 0,2/run) e piorou tudo.
3. **A dispersão por seed é o problema real**: baseline vai de 33% a 67%; v4 de
   17% a 67%. Um motor que "funciona em qualquer seed" precisa reduzir o piso,
   não subir a média numa seed sortuda.
4. **`flower_pot` é o gargalo estrutural**: 3/10 no baseline, 1/10 na v2, 0/7 na
   v3, 2/10 na v4. A dificuldade não é achar argila (`Collected 0 clay` aparece
   porque a escavação submersa é abortada) — é colher sem morrer.
5. **Achado replicado em 4 amostras**: falha gasta mais comandos
   (35 vs 58; 35 vs 51; 31 vs 44; 30 vs 43 — todos com IC95% excluindo zero).

## Direção que sobrou: decisão situada

A camada implementada agora (`orchestrator/coach.py`) observa o log em tempo real
e intervém por RCON/socket do MindServer quando reconhece padrão de falha:

| política | gatilho | intervenção |
|---|---|---|
| `collect_zero` | `Collected 0 X` 2× | sair do ponto, mirar outro bloco |
| `search_fail` | busca falha 2× | andar 64 blocos e buscar de novo |
| `death` / `water` | morte (repetida) | retomar material conhecido; colher da margem |
| `pickup` | 2 abates seguidos | andar até o drop antes de caçar |
| `milestone_iron` | 3 lingotes sem picareta | craftar gravetos e a picareta agora |
| `milestone_pot` | 3 tijolos sem pote | craftar o pote agora |

É decisão baseada em estado do jogo, não texto de prompt — e, por construção,
funciona igual em qualquer seed.

## Critério de aceite do ciclo

- média ≥50% nos 2 modelos baratos;
- **≥80% das seeds com pelo menos uma solução**;
- dispersão entre seeds menor que a do baseline (12,8 p.p.).
