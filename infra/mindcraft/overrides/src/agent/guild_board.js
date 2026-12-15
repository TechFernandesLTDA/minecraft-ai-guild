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
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import Vec3 from 'vec3';
import { isAdaptiveMoveEnabled } from './adaptive_nav.js';
import { countInstalledPersonalBeds, getPersonalBedSpec, isSleepableNight, scanFloatingCanopiesNear } from './library/skills.js';

const ACTIVE_TTL_SEC = 90;

const ROLE_BY_NAME = {
    Antigravity: 'Prefeito Metropolitano 5x (700m, 25 Distritos, 8 Eixos) da República Cooperativa da Nova Alvorada & Arquiteto-Chefe (coordena zoneamento, obras cívicas, estética 10/10 e cama Azul em -12,64,224)',
    Atlas: 'Chefe de Expedição Mineral & Mestre Armeiro (Mina Organizada 3x3 em -32,64,206 com !buildOrganizedMine e forja contínua de armaduras, espadas, escudos e picaretas)',
    Flora: 'Agrônoma-Chefe, Jardineira & Nutricionista (horta cercada irrigada 24/24 em 14,64,218, canteiros floridos e pães/carnes assadas para todos)',
    Orion: 'Batedor de Recursos, Guarda-Florestal & Sentinela do Sítio (ronda externa r=23, prospecção mineral/superficial e limpeza de pilares/copas externas)',
    Iris: 'Quartermaster de Baús Duplos & Guardiã das 6 Camas Individuais (5 Baús Duplos de 54 slots alinhados, 6 camas exclusivas na Casa Grande e vidros/decoração)',
};

