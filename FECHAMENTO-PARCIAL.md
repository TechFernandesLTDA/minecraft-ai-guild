# Fechamento parcial da F5

**Data:** 05/12/2026 · **Base:** 32 de 360 runs (9%), seeds 1–3, grade em execução.
**Uso:** leitura intermediária para decidir rumos. **Não** substitui o fechamento
com as 30 seeds — os intervalos de confiança abaixo mostram o quanto ainda é frágil.

---

## 1. Números

| Indicador | Valor |
|---|---|
| Runs | 32 / 360 |
| Sucessos | 16 (50,0%) · IC95% Wilson **[33,6%; 66,4%]** |
| Custo medido | US$ 0,57 (US$ 0,0177/run) |
| Custo por sucesso | US$ 0,0355 |
| Falhas de infraestrutura | 0 |
| Desfechos | 16 `task_finished` · 16 `timeout` |

### Por tarefa

| tarefa | sucessos | taxa | IC95% |
|---|---|---|---|
| `iron_pickaxe` | 8/12 | 66,7% | [39,1%; 86,2%] |
| `flower_pot` | 4/8 | 50,0% | [21,5%; 78,5%] |
| `book` | 4/12 | 33,3% | [13,8%; 60,9%] |

Qui-quadrado tarefa × sucesso: **p = 0,264** → com n=32, **não há diferença
estatisticamente detectável entre as tarefas**. A ordenação é sugestiva, não conclusiva.

### Por modelo

| modelo | sucessos | taxa | IC95% | US$/sucesso |
|---|---|---|---|---|
| deepseek | 5/8 | 62,5% | [30,6%; 86,3%] | **0,0097** |
| luna | 5/8 | 62,5% | [30,6%; 86,3%] | 0,0315 |
| qwen4 | 3/8 | 37,5% | [13,7%; 69,4%] | 0,0388 |
| haiku | 3/8 | 37,5% | [13,7%; 69,4%] | 0,0817 |

Fisher exato entre todos os pares: **p ≥ 0,619**. Nenhum ranking de modelo se
sustenta com n=8. O eixo de custo, sim, é robusto: `deepseek` entrega o mesmo
resultado por ~8× menos que `haiku`.

---

## 2. O único achado que já é estatisticamente sólido

**Runs que falham gastam mais comandos que as que acertam.**

| | comandos/run |
|---|---|
| sucesso | 35,0 |
| falha | 58,6 |
| diferença | **+23,6** · IC95% bootstrap **[+9,6; +39,7]** |

O intervalo não cruza zero. Em outras palavras: **atividade não é competência** —
o comportamento de falha tem assinatura de repetição/errância (reconsultar
inventário, repetir busca, voltar no mesmo caminho). Isso dialoga diretamente com
a conclusão do TCC de que o Qwen (mais ativo) não converteu atividade em sucesso.

### Correlatos descritivos (não testados ainda)

| tarefa | comandos | recursos | crafts | mortes/run |
|---|---|---|---|---|
| `iron_pickaxe` | 46,7 | 16,9 | 9,6 | 1,5 |
| `flower_pot` | 56,0 | 18,4 | 9,5 | **12,1** |
| `book` | 40,8 | **5,8** | **2,6** | 0,8 |

- O `flower_pot` concentra **12 mortes por execução** (afogamento na coleta de argila).
  Mesmo assim conclui 50% — morte não é o gargalo, é custo.
- O `book` tem o **menor volume de recursos e crafts**: falha antes de começar a
  cadeia, por não localizar cana/couro. Reforça "ancoragem no ambiente > comprimento
  da cadeia".

---

## 3. O que este fechamento NÃO permite afirmar

1. **Que ferro > livro** — p=0,264.
2. **Que deepseek/luna > qwen4/haiku** — p ≥ 0,62.
3. **Que a taxa final será ~50%** — o IC vai de 34% a 66%.
4. **Efeito de memória acumulada** — só comparável entre primeiras e últimas seeds.

## 4. Riscos residuais

| Risco | Mitigação atual |
|---|---|
| Falso positivo de sucesso | evidência dupla + `inventory_raw` gravado |
| Falso negativo (log perdido) | `reparse` reprocessa sem custo de API |
| Contaminação entre experimentos | `--fresh-memory` com backup |
| Ordem de execução (aprendizado) | ordem fixa registrada; ablação planejada |
| ~1 seed a cada 30 min por slot | retomada por `metrics.json` |

## 5. Próximos passos

1. Fechar as 30 seeds (ETA ~15 h).
2. `reparse` → `stats` → `consolidate` (garante classificação uniforme).
3. Congelar números finais e só então atualizar as afirmações deste documento.
4. Registrar as melhorias da lista em [`MELHORIAS.md`](MELHORIAS.md) antes de qualquer
   nova coleta, para não misturar protocolo.
