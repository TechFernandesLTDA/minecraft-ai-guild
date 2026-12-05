# Rodando 360 experimentos com LLMs no Minecraft: roteiro e custos

*Status: pauta — publicar após o fechamento da grade.*

## Gancho

"Automatizar um experimento com agentes é 20% de IA e 80% de infraestrutura."
Este post é o manual prático: tudo que foi preciso para rodar 360 execuções
controladas em um Mac, com custo medido e resultado reproduzível.

## Estrutura prevista

### 1. O problema de medir agentes

- Por que "o bot falou que craftou" não é evidência.
- Evidência dupla: log + estado do servidor.
- A linha de log ambígua (`Task finished`) e o que isso custou.

### 2. O ambiente mínimo viável

- Servidor vanilla headless + RCON (`java -jar server.jar nogui`).
- `server.properties` que importam: `online-mode=false`, `enable-rcon`,
  `level-seed`, `view-distance`, gamerules fixas.
- Mundo congelado por seed em tar + SHA-256; boot em 4–10 s.
- Por que PaperMC ficou de fora (API v2 descontinuada).

### 3. O agente

- MindCraft + Mineflayer: o bot recebe objetivo em linguagem natural e emite
  comandos (`!craftRecipe`, `!collectBlocks`, `!searchForBlock`).
- Prompt com instrução de exploração (o clássico "saia andando numa direção
  quando travar").
- Perfis isolados por modelo, memória zerada entre experimentos.

### 4. O orquestrador

- Grade retomável: cada célula tem `metrics.json`; reexecutar não repete nada.
- 2 mundos em paralelo com faixas de porta separadas (o bug do passo 10).
- Timeout de 600 s, kill limpo do processo, RCON para validar sucesso.
- CSV incremental com lock (o bug do cabeçalho duplicado).

### 5. Custo real

| item | valor |
|---|---|
| Custo por execução (10 min) | US$ 0,0177 |
| Grade completa (360) | ~US$ 6,40 |
| Máquina | ~24 h em um Mac com 24 GB |
| Disco | ~2 GB (mundos + logs) |

### 6. O que eu faria diferente

- Log sem buffer desde o início (`python -u`).
- Watchdog para run travada.
- Progresso parcial como métrica (não só sucesso binário).
- Congelar as decisões ambíguas do protocolo original (dificuldade, mobs,
  keepInventory) antes de rodar, não depois.

### 7. Como reproduzir

```bash
git clone <repo> && cd Minecraft
make setup && make server && make doctor
make pilot      # 12 runs de validação
make run-all    # 360 runs
make report     # tabelas, figuras e LaTeX
```

## Ganchos de engajamento

- "Rodei 360 experimentos com LLMs por US$ 6."
- "O bug que inflou meu resultado em 80%."
- "A métrica que todo mundo cita e ninguém valida."

## Pendências antes de publicar

- [ ] Fechar as 30 seeds e atualizar todos os números
- [ ] Publicar o CSV consolidado (e decidir sobre abrir o repositório)
- [ ] Trocar placeholders de link pelo repositório real
- [ ] Revisar se algum trecho expõe chave/caminho pessoal