const HIERARCHY_BY_NAME = {
    Antigravity: { rank: 1, title: 'N1 · Prefeito Metropolitano 5x' },
    Iris: { rank: 2, title: 'N2 · Engenheira-Chefe & Vice-Prefeita' },
    Orion: { rank: 3, title: 'N3 · Zelador-Chefe & Infraestrutura' },
    Atlas: { rank: 3, title: 'N3 · Mestre Minerador & Metalurgia' },
    Flora: { rank: 3, title: 'N3 · Agrônoma-Chefe & Abastecimento' },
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
        this._recentRadioByKey = {};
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
        const now = Date.now();
        const dedupeKey = `${kind}:${clean.toLowerCase()}`;
        if (now - (this._recentRadioByKey[dedupeKey] || 0) < 45000) return;
        this._recentRadioByKey[dedupeKey] = now;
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
            for (const t of ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden']) {
                if (counts[`${t}_${suffix}`]) return `${t}_${suffix}`;
            }
            return 'none';
        };
        const pick = bestTierOf('pickaxe');
        const sword = bestTierOf('sword');
        const axe = bestTierOf('axe');
        const shovel = bestTierOf('shovel');
        const hoe = bestTierOf('hoe');
        const hasShield = Boolean(bot?.inventory?.slots?.[45] || counts.shield);
        const armorPieces = [5, 6, 7, 8].filter(idx => Boolean(bot?.inventory?.slots?.[idx])).length;

        const needs = [];
        if (cookedFood < 3 && (bot?.food ?? 20) <= 16) needs.push('cooked_food');
        if (pick === 'none' || pick === 'wooden_pickaxe') needs.push('stone_or_iron_pickaxe');
        else if (pick === 'stone_pickaxe') needs.push('iron_pickaxe');
        if (axe === 'none' || axe === 'wooden_axe') needs.push('stone_or_iron_axe');
        if (shovel === 'none' || shovel === 'wooden_shovel') needs.push('stone_or_iron_shovel');
        if (sword === 'none' || sword === 'wooden_sword') needs.push('stone_or_iron_sword');
        if (!hasShield) needs.push('shield');
        if (armorPieces < 4) needs.push(`armor(${armorPieces}/4)`);
        for (const it of items) {
            if (!it?.name || !it?.maxDurability) continue;
            if (!/_(pickaxe|axe|shovel)$/.test(it.name)) continue;
            const used = it.durabilityUsed ?? it.nbt?.value?.Damage?.value ?? 0;
            const rem = Math.max(0, it.maxDurability - used);
            if (rem <= 10 && !needs.includes(`low_durability_${it.name}`)) {
                needs.push(`low_durability_${it.name}`);
            }
        }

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
            shovel,
            hoe,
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
        const hInfo = HIERARCHY_BY_NAME[this.name] || { rank: 3, title: 'N3 · Cidadão Cooperativo' };
        const snapshot = {
            name: this.name,
            role: this.getRoleDescription(),
            hierarchy_rank: hInfo.rank,
            hierarchy_title: hInfo.title,
            updated_ts: Number((now / 1000).toFixed(3)),
            pos: pos ? { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) } : null,
            hp: Math.round(bot?.health ?? 20),
            food: Math.round(bot?.food ?? 20),
            current_action: this.agent?.isIdle?.() ? 'Idle' : (this.agent?.actions?.currentActionLabel || 'active'),
            claimed_task: cleanClaim,
            last_radio: this.lastRadioSent,
            gear_and_bag: this._summarizeInventory(bot),
            chests_by_pos: dec?.state?.chests_by_pos || {},
            resource_hotspots: dec?.state?.resource_hotspots || {},
            ...(this.agent?.team_coordinator?.exportSnapshotFields?.() || {}),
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
        // V22.0: Cache mtime+size por arquivo — elimina readFileSync+JSON.parse redundantes com frescor 100% imediato!
        if (!this._fileCache) this._fileCache = new Map();
        const members = [];
        try {
            if (!existsSync(this.botsRoot)) return [];
            for (const fname of readdirSync(this.botsRoot)) {
                if (!fname.startsWith('guild_member_') || !fname.endsWith('.json')) continue;
                const fpath = path.join(this.botsRoot, fname);
                try {
                    const st = statSync(fpath);
                    const cached = this._fileCache.get(fpath);
                    let data;
                    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
                        data = cached.data;
                    } else {
                        data = JSON.parse(readFileSync(fpath, 'utf-8'));
                        this._fileCache.set(fpath, { mtimeMs: st.mtimeMs, size: st.size, data });
                    }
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

        const nowSec = Math.floor(Date.now() / 1000);
        for (const ally of allies) {
            for (const [posKey, entry] of Object.entries(ally.chests_by_pos || {})) {
                const entryTs = Number(entry?.ts || 0);
                // V4.3: ignora snapshots de baús obsoletos (>20 min) para nunca propagar itens fantasma
                if (entryTs > 0 && nowSec - entryTs > 1200) continue;
                const localEntry = decisionEngine.state.chests_by_pos[posKey];
                if (!localEntry || entryTs > Number(localEntry.ts || 0)) {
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
        const radios = this.readRecentRadio(3);
        if (allies.length === 0 && radios.length === 0) return '';

        // V4.1: Guild Board ultra-compacto (-78% tokens, zero duplicação de regras estáticas!)
        const lines = ['GUILD:'];
        const allyParts = [];
        for (const a of allies) {
            const p = a.pos ? `(${a.pos.x},${a.pos.y},${a.pos.z})` : '(?)';
            const gb = a.gear_and_bag || {};
            const act = a.claimed_task ? a.claimed_task.slice(0, 32) : (a.current_action || 'idle');
            const tag = a.name === 'Antigravity' ? 'Mayor' : 'Ally';
            allyParts.push(`${tag} ${a.name}@${p}[HP${a.hp},${gb.pick || 'no'},${act}]`);
        }
        if (allyParts.length > 0) {
            lines.push(allyParts.join(' | '));
        }
        if (radios.length > 0) {
            lines.push(`Radio: ${radios.map(r => `${r.from}:"${r.text.slice(0, 65)}"`).join(' | ')}`);
        }
        const teamLine = this.agent?.team_coordinator?.formatCompactTeamHUD?.() || '';
        if (teamLine) {
            lines.push(teamLine);
        }

        const bot = this.agent?.bot;
        if (bot?.entity?.position) {
            const tod = bot.time?.timeOfDay ?? 0;
            const myBedSpec = getPersonalBedSpec(this.name);
            const nightNow = isSleepableNight(bot) || (tod >= 12450 && tod <= 23450);
            const duskSoon = !nightNow && tod >= 11600 && tod < 12450;
            if (nightNow) {
                lines.push(`NOITE(t=${tod})! Durma AGORA na sua cama (${myBedSpec.label}) com !goToBed()!`);
            } else if (duskSoon) {
                lines.push(`ENTARDECER(t=${tod}, ainda DIA — NÃO use !goToBed antes de t=12545; apenas aproxime-se do Sítio!)`);
            }
        }
        return lines.join('\n');
    }
}
