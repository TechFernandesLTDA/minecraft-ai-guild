# O que 32 execuções mostram (e o que não mostram)

*Status do dado: **parcial** — 32 de 360 execuções, seeds 1–3 (atualizado em 06/12/2026 após correção do parser de mortes; para o retrato em n=59, ver `FECHAMENTO-PARCIAL.md`).*

Rodamos até agora 32 execuções controladas: 4 modelos de linguagem, 3 tarefas de
crafting e as mesmas seeds para todos. A tentação é olhar a tabela e eleger
vencedor. Este post é sobre por que **ainda não dá** — e sobre o único achado que
já sobrevive a um teste estatístico.

## O retrato

**Taxa de sucesso global: 50%** (16 de 32), com intervalo de confiança de 95% de
**33,6% a 66,4%**. Ou seja: o próximo lote pode tranquilamente estar em 40% ou
60%. Para referência, o estudo original, um ano antes, media 4,81%.

O custo medido (tokens de entrada e saída de cada chamada) ficou em **US$ 0,0177
por execução** — cerca de US$ 6,40 para as 360 execuções da grade completa.

## Por tarefa

| tarefa | sucesso | IC95% | comandos | recursos | mortes/run |
|---|---|---|---|---|---|
| picareta de ferro | 66,7% | [39%; 86%] | 46,7 | 16,8 | 0,3 |
| pote de flor | 50,0% | [22%; 79%] | 56,0 | 16,5 | **1,5** |
| livro | 33,3% | [14%; 61%] | 40,8 | **5,8** | 0,3 |

A piada se escreve sozinha: a tarefa de cadeia **mais longa** é a que mais
conclui, e o livro — que só precisa de cana e couro — é o pior. Teste
qui-quadrado: **p = 0,264**. Com 32 execuções, essa diferença toda pode ser
acaso. É exatamente o que o estudo original também encontrou e chamou de
"ancoragem no ambiente": o difícil não é a receita, é achar o recurso.

No pote de flor, a versão inicial deste texto (05/12/2026) reportava 12,1 mortes
por execução; em 06/12/2026 descobrimos que o regex contava também o resumo de
memória (`Memory updated to: ... drowned ...`) regravado a cada turno. O número
real é **1,5 morte por execução** (5× acima das outras tarefas), somado a falhas
de pathfinding debaixo d'água. Mesmo assim conclui metade das vezes nessa fatia
inicial: o bot morre, volta e termina.

## Por modelo

| modelo | sucesso | US$ por acerto |
|---|---|---|
| deepseek | 62,5% | **0,010** |
| gpt-6-luna | 62,5% | 0,032 |
| qwen4 (35B) | 37,5% | 0,039 |
| claude-haiku 5.5 | 37,5% | 0,082 |

Fisher exato entre todos os pares: **p ≥ 0,619**. Com 8 execuções por modelo,
qualquer ranking é ruído. O que **não** é ruído é a economia: o DeepSeek entrega
o mesmo resultado por **8× menos** que o Haiku, porque gasta cerca de metade dos
tokens de entrada por passo.

## O achado que já é sólido

**Execuções que falham gastam mais comandos do que as que acertam.**

- sucesso: **35,0** comandos por execução
- falha: **58,6**
- diferença: **+23,6**, IC95% bootstrap **[+9,6; +39,7]** (não cruza zero)

Isso é o oposto do instinto "quanto mais age, mais chance de acertar". A falha
tem assinatura de repetição: consultar inventário, repetir a mesma busca, voltar
pelo mesmo caminho. Atividade é métrica de ansiedade, não de competência — e é a
primeira coisa que eu olharia ao integrar um agente em produção.

## O que ainda não dá para dizer

- que ferro > livro (p = 0,264);
- que um modelo é melhor que outro (p ≥ 0,62);
- que a taxa final será 50% (o IC vai de 34% a 66%);
- que a memória acumulada ajudou — a análise por ordem de execução ainda não foi feita.

Quem quiser acompanhar: o repositório guarda CSV por execução, resposta crua de
inventário e os logs completos. Os números finais saem quando as 30 seeds
fecharem.
