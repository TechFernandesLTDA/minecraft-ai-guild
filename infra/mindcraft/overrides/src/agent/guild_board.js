/**
 * GuildBoard — Inteligência Coletiva & Coordenação Cooperativa Multi-Agente
 * (opt-in estrito via `isAdaptiveMoveEnabled()`).
 *
 * Arquitetura lock-free para múltiplos processos Node (`init_agent.js`) no mesmo mundo:
 *   1. Cada agente publica seu estado vital, posição, vocação, tarefa assumida (`claimed_task`),
 *      necessidades (`needs`), excedentes (`surplus`), baús conhecidos (`chests_by_pos`) e
 *      hotspots de recursos (`resource_hotspots`) exclusivamente no seu próprio arquivo
 *      atômico `./bots/guild_member_<Name>.json` (zero colisão de escrita);
 *   2. Mensagens de coordenação (`!teamChat`, marcos de obra e doações `!shareWithAlly`) são
 *      anexadas em `./bots/guild_radio.jsonl` (linhas curtas POSIX append) para que toda a
 *      equipe acompanhe decisões e pedidos sem travar o `self_prompter` em loops de conversa;
 *   3. `DecisionEngine` funde automaticamente baús e hotspots descobertos pelos aliados e
 *      exibe o quadro vivo da guilda no `TacticalHUD`.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import Vec3 from 'vec3';
import { isAdaptiveMoveEnabled } from './adaptive_nav.js';
import { countInstalledPersonalBeds, getPersonalBedSpec, isSleepableNight, scanFloatingCanopiesNear } from './library/skills.js';

const ACTIVE_TTL_SEC = 90;

const ROLE_BY_NAME = {
    Antigravity: 'Arquiteto do Sítio Grande & Paisagista Florestal (Casa Espaçosa, colina, canteiros, zero pilares 1x1, zero folhas voando e madeira limpa fora da cerca)',
    Atlas: 'Chefe de Expedição Mineral & Mestre Armeiro (Mina Organizada 3x3 em -32,64,206 com !buildOrganizedMine e forja contínua de armaduras, espadas, escudos e picaretas)',
    Flora: 'Agrônoma-Chefe, Jardineira & Nutricionista (horta cercada irrigada 24/24 em 14,64,218, canteiros floridos e pães/carnes assadas para todos)',
    Orion: 'Batedor de Recursos, Guarda-Florestal & Sentinela do Sítio (ronda externa r=23, prospecção mineral/superficial e limpeza de pilares/copas externas)',
    Iris: 'Quartermaster de Baús Duplos & Guardiã das 6 Camas Individuais (5 Baús Duplos de 54 slots alinhados, 6 camas exclusivas na Casa Grande e vidros/decoração)',
};

const COOKED_FOOD_KEYS = ['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'bread', 'baked_potato', 'golden_carrot'];
const SEED_KEYS = ['wheat_seeds', 'carrot', 'potato', 'beetroot_seeds'];

export class GuildBoard {
    constructor(agent, botsRootDir = null) {
        this.agent = agent;
        this.name = agent?.name || 'Unknown';
        this.botsRoot = botsRootDir ? path.resolve(botsRootDir) : path.resolve('./bots');
        this.memberPath = path.join(this.botsRoot, `guild_member_${this.name}.json`);
        this.radioPath = path.join(this.botsRoot, 'guild_radio.jsonl');
        this.claimedTask = '';
        this.lastRadioSent = '';
        this._lastPublishMs = 0;
    }

    getRoleDescription() {
        return this.agent?.prompter?.profile?.guild_role || ROLE_BY_NAME[this.name] || 'Membro Cooperativo da Guilda';
    }

    claimTask(taskDescription) {
        if (!taskDescription || typeof taskDescription !== 'string') return;
        this.claimedTask = taskDescription.trim().slice(0, 140);
        this.publishSnapshot(true);
    }

    postRadio(message, kind = 'chat') {
        if (!isAdaptiveMoveEnabled() || !message) return;
        const clean = String(message).replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!clean) return;
        this.lastRadioSent = clean;
        try {
            mkdirSync(this.botsRoot, { recursive: true });
            const entry = JSON.stringify({
                ts: Math.floor(Date.now() / 1000),
                from: this.name,
                kind,
                text: clean,
            }) + '\n';
            appendFileSync(this.radioPath, entry, 'utf-8');
        } catch {}
        this.publishSnapshot(true);
    }

    readRecentRadio(limit = 5) {
        try {
            if (!existsSync(this.radioPath)) return [];
            const raw = readFileSync(this.radioPath, 'utf-8').trim();
            if (!raw) return [];
            const lines = raw.split('\n');
            const tail = lines.slice(-Math.max(limit * 2, 12));
            const nowSec = Math.floor(Date.now() / 1000);
            const parsed = [];
            for (const ln of tail) {
                try {
                    const obj = JSON.parse(ln);
                    if (obj && nowSec - (obj.ts || 0) <= 600) {
                        parsed.push(obj);
                    }
                } catch {}
            }
            // Compacta arquivo se passar de 120 linhas
            if (lines.length > 120) {
                try {
                    writeFileSync(this.radioPath, lines.slice(-60).join('\n') + '\n', 'utf-8');
                } catch {}
            }
            return parsed.slice(-limit);
        } catch {
            return [];
        }
    }

    _summarizeInventory(bot) {
        const counts = {};
        const items = bot?.inventory?.items?.() || [];
        for (const it of items) {
            if (!it?.name) continue;
            counts[it.name] = (counts[it.name] || 0) + (it.count || 0);
        }
        const cookedFood = COOKED_FOOD_KEYS.reduce((s, k) => s + (counts[k] || 0), 0);
        const woodLogs = Object.entries(counts).reduce((s, [k, v]) => s + (k.endsWith('_log') ? v : 0), 0);
        const planks = Object.entries(counts).reduce((s, [k, v]) => s + (k.endsWith('_planks') ? v : 0), 0);
        const seeds = SEED_KEYS.reduce((s, k) => s + (counts[k] || 0), 0);
        const bestTierOf = (suffix) => {
            for (const t of ['diamond', 'iron', 'stone', 'wooden']) {
                if (counts[`${t}_${suffix}`]) return `${t}_${suffix}`;
            }
            return 'none';
        };
        const pick = bestTierOf('pickaxe');
        const sword = bestTierOf('sword');
        const axe = bestTierOf('axe');
        const hasShield = Boolean(bot?.inventory?.slots?.[45] || counts.shield);
        const armorPieces = [5, 6, 7, 8].filter(idx => Boolean(bot?.inventory?.slots?.[idx])).length;

        const needs = [];
        if (cookedFood < 3 && (bot?.food ?? 20) <= 16) needs.push('cooked_food');
        if (pick === 'none' || pick === 'wooden_pickaxe') needs.push('stone_or_iron_pickaxe');
        else if (pick === 'stone_pickaxe') needs.push('iron_pickaxe');
        if (sword === 'none' && axe === 'none') needs.push('weapon');
        if (!hasShield) needs.push('shield');

        const surplus = [];
        if ((counts.iron_ingot || 0) >= 4) surplus.push(`iron_ingot:${counts.iron_ingot}`);
        if ((counts.raw_iron || 0) >= 3) surplus.push(`raw_iron:${counts.raw_iron}`);
        if (cookedFood >= 8) surplus.push(`cooked_food:${cookedFood}`);
        if (woodLogs >= 10) surplus.push(`logs:${woodLogs}`);
        if ((counts.cobblestone || 0) >= 48) surplus.push(`cobblestone:${counts.cobblestone}`);
        if (seeds >= 6) surplus.push(`seeds:${seeds}`);

        return {
            pick,
            sword,
            axe,
            has_shield: hasShield,
            armor_pieces: armorPieces,
            cooked_food: cookedFood,
            iron_ingot: counts.iron_ingot || 0,
            raw_iron: counts.raw_iron || 0,
            coal: (counts.coal || 0) + (counts.charcoal || 0),
            logs: woodLogs,
            planks,
            cobblestone: counts.cobblestone || 0,
            seeds,
            needs,
            surplus,
        };
    }

    publishSnapshot(force = false) {
        if (!isAdaptiveMoveEnabled()) return;
        const now = Date.now();
        if (!force && now - this._lastPublishMs < 2200) return;
        this._lastPublishMs = now;

        const bot = this.agent?.bot;
        const pos = bot?.entity?.position;
        const dec = this.agent?.decision_engine;
        const rawClaim = this.claimedTask || dec?.state?.active_mission?.slice(0, 120) || '';
        const cleanClaim = /colocar todos os baus e itens pra fora/i.test(rawClaim) ? '' : rawClaim;
        const snapshot = {
            name: this.name,
            role: this.getRoleDescription(),
            updated_ts: Math.floor(now / 1000),
            pos: pos ? { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) } : null,
            hp: Math.round(bot?.health ?? 20),
            food: Math.round(bot?.food ?? 20),
            current_action: this.agent?.isIdle?.() ? 'Idle' : (this.agent?.actions?.currentActionLabel || 'active'),
            claimed_task: cleanClaim,
            last_radio: this.lastRadioSent,
            gear_and_bag: this._summarizeInventory(bot),
            chests_by_pos: dec?.state?.chests_by_pos || {},
            resource_hotspots: dec?.state?.resource_hotspots || {},
        };

        try {
            mkdirSync(this.botsRoot, { recursive: true });
            const tmp = `${this.memberPath}.tmp.${process.pid}`;
            writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf-8');
            renameSync(tmp, this.memberPath);
        } catch {}
    }

    readActiveMembers(includeSelf = false) {
        if (!isAdaptiveMoveEnabled()) return [];
        const nowSec = Math.floor(Date.now() / 1000);
        const members = [];
        try {
            if (!existsSync(this.botsRoot)) return [];
            for (const fname of readdirSync(this.botsRoot)) {
                if (!fname.startsWith('guild_member_') || !fname.endsWith('.json')) continue;
                const fpath = path.join(this.botsRoot, fname);
                try {
                    const data = JSON.parse(readFileSync(fpath, 'utf-8'));
                    if (!data?.name) continue;
                    if (!includeSelf && data.name === this.name) continue;
                    if (nowSec - (data.updated_ts || 0) > ACTIVE_TTL_SEC) continue;
                    members.push(data);
                } catch {}
            }
        } catch {}
        members.sort((a, b) => a.name.localeCompare(b.name));
        return members;
    }

    /**
     * Funde na memória local do `DecisionEngine` os baús e hotspots mais recentes
     * descobertos pelos companheiros da guilda!
     */
    syncSharedKnowledgeToEngine(decisionEngine) {
        if (!decisionEngine?.state) return [];
        const allies = this.readActiveMembers(false);
        if (allies.length === 0) return [];

        let chestUpdated = false;
        decisionEngine.state.chests_by_pos = decisionEngine.state.chests_by_pos || {};
        decisionEngine.state.resource_hotspots = decisionEngine.state.resource_hotspots || {};

        for (const ally of allies) {
            for (const [posKey, entry] of Object.entries(ally.chests_by_pos || {})) {
                const localEntry = decisionEngine.state.chests_by_pos[posKey];
                if (!localEntry || (entry?.ts || 0) > (localEntry.ts || 0)) {
                    decisionEngine.state.chests_by_pos[posKey] = entry;
                    chestUpdated = true;
                }
            }
            for (const [resName, hot] of Object.entries(ally.resource_hotspots || {})) {
                const localHot = decisionEngine.state.resource_hotspots[resName];
                if (!localHot || (hot?.ts || 0) > (localHot.ts || 0)) {
                    decisionEngine.state.resource_hotspots[resName] = hot;
                }
            }
        }

        if (chestUpdated) {
            const merged = {};
            for (const entry of Object.values(decisionEngine.state.chests_by_pos)) {
                for (const [itemName, cnt] of Object.entries(entry?.items || {})) {
                    merged[itemName] = (merged[itemName] || 0) + cnt;
                }
            }
            decisionEngine.state.home_chest_contents = merged;
        }
        return allies;
    }

    formatGuildHUD(botPos = null) {
        const allies = this.readActiveMembers(false);
        const radios = this.readRecentRadio(4);
        if (allies.length === 0 && radios.length === 0) return '';

        const lines = ['\nCOOPERATIVE GUILD BOARD (COMMON GOOD & TEAM EVOLUTION):'];
        lines.push(`- Your Guild Role (${this.name}): ${this.getRoleDescription()}${this.claimedTask ? ` | Your Claimed Task: "${this.claimedTask}"` : ''}`);
        for (const a of allies) {
            const p = a.pos ? `(${a.pos.x},${a.pos.y},${a.pos.z})` : '(?)';
            const dist = (botPos && a.pos)
                ? `${Math.round(Math.hypot(botPos.x - a.pos.x, botPos.y - a.pos.y, botPos.z - a.pos.z))}m`
                : '?m';
            const gb = a.gear_and_bag || {};
            const needsStr = gb.needs?.length ? `needs=[${gb.needs.join(',')}]` : 'needs=none';
            const surpStr = gb.surplus?.length ? `surplus=[${gb.surplus.join(',')}]` : '';
            const taskStr = a.claimed_task ? `task="${a.claimed_task.slice(0, 70)}"` : `act=${a.current_action}`;
            lines.push(
                `- Ally ${a.name} @${p} (${dist}, HP=${a.hp}/20, Food=${a.food}/20, pick=${gb.pick || 'none'}${gb.has_shield ? '+shield' : ''}): ${taskStr} | ${needsStr}${surpStr ? ' ' + surpStr : ''}`
            );
        }
        if (radios.length > 0) {
            const radioSummary = radios
                .map(r => `${r.from}: "${r.text}"`)
                .join(' | ');
            lines.push(`- Recent Guild Radio: ${radioSummary}`);
        }

        // Matchmaking Cooperativo Automático entre os 5 Cérebros:
        const myBag = this._summarizeInventory(this.agent?.bot);
        const synergies = [];
        for (const a of allies) {
            const agb = a.gear_and_bag || {};
            const aNeeds = agb.needs || [];
            if (aNeeds.includes('cooked_food') && myBag.cooked_food >= 4) {
                synergies.push(`${a.name} needs cooked food and you have ${myBag.cooked_food} -> talk via !teamChat and !shareWithAlly("${a.name}", "cooked_porkchop", 2)`);
            }
            if ((aNeeds.includes('iron_pickaxe') || aNeeds.includes('shield') || aNeeds.includes('weapon')) && (myBag.iron_ingot + myBag.raw_iron) >= 3) {
                synergies.push(`${a.name} needs [${aNeeds.join(',')}] and you have iron -> forge via !forgeTeamGear and tell ${a.name} via !teamChat!`);
            }
        }
        if (synergies.length > 0) {
            lines.push(`- Team Synergy Opportunities: ${synergies.slice(0, 2).join(' ; ')}`);
        }

        // Placar Vivo de Sobrevivência Evolucionária & Defesa Coletiva (Zero-Idle)
        const allMembers = [
            { name: this.name, gear_and_bag: myBag },
            ...allies,
        ];
        const totalTeam = allMembers.length;
        const armedCount = allMembers.filter(m => (m.gear_and_bag?.sword || 'none') !== 'none' || (m.gear_and_bag?.axe || 'none') !== 'none').length;
        const shieldCount = allMembers.filter(m => Boolean(m.gear_and_bag?.has_shield)).length;
        const ironPickCount = allMembers.filter(m => m.gear_and_bag?.pick === 'iron_pickaxe' || m.gear_and_bag?.pick === 'diamond_pickaxe').length;
        const armorSum = allMembers.reduce((s, m) => s + (m.gear_and_bag?.armor_pieces || 0), 0);
        const foodSum = allMembers.reduce((s, m) => s + (m.gear_and_bag?.cooked_food || 0), 0);

        // Diagnóstico Físico Real do Mundo (Folhas Voando, Baús Duplos vs Solteiros e Estoques)
        const bot = this.agent?.bot;
        let worldAuditLine = '';
        let specialistOrder = '';
        if (bot?.entity?.position && typeof bot.findBlocks === 'function') {
            try {
                const villageCenter = new Vec3(0, 64, 217);
                const canopy = scanFloatingCanopiesNear(bot, villageCenter, 34);
                const chestPositions = bot.findBlocks({
                    point: new Vec3(-4, 64, 214),
                    matching: b => Boolean(b && b.name === 'chest'),
                    maxDistance: 18,
                    count: 24,
                });
                let doubleChestHalves = 0;
                let singleChests = 0;
                for (const cp of chestPositions) {
                    const pr = bot.blockAt(cp)?.getProperties?.() || {};
                    if (pr.type === 'left' || pr.type === 'right') doubleChestHalves++;
                    else singleChests++;
                }
                const doubleChestsCount = Math.floor(doubleChestHalves / 2);
                const chestTotals = this.agent?.decision_engine?.state?.home_chest_contents || {};
                const chestCooked = COOKED_FOOD_KEYS.reduce((s, k) => s + (chestTotals[k] || 0), 0);
                const chestIron = (chestTotals.iron_ingot || 0) + (chestTotals.raw_iron || 0);
                const personalBeds = countInstalledPersonalBeds(bot);
                const myBedSpec = getPersonalBedSpec(this.name);
                const tod = bot.time?.timeOfDay ?? 0;
                const nightNow = isSleepableNight(bot) || (tod >= 12450 && tod <= 23450);
                const duskSoon = !nightNow && tod >= 11600 && tod < 12450;

                worldAuditLine = `- ESTATE & HOUSE AUDIT: TimeOfDay=${tod} (${nightNow ? 'NIGHT - SLEEP TIME!' : (duskSoon ? 'DUSK - RETURN TO ESTATE!' : 'DAYTIME')}) | PersonalBeds=${personalBeds}/6 | YourPersonalBed=${myBedSpec.label} | FloatingLogs=${canopy.orphanLogs.length} | FloatingLeaves=${canopy.floatingLeaves.length} | DoubleChests(54-slot)=${doubleChestsCount} | MisalignedSingleChests=${singleChests} | ChestCookedFood=${chestCooked} | ChestIron=${chestIron}`;

                if (nightNow) {
                    specialistOrder = `- MANDATORY NIGHT DIRECTIVE (ANOITECEU NO SÍTIO!): Everyone MUST sleep at night so Phantoms never spawn! Stop outdoor tasks IMMEDIATELY and sleep in YOUR OWN PERSONAL BED (${myBedSpec.label}) inside the spacious Casa Grande by calling !goToBed() right now!`;
                } else if (duskSoon) {
                    specialistOrder = `- DUSK RALLY DIRECTIVE (ENTARDECER t=${tod}): Sunset has arrived! Wrap up outdoor/underground work right now, return inside the Sítio Grande, deposit/equip at the Workshop Pergola (-4, 64, 208) via !equipBestFromGuildChests(), and get ready next to the Casa Grande (-5, 64, 215) to sleep in ${myBedSpec.label} at nightfall!`;
                } else if (this.name === 'Antigravity') {
                    specialistOrder = (canopy.orphanLogs.length > 0 || canopy.floatingLeaves.length > 0)
                        ? `- YOUR SPECIALIST PRIORITY NOW (Antigravity - Country Estate Architect & Forester): ${canopy.orphanLogs.length} orphan logs and ${canopy.floatingLeaves.length} floating leaves detected outside the Sítio! Run !cleanFloatingCanopiesAndTerrain(40) RIGHT NOW to remove floating leaves/logs and any stray 1x1 pillars (keep the Sítio hills, planters and trees pristine!), then equip upgrades via !equipBestFromGuildChests()!`
                        : `- YOUR SPECIALIST PRIORITY NOW (Antigravity - Country Estate Architect & Forester): Sítio Grande, spacious Casa Grande, hill & flowerbeds are clean! Equip upgrades with !equipBestFromGuildChests(), harvest whole trees cleanly OUTSIDE the estate fence (beyond x<-22 or x>23) leaving zero floating leaves or pillars, and supply the Wood/Stone Double Chests!`;
                } else if (this.name === 'Iris' || this.agent.prompter?.profile?.role_id === 'quartermaster_artesa') {
                    const humanPartner = (process.env.MINDCRAFT_HUMAN_PLAYER || 'Renan_kakinho').trim() || 'Renan_kakinho';
                    specialistOrder = (personalBeds < 6)
                        ? `- YOUR SPECIALIST PRIORITY NOW (${this.name} - Quartermaster & Bed Guardian): Only ${personalBeds}/6 personal beds are installed in the spacious Casa Grande! Run !craftGuildComfortAndBeds(6) RIGHT NOW so every resident (${humanPartner} + all agents) has their own bed, then organize all 5 Double Chests with !organizeGuildDoubleChests()!`
                        : (singleChests > 0 || doubleChestsCount < 5)
                            ? `- YOUR SPECIALIST PRIORITY NOW (Iris - Double-Chest Quartermaster): ${singleChests} chest(s) are still single/misaligned (Double Chests=${doubleChestsCount}/5)! Run !organizeGuildDoubleChests() RIGHT NOW to keep all 5 canonical 54-slot Double Chests aligned & sorted [Ores | Gear | Food | Wood]!`
                            : `- YOUR SPECIALIST PRIORITY NOW (Iris - Double-Chest Quartermaster): 6/6 personal beds ready and 5/5 Double Chests aligned! Keep warehouses sorted with !organizeGuildDoubleChests(), refine glass/paper/bone_meal with !craftGuildComfortAndBeds(6), and equip upgrades via !equipBestFromGuildChests()!`;
                } else if (this.name === 'Atlas') {
                    const myIronTotal = (myBag.iron_ingot || 0) + (myBag.raw_iron || 0) + chestIron;
                    specialistOrder = myIronTotal >= 3
                        ? `- YOUR SPECIALIST PRIORITY NOW (Atlas - Mining & Master Blacksmith): ${myIronTotal} iron available! Run !forgeTeamGear RIGHT NOW to smelt & craft iron pickaxes (${ironPickCount}/${totalTeam}), iron swords, shields (${shieldCount}/${totalTeam}) and full iron armor (${armorSum}/${totalTeam * 4}) into the Gear Double Chest, then expand the Organized 3x3 Mine (-32, 64, 206) with !buildOrganizedMine(-32, 64, 206)!`
                        : `- YOUR SPECIALIST PRIORITY NOW (Atlas - Mining & Master Blacksmith): Guild needs iron & diamonds for full armor (${armorSum}/${totalTeam * 4}) and tools! Expand the Organized 3x3 Mine (-32, 64, 206) with !buildOrganizedMine(-32, 64, 206) or !mineResourcesExpedition(10) (NEVER dig 1x2 rat tunnels!), then return to run !forgeTeamGear!`;
                } else if (this.name === 'Flora') {
                    specialistOrder = `- YOUR SPECIALIST PRIORITY NOW (Flora - Chief Agronomist, Gardener & Nutritionist): Keep cooked food abundant (chests=${chestCooked}, bags=${foodSum})! Equip upgrades via !equipBestFromGuildChests(), cultivate & irrigate the fenced Sítio Farm with !buildCommunityFarm(14, 64, 218), hunt & cook meat/bread outside the Sítio with !huntFoodDaytime(6), and stock the Food Double Chest (-6, 64, 209)!`;
                } else if (this.name === 'Orion') {
                    specialistOrder = canopy.orphanLogs.length > 2
                        ? `- YOUR SPECIALIST PRIORITY NOW (Orion - Estate Ranger & Defense Scout): Equip upgrades via !equipBestFromGuildChests(), clear outer floating canopies & stray pillars with !cleanFloatingCanopiesAndTerrain(42), patrol outside the Sítio fence with !patrolAndLightPerimeter(-2, 64, 216, 23), and prospect coal_ore/iron_ore/clay!`
                        : `- YOUR SPECIALIST PRIORITY NOW (Orion - Estate Ranger & Defense Scout): Equip best armor/sword/shield via !equipBestFromGuildChests(), patrol outside the Sítio fence with !patrolAndLightPerimeter(-2, 64, 216, 23), and go on resource scouting runs (!mineResourcesExpedition(8) or clay/sand/coal collection)!`;
                }
            } catch {}
        }

        lines.push(
            `- EVOLUTIONARY SURVIVAL & DEFENSE SCORE (${totalTeam} agents): Armed=${armedCount}/${totalTeam} | Shields=${shieldCount}/${totalTeam} | IronPicks=${ironPickCount}/${totalTeam} | ArmorPieces=${armorSum}/${totalTeam * 4} | BagCookedFood=${foodSum}`
        );
        if (worldAuditLine) lines.push(worldAuditLine);
        if (specialistOrder) lines.push(specialistOrder);
        lines.push(
            '- COUNTRY ESTATE & NIGHT SLEEP RULES: (1) IF IT IS NIGHT (TimeOfDay >= 12545), ALL AGENTS GO SLEEP IN THEIR OWN PERSONAL BED (!goToBed()) inside the spacious Casa Grande — NEVER stay outside spawning Phantoms and NEVER place blocks/pillars to climb or attack Phantoms; (2) Keep the entire Sítio Grande (-21..22, z=192..236: spacious house, scenic north hill, flowerbeds/canteiros, orchard trees & fenced farm) clean, organized, and undamaged; (3) Store items in the 5 aligned 54-slot Double Chests by category; (4) Call !equipBestFromGuildChests() periodically!'
        );
        return lines.join('\n');
    }
}
