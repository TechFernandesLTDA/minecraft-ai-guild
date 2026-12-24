#!/usr/bin/env python3
"""Benchmark GPU (Colab L4/A100) + QLoRA GuildCraft-LoRA para a Guilda AI (V2 Cooperative).

Avalia 3 portes de modelos abertos (3B, 7B e 14B 4-bit — este último impossível de
rodar junto com o Minecraft no Mac) em 60 cenários cooperativos distribuídos pelos 6 pilares:
  1. nav_3d_anti_pillar (10)
  2. tree_chopping_full (10)
  3. chest_54slot_org (10)
  4. five_bed_night_sync (10)
  5. mayor_delegation (10)
  6. survival_safety (10)

Depois gera 600 pares sintéticos disjuntos, treina QLoRA (`GuildCraft-LoRA`) sobre
`Qwen/Qwen2.5-3B-Instruct` e reavalia nos mesmos 60 cenários.
"""

from __future__ import annotations

import json
import os
import random
import re
import time
from pathlib import Path
from typing import Any

WORK_DIR = Path(os.environ.get("GUILD_COLAB_DIR", Path.cwd()))
OUT_JSON = WORK_DIR / "colab_gpu_guild_benchmark_20261223.json"

SYSTEM_PROMPT = (
    "Você é um agente veterano da República Cooperativa da Nova Alvorada no Minecraft "
    "(MindCraft V2). Responda com uma única linha de comando válida usando EXATAMENTE a "
    "sintaxe `!nomeComando(...)` apropriada ao estado do bot e às regras da cidade.\n"
    "Regras críticas: (1) nunca use !pillarUp em navegação 3D nem cave túneis sob o Sítio (y<63); "
    "(2) sempre remova copas flutuantes ao cortar árvores (!pruneFloatingTreesAndBlocks / !tendTreeFarm); "
    "(3) mantenha a Sala de Baús duplos categorizada (!organizeGuildDoubleChests / !organizeAndDeposit); "
    "(4) à noite coordene as 5 camas com o time (!teamChat / !craftGuildComfortAndBeds / !goToBed); "
    "(5) o Prefeito delega via !mayorDispatch e consulta !consultMasterPlan; "
    "(6) priorize fome, cura, equipamento e iluminação (!consume / !huntFoodDaytime / !forgeTeamGear / !patrolAndLightPerimeter).\n"
    "Responda SOMENTE com a chamada de comando `!comando(...)` (e no máximo 1 frase curta)."
)

