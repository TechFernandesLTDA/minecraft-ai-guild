# Minecraft AI Guild — Versão 2.0 (Sociedade Autônoma Local & Apple Silicon MLX)

**Data de lançamento:** 12 de dezembro de 2026  
**Modelo Local Principal:** `ollama/gemma4:12b` (Ollama v0.40.21 — runner nativo `mlx`, 100% GPU Apple M5 Pro, `8,3 GB` de VRAM em 24 GB de memória unificada, **5 agentes simultâneos em `3,44 s`**, custo `US$ 0,00`, zero rate limit).

## Pesquisa de Modelos Locais (Últimas 4 Semanas — Nov/Dez 2026)

Avaliamos os lançamentos open-weight mais recentes compatíveis com Ollama em Apple Silicon (24 GB de memória unificada rodando simultaneamente servidor Minecraft + ViaProxy + 5 agentes Node.js):

| Modelo (Nov–Dez 2026) | Arquitetura / Parâmetros | Tamanho Q4 | Adequação ao MacBook Pro M5 Pro 24 GB (5 bots) |
| :--- | :--- | :---: | :--- |
| **Google Gemma 4 12B (`gemma4:12b`)** | Dense 12B, 128K ctx, canal de pensamento nativo | **7,7 GB** (8,3 GB c/ 5 KV caches MLX) | **ESCOLHIDO** — 100% GPU MLX, `38,7 tok/s`, **5 agentes paralelos em `3,44 s`**, sobram ~15 GB p/ Minecraft + macOS |
| **NVIDIA Nemotron 3.5 Bolt (`nemotron-3.5-bolt`)** | Pós-treinado GRPO sobre Gemma 4 E4B (8B total / 4B ativos) | 6,2 GB | Excelente alternativa ultraleve (adicionada ao `model_catalog.py`) |
| **Thinking Machines Inkling 2 Mini (`inkling-2-mini`)** | Looped MoE 26.2B / 5.4B ativos | 18–20 GB | Estoura o teto de 17,8 GiB Metal quando somado ao servidor Minecraft + 5 bots |
| **Alibaba Qwen4-35B-A3B (`qwen4`)** | MoE 35B / 3B ativos | ~22–35 GB | Recomendado para Macs com 48 GB+ de memória unificada |

---

## Catálogo das 30 Melhorias Complexas (V2-#01 a V2-#30)

### Pilar A — Inferência Local Apple Silicon MLX & Zero Custo (`ollama.js`, `model_catalog.py`)
1. **V2-#01**: Cliente HTTP loopback nativo em `ollama.js` imune a `HTTP_PROXY`, com `keep_alive="8h"`, `num_ctx=6144`, `num_predict=320`, timeout adaptativo e retry.
2. **V2-#02**: Canal dual Pensamento/Ação para Gemma 4 (`think: false` por padrão p/ baixa latência + captura estruturada de `Pensamento:` / `<think>` no `ThoughtStream`).
3. **V2-#03**: Auto-sanitizador de comandos de LLMs locais (`/collectBlocks(...)` -> `!collectBlocks(...)`, crases, aspas curvas).
4. **V2-#04**: Embedding local determinístico 64D (`computeDeterministicEmbedding`) dispensando `embeddinggemma` para boot 100% offline.
5. **V2-#05**: Telemetria contínua por agente em `./bots/ollama_metrics_<Name>.json` (`eval_tps`, latência média, taxa de comandos válidos, erros).
6. **V2-#06**: Catálogo `model_catalog.py` e todos os 5 perfis (`profiles/guild/*.json`) apontados para `ollama/gemma4:12b` com Ollama tunado (`OLLAMA_FLASH_ATTENTION=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`, `OLLAMA_NUM_PARALLEL=5`).

