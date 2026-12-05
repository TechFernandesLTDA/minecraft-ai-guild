# Três bugs que quase viraram conclusão

*Status do dado: fechado (os bugs e suas correções).*

Em pesquisa aplicada com agentes, a métrica final — taxa de sucesso — parece
simples: contou se o bot craftou o item, dividiu pelo total. Na prática, três
erros de medição passaram despercebidos e **mudaram o resultado em 80%**.

## Bug 1: a linha de log que significa duas coisas

O framework de agentes (MindCraft) encerra o "agente" quando a tarefa termina e
registra o desfecho assim:

```
Task finished: Task successful
Task finished: Task timeout reached
```

O parser procurava `Task finished` e marcava sucesso. Ou seja: **todo timeout
virava acerto**. No piloto de 12 execuções, o relatório dizia 9 sucessos; o
número real era 5.

A correção é boba, mas o aprendizado não é: quando um sistema usa a mesma
mensagem para desfecho positivo e negativo, a métrica depende de detalhe textual.
Só `Task successful` conta.

## Bug 2: uma leitura de inventário não é evidência

A validação de sucesso perguntava ao servidor, via RCON, se o item estava no
inventário. Duas execuções deram "sim" — mas o log não tinha nenhum craft do
item, e uma delas terminou **enquanto esperava resposta da API**.

Reexecutamos as três células suspeitas com validação mais rígida: duas não
reproduziram o sucesso. Isso **não prova** que o dado original era falso — LLM é
estocástico —, mas prova que ele não tinha corroboração. A regra passou a ser:

1. sucesso por log exige `Successfully crafted <alvo>` ou `Task successful`;
2. sucesso por inventário exige **duas leituras consecutivas** positivas;
3. a resposta crua do RCON é gravada no resultado, para auditoria.

## Bug 3: paralelismo corrompendo o CSV

Dois processos gravando o arquivo de resultados ao mesmo tempo: ambos checaram
"o arquivo existe?", ambos viram "não" e ambos escreveram o cabeçalho. O arquivo
ficou com uma linha de header no meio e o pandas passou a ler `success` como
texto — a análise simplesmente não rodava.

Junto disso, um bug de portas: o espaçamento entre slots paralelos era de 10
portas, mas a distância entre a porta do jogo (25565) e a do RCON (25575)
também é 10 — o segundo mundo subia em cima do RCON do primeiro.

## O que esses três erros ensinam

1. **Métrica é código e precisa de teste.** Rate de sucesso não é um `count(*)`:
   é uma cadeia de decisões (fonte, precedência, timeout, morte, reconexão).
2. **Evidência dupla é barata.** Cruzar log e estado do servidor custa segundos e
   salva o resultado inteiro.
3. **Separar coleta de classificação** foi o que permitiu corrigir tudo sem gastar
   um centavo de API: um comando reprocessa os logs e reclassifica as execuções.

Hoje o fluxo é: `run` grava log + `metrics.json` + linha no CSV → `reparse`
reclassifica quando o parser melhora → `stats` calcula intervalo de confiança.

Se a taxa de sucesso é o número principal de um estudo, ela é exatamente o lugar
onde o estudo tem mais chance de errar.
