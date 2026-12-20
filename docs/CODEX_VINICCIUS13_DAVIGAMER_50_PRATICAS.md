# Códice v99.0 — 55 Boas Práticas de Viniccius13 & DaviGamer em 10 Refatoramentos Gigantes

> **República Cooperativa da Nova Alvorada (100% Survival — Minecraft 26.4.1)**
> Referências: **Viniccius13** (*Em Busca da Casa Automática* — engenharia lógica, simetria, Sala de Baús, super-smelter, irrigação coberta e zero retrabalho) e **DaviGamer** (*CraftGames* — zoneamento temático, terraplanagem com muros de arrimo, fachadas 3D, paletas coesas, estradas texturizadas, iluminação orgânica e farms camufladas).

## Os 10 Refatoramentos Gigantes (`MR-01` .. `MR-10`)

| ID | Refatoramento | Foco | Módulos Principais | Práticas |
|---|---|---|---|---|
| `MR-01` | Códice & Motor Doutrinário Viniccius13 + DaviGamer | Dupla EBCA | `viniccius_davi_codex.js` | `VD-01`..`VD-06` |
| `MR-02` | Inteligência Geotécnica, Terraplanagem Orgânica & Muros de Arrimo | DaviGamer | `library/world.js` | `VD-07`..`VD-11` |
| `MR-03` | Arquitetura Anti-Caixote 3D, Saia de Fundação & Reforma Atômica | DaviGamer | `library/skills.js` (`buildVillageHouse`) | `VD-12`..`VD-17` |
| `MR-04` | Estradas Orgânicas em Curvas de Nível, Guarda-Corpos & Postes | DaviGamer | `library/skills.js` (`buildPavedRoad`) | `VD-18`..`VD-23` |
| `MR-05` | Sala de Baús Inteligente & Fim do Loop Vazio | Viniccius13 | `library/skills.js`, `decision_engine.js` | `VD-24`..`VD-29` |
| `MR-06` | Estruturas Engenhosas, Fornalhas em Lote & Farms Camufladas | Viniccius13 | `library/skills.js` (`smartSmelt`, `buildCommunityFarm`) | `VD-30`..`VD-34` |
| `MR-07` | Limpeza Cirúrgica, Anti-Entropia, Gramado Puro & Desmonte LIFO | Dupla EBCA | `library/skills.js` (`healLawnAndTorchClutter`) | `VD-35`..`VD-40` |
| `MR-08` | Cérebro Bicameral "Mente de Player" & Foco Dinâmico da Sociedade | Viniccius13 | `bicameral_brain.js`, `society_engine.js`, `urban_master_plan.js` | `VD-41`..`VD-45` |
| `MR-09` | Disciplina Começar-e-Terminar, Guardas Anti-Caixote & Perfis v5.0 | Dupla EBCA | `decision_engine.js`, `city_backlog.js`, `profiles/guild/*.json` | `VD-46`..`VD-50` |
| `MR-10` | Auditoria Arquitetônica 3D Raio-X v10.0 & Suíte de Testes | Viniccius13 | `orchestrator/city_architect_audit.py`, `tests/test_v2_mind_society.mjs` | `VD-51`..`VD-55` |

## Catálogo Completo das 55 Práticas (`VD-01` .. `VD-55`)