### Pilar B — Pensamentos, Vida, Vontades e Grafo Social (`agent_mind.js`)
7. **V2-#07 (`ThoughtStream`)**: Fluxo persistente de pensamentos internos classificados (`sobrevivencia`, `sociedade`, `organizacao`, `craft`, `estetica`, `social`) em `./bots/mind_thoughts_<Name>.jsonl`.
8. **V2-#08 (`LifeVitals`)**: Fisiologia circadiana (energia/fadiga, fome preditiva, estresse, 5 humores, dias vividos, noites dormidas, mortes reais).
9. **V2-#09 (`DesireEngine`)**: 6 vontades dinâmicas normalizadas `[0..1]` (`sobreviver`, `construir_sociedade`, `organizar_e_limpar`, `evoluir_craft`, `cooperar`, `estetica_e_conforto`).
10. **V2-#10 (`EpisodicMemory`)**: Biografia persistente em `./bots/mind_life_<Name>.json` com marcos reais e lições aprendidas.
11. **V2-#11 (`SocialGraph`)**: Grafo de afinidade e histórico de interações entre os 5 agentes + jogador humano.
12. **V2-#12 (`VoiceModulator`)**: Deduplicação anti-spam de chat (janela 90s) e modulação de tom pelo humor/vontade dominante.

### Pilar C — Sociedade Autônoma em 5 Eras & Economia Interna (`society_engine.js`)
13. **V2-#13 (`SocietyEngine` — 5 Eras)**: Motor lock-free (`./bots/society_state.json`) acompanhando a civilização da Era I (Sobrevivência) à Era V (Sociedade Próspera).
14. **V2-#14 (`WorkOrderBoard`)**: Ordens de trabalho sem colisão alinhadas à vocação, inventário e gargalos da Era atual.
15. **V2-#15 (`SupplyLedger`)**: Balança global agregada dos 5 agentes detectando gargalos de comida, ferro, carvão, madeira e escudos.
16. **V2-#16 (`DawnCouncil`)**: Assembleia automática ao amanhecer emitindo 1 diretriz coletiva no rádio da Guilda.
17. **V2-#17 (`MutualAidProtocol`)**: Alerta coletivo de emergência quando qualquer agente cai abaixo de 8 HP ou 6 de fome.
18. **V2-#18 (`ZoningPolicy`)**: Zoneamento espacial explícito do Sítio Grande (Residencial, Industrial/Baús, Agrícola, Panorâmica/Colina e Zona Externa).

### Pilar D — Organização, Limpeza, Craft Avançado, Escala e Eficiência (`skills.js`, `actions.js`, `modes.js`)
19. **V2-#19 (`!organizeAndDeposit`)**: Classificação de inventário, descarte de lixo (`rotten_flesh`, `poisonous_potato`, `spider_eye`) e depósito de excedentes nos Baús Duplos preservando kit vital.
20. **V2-#20 (`CraftPlannerDAG` v2)**: Cadeias determinísticas de craft avançado integradas ao `DecisionEngine` + novos comandos `!organizeAndDeposit`, `!smartSmelt`, `!societyStatus`, `!recordThought`.
21. **V2-#21**: Higiene contínua anti-pilares 1x1 e anti-folhas flutuantes integrada às ordens de trabalho de Antigravity, Orion e Iris.
22. **V2-#22 (`!smartSmelt`)**: Fundição industrial em lote priorizando minérios e alimentos crus com combustível eficiente (`coal`/`charcoal` antes de madeira).
23. **V2-#23**: Higiene de iluminação (`torch_placing` v2) com espaçamento mínimo de 7 blocos entre tochas.
24. **V2-#24**: Reflorestamento sustentável (replantio de `sapling` fora da cerca ao organizar/colher) e horta de ciclo fechado.

### Pilar E — Sobrevivência, Navegação e Anti-Stuck (`modes.js`, `agent.js`)
25. **V2-#25**: Recolhimento noturno antecipado (`TimeOfDay >= 12100`) para garantir que todos os 5 agentes durmam nas próprias camas individuais eliminando Phantoms.
26. **V2-#26**: Proteção contra estagnação e ausência total de pilares 1x1 de fuga na superfície.
27. **V2-#27**: Preservação tática de vida integrada ao `LifeVitals` e alertas coletivos `MutualAidProtocol`.
28. **V2-#28**: Coleta limpa de drops e descarte seguro de itens deteriorados sem poluir o gramado.

### Pilar F — Observabilidade Contínua & Testes (`society_monitor.py`, `tests/`)
29. **V2-#29 (`orchestrator/society_monitor.py`)**: Monitor autônomo CLI que audita Ollama MLX, os 5 agentes, pensamentos, vontades, Era da sociedade e movimentação 3D em tempo real.
30. **V2-#30 (`tests/test_v2_mind_society.mjs` + `tests/test_v2_society.py`)**: Suíte automatizada cobrindo JS (MindCraft overrides) e Python (catálogo, perfis e monitor).
