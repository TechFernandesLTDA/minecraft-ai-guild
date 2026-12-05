# Do TCC ao harness: um laboratório de agentes LLM em Minecraft

*Status do dado: ilustrativo (arquitetura validada, resultados em andamento).*

Um trabalho de conclusão de curso comparou três LLMs como "cérebros" de bots no
Minecraft: 3 tarefas de crafting, 30 mundos controlados, 270 execuções e 4,81%
de sucesso. O resultado é interessante, mas o **método** tinha um ponto frágil
que qualquer engenheiro reconhece de longe: para rodar o experimento, o script
abria o jogo no Windows e clicava.

Este é o relato de como transformamos aquele protocolo em um laboratório
reprodutível — e do que mudou quando paramos de automatizar a interface e
passamos a automatizar o servidor.

## A decisão que mudou tudo: sem tela

A versão original precisava de um cliente gráfico rodando, um mundo aberto para
LAN e uma biblioteca de automação de GUI para clicar em menus. Isso custa caro:
quebra com update do jogo, não paraleliza, não sobrevive a logout e não tem como
ser reproduzido por outra pessoa.

A troca foi por um servidor dedicado **headless**:

```
servidor Minecraft (java -jar server.jar nogui, RCON habilitado)
        ↕ localhost
MindCraft + Mineflayer (bot com API de alto nível)
        ↕ API
LLM (via OpenRouter)
        ↑
orquestrador em Python (timeout, parsing, validação de inventário, CSV)
```

Ganhos concretos no primeiro dia:

| | TCC (GUI) | Harness (headless) |
|---|---|---|
| Subir ambiente | cliques + janelas + tempo indefinido | **4–10 s** |
| Paralelismo | 1 cliente | 2 mundos por vez |
| Determinismo | "mesma seed, mais ou menos" | mundo congelado em tar + SHA-256 |
| Rodar de madrugada | não | sim |

## Três decisões de projeto

**1. Mundo congelado por seed.** Em vez de confiar que a seed recria o mundo
idêntico, o mundo é gerado uma vez e empacotado em `.tar.gz`. Cada execução
extrai o tar e começa do mesmo estado — inclusive o mesmo spawn, o mesmo relevo
e o mesmo inventário vazio. O manifesto guarda SHA-256 de cada mundo.

**2. Sucesso medido fora do agente.** O bot não decide se venceu: o orquestrador
pergunta ao servidor (`clear <bot> <item> 0` conta itens sem remover) e cruza com
o log. Confiar só na mensagem do agente é confiar em quem está sendo avaliado.

**3. Um provider só.** Todos os modelos passam pelo OpenRouter, o que dá um
contrato de API único, custo medido por chamada e troca de modelo em uma linha.
O efeito colateral virou um experimento: sem embeddings nativos disponíveis, os
três modelos usam *word-overlap*, o que elimina um confundidor do desenho
original (cada modelo usava um embedding diferente).

## O painel de modelos

Os modelos do TCC (2026) já estavam desatualizados. Em vez de repetir o trio,
fizemos uma **triagem**: 6 candidatos baratos, 3 seeds cada, e critério de corte
definido antes de rodar (emite comando válido? coleta algum recurso?).

Sobraram quatro, com custo por token entre US$ 0,02 e US$ 0,10 por milhão na
entrada:

`openai/gpt-6-luna` · `anthropic/claude-haiku-5.5` ·
`deepseek/deepseek-v4.1-flash-1017` · `qwen/qwen4-35b-a3b`

## O que fica

O harness cabe em um comando:

```bash
make setup && make server && make doctor
make pilot        # 12 runs de validação
make run-all      # 360 runs, 2 em paralelo
make report       # CSV, XLSX, figuras e LaTeX
```

O custo medido de uma execução de 10 minutos: **US$ 0,018**. A grade completa
de 360 execuções fica em torno de **US$ 6**. O próximo post conta por que o
número de sucesso do experimento quase foi publicado errado.
