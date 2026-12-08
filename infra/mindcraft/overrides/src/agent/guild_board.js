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
import { scanFloatingCanopiesNear } from './library/skills.js';

const ACTIVE_TTL_SEC = 90;

const ROLE_BY_NAME = {
    Antigravity: 'Engenheiro de Terreno, Paisagista & Mestre de Fortificações (limpeza de folhas voando, nivelamento do terreno, Torres de Vigia e madeira sustentável)',
    Atlas: 'Chefe de Expedição Mineral & Mestre Armeiro (mineração profunda de ferro/carvão/diamante e forja contínua de armaduras, espadas, escudos e picaretas)',
    Flora: 'Agrônoma-Chefe, Caçadora & Nutricionista (horta irrigada 24/24, produção farta de carnes assadas e pães para os 5 agentes)',
    Orion: 'Batedor de Recursos, Guarda-Florestal & Comandante de Defesa (ronda iluminada, prospecção mineral/superficial e apoio na limpeza de copas)',
    Iris: 'Quartermaster de Baús Duplos & Intendente (formação de Baús Duplos de 54 slots alinhados, organização temática por categoria, 5 camas e vidros)',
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
        const snapshot = {
            name: this.name,
            role: this.getRoleDescription(),
            updated_ts: Math.floor(now / 1000),
            pos: pos ? { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) } : null,
            hp: Math.round(bot?.health ?? 20),
            food: Math.round(bot?.food ?? 20),
            current_action: this.agent?.isIdle?.() ? 'Idle' : (this.agent?.actions?.currentActionLabel || 'active'),
            claimed_task: this.claimedTask || dec?.state?.active_mission?.slice(0, 120) || '',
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

                worldAuditLine = `- VILLAGE PHYSICAL KNOWLEDGE AUDIT: FloatingLogs=${canopy.orphanLogs.length} | FloatingLeaves=${canopy.floatingLeaves.length} | DoubleChests(54-slot)=${doubleChestsCount} | MisalignedSingleChests=${singleChests} | ChestCookedFood=${chestCooked} | ChestIron=${chestIron}`;

                if (this.name === 'Antigravity') {
                    specialistOrder = (canopy.orphanLogs.length > 0 || canopy.floatingLeaves.length > 0)
                        ? `- YOUR SPECIALIST PRIORITY NOW (Antigravity - Terrain & Fortifications): ${canopy.orphanLogs.length} orphan logs and ${canopy.floatingLeaves.length} floating leaves are hovering near the village! Run !cleanFloatingCanopiesAndTerrain(36) RIGHT NOW to clear all floating leaves/logs and level the terrain, then build !buildWatchtower(-11, 64, 211) and equip upgrades via !equipBestFromGuildChests()!`
                        : `- YOUR SPECIALIST PRIORITY NOW (Antigravity - Terrain & Fortifications): Terrain canopies clean! Equip upgrades with !equipBestFromGuildChests(), build watchtowers (!buildWatchtower(-11, 64, 211) / !buildWatchtower(9, 64, 211)), harvest whole trees cleanly and supply Wood/Stone Double Chests!`;
                } else if (this.name === 'Iris') {
                    specialistOrder = (singleChests > 0 || doubleChestsCount < 4)
                        ? `- YOUR SPECIALIST PRIORITY NOW (Iris - Double-Chest Quartermaster): ${singleChests} chest(s) are still single/misaligned (only ${doubleChestsCount} true Double Chests)! Run !organizeGuildDoubleChests() RIGHT NOW to merge them into aligned 54-slot Double Chests, purge junk, and sort all items by category [Ores | Gear | Food | Wood], then complete 5 beds with !craftGuildComfortAndBeds(5)!`
                        : `- YOUR SPECIALIST PRIORITY NOW (Iris - Double-Chest Quartermaster): Keep all Double Chests sorted with !organizeGuildDoubleChests(), finish 5/5 beds (!craftGuildComfortAndBeds(5)), smelt glass, and craft torches/shields for the team!`;
                } else if (this.name === 'Atlas') {
                    const myIronTotal = (myBag.iron_ingot || 0) + (myBag.raw_iron || 0) + chestIron;
                    specialistOrder = myIronTotal >= 3
                        ? `- YOUR SPECIALIST PRIORITY NOW (Atlas - Mining & Master Blacksmith): ${myIronTotal} iron available! Run !forgeTeamGear RIGHT NOW to smelt & craft iron pickaxes (${ironPickCount}/${totalTeam}), iron swords, shields (${shieldCount}/${totalTeam}) and full iron armor (${armorSum}/${totalTeam * 4}) into the Gear Double Chest, then go back underground with !mineResourcesExpedition(10)!`
                        : `- YOUR SPECIALIST PRIORITY NOW (Atlas - Mining & Master Blacksmith): Guild needs iron & diamonds for full armor (${armorSum}/${totalTeam * 4}) and tools! Run !mineResourcesExpedition(10) to extract iron_ore, coal_ore & diamond_ore, then return to run !forgeTeamGear!`;
                } else if (this.name === 'Flora') {
                    specialistOrder = `- YOUR SPECIALIST PRIORITY NOW (Flora - Chief Agronomist & Nutritionist): Keep cooked food abundant (chests=${chestCooked}, bags=${foodSum})! Equip upgrades via !equipBestFromGuildChests(), cultivate & irrigate 24/24 plots with !buildCommunityFarm(9, 64, 217), hunt & cook meat/bread with !huntFoodDaytime(6), and stock the Plaza West Food Double Chest (-6, 64, 209)!`;
                } else if (this.name === 'Orion') {
                    specialistOrder = canopy.orphanLogs.length > 2
                        ? `- YOUR SPECIALIST PRIORITY NOW (Orion - Scout, Forester & Defense Guard): Equip upgrades via !equipBestFromGuildChests(), help clear outer floating tree canopies with !cleanFloatingCanopiesAndTerrain(38), patrol & light the perimeter with !patrolAndLightPerimeter(-2, 64, 214, 18), and prospect surface coal_ore/iron_ore/clay!`
                        : `- YOUR SPECIALIST PRIORITY NOW (Orion - Scout, Forester & Defense Guard): Equip best armor/sword/shield via !equipBestFromGuildChests(), run !patrolAndLightPerimeter(-2, 64, 214, 18), and go on resource scouting runs (!mineResourcesExpedition(8) or clay/sand/coal collection) to feed Atlas & Iris!`;
                }
            } catch {}
        }

        lines.push(
            `- EVOLUTIONARY SURVIVAL & DEFENSE SCORE (${totalTeam} agents): Armed=${armedCount}/${totalTeam} | Shields=${shieldCount}/${totalTeam} | IronPicks=${ironPickCount}/${totalTeam} | ArmorPieces=${armorSum}/${totalTeam * 4} | BagCookedFood=${foodSum}`
        );
        if (worldAuditLine) lines.push(worldAuditLine);
        if (specialistOrder) lines.push(specialistOrder);
        lines.push(
            '- DIVISION OF LABOR & MINECRAFT MASTERY RULES: (1) Never duplicate a teammate\'s specialty — follow YOUR SPECIALIST PRIORITY above; (2) Never leave floating tree tops (always fell the whole tree or run !cleanFloatingCanopiesAndTerrain); (3) Always store items in the aligned 54-slot Double Chests by category (Plaza North=Ores/Stone, Plaza East=Gear/Armor, Plaza West=Food/Farm, Mansion=Wood/Build); (4) Periodically call !equipBestFromGuildChests() to wear newly forged iron/diamond armor, shields, swords & pickaxes!'
        );
        return lines.join('\n');
    }
}
