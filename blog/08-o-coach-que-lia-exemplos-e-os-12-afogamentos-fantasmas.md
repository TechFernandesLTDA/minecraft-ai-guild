# O coach que lia exemplos e os 12 afogamentos fantasmas

*Status do dado: **fechado** no braço `coach` (30 runs, US$ 0,34, ~1,6 h) e
**parcial** na grade `principal` (59 de 360 runs, US$ 0,97, corte de 06/12/2026).*

Depois de três rodadas mexendo em texto de prompt sem bater o baseline (`56,7%`
nas mesmas 30 células contra `46,7%` na v2 e `34,8%` na v3), a hipótese parecia
limpa: se instrução estática não resolve execução, vamos colocar um **supervisor
em tempo real** (`orchestrator/coach.py`) lendo o log da partida e intervindo no
chat quando o agente empaca.

Rodamos as 30 execuções durante a madrugada (US$ 0,34 de API, 95 minutos de
máquina). Resultado: **6 acertos em 30 (20,0%)**, contra 17/30 (56,7%) do
baseline (McNemar exato **p = 0,0074**) e 13/30 (43,3%) da `v4`. O progresso
médio caiu de `0,595` para `0,346`, e o `gpt-6-luna` desabou de `8/15` para
**`1/15`**.

Abrimos os logs linha por linha. Encontramos **cinco problemas encadeados** — dois
no coach, um de reserva de créditos na API, um no parser de métricas e um na
física do próprio motor do bot.

## 1. O supervisor que gritava com o exemplo few-shot

Na `seed_02` de picareta de ferro, a Luna coletou 3 troncos aos 21 s, craftou
tábuas aos 27 s e coletou mais 1 carvalho aos 39 s. Aos 40 s, recebeu do nosso
supervisor:

```
You failed to find oak_log twice. Change approach: walk 64 blocks in one direction and search again there.
```

Ela nunca tinha falhado em achar madeira. O que aconteceu estava duas linhas
acima no `mindcraft.log`:

```
[+ 24.36s] Example: Code output: Could not find any oak_log in 20 blocks.
[+ 39.68s] Example: Code output: Could not find any oak_log in 20 blocks.
```

A cada chamada de LLM, o MindCraft imprime no stdout os exemplos recuperados para
*few-shot prompting*. O `coach.py` aplicava regex no log inteiro sem filtrar
linhas `Example:`. Resultado: a cada dois turnos (~50 s), o supervisor lia o
exemplo estático, achava que o bot estava perdido e ordenava `!moveAway(64)` —
arrancando o agente de perto da própria bancada.

## 2. O canal errado descarta pensamentos no meio

Pior: o supervisor falava como usuário externo (`supervisor`) pelo socket do
MindServer. Em `agent.js`, mensagens externas interrompem o `self_prompter`
(`stopping self-prompt loop`) e abortam a geração em andamento:

```
[+ 42.59s] Generated response: !craftRecipe("stick", 1)
[+ 42.59s] Luna received new message while generating, discarding old response.
```

A Luna já tinha emitido `!craftRecipe("stick", 1)`. A intervenção jogou a
resposta no lixo, trocou o comando por `!moveAway(64)` e ainda disparou uma
chamada extra de sumarização de memória ao reiniciar o loop (+78 s no tempo médio
por execução, IC95% [+25,9 s; +129,6 s]).

## 2b. A ironia da `seed_05`: quando o coach acertou, o cartão cortou

Na `seed_05` de picareta de ferro, o gatilho de marco funcionou: aos 316 s o
supervisor avisou que já havia três lingotes, e aos 318 s a Luna respondeu
`!craftRecipe("stick", 1)`. Cinco segundos depois, antes do craft final:

```
APIError: 402 This request requires more credits, or fewer max_tokens.
You requested up to 65536 tokens, but can only afford 65438.
```

