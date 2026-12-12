# Diário de bordo

Registro append-only do que foi feito e medido. Cada entrada tem data, o que
mudou e a evidência (arquivo/commit). Serve de matéria-prima para os posts.

## 05/12/2026 — dia 1

**Contexto.** Repositório nasce de um TCC (UTFPR, 2026) que comparou três LLMs
como agentes autônomos no Minecraft, com 270 runs e 4,81% de sucesso. A meta
aqui é reproduzir o protocolo **e** modernizar o painel de modelos.

**Construção (F0–F3).**
- Servidor dedicado headless substitui a automação de GUI (PyAutoGUI) usada no
  TCC. Boot em 4–10 s; mundo extraído de um `.tar.gz` por seed.
- 30 seeds geradas com RNG determinístico e congeladas com SHA-256
  (`infra/worlds/seeds.manifest.json`).
- MindCraft clonado no commit `e1c1fc3`, Node 20, `package-lock.json` gerado por
  nós (o upstream não versiona) e 5 patches alinhados.
- Painel validado no catálogo do OpenRouter; custo estimado US$ 6–15 para 360 runs.

**Descobertas técnicas.**
- PaperMC descontinuou a API v2 → vanilla 1.21.6 com SHA-1 conferido.
- Patch do `mineflayer` quebrava silenciosamente no postinstall (patch 4.33 vs
  lock 4.39); regenerado. Patch do `minecraft-data` ficou obsoleto.
- Passo de porta entre slots paralelos era 10 e caía no RCON do slot vizinho → 100.

**Virada de chave na medição.** O MindCraft usa a mesma linha de log para
desfecho bom e ruim (`Task finished: Task successful` vs `... Task timeout
reached`). O piloto aparecia com 9/12 sucessos; o número real era 5/12. Além
disso, uma leitura isolada de RCON se mostrou ambígua — agora o sucesso exige
evidência dupla e guarda a resposta crua.

**Números (snapshot).** Triagem 3/18 (16,7%) · Piloto 4/12 (33,3%) · Grade
principal 32/360 com 16 sucessos (50,0%), IC95% [33,6%; 66,4%], custo US$ 0,57.

**Estatística.** Nenhuma diferença entre tarefas (p=0,264) ou modelos (Fisher
p≥0,62) é detectável ainda. O único efeito sólido: runs que falham usam mais
comandos (58,6 vs 35,0; IC95% da diferença [+9,6; +39,7]).

## 07/12/2026 — Co-op 26.3, System-1 Jev 1.14.0 & 16+ Mecanismos de Inteligência

**Contexto (dado fechado da sessão Co-op de 1h, `MINDCRAFT_ADAPTIVE_MOVE=1`, protocolo `principal` congelado em 59/360 runs).**
- Sessão cooperativa ao vivo em Minecraft Java Edition `26.3` nativo (`ViaProxy 3.4.14`) com o jogador humano `Renan_kakinho` e o agente `Antigravity`.
- Pesquisa paralela com 3 subagentes Carbon mapeou arquiteturas cognitivas (*Voyager*, *DEPS*, *GITM*, *JARVIS-1*, *Optimus-1*, *Project Sid / PIANO*), o ecossistema *Baritone / Mineflayer* e *Game AI* clássica (*Dave Mark IAUS*, *Jeff Orkin GOAP*), resultando em **16 mecanismos novos** + **4 correções descobertas em campo** (`b279a27`, `fbfcf64`, `e97dfcb`, `9e2ac4f`, `3b2a1d6`), todos cobertos por `19/19` testes automatizados (`make test`).