| ID | Escola | MR | Prática | Regra Executável |
|---|---|---|---|---|
| `VD-01` | Dupla EBCA | `MR-01` | Planejamento Antes da Picareta | Avaliar terreno, cota da porta, rota e kit mínimo antes de construir. |
| `VD-02` | DaviGamer | `MR-01` | Zoneamento Temático Legível | Separar Residencial, Praça, Mercado, Bosques, Horta, Ravina e Mina Externa (`-115,64,165`). |
| `VD-03` | Viniccius13 | `MR-01` | Padronização Modular & Simetria | Medidas ímpares (`7x7`, `9x9`, `13x9`, vias `5m`) para simetria exata. |
| `VD-04` | DaviGamer | `MR-01` | Paleta Coesa de 4 Camadas | Fundação pedra + pilares tora + parede clara + telhado contrastante. |
| `VD-05` | Viniccius13 | `MR-01` | Kit Padrão na Hotbar | Ferramentas, escudo, balde, comida (`8+`), tochas (`16+`), pedra (`24`) e tábuas (`16`). |
| `VD-06` | Dupla EBCA | `MR-01` | Utilidade + Beleza Juntas | Toda estrutura técnica recebe moldura arquitetônica limpa e placa. |
| `VD-07` | DaviGamer | `MR-02` | Platô vs. Terraço Escalonado | `var<=2` saia plana; `3..5` muro de arrimo; `>=6` pilotis de tora. |
| `VD-08` | Viniccius13 | `MR-02` | Balanço Corte-e-Aterro | Reaproveitar terra/pedra escavada para selar cavidades `y-1..y-3`. |
| `VD-09` | DaviGamer | `MR-02` | Transição Natural de Encostas | Suavizar bordas com degraus `±1`, sem paredão reto artificial. |
| `VD-10` | DaviGamer | `MR-02` | Recuo Hidráulico & Preservação Arbórea | Respeitar margens d'água e árvores nativas fora da projeção exata. |
| `VD-11` | Viniccius13 | `MR-02` | Malha Matemática Anti-Spawn | Espaçamento Manhattan ideal `8..11m` (`<=5m` spam, `>11m` escuro). |
| `VD-12` | DaviGamer | `MR-03` | Fuga da Caixa Cinza/Terra | Troca atômica 1-por-1 de `cobblestone`/`dirt`/`acacia_planks` em `dy>=1`. |
| `VD-13` | DaviGamer | `MR-03` | Pilares de Tora & Rodapé | 4 cantos inteiriços `*_log` (`12/12`), rodapé `dy=0` em pedra e contrafortes. |
| `VD-14` | Viniccius13 | `MR-03` | Saia de Fundação Contínua | Estender pilares/alicerce `y-2..y-4` até encontrar solo sólido. |
| `VD-15` | DaviGamer | `MR-03` | Telhado A-Frame com Beiral | Escadas orientadas, cumeeira em laje anti-spawn e chaminé limpa. |
| `VD-16` | DaviGamer | `MR-03` | Venezianas & Jardineiras | Vidros, venezianas `*_trapdoor` frontais e varanda acolhedora. |
| `VD-17` | DaviGamer | `MR-03` | Interior em 2 Cômodos | Divisória interna `dz=3`, Sala/Oficina + Quarto Privado. |
| `VD-18` | DaviGamer | `MR-04` | Pavimentação Texturizada | Espinha pedra/andesito/cobble + faixas `coarse_dirt`/`gravel`/`dirt_path`. |
| `VD-19` | DaviGamer | `MR-04` | Curva de Nível `±1` | Subir/descer suavemente sem furar túnel cego sob montanhas. |
| `VD-20` | Viniccius13 | `MR-04` | Leito Viário Selado | Selar vazios em `surfY-1` abaixo de cada fatia pavimentada. |
| `VD-21` | DaviGamer | `MR-04` | Guarda-Corpos em Vales | Instalar cerca/mureta quando houver queda lateral `>=3m`. |
| `VD-22` | DaviGamer | `MR-04` | Postes a Cada 9..10m | Poste com lanterna somente se não houver luz em raio Manhattan `7`. |
| `VD-23` | Viniccius13 | `MR-04` | Logística Bidirecional | Leases no `TeamCoordinator` evitam colisão na mesma frente viária. |
| `VD-24` | Viniccius13 | `MR-05` | Triagem nos 5 Baús Duplos | Rotear excedentes para a estação canônica da categoria dominante. |
| `VD-25` | Viniccius13 | `MR-05` | Zero Viagem Perdida | Pular depósito por `3 min` quando o Kit Padrão já está limpo. |
| `VD-26` | Viniccius13 | `MR-05` | Consolidação & Descarte | Purgar `rotten_flesh`, `poisonous_potato`, `spider_eye` preservando sementes. |
| `VD-27` | Viniccius13 | `MR-05` | Proteção de Obra Ativa | Não devolver materiais de `WorkOrderLock` ativo (exceto `<=1` slot). |
| `VD-28` | Viniccius13 | `MR-05` | Retirada Multi-Baú Pré-Obra | Reservar `3 iron_ingot` para o `water_bucket` da Praça Central. |
| `VD-29` | Viniccius13 | `MR-05` | Padronização de Fechaduras | `facing` alinhado em pares de Baú Duplo (54 slots) com teto livre. |
| `VD-30` | Viniccius13 | `MR-06` | Array de Fornalhas / Vidro | Priorizar `raw_iron > comida > sand->glass > log->charcoal`. |
| `VD-31` | Viniccius13 | `MR-06` | Irrigação Coberta Anti-Queda | Cobrir água central da horta com `*_slab`/`*_trapdoor`. |
| `VD-32` | DaviGamer | `MR-06` | Camuflagem Rústica de Farms | Cercado nobre, composteira/barril e lanternas nos cantos. |
| `VD-33` | Viniccius13 | `MR-06` | Silvicultura em Grade `>=5m` | Mudas nobres espaçadas com `bone_meal` quando `madeira_baixa`. |
| `VD-34` | Viniccius13 | `MR-06` | Colheita Integral + Poda | Cortar tronco inteiro e liberar folhas órfãs para mudas/maçãs. |
| `VD-35` | DaviGamer | `MR-07` | Gramado Puro nas Crateras | Fundo `y=62` estrutural e topo `y=63` sempre `dirt`. |
| `VD-36` | DaviGamer | `MR-07` | Despoluição de Tochas | Remover tochas de chão a `<=7m` de outra fonte luminosa. |
| `VD-37` | Viniccius13 | `MR-07` | Zero Bancadas/Fornalhas Órfãs | Recolher `crafting_table` e `furnace` abandonadas no gramado. |
| `VD-38` | Viniccius13 | `MR-07` | Desmonte LIFO de Andaimes | Rollback obrigatório top-down em `try/finally`. |
| `VD-39` | Dupla EBCA | `MR-07` | Proteção da Ravina Norte | Limpar apenas blocos artificiais/flutuantes com `setImmediate`. |
| `VD-40` | Dupla EBCA | `MR-07` | Vedação de Túneis de Rato | Selar galerias `1x1`/`1x2` sob o Sítio Grande com material vizinho. |
| `VD-41` | Viniccius13 | `MR-08` | Córtex Racional Técnico | Validar madeira, ferro, comida e slots antes de despachar obra. |
| `VD-42` | DaviGamer | `MR-08` | Córtex Criativo Estético | Injetar relevo 3D, beiral, flores e curvas de nível na síntese. |
| `VD-43` | Viniccius13 | `MR-08` | Resposta a `madeira_baixa` | Priorizar Bosque quando `total_logs<16` e Mina quando `iron<3`. |
| `VD-44` | DaviGamer | `MR-08` | Destravar Casa Vega | Ler chaves reais de auditoria e priorizar Casa Vega (`>=8.5/10`). |
| `VD-45` | Viniccius13 | `MR-08` | Supressão de Depósito Limpo | Respeitar `_noDepositNeededUntil` em ordens e briefs. |
| `VD-46` | Viniccius13 | `MR-09` | Foco até Checkpoint | Com `WorkOrderLock` ativo, terminar a etapa antes de trocar. |
| `VD-47` | DaviGamer | `MR-09` | Guarda Anti-Caixa em Fachadas | Bloquear `!placeBlockAt` de cobble/terra/acácia em `y=65..67` nas 6 casas. |
| `VD-48` | Viniccius13 | `MR-09` | Redirecionamento de Depósito | Converter `!organizeAndDeposit` redundante em ação produtiva do papel. |
| `VD-49` | DaviGamer | `MR-09` | Ferramenta Correta & Upgrade | Equipar melhor ferramenta pro bloco e descartar tiers inferiores. |
| `VD-50` | Dupla EBCA | `MR-09` | Perfis v5.0 dos 6 Cidadãos | Alinhar `profiles/guild/*.json` preservando Fé, Mandamentos e Sonhos. |
| `VD-51` | DaviGamer | `MR-10` | Auditoria de Fundação Selada | Medir `foundation_gaps` em `y=63` no perímetro das 6 casas. |
| `VD-52` | DaviGamer | `MR-10` | Auditoria de Paleta & 3D | Publicar `player_craft_metrics` (`foundation_sealed`, `has_3d_pillars`, `palette_clean`). |
| `VD-53` | Viniccius13 | `MR-10` | Auditoria de Spam de Tochas | Contabilizar `torch_spam_clusters` (tochas `<=3m` entre si). |
| `VD-54` | Viniccius13 | `MR-10` | Índice Viniccius13 & DaviGamer | Consolidar `viniccius_davi_standard` no relatório Raio-X 3D. |
| `VD-55` | Dupla EBCA | `MR-10` | Contrato Testado Automatizado | Validar as 55 práticas, 10 refatoramentos e invariantes em testes. |
