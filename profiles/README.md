# Organização dos Agentes do Projeto

Este diretório separa estritamente os **5 agentes autônomos da Guilda Cooperativa** (modo Co-op Minecraft `26.3`) dos **perfis congelados do protocolo experimental**.

## 1. Guilda Cooperativa — 5 Agentes Ativos (`profiles/guild/`)

Apenas **5 agentes persistentes** compõem a colônia cooperativa em `orchestrator/coop_workflow.py` (cada um mantendo sua própria instância persistente de cérebro, sem criar subagentes descartáveis por turno):

| # | Agente | Arquivo | Especialidade na Sobrevivência |
| :-: | :--- | :--- | :--- |
| 1 | **`Antigravity`** | `profiles/guild/antigravity.json` | **Engenheiro de Terreno, Silvicultura Limpa & Fortificações** (`!cleanFloatingCanopiesAndTerrain`, `!buildWatchtower`, abate completo de árvores sem folhas voando) |
| 2 | **`Atlas`** | `profiles/guild/atlas.json` | **Chefe de Expedição Mineral & Mestre Armeiro** (`!mineResourcesExpedition`, `!forgeTeamGear` para armaduras 4/4, espadas, escudos e picaretas de ferro/diamante) |
| 3 | **`Flora`** | `profiles/guild/flora.json` | **Agrônoma-Chefe, Caçadora & Nutricionista** (`!buildCommunityFarm` 5×5 irrigada, `!huntFoodDaytime`, pães e carnes assadas) |
| 4 | **`Orion`** | `profiles/guild/orion.json` | **Batedor de Recursos, Guarda-Florestal & Comandante de Defesa** (`!patrolAndLightPerimeter`, prospecção mineral/superficial e segurança perimetral) |
| 5 | **`Iris`** | `profiles/guild/iris.json` | **Quartermaster de Baús Duplos & Artesã-Mestre** (`!organizeGuildDoubleChests` formando Baús Duplos reais de 54 slots por categoria, expurgo de lixo e `!craftGuildComfortAndBeds`) |

## 2. Perfis Congelados de Benchmark (`profiles/*.json`)

Referenciados por `infra/config/experiment.yaml` e `infra/config/hydrogen.yaml` (protocolo experimental congelado — não alterar):

- `deepseek.json`, `haiku.json`, `luna.json`, `qwen4.json` (grade principal `360` runs);
- `gemini25.json`, `minimax.json` (triagem `infra/config/triage.yaml`);
- `hydrogen.json` (avaliação `infra/config/hydrogen.yaml`).

## 3. Higiene de Agentes no Antigravity IDE

Para auditar, arquivar ou remover agentes efêmeros antigos (`turn #N`) gerados antes da adoção de agentes persistentes fixos, execute no terminal do projeto:

```bash
make agents-audit     # Somente leitura: conta agentes efêmeros vs conversas reais protegidas
make agents-archive   # Arquiva agentes efêmeros antigos (reversível)
make agents-clean     # Remove permanentemente apenas agentes efêmeros ociosos (turn #N)
```
