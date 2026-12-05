# Convenções do projeto

## Material de blog (obrigatório)

Todo avanço deste repositório é matéria-prima para o blog da TechFernandes.
A cada marco — fim de experimento, descoberta, bug corrigido, número novo:

1. rodar `make blog-snapshot` (acrescenta entrada datada em `blog/diario.md`);
2. se o número muda uma afirmação já escrita, atualizar o post correspondente
   em `blog/` **e** citar a data do dado;
3. figura nova: copiar de `analysis/out/<exp>/figs/` para `blog/assets/` com nome
   descritivo (`sucesso-por-modelo-n32.svg`);
4. pauta nova: registrar em `blog/README.md` (tabela de índice) antes de escrever.

Regras editoriais completas em `blog/README.md`. Resumo: número sempre com lastro
no CSV, status do dado explícito (`parcial`/`fechado`/`ilustrativo`), custo e
tempo sempre visíveis, e o erro faz parte da história.

## Protocolo experimental

- `infra/config/experiment.yaml` é congelado. Mudança que afeta o comportamento
  do agente exige **novo `experiment`** (ver `MELHORIAS.md`, coluna "muda protocolo?").
- Memória dos bots: `accumulate` dentro do experimento, zerada entre experimentos
  (`--fresh-memory`, que arquiva em `runs/<exp>/memory_backup_*`). Para pausar e
  retomar sem perder o acúmulo use `make memory-pause` / `make memory-resume` —
  **nunca** mova `mindcraft/bots/*` na mão: `execTemplate.js` e `lintTemplate.js`
  moram ali e o agente morre no boot sem eles.
- Sucesso exige evidência dupla: log de craft/`Task successful` **ou** duas
  leituras RCON consecutivas. Resposta crua vai para `metrics.json`.
- Versões: MindCraft pinado no `Makefile`, lock e patches em `infra/mindcraft/`,
  server.jar com hash conferido.

## Dados

- `runs/`, `analysis/out/`, mundos e `node_modules` ficam fora do git.
- `git` guarda código, config, patches, seeds (metadados) e este acervo.
- Nunca commitar `OPENROUTER_API_KEY`; a chave é lida do cofre do usuário.

## Estilo de código

- Python 3.11, sem dependências além de `requirements.txt`.
- Módulos em `orchestrator/` com docstring de propósito e, quando a decisão não
  for óbvia, a razão registrada no próprio código (o "porquê" dos patches e dos
  limiares vive junto do código).
- Commits em português, prefixados pela fase (`F0:`, `F4a:`, `fix:`, `docs:`).