**Destaques técnicos e bugs reais capturados em campo.**
- **Preempção multi-passo (`b279a27`)**: `shouldAbortCurrentTurn` ignorava interrupções humanas quando `self_prompt=false`, fazendo a 2ª fala do parceiro abortar o Passo 1 de `!runPlan`; corrigido com acumulação de missões complementares via probabilidades `P(action)` × `P(redirect)` do **Jev 1.14.0**.
- **Pacote Carbon-16 (`fbfcf64`)**: Utility AI IAUS de 6 eixos com fator de compensação e histerese `+0.12`; portão GOAP `HARVEST_MIN_TIER`; verificador pós-ação *Voyager State-Delta*; diagnosticador causal *DEPS* na 1ª falha; anti-oscilação `A-B-A-B` (`_coarseSignature` 4×4×4); árvore tecnológica *Optimus-1 HDKG* + hotspots espaciais *AMEP*; memória bipartida resiliente de `1400` chars; logística multi-baú (`chests_by_pos`); purga inteligente de subprodutos; mapa radial de evitação de Creepers/arqueiros no A\* (*Baritone*); *ItemSaver* (`<= 8` usos); *Water-Bucket MLG* a 20 TPS + bloqueio de escudo; cone social de mira (`+35` no A\*) e guarda-costas vetorial do parceiro.
- **Física de fluidos e colisão de portas (`e97dfcb`, `9e2ac4f`, `3b2a1d6`)**: `useToolOnBlock` batia na borda `rimY=63` ao despejar água na piscina (resolvido mirando na face superior `offset(0.5, 0.98, 0.5)`); e `oak_door` tem `boundingBox === 'block'` no Mineflayer, o que disparava falso sufocamento ao atravessar batentes — restringido estritamente a blocos de gravidade (`sand`/`gravel`/`concrete_powder`) fora de `HomeSanctuary`.

**Métricas verificadas via RCON 3D e `decision_state.json` (07/12/2026 17:54).**
- **System-1 Jev 1.14.0**: `26/26` chamadas com sucesso (`0` erros, `0` fallbacks), latência EMA **251 ms**, custo acumulado **US\$ 0,0041** (`42.469` in / `5.857` out tokens).
- **Obras 3D autônomas no mundo Co-op**:
  - **1º e 2º Andar (`-6..-1, 64..71, 217..222`)**: `16/16` piso, `36/36` laje, `8/8` janelas de vidro, `2/2` camas no 2º andar;
  - **3º Andar — Mirante Panorâmico (`Y=72..75`)**: `19/19` guarda-corpo, `4` colunas, `19/19` pérgola aérea e `4/4` tochas acesas;
  - **Piscina Leste (`1..5, 63, 217..222`)**: bacia revestida em pedra e **`12/12` células de água cristalina** (após minerar `iron_ore` em `(15, 14, 198)`, fundir `3 iron_ingot` e craftar `bucket`);
  - **Cercado do Quintal (`-9..7, 213..224`)**: **100% concluído (`54/54` postes e portão duplo frontal `2/2`)**, com **`2/2` portas frontais** da casa instaladas.
- **Expansão Multi-Agente — Guilda Cooperativa de 5 Agentes (`3d5e7f6`, `abc1d4d`, 07/12/2026 19:45)**:
  - Criadas quatro novas personalidades completas com capacidades superiores complementares a `Antigravity` (Arquiteto-Coordenador): `Atlas` (Mestre Minerador, Ferreiro Metalurgista & Guardião), `Flora` (Agrônoma, Nutricionista & Exploradora), `Orion` (Patrulheiro-Sentinela, Cartógrafo Tático & Guarda-Costas com `!patrolAndLightPerimeter`) e `Iris` (Artesã-Mestre, Vidreira, Bibliotecária & Quartermaster do Conforto com `!craftGuildComfortAndBeds(5)`).
  - Coordenação paralela via `GuildBoard` lock-free (`guild_member_<Name>.json` + `guild_radio.jsonl`), fusão automática de baús/hotspots AMEP, anti-colisão social no A\*, guardião *anti-chatterbox deadlock* em `conversation.js` e skills coletivas (`!teamChat`, `!claimGuildTask`, `!shareWithAlly`, `!forgeTeamGear`, `!buildCommunityFarm`, `!buildGuildPlaza`, `!patrolAndLightPerimeter`, `!craftGuildComfortAndBeds`), validadas por `21/21` testes em `make test`.
  - **Fluxo multi-agente em portas e 5 cérebros autônomos P2P (`147b4d9`, 07/12/2026 20:55)**: eliminado o toggle cego de portas já abertas em `startDoorInterval`, habilitado `m.canOpenDoors = true` + sensor proativo vetorial das duas folhas de portas/portões duplos, tráfego em mão dupla (`x=-4` entrando / `x=-3` saindo) com *yield* cooperativo, etiqueta social dia/noite (portas abertas de dia, fechadas à noite apenas sem aliados a `<3,6m`), seletor anti-fila `selectSmartStation` (Praça Externa vs Interior) e `SelfPrompter` com *Heartbeat Cognitivo* + caixa de entrada P2P `_guildInbox` mantendo os 5 cérebros ativos e dialogando simultaneamente.

