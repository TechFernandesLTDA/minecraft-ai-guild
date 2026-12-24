# Benchmark GPU Google Colab (Onda 2) — `minecraft-ai-guild`

**Data:** 2026-12-23  
**Acelerador:** **NVIDIA L4** (`23.034 MiB VRAM`, 12 vCPUs).  
**Script:** [colab_guild_gpu_eval.py](file:///Users/renanlocatizfernandes/Code/personal/TechFernandesLTDA/minecraft-ai-guild/scripts/colab_guild_gpu_eval.py)  
**Dados brutos:** [colab_gpu_guild_benchmark_20261223.json](file:///Users/renanlocatizfernandes/Code/personal/TechFernandesLTDA/minecraft-ai-guild/analysis/colab_gpu_guild_benchmark_20261223.json)  
**Protocolo:** 60 cenários cooperativos V2 (10 por pilar, comandos reais de `mindcraft/src/agent/commands/`) + treino QLoRA **`GuildCraft-LoRA`** em 600 pares sintéticos **100% disjuntos** (`max_length=448`, `epochs=2`, `r=16`, `alpha=32`, treino em `458,3 s`, loss `0,723 → 0,016`, loss médio `0,1810`).

## 1. Placar Geral (60 cenários, `syntax_rate = 100%`, `forbidden_hits = 0` em todos)

| Modelo (4-bit NF4) | Acerto | Taxa | VRAM pico | Tempo eval | Latência média/cenário |
|---|---|---|---|---|---|
| `Qwen/Qwen2.5-3B-Instruct` | 21/60 | 35,0% | **2,44 GB** | 12,0 s | 198,8 ms |
| `Qwen/Qwen2.5-7B-Instruct` | 26/60 | 43,3% | 6,09 GB | 13,6 s | 226,0 ms |
| **`Qwen2.5-3B-GuildCraft-LoRA`** | **27/60** | **45,0%** (+10,0 pp vs 3B) | 7,43 GB* | 14,9 s | 247,3 ms |
| **`Qwen/Qwen2.5-14B-Instruct`** | **32/60** | **53,3%** | 10,79 GB | 24,9 s | 414,6 ms |

*\*Inclui cache residual da sessão anterior no mesmo processo PyTorch; inferência isolada fundida fica em ~2,5 GB.*

## 2. Desempenho por Pilar Cooperativo V2 (acertos / 10)

| Pilar | 3B Base | 7B Base | 14B Base | 3B GuildCraft-LoRA |
|---|---|---|---|---|
| `nav_3d_anti_pillar` | 0/10 | 0/10 | 0/10 | **2/10** |
| `tree_chopping_full` | 6/10 | 2/10 | **7/10** | 2/10 |
| `chest_54slot_org` | 6/10 | **8/10** | **8/10** | **8/10** |
| `five_bed_night_sync` | 2/10 | 7/10 | **8/10** | 5/10 |
| `mayor_delegation` | 3/10 | **4/10** | **4/10** | **4/10** |
| `survival_safety` | 4/10 | 5/10 | 5/10 | **6/10** |

## 3. Insights Práticos para a Guilda

1. **QLoRA 3B já supera o modelo 7B base** (`27/60` vs `26/60`) usando metade dos parâmetros e **foi o único** a acertar cenários de `nav_3d_anti_pillar` (`2/10` vs `0/10` em todos os modelos base).
2. **`Qwen2.5-14B-Instruct` 4-bit** (`10,79 GB` VRAM — inviável no Mac junto com o Minecraft) liderou em visão ampla (`32/60`, destacando `tree_chopping_full` `7/10` e `five_bed_night_sync` `8/10`).
3. **Observação de transparência (`unittest` baseline):** 3 falhas **pré-existentes** foram detectadas antes de qualquer alteração neste repositório (`test_decision_engine`, `test_mayor_master_plan_v18`, `test_v2_society`, por divergência `ARQUITETURA v6.0` vs `v5.0`) e **não foram modificadas**.
4. **Verificação:** `python3 -m py_compile scripts/colab_guild_gpu_eval.py` OK.