Sem `max_tokens` explícito em `openrouter.js`, a API reservava toda a janela de
saída do modelo (65k a 131k tokens, US$ 0,03 por chamada) quando a mediana real
de 10.062 turnos do estudo é **138 tokens**. Às 03:25 AM o crédito acumulado de
US$ 170 esgotou, e **todas as 6 execuções da `seed_05`** rodaram até o timeout
como se fossem falhas cognitivas (nas seeds 1–4, sem erro 402, o placar do coach
foi 6/24 = 25,0%). Agora `openrouter.js` limita `max_tokens`, o `make doctor`
consulta `/api/v1/credits` e o `runner.py` aborta imediatamente em HTTP 402 sem
gravar falso negativo no CSV.

## 3. Os "12 afogamentos por execução" eram eco de memória

Ao auditar o `coach.py`, checamos se o mesmo vazamento afetava o parser oficial
(`orchestrator/metrics.py`). Afetava — não no sucesso (blindado por RCON +
`Successfully crafted`), mas nas **mortes** e nos **erros de craft**:

- quando o bot morre uma vez, o MindCraft grava `Agent died: Luna drowned`,
  envia mensagem de sistema com a mesma frase e passa a regravar `"Luna drowned"`
  no resumo de `memory.json` **a cada turno e em todas as runs seguintes**;
- um segundo detalhe em `reparse.py` atualizava o sub-dicionário `metrics`, mas
  reescrevia o CSV a partir das chaves antigas do topo do JSON.

Corrigidos os dois e reprocessadas as 59 runs da grade `principal` (custo zero de
API): **173 mortes aparentes viraram 29 mortes reais**. No `flower_pot`, a média
caiu de **12,1 para 1,11 morte por execução**.

| tarefa (`principal`, n=59) | sucesso | erros de craft | erros de mineração | mortes reais/run |
|---|---|---|---|---|
| `iron_pickaxe` | 13/20 (65,0%) | **9,45** | 1,35 | 0,15 |
| `book` | 11/20 (55,0%) | 1,20 | 0,00 | 0,20 |
| `flower_pot` | **4/19 (21,1%)** | 2,84 | **4,00** | **1,11** |

Com n=59, a diferença entre tarefas já cruzou significância estatística
($\chi^2 = 8{,}24$, **p = 0,016**). E a tabela limpa revelou por que erramos o
diagnóstico da argila.

## 4. A argila proibida no código do motor

Passamos duas iterações (`v3` e `coach`) tentando ensinar o LLM a "não morrer
afogado". Mas o gargalo dominante do `flower_pot` não era afogamento — eram
**4,00 erros de mineração por execução** (`Timeout: Took to long to decide path
to goal!`).

Em `skills.js:collectBlock` (linhas 447–469 do MindCraft):

```js
movements.dontCreateFlow = true;
const unsafeBlocks = ['obsidian'];
return movements.safeToBreak(block) || unsafeBlocks.includes(block.name);
```

Com `dontCreateFlow = true`, o Mineflayer considera **inseguro quebrar qualquer
bloco encostado em água**. Os autores abriram exceção para `obsidian` e
esqueceram `clay` — que no Minecraft vanilla nasce quase exclusivamente submersa.
O bot ignora toda argila rasa visível na margem e tenta escavar blocos soterrados
sob areia no fundo do rio, onde o planejador estoura timeout.

## O que mudou no repositório

1. **Filtro de conversa + testes golden (`tests/test_parser.py`)**: `metrics.py`,
   `progress.py` e `coach.py` ignoram `Example:`, respostas geradas e dumps de
   memória; `reparse.py` sincroniza todas as colunas do CSV.
2. **Armazenamento**: `-DbundlerRepoDir` compartilha os 61 MB de bibliotecas Java
   entre execuções — `runs/` encolheu de **13 GB para 189 MB** na hora.
3. **Próximo experimento (`motor`)**: correção opt-in em `skills.js` para liberar
   e coletar argila rasa, mantendo a grade `principal` congelada.