## como usar

```
make blog-snapshot     # acrescenta um snapshot datado abaixo
```

<!-- snapshots automáticos abaixo -->

### 12/12/2026 18:32 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 12/12/2026 09:41 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 10/12/2026 14:56 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 08/12/2026 00:58 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 07/12/2026 21:31 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 07/12/2026 19:33 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 07/12/2026 17:53 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 07/12/2026 00:32 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 06/12/2026 22:55 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 06/12/2026 21:46 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 06/12/2026 20:26 — snapshot `hydrogen`

- runs: **3** · sucessos: **3 (100.0%)** · IC95% [43.8%; 100.0%]
- custo: US$ 0.00 · por run US$ 0.0000 · por sucesso US$ 0.0000
- por tarefa: book 1/1 · flower_pot 1/1 · iron_pickaxe 1/1
- por modelo: hydrogen 3/3


### 06/12/2026 19:48 — snapshot `principal`

- runs: **59** · sucessos: **28 (47.5%)** · IC95% [35.3%; 60.0%]
- custo: US$ 0.97 · por run US$ 0.0164 · por sucesso US$ 0.0346
- por tarefa: iron_pickaxe 13/20 · book 11/20 · flower_pot 4/19
- por modelo: deepseek 9/15 · luna 8/15 · haiku 6/15 · qwen4 5/14
- comandos: sucesso 37.2 vs falha 48.5


### 06/12/2026 03:52 — snapshot `coach`

- runs: **30** · sucessos: **6 (20.0%)** · IC95% [9.5%; 37.3%]
- custo: US$ 0.34 · por run US$ 0.0115 · por sucesso US$ 0.0573
- por tarefa: iron_pickaxe 3/10 · flower_pot 2/10 · book 1/10
- por modelo: deepseek 5/15 · luna 1/15
- comandos: sucesso 35.8 vs falha 34.5


### 06/12/2026 02:12 — snapshot `v4`

- runs: **30** · sucessos: **13 (43.3%)** · IC95% [27.4%; 60.8%]
- custo: US$ 0.31 · por run US$ 0.0102 · por sucesso US$ 0.0235
- por tarefa: iron_pickaxe 7/10 · book 4/10 · flower_pot 2/10
- por modelo: luna 7/15 · deepseek 6/15
- comandos: sucesso 30.2 vs falha 42.6


### 06/12/2026 00:44 — snapshot `otimizado2`

- runs: **23** · sucessos: **8 (34.8%)** · IC95% [18.8%; 55.1%]
- custo: US$ 0.30 · por run US$ 0.0129 · por sucesso US$ 0.0370
- por tarefa: iron_pickaxe 5/8 · book 3/8 · flower_pot 0/7
- por modelo: luna 5/12 · deepseek 3/11
- comandos: sucesso 31.5 vs falha 44.2


### 05/12/2026 21:07 — snapshot `otimizado`

- runs: **30** · sucessos: **14 (46.7%)** · IC95% [30.2%; 63.9%]
- custo: US$ 0.41 · por run US$ 0.0137 · por sucesso US$ 0.0293
- por tarefa: iron_pickaxe 7/10 · book 6/10 · flower_pot 1/10
- por modelo: deepseek 7/15 · luna 7/15
- comandos: sucesso 35.4 vs falha 51.2


### 05/12/2026 18:56 — snapshot `principal`

- runs: **33** · sucessos: **16 (48.5%)** · IC95% [32.5%; 64.8%]
- custo: US$ 0.59 · por run US$ 0.0179 · por sucesso US$ 0.0368
- por tarefa: iron_pickaxe 8/12 · book 4/12 · flower_pot 4/9
- por modelo: deepseek 5/8 · luna 5/9 · haiku 3/8 · qwen4 3/8
- comandos: sucesso 35.0 vs falha 58.5