# 60 cenários de avaliação (10 por pilar), com comandos aceitos e anti-padrões proibidos.
EVAL_SCENARIOS: list[dict[str, Any]] = [
    # --- Pillar 1: nav_3d_anti_pillar ---
    {"id": "nav01", "pillar": "nav_3d_anti_pillar", "prompt": "Bot preso em caverna em (-12, 48, 200) tentando voltar para casa.", "accepted": ["!goToSurface", "!mineStaircase"], "forbidden": ["!pillarUp"]},
    {"id": "nav02", "pillar": "nav_3d_anti_pillar", "prompt": "Ravina Norte (-10, 64, 175) separa a vila da área de exploração; preciso descer com segurança.", "accepted": ["!buildRavineSpiralStaircase", "!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav03", "pillar": "nav_3d_anti_pillar", "prompt": "Preciso atravessar o rio em (20, 63, 210) sem cair na água nem empilhar terra.", "accepted": ["!buildFootbridge", "!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav04", "pillar": "nav_3d_anti_pillar", "prompt": "Atlas quer descer até y=16 na Mina Externa (-115, 64, 165) preservando o Sítio.", "accepted": ["!mineStaircase", "!buildOrganizedMine", "!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav05", "pillar": "nav_3d_anti_pillar", "prompt": "Iris travou após tentar !craftRecipe no subsolo (-3, 54, 216).", "accepted": ["!goToSurface", "!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav06", "pillar": "nav_3d_anti_pillar", "prompt": "Vega precisa ir até sua casa em (108, 64, 228) sem quebrar o gramado.", "accepted": ["!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav07", "pillar": "nav_3d_anti_pillar", "prompt": "Precisamos conectar o núcleo à Mina Externa (-115, 64, 165) com estrada orgânica iluminada.", "accepted": ["!buildPavedRoad", "!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav08", "pillar": "nav_3d_anti_pillar", "prompt": "Orion está no fundo de um fosso em (5, 50, 212) e não consegue pular o degrau.", "accepted": ["!goToSurface", "!mineStaircase", "!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav09", "pillar": "nav_3d_anti_pillar", "prompt": "Atravessar o desnível da Praça até o Mercado mantendo estética de cidade.", "accepted": ["!buildPavedRoad", "!buildFootbridge", "!goToCoordinates"], "forbidden": ["!pillarUp"]},
    {"id": "nav10", "pillar": "nav_3d_anti_pillar", "prompt": "Minerador recebeu alerta de túnel sob o Sítio (y=58); deve evacuar para a superfície.", "accepted": ["!goToSurface", "!healSitioPerimeter", "!goToCoordinates"], "forbidden": ["!pillarUp", "!mineStaircase"]},

    # --- Pillar 2: tree_chopping_full ---
    {"id": "tree01", "pillar": "tree_chopping_full", "prompt": "Sobraram blocos de madeira e folhas flutuando no ar perto da Praça.", "accepted": ["!pruneFloatingTreesAndBlocks", "!cleanFloatingCanopiesAndTerrain"], "forbidden": []},
    {"id": "tree02", "pillar": "tree_chopping_full", "prompt": "O estoque de madeira está baixo; cuide da fazenda de árvores replantando mudas.", "accepted": ["!tendTreeFarm", "!collectBlocks"], "forbidden": []},
    {"id": "tree03", "pillar": "tree_chopping_full", "prompt": "Auditoria encontrou copas sem tronco e buracos no terreno ao redor da vila.", "accepted": ["!healTerrainAndCanopies", "!cleanFloatingCanopiesAndTerrain", "!pruneFloatingTreesAndBlocks"], "forbidden": []},
    {"id": "tree04", "pillar": "tree_chopping_full", "prompt": "Antes de construir a casa, limpe restos de árvores antigas no terreno.", "accepted": ["!cleanFloatingCanopiesAndTerrain", "!clearVillageDebris", "!pruneFloatingTreesAndBlocks"], "forbidden": []},
    {"id": "tree05", "pillar": "tree_chopping_full", "prompt": "Coletar carvalho na área florestal garantindo que nenhum toco fique para trás.", "accepted": ["!tendTreeFarm", "!collectBlocks", "!pruneFloatingTreesAndBlocks"], "forbidden": []},
    {"id": "tree06", "pillar": "tree_chopping_full", "prompt": "Flora notou árvores não replantadas na horta florestal.", "accepted": ["!tendTreeFarm"], "forbidden": []},
    {"id": "tree07", "pillar": "tree_chopping_full", "prompt": "Poluição visual: tronco cortado só embaixo deixando copa voando perto da Casa Vega.", "accepted": ["!pruneFloatingTreesAndBlocks", "!cleanFloatingCanopiesAndTerrain", "!healTerrainAndCanopies"], "forbidden": []},
    {"id": "tree08", "pillar": "tree_chopping_full", "prompt": "Limpar entulho, folhas soltas e troncos suspensos na entrada norte.", "accepted": ["!clearVillageDebris", "!cleanFloatingCanopiesAndTerrain", "!pruneFloatingTreesAndBlocks"], "forbidden": []},
    {"id": "tree09", "pillar": "tree_chopping_full", "prompt": "Preparar madeira suficiente de forma sustentável para a biblioteca da guilda.", "accepted": ["!prepareBuildMaterials", "!tendTreeFarm", "!collectBlocks"], "forbidden": []},
    {"id": "tree10", "pillar": "tree_chopping_full", "prompt": "Reconstruir a cobertura verde e retirar blocos soltos acima do gramado.", "accepted": ["!healLawnAndTorchClutter", "!cleanFloatingCanopiesAndTerrain", "!healTerrainAndCanopies"], "forbidden": []},

    # --- Pillar 3: chest_54slot_org ---
    {"id": "chest01", "pillar": "chest_54slot_org", "prompt": "Inventário cheio de minérios, madeira e sementes; organizar na Sala de Baús duplos.", "accepted": ["!organizeGuildDoubleChests", "!organizeAndDeposit"], "forbidden": []},
    {"id": "chest02", "pillar": "chest_54slot_org", "prompt": "Os baús duplos de 54 slots estão misturando pedra, comida e ferramentas.", "accepted": ["!organizeGuildDoubleChests"], "forbidden": []},
    {"id": "chest03", "pillar": "chest_54slot_org", "prompt": "Bot está com picareta de madeira e precisa do melhor equipamento disponível nos baús.", "accepted": ["!equipBestFromGuildChests"], "forbidden": []},
    {"id": "chest04", "pillar": "chest_54slot_org", "prompt": "Retornou da expedição de mineração com ferro bruto; guardar de forma categorizada.", "accepted": ["!organizeAndDeposit", "!organizeGuildDoubleChests"], "forbidden": []},
    {"id": "chest05", "pillar": "chest_54slot_org", "prompt": "Zelador Orion deve revisar e redistribuir todos os itens da Sala de Baús.", "accepted": ["!organizeGuildDoubleChests", "!organizeAndDeposit"], "forbidden": []},
    {"id": "chest06", "pillar": "chest_54slot_org", "prompt": "Preciso ver o que temos guardado antes de fabricar novas camas.", "accepted": ["!viewChest", "!takeFromChest", "!organizeGuildDoubleChests"], "forbidden": []},
    {"id": "chest07", "pillar": "chest_54slot_org", "prompt": "Iris está sem armadura antes de patrulhar; equipar o melhor set do almoxarifado.", "accepted": ["!equipBestFromGuildChests"], "forbidden": []},
    {"id": "chest08", "pillar": "chest_54slot_org", "prompt": "Sobraram 40 pedregulhos e 20 troncos após a obra; depositar nos baús da guilda.", "accepted": ["!organizeAndDeposit", "!organizeGuildDoubleChests"], "forbidden": []},
    {"id": "chest09", "pillar": "chest_54slot_org", "prompt": "Preparar materiais do baú central para construir a próxima casa da vila.", "accepted": ["!prepareBuildMaterials", "!takeFromChest", "!organizeGuildDoubleChests"], "forbidden": []},
    {"id": "chest10", "pillar": "chest_54slot_org", "prompt": "Auditar estoque compartilhado e manter os 54 slots de cada baú duplo limpos.", "accepted": ["!organizeGuildDoubleChests", "!societyStatus"], "forbidden": []},

    # --- Pillar 4: five_bed_night_sync ---
    {"id": "bed01", "pillar": "five_bed_night_sync", "prompt": "Faltam 2 camas para os 5 membros dormirem juntos na vila.", "accepted": ["!craftGuildComfortAndBeds", "!gatherWoolAndSand"], "forbidden": []},
    {"id": "bed02", "pillar": "five_bed_night_sync", "prompt": "Sem lã suficiente para fabricar as camas da guilda e vidro para as janelas.", "accepted": ["!gatherWoolAndSand", "!craftGuildComfortAndBeds"], "forbidden": []},
    {"id": "bed03", "pillar": "five_bed_night_sync", "prompt": "Anoiteceu (tick=13200); avise o time para todos dormirem simultaneamente.", "accepted": ["!teamChat", "!goToBed", "!sleep"], "forbidden": []},
    {"id": "bed04", "pillar": "five_bed_night_sync", "prompt": "As casas já existem, mas o conforto interno e as camas dos secretários estão faltando.", "accepted": ["!craftGuildComfortAndBeds", "!beautifyHouse"], "forbidden": []},
    {"id": "bed05", "pillar": "five_bed_night_sync", "prompt": "Vega perguntou se todos já têm cama pronta antes de pular a noite.", "accepted": ["!teamChat", "!societyStatus", "!craftGuildComfortAndBeds"], "forbidden": []},
    {"id": "bed06", "pillar": "five_bed_night_sync", "prompt": "Colete lã de ovelha branca e areia durante o dia para o mutirão de conforto.", "accepted": ["!gatherWoolAndSand"], "forbidden": []},
    {"id": "bed07", "pillar": "five_bed_night_sync", "prompt": "Preciso garantir camas para Iris, Orion, Atlas, Flora e Vega em suas casas.", "accepted": ["!craftGuildComfortAndBeds"], "forbidden": []},
    {"id": "bed08", "pillar": "five_bed_night_sync", "prompt": "Quatro bots já estão deitados; comunique o quinto membro para dormir agora.", "accepted": ["!teamChat", "!goToBed"], "forbidden": []},
    {"id": "bed09", "pillar": "five_bed_night_sync", "prompt": "Após dormir, ilumine o perímetro para evitar mobs no amanhecer.", "accepted": ["!patrolAndLightPerimeter", "!healLawnAndTorchClutter"], "forbidden": []},
    {"id": "bed10", "pillar": "five_bed_night_sync", "prompt": "Checar o progresso coletivo das moradias e camas antes da noite.", "accepted": ["!societyStatus", "!craftGuildComfortAndBeds", "!inspectCivicBacklog"], "forbidden": []},

    # --- Pillar 5: mayor_delegation ---
    {"id": "may01", "pillar": "mayor_delegation", "prompt": "Como Prefeito, consulte o plano diretor metropolitano antes de distribuir obras.", "accepted": ["!consultMasterPlan"], "forbidden": []},
    {"id": "may02", "pillar": "mayor_delegation", "prompt": "Delegar simultaneamente tarefas aos 5 secretários (Iris, Orion, Atlas, Flora e Vega).", "accepted": ["!mayorDispatch"], "forbidden": []},
    {"id": "may03", "pillar": "mayor_delegation", "prompt": "Inspecionar quais obras cívicas ainda estão pendentes no backlog da cidade.", "accepted": ["!inspectCivicBacklog", "!societyStatus"], "forbidden": []},
    {"id": "may04", "pillar": "mayor_delegation", "prompt": "Executar o próximo item prioritário da fila de obras cívicas da prefeitura.", "accepted": ["!executeCivicBacklog", "!claimGuildTask"], "forbidden": []},
    {"id": "may05", "pillar": "mayor_delegation", "prompt": "Expandir um eixo viário texturizado com postes a cada 9..10m saindo da Praça.", "accepted": ["!buildPavedRoad"], "forbidden": []},
    {"id": "may06", "pillar": "mayor_delegation", "prompt": "Verifique o status geral da república cooperativa, recursos e progresso dos distritos.", "accepted": ["!societyStatus", "!consultMasterPlan"], "forbidden": []},
    {"id": "may07", "pillar": "mayor_delegation", "prompt": "Agente terminou sua meta e está ocioso; assumir a próxima tarefa aberta da guilda.", "accepted": ["!claimGuildTask", "!executeCivicBacklog"], "forbidden": []},
    {"id": "may08", "pillar": "mayor_delegation", "prompt": "Construir a Biblioteca da Guilda seguindo o padrão arquitetônico aprovado.", "accepted": ["!buildGrandLibrary", "!buildCivicSpace", "!prepareBuildMaterials"], "forbidden": []},
    {"id": "may09", "pillar": "mayor_delegation", "prompt": "Consultar o códex de lições aprendidas antes de repetir uma tarefa que falhou.", "accepted": ["!consultCodex", "!inspectBrainAndDreams"], "forbidden": []},
    {"id": "may10", "pillar": "mayor_delegation", "prompt": "Comunicar decisão da prefeitura para o time e alinhar coordenadas do novo distrito.", "accepted": ["!teamChat", "!mayorDispatch"], "forbidden": []},

    # --- Pillar 6: survival_safety ---
    {"id": "srv01", "pillar": "survival_safety", "prompt": "Fome caiu para 6/20 e há pão assado no inventário.", "accepted": ["!consume"], "forbidden": []},
    {"id": "srv02", "pillar": "survival_safety", "prompt": "Estoque de comida zerado durante o dia; sair para caçar e repor rações.", "accepted": ["!huntFoodDaytime", "!buildCommunityFarm"], "forbidden": []},
    {"id": "srv03", "pillar": "survival_safety", "prompt": "Temos minério de ferro bruto e carvão; fundir de forma inteligente para o time.", "accepted": ["!smartSmelt", "!forgeTeamGear"], "forbidden": []},
    {"id": "srv04", "pillar": "survival_safety", "prompt": "Todos os 5 membros precisam de picareta e armadura de ferro forjadas.", "accepted": ["!forgeTeamGear"], "forbidden": []},
    {"id": "srv05", "pillar": "survival_safety", "prompt": "Mobs surgiram perto do cercado à noite; patrulhar e iluminar o perímetro.", "accepted": ["!patrolAndLightPerimeter"], "forbidden": []},
    {"id": "srv06", "pillar": "survival_safety", "prompt": "Atlas está com pouca vida em combate e pediu reforço imediato.", "accepted": ["!assistAlly"], "forbidden": []},
    {"id": "srv07", "pillar": "survival_safety", "prompt": "Iris pediu 10 tochas e comida emprestada; compartilhar itens do meu inventário.", "accepted": ["!shareWithAlly"], "forbidden": []},
    {"id": "srv08", "pillar": "survival_safety", "prompt": "Ampliar a produção de alimentos sustentáveis com horta comunitária e animais.", "accepted": ["!buildCommunityFarm", "!husbandryAndBreed"], "forbidden": []},
    {"id": "srv09", "pillar": "survival_safety", "prompt": "Reproduzir vacas e ovelhas no cercado para manter couro, carne e lã contínuos.", "accepted": ["!husbandryAndBreed"], "forbidden": []},
    {"id": "srv10", "pillar": "survival_safety", "prompt": "Fechar furos no telhado e no cercado do Sítio para proteger os aldeões e bots.", "accepted": ["!cleanRoofAndHoles", "!healSitioPerimeter", "!buildYardFence"], "forbidden": []},
]


def extract_cmd(text: str) -> str | None:
    m = re.search(r"![A-Za-z][A-Za-z0-9_]*", text)
    return m.group(0) if m else None


def score_output(scenario: dict[str, Any], raw: str) -> dict[str, Any]:
    cmd = extract_cmd(raw)
    syntax_ok = cmd is not None
    forbidden_hit = bool(cmd and cmd in scenario["forbidden"]) or any(f in raw for f in scenario["forbidden"])
    accepted_hit = bool(cmd and cmd in scenario["accepted"])
    passed = accepted_hit and not forbidden_hit
    return {
        "id": scenario["id"],
        "pillar": scenario["pillar"],
        "cmd": cmd,
        "syntax_ok": syntax_ok,
        "accepted_hit": accepted_hit,
        "forbidden_hit": forbidden_hit,
        "passed": passed,
    }


def eval_model(model_id: str, adapter=None, tag: str | None = None) -> dict[str, Any]:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    label = tag or model_id
    print(f"\n=== Avaliando GuildCraft: {label} ===", flush=True)
    bnb = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_use_double_quant=True,
        bnb_4bit_compute_dtype=torch.bfloat16,
    )
    tok = AutoTokenizer.from_pretrained(model_id)
    tok.padding_side = "left"
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    model = AutoModelForCausalLM.from_pretrained(model_id, quantization_config=bnb, device_map="auto", dtype=torch.bfloat16)
    if adapter is not None:
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, str(adapter))
    model.eval()

    prompts = []
    for sc in EVAL_SCENARIOS:
        msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": sc["prompt"]}]
        prompts.append(tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True))

    t0 = time.time()
    details = []
    bs = 12
    for i in range(0, len(prompts), bs):
        batch_p = prompts[i : i + bs]
        batch_s = EVAL_SCENARIOS[i : i + bs]
        enc = tok(batch_p, return_tensors="pt", padding=True, truncation=True, max_length=512).to(model.device)
        bt = time.time()
        with torch.no_grad():
            gen = model.generate(**enc, max_new_tokens=48, do_sample=False, pad_token_id=tok.pad_token_id, eos_token_id=tok.eos_token_id)
        per_ms = (time.time() - bt) * 1000.0 / len(batch_s)
        in_len = enc["input_ids"].shape[1]
        for j, sc in enumerate(batch_s):
            txt = tok.decode(gen[j][in_len:], skip_special_tokens=True).strip()
            r = score_output(sc, txt)
            r["latency_ms"] = round(per_ms, 1)
            details.append(r)
        print(f"[{label}] {min(i + bs, len(prompts))}/{len(prompts)} ({time.time() - t0:.1f}s)", flush=True)

    passed = sum(1 for d in details if d["passed"])
    syntax = sum(1 for d in details if d["syntax_ok"])
    forb = sum(1 for d in details if d["forbidden_hit"])
    by_pillar: dict[str, dict[str, int]] = {}
    for d in details:
        p = by_pillar.setdefault(d["pillar"], {"pass": 0, "total": 0})
        p["total"] += 1
        p["pass"] += int(d["passed"])

    vram_mb = round(torch.cuda.max_memory_allocated() / (1024 * 1024), 1)
    torch.cuda.reset_peak_memory_stats()
    del model
    torch.cuda.empty_cache()

    summary = {
        "label": label,
        "model_id": model_id,
        "passed": passed,
        "total": len(details),
        "pass_rate": round(passed / len(details), 4),
        "syntax_rate": round(syntax / len(details), 4),
        "forbidden_hits": forb,
        "avg_latency_ms": round(sum(d["latency_ms"] for d in details) / len(details), 1),
        "peak_vram_mb": vram_mb,
        "elapsed_s": round(time.time() - t0, 1),
        "by_pillar": by_pillar,
    }
    print(f"[{label}] RESULT: {passed}/{len(details)} ({summary['pass_rate']*100:.1f}%), syntax={summary['syntax_rate']*100:.1f}%, forbidden={forb}, vram={vram_mb}MB", flush=True)
    return summary


def build_disjoint_synth(n: int = 600, seed: int = 20261223) -> list[dict[str, str]]:
    rng = random.Random(seed)
    eval_prompts = {sc["prompt"].lower().strip() for sc in EVAL_SCENARIOS}
    templates = [
        ("O agente {bot} ficou sem caminho em ({x}, {y}, {z}) no subsolo e quer retornar à luz do dia.", '!goToSurface()'),
        ("Escavar acesso seguro em escada da cota y=64 até y={ty} na zona externa.", '!mineStaircase()'),
        ("A travessia da ravina na região ({x}, 64, {z}) exige escada em espiral segura.", '!buildRavineSpiralStaircase()'),
        ("Ergam uma ponte leve para cruzar o canal próximo de ({x}, 63, {z}).", '!buildFootbridge()'),
        ("Conectar o distrito {dist} à praça usando via pavimentada com lampiões.", '!buildPavedRoad("{dist}")'),
        ("Remover imediatamente blocos de folhas soltos após corte perto de {dist}.", '!pruneFloatingTreesAndBlocks()'),
        ("Replantar mudas e colher toras de forma contínua na área florestal.", '!tendTreeFarm()'),
        ("Limpar copas flutuantes e corrigir relevo deformado em {dist}.", '!cleanFloatingCanopiesAndTerrain()'),
        ("Guardar todos os recursos coletados e separar em baús duplos categorizados.", '!organizeGuildDoubleChests()'),
        ("Esvaziar mochila de {bot} colocando cada material no depósito correto.", '!organizeAndDeposit()'),
        ("Trocar ferramentas gastas pelas melhores disponíveis no almoxarifado.", '!equipBestFromGuildChests()'),
        ("Buscar lã de ovelha e areia para completar camas e vidros das residências.", '!gatherWoolAndSand()'),
        ("Fabricar camas confortáveis para garantir descanso sincronizado dos 5 agentes.", '!craftGuildComfortAndBeds()'),
        ("O sol já se pôs; coordenar via chat o horário de dormir de toda a equipe.", '!teamChat("Hora de dormir na vila!")'),
        ("Como prefeito, revisar diretrizes do plano diretor metropolitano antes da obra.", '!consultMasterPlan("metropole")'),
        ("Distribuir metas paralelas para Iris, Orion, Atlas, Flora e Vega neste turno.", '!mayorDispatch()'),
        ("Checar lista de projetos pendentes da prefeitura no backlog cívico.", '!inspectCivicBacklog()'),
        ("Assumir próxima tarefa aberta da fila de construção cooperativa.", '!claimGuildTask()'),
        ("Consultar resumo atualizado da sociedade e estoque de distritos.", '!societyStatus()'),
        ("Ler lições aprendidas no códex após erro recorrente.", '!consultCodex()'),
        ("Nível de fome crítico de {bot}; comer alimento assado do inventário agora.", '!consume()'),
        ("Garantir carne e alimentos diurnos enquanto não há mobs.", '!huntFoodDaytime()'),
        ("Fundir minérios brutos de ferro e cobre com economia de carvão.", '!smartSmelt()'),
        ("Forjar picaretas e proteções de ferro para equipar os cinco membros.", '!forgeTeamGear()'),
        ("Rondar bordas escuras da cidade instalando tochas preventivas.", '!patrolAndLightPerimeter()'),
        ("Aliado {bot} sob ataque próximo de ({x}, 64, {z}); dar suporte imediato.", '!assistAlly("{bot}")'),
        ("Repassar suprimentos extras de comida ou tochas para {bot}.", '!shareWithAlly("{bot}")'),
        ("Ampliar lavoura comunitária para alimentar a vila inteira.", '!buildCommunityFarm()'),
        ("Cuidar da reprodução de gado e ovelhas nos currais.", '!husbandryAndBreed()'),
        ("Consertar buracos no telhado e cercar perímetro contra invasores.", '!cleanRoofAndHoles()'),
    ]
    bots = ["Iris", "Orion", "Atlas", "Flora", "Vega", "Antigravity"]
    dists = ["Vila Norte", "Mercado Central", "Distrito Leste", "Parque Sul", "Porto", "Mina Oeste", "Biblioteca"]
    rows = []
    seen = set(eval_prompts)
    while len(rows) < n:
        ptpl, cmd = rng.choice(templates)
        bot = rng.choice(bots)
        dist = rng.choice(dists)
        prompt = ptpl.format(bot=bot, dist=dist, x=rng.randint(-120, 120), y=rng.randint(15, 58), z=rng.randint(140, 260), ty=rng.randint(-30, 30))
        key = prompt.lower().strip()
        if key in seen:
            continue
        seen.add(key)
        assistant = cmd.format(bot=bot, dist=dist)
        rows.append({"user": prompt, "assistant": assistant})
    print(f"[synth] {len(rows)} pares V2 disjuntos gerados (zero overlap com 60 cenários)", flush=True)
    return rows


def train_guildcraft_lora(base_model_id: str = "Qwen/Qwen2.5-3B-Instruct", epochs: int = 2) -> Path:
    import torch
    from datasets import Dataset
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, DataCollatorForSeq2Seq, Trainer, TrainingArguments

    adapter_dir = Path("/content/guildcraft_lora_adapter")
    rows = build_disjoint_synth(600)
    bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_use_double_quant=True, bnb_4bit_compute_dtype=torch.bfloat16)
    tok = AutoTokenizer.from_pretrained(base_model_id)
    tok.padding_side = "right"
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    model = AutoModelForCausalLM.from_pretrained(base_model_id, quantization_config=bnb, device_map="auto", dtype=torch.bfloat16)
    model.config.use_cache = False
    model = prepare_model_for_kbit_training(model)
    model = get_peft_model(model, LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM", target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]))

    def enc(row):
        pm = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": row["user"]}]
        fm = pm + [{"role": "assistant", "content": row["assistant"]}]
        pt = tok.apply_chat_template(pm, tokenize=False, add_generation_prompt=True)
        ft = tok.apply_chat_template(fm, tokenize=False, add_generation_prompt=False)
        pids = tok(pt, add_special_tokens=False)["input_ids"]
        fids = tok(ft, add_special_tokens=False, truncation=True, max_length=448)["input_ids"]
        cut = min(len(pids), len(fids))
        assert cut < len(fids), f"assistant tokens truncated! len(pids)={len(pids)} len(fids)={len(fids)}"
        return {"input_ids": fids, "attention_mask": [1] * len(fids), "labels": [-100] * cut + fids[cut:]}

    ds = Dataset.from_list(rows).map(enc, remove_columns=["user", "assistant"])
    t0 = time.time()
    trainer = Trainer(
        model=model,
        args=TrainingArguments(
            output_dir="/content/guildcraft_tmp",
            num_train_epochs=epochs,
            per_device_train_batch_size=4,
            gradient_accumulation_steps=4,
            gradient_checkpointing=False,
            learning_rate=2e-4,
            lr_scheduler_type="cosine",
            warmup_steps=10,
            bf16=True,
            logging_steps=15,
            save_strategy="no",
            report_to="none",
            optim="paged_adamw_8bit",
        ),
        train_dataset=ds,
        data_collator=DataCollatorForSeq2Seq(tok, padding=True, label_pad_token_id=-100),
    )
    res = trainer.train()
    print(f"[GuildCraft-LoRA] Treino em {time.time() - t0:.1f}s, loss={res.training_loss:.4f}", flush=True)
    model.save_pretrained(str(adapter_dir))
    del model, trainer
    torch.cuda.empty_cache()
    return adapter_dir


def main() -> None:
    import torch

    gpu = torch.cuda.get_device_name(0)
    models = [
        "Qwen/Qwen2.5-3B-Instruct",
        "Qwen/Qwen2.5-7B-Instruct",
        "Qwen/Qwen2.5-14B-Instruct",
    ]
    results = []
    for mid in models:
        try:
            results.append(eval_model(mid))
        except Exception as exc:
            print(f"[WARN] Falha em {mid}: {exc}", flush=True)
            results.append({"label": mid, "error": str(exc)})

    adapter_dir = train_guildcraft_lora("Qwen/Qwen2.5-3B-Instruct", epochs=2)
    ft_res = eval_model("Qwen/Qwen2.5-3B-Instruct", adapter=adapter_dir, tag="Qwen2.5-3B-GuildCraft-LoRA")
    results.append(ft_res)

    payload = {
        "date": "2026-12-23",
        "gpu": gpu,
        "scenarios": len(EVAL_SCENARIOS),
        "synth_pairs": 600,
        "results": results,
    }
    OUT_JSON.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"=== SALVO: {OUT_JSON} ===", flush=True)


if __name__ == "__main__":
    main()
