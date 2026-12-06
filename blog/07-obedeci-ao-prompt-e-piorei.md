# Obedeci ao meu próprio prompt — e o resultado não melhorou

*Status do dado: fechado (30 runs no braço otimizado, 17 pares comparáveis).*

Esse post é o oposto do "case de sucesso". Ele é sobre uma otimização que
funcionou exatamente como planejada no comportamento e **falhou no resultado**.
Achamos que valia publicar porque é o tipo de coisa que só aparece quando você
mede antes e depois.

## O diagnóstico que motivou a mudança

Nos dados do baseline, runs que **falham** gastam mais comandos que as que
acertam: 58,6 contra 35,0 por execução. A assinatura da falha era repetição —
consultar inventário, repetir a mesma busca, voltar pelo mesmo caminho.

Parecia óbvio: bastava instruir o agente a não fazer isso.

## O prompt v2

Cinco regras novas, escritas a partir das falhas observadas:

1. peça o plano de crafting primeiro e siga a ordem;
2. qualquer madeira serve; após duas buscas falhas, troque de material ou ande 64 blocos;
3. não repita `!inventory`/`!nearbyBlocks` mais de uma vez a cada cinco turnos;
4. colete em lote, não item a item;
5. cuidado com água; e lembre de fundir minério antes do craft final.

Também reduzi o histórico de 15 para 10 mensagens.

## O que mudou no comportamento

| comando | antes | depois | efeito |
|---|---|---|---|
| `!inventory` | 3,1/run | **0,6/run** | −80% |
| `!nearbyBlocks` | 0,4/run | **0,0** | eliminado |
| `!getCraftingPlan` | 2,8/run | **7,2/run** | +157% |
| `!moveAway` | 4,3/run | 1,1/run | menos errância |

As regras foram cumpridas. O agente parou de olhar o próprio inventário e passou
a planejar muito mais.

## O resultado

| | baseline | otimizado |
|---|---|---|
| sucesso (17 pares) | 10 (58,8%) | 7 (41,2%) |
| progresso médio (0–1) | 0,667 | 0,566 |
| comandos/run | 45,5 | 52,9 |
| tempo/execução | 468 s | **527 s** |

McNemar exato: **p = 0,375**. Progresso: −0,10 com IC95% [−0,26; +0,05].
Único intervalo que exclui zero é o tempo: **+59 s por execução**.

Ou seja: o plano extra ocupou turnos do teto de 600 s e não virou ação.

## A tarefa que piorou mais

O pote de flor caiu de 3/5 para 1/5. Justamente a tarefa em que a regra de água
foi escrita. Com n=5 não dá para acusar o prompt, mas dá para dizer que a regra
**não resolveu** o problema — o afogamento continuou acontecendo.

## O achado que sobreviveu

Em uma segunda amostra independente, de novo: **quem falha gasta mais comandos**
(51,2 contra 35,4; diferença +15,8, IC95% [+2,5; +31,0]).

Isso reforça a leitura de que o gargalo não é planejamento nem informação de
estado — é execução e ancoragem no ambiente. O agente sabe o que fazer; ele se
perde no como.

## O que eu levo disso

1. **Prompt é fácil de obedecer e difícil de converter em resultado.** Mudar
   frequência de comando não muda competência.
2. **Tempo é variável oculta.** Uma otimização que "só" troca leitura por plano
   consome o orçamento mais escasso do experimento.
3. **A próxima iteração é de execução**, não de texto: limitar planejamento
   repetido, agir com o plano já conhecido, e tratar água como obstáculo.

Quem quiser o detalhe: `AB-OTIMIZADO.md` no repositório, com a saída completa do
teste pareado.
