# Artefatos do MindCraft mantidos pelo harness

O MindCraft é clonado em `mindcraft/` (ignorado pelo git) no commit pinado em
`Makefile` (`MINDCRAFT_SHA`). Tudo que o experimento precisa que seja
reprodutível vive aqui:

| Caminho | O que é |
|---|---|
| `package-lock.json` | lock gerado com Node 20 (o upstream não versiona) |
| `patches/*.patch` | patches do `patch-package`, alinhados às versões do lock |
| `overrides/` | arquivos que substituem o upstream no clone (copiados pelo `make mindcraft`) |

## Patches

Aplicados no postinstall (`patch-package`). Estado atual:

| Pacote | Versão | Por que existe |
|---|---|---|
| `mineflayer` | 4.39.0 | 1.21.x usa tags de material (`incorrect_for_wooden_tool`) que o `prismarine-block` não conhece; sem o patch o tempo de mineração fica errado |
| `mineflayer-pathfinder` | 2.4.5 | desvio de lava e portas abertas |
| `mineflayer-pvp` | 1.3.2 | evento `physicTick` → `physicsTick` |
| `prismarine-viewer` | 1.33.0 | entidade desconhecida não derruba mais |
| `protodef` | 1.19.0 | silencia log de pacote parcial |

O patch de `minecraft-data` existia no upstream para corrigir o `checksum` do
protocolo 1.21.6 (`i8` → `u8`); a versão atual (3.119) já vem corrigida, então
ele foi removido em vez de forçar downgrade.

## Overrides

| Arquivo | Diferença |
|---|---|
| `src/models/openrouter.js` | registra `usage` de cada chamada em `USAGE_LOG` (JSONL), para custo por run |

Para adicionar outro override, basta repetir o caminho relativo dentro de
`overrides/`; o `make mindcraft` copia por cima do clone.
