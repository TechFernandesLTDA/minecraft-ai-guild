# Acervo de blog — TechFernandes

Tudo que acontece neste repositório é matéria-prima para o site da TechFernandes.
Esta pasta guarda o material **enquanto ele é produzido**, para não depender de
memória depois.

## Regras editoriais

1. **Nada de número sem lastro.** Todo dado citado tem que apontar para
   `runs/<exp>/results.csv`, `FECHAMENTO-PARCIAL.md` ou `analysis/out/<exp>/`.
2. **Marcar o status do dado**: `parcial` (grade em andamento), `fechado`
   (30 seeds), `ilustrativo` (piloto/triagem). Nunca apresentar parcial como conclusão.
3. **Mostrar o erro como parte da história.** Os bugs de medição são o melhor
   conteúdo da série — foi neles que o resultado mudou de 9/12 para 4/12.
4. **Custo e tempo sempre explícitos.** "360 runs por US$ 6 e 20 h" é diferencial
   editorial: mostra o que é viável fora da academia.
5. **Sem promessa de AGI.** O tom é de engenharia: medir, comparar, duvidar.
6. Português do Brasil, primeira pessoa do plural, jargão só quando necessário
   (explicar na primeira ocorrência).

## Estrutura

```
blog/
├── README.md                       # este arquivo: regras + índice
├── diario.md                       # linha do tempo (append-only), gerada/atualizada a cada etapa
├── assets/                         # figuras e CSVs citados (versionados)
├── 01-do-tcc-ao-harness.md         # arquitetura e decisões
├── 02-tres-bugs-que-quase-viraram-conclusao.md
├── 03-o-que-32-runs-mostram.md
└── 04-roteiro-360-runs.md          # guia técnico/reprodutibilidade (pauta)
```

## Índice e status

| # | Título | Status | Depende de |
|---|---|---|---|
| 01 | Do TCC ao harness: um laboratório de agentes LLM em Minecraft | rascunho pronto | — |
| 02 | Três bugs que quase viraram conclusão | rascunho pronto | — |
| 03 | O que 32 execuções mostram (e o que não mostram) | rascunho atualizado (nota de 06/12 em mortes) | fechar a grade para publicar |
| 04 | Rodando 360 experimentos: roteiro e custos | pauta | fechar a grade |
| 05 | Modelos baratos de 2026: custo por acerto | pauta | fechar a grade |
| 06 | O que um ano mudou: 4,81% → 50%? | pauta | fechar a grade + discussão |
| 07 | Obedeci ao meu próprio prompt — e o resultado não melhorou | **rascunho pronto** | fechado (30 runs, 17 pares) |
| 08 | O coach que lia exemplos e os 12 afogamentos fantasmas | **rascunho pronto** | fechado (`coach` 30 runs + auditoria n=59) |
| 09 | Agentes de IA no Minecraft: do TCC (4,81%) à Guilda Cooperativa e ao Portal Open-Source (1 a 5 Agentes) | **publicado em techfernandes-site** | parcial (`principal` n=59) + fechados (`otimizado`, `coach`, `coop_26_3`, `portal`) |

## Como manter

- A cada marco (fim de triagem, de piloto, de 25%, de grade), rodar
  `make blog-snapshot` — ele acrescenta uma linha datada no `diario.md`.
- Quando um número mudar, atualizar o post **e** o diário, citando a data do dado.
- Figuras: copiar de `analysis/out/<exp>/figs/` para `blog/assets/` com nome
  descritivo (`sucesso-por-modelo-n32.svg`).
