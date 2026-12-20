/**
 * DecisionEngine — Motor de Decisão Tático e Hierárquico (opt-in via MINDCRAFT_ADAPTIVE_MOVE=1).
 *
 * Resolve 5 gargalos estruturais da tomada de decisão em agentes Mineflayer/MindCraft:
 *   1. `TurnArbitrator`: serializa ciclos de decisão em `agent.handleMessage`, coalescendo
 *      eventos `system` concorrentes e dando preempção imediata a mensagens humanas;
 *   2. `CraftPlannerDAG`: resolve recursivamente sub-receitas determinísticas (`log -> planks
 *      -> stick / crafting_table`) dentro de um único `!craftRecipe`, reduzindo cadeias de
 *      4-5 turnos de LLM para 1 turno;
 *   3. `ActionPolicyGuard`: crítico pré/pós-ação que promove automaticamente ferramentas
 *      inferiores (`wooden_* -> stone_* -> iron_*`) quando há material na mochila, executa
 *      auto-alimentação preventiva quando ferido, bloqueia loops repetitivos (`2x` falha
 *      idêntica) e registra estatísticas empíricas por comando em `decision_state.json`;
 *   4. `runPlan`: executor multi-passo com *fail-fast* (`!runPlan("cmd1 | cmd2 | cmd3")`)
 *      para concluir sequências determinísticas curtas num único turno;
 *   5. `TacticalHUD` + `PartnerGoalTracker`: sintetiza ameaças, ciclo solar, equipamento,
 *      oportunidades de upgrade e quadro de pedidos ativos do parceiro humano no prompt.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { getRemainingDurability, isAdaptiveMoveEnabled, shouldSaveTool } from './adaptive_nav.js';
import { JevClient } from './jev_client.js';
import { getSharedCityBacklog } from './city_backlog.js';
import {
    TURN_EVALUATION_QUESTIONS,
    COMMAND_AUDIT_QUESTIONS,
    evaluateTurnTruthTable,
    evaluateAuditTruthTable,
} from './jev_questions.js';
import * as mc from '../utils/mcdata.js';
import {
    findCraftableNow,
    getCraftingIndex,
    planRecursiveCraft,
    resolveItemAlias,
} from './crafting_encyclopedia.js';
import { getSharedKnowledgeLedger } from './ecology_codex.js';
import * as world from './library/world.js';
import {
    OPERATIONAL_RADIUS_3X,
    SITIO_GRANDE_UNDERGROUND_NO_DIG,
    CORE_VILLAGE_UNDERGROUND_NO_DIG,
    NORTH_RAVINE_RESERVE,
    OFFSITE_MINING_DISTRICT,
    CASA_VEGA_LOT,
    isProtectedUnderground,
    isNorthRavineReserve,
    isMayor,
} from './urban_master_plan.js';
import { UGLY_UPPER_WALL_BLOCKS } from './viniccius_davi_codex.js';

const OFFSITE_MINE_ANCHOR = OFFSITE_MINING_DISTRICT.anchor;
const OFFSITE_MINE_GOTO = `!goToCoordinates(${OFFSITE_MINE_ANCHOR.x}, ${OFFSITE_MINE_ANCHOR.y}, ${OFFSITE_MINE_ANCHOR.z}, 4)`;
const OFFSITE_MINE_PORTAL = `!buildOrganizedMine(${OFFSITE_MINE_ANCHOR.x}, ${OFFSITE_MINE_ANCHOR.y}, ${OFFSITE_MINE_ANCHOR.z})`;

const UNDERGROUND_DIG_BLOCKS = new Set([
    'stone', 'deepslate', 'cobblestone', 'cobbled_deepslate', 'dirt', 'coarse_dirt',
    'grass_block', 'gravel', 'andesite', 'diorite', 'granite', 'tuff', 'sand', 'sandstone',
    'red_sand', 'mud', 'clay',
]);

const UGLY_RAVINE_BLOCKS = new Set([
    'cobblestone', 'cobbled_deepslate', 'dirt', 'coarse_dirt', 'netherrack', 'gravel',
    'sand', 'sandstone', 'andesite', 'granite', 'diorite', 'mud', 'tuff', 'deepslate',
]);

const RAVINE_ALLOWED_NATURAL_RE = /(?:_fence|_wall|_stairs|_slab|_gate|_log|_planks|_leaves|_sapling|^lantern$|^torch$|^soul_lantern$|^glass_pane$|^ladder$|^grass_block$|^moss_|^poppy$|^dandelion$|^cornflower$|^oxeye_daisy$|^azure_bluet$|^allium$|^tulip)/i;

const RESTORATION_EXEMPT_CMDS = new Set([
    '!goToSurface', '!goToBed', '!clearVillageDebris', '!healTerrainAndCanopies',
    '!cleanRoofAndHoles', '!pruneFloatingTreesAndBlocks', '!buildRavineSpiralStaircase',
    '!buildFootbridge',
]);

function isInsideBoxXZ(x, z, box) {
    const nx = Number(x);
    const nz = Number(z);
    if (!Number.isFinite(nx) || !Number.isFinite(nz) || !box) return false;
    return nx >= box.minX && nx <= box.maxX && nz >= box.minZ && nz <= box.maxZ;
}

const botToDecision = new WeakMap();

const SAFE_FOODS = [
    'cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_salmon', 'cooked_cod',
    'bread', 'baked_potato', 'golden_carrot', 'apple', 'carrot',
    'porkchop', 'beef', 'mutton', 'melon_slice', 'sweet_berries',
];

const WOOD_FAMILIES = [
    { log: 'oak_log', planks: 'oak_planks' },
    { log: 'spruce_log', planks: 'spruce_planks' },
    { log: 'birch_log', planks: 'birch_planks' },
    { log: 'jungle_log', planks: 'jungle_planks' },
    { log: 'acacia_log', planks: 'acacia_planks' },
    { log: 'dark_oak_log', planks: 'dark_oak_planks' },
    { log: 'cherry_log', planks: 'cherry_planks' },
    { log: 'mangrove_log', planks: 'mangrove_planks' },
    { log: 'pale_oak_log', planks: 'pale_oak_planks' },
];

const TOOL_UPGRADE_COSTS = {
    pickaxe: 3,
    axe: 3,
    shovel: 1,
    sword: 2,
    hoe: 2,
};

// Melhoria #1 (Dave Mark IAUS — Infinite Axis Utility System com Fator de Compensação)
const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

export const Curves = {
    linear: (x) => clamp01(x),
    quadratic: (x, k = 2) => Math.pow(clamp01(x), k),
    logistic: (x, k = 10, c = 0.5) => 1 / (1 + Math.exp(-k * (clamp01(x) - c))),
    inverse: (x, k = 1) => 1 - Math.pow(clamp01(x), k),
};

export function scoreIAUS(considerations = [], weight = 1.0) {
    if (!Array.isArray(considerations) || considerations.length === 0) return 0;
    let prod = 1.0;
    for (const raw of considerations) {
        const c = clamp01(raw);
        if (c <= 0) return 0;
        prod *= c;
    }
    const n = considerations.length;
    const modFactor = n > 1 ? (1 - 1 / n) : 0;
    const makeup = (1 - prod) * modFactor;
    return clamp01(weight * (prod + makeup * prod));
}

// Melhoria #3 & #7 (GOAP Harvest Tier Preconditions + Optimus-1 HDKG Tech-Tree Edges)
export const PICKAXE_TIER_RANK = {
    none: 0,
    wooden: 1,
    golden: 1,
    stone: 2,
    copper: 2,
    iron: 3,
    diamond: 4,
    netherite: 5,
};

const RANK_TO_PICKAXE = {
    1: 'wooden_pickaxe',
    2: 'stone_pickaxe',
    3: 'iron_pickaxe',
    4: 'diamond_pickaxe',
};

export const HARVEST_MIN_TIER = {
    stone: 1,
    cobblestone: 1,
    andesite: 1,
    diorite: 1,
    granite: 1,
    coal_ore: 1,
    deepslate_coal_ore: 1,
    copper_ore: 1,
    deepslate_copper_ore: 1,
    iron_ore: 2,
    deepslate_iron_ore: 2,
    lapis_ore: 2,
    deepslate_lapis_ore: 2,
    gold_ore: 3,
    deepslate_gold_ore: 3,
    redstone_ore: 3,
    deepslate_redstone_ore: 3,
    diamond_ore: 3,
    deepslate_diamond_ore: 3,
    emerald_ore: 3,
    deepslate_emerald_ore: 3,
    obsidian: 4,
    ancient_debris: 4,
};

export const SMELT_EDGES = {
    iron_ingot: { raw: 'raw_iron', ore: 'iron_ore' },
    copper_ingot: { raw: 'raw_copper', ore: 'copper_ore' },
    gold_ingot: { raw: 'raw_gold', ore: 'gold_ore' },
    glass: { raw: 'sand', ore: 'sand' },
    stone: { raw: 'cobblestone', ore: 'stone' },
    cooked_porkchop: { raw: 'porkchop' },
    cooked_beef: { raw: 'beef' },
    cooked_mutton: { raw: 'mutton' },
    cooked_chicken: { raw: 'chicken' },
    charcoal: { raw: 'oak_log' },
};

const BLOCK_DROP_ALIASES = {
    stone: ['cobblestone', 'stone'],
    cobblestone: ['cobblestone'],
    grass_block: ['dirt', 'grass_block'],
    coal_ore: ['coal'],
    deepslate_coal_ore: ['coal'],
    iron_ore: ['raw_iron'],
    deepslate_iron_ore: ['raw_iron'],
    copper_ore: ['raw_copper'],
    deepslate_copper_ore: ['raw_copper'],
    gold_ore: ['raw_gold'],
    deepslate_gold_ore: ['raw_gold'],
    diamond_ore: ['diamond'],
    deepslate_diamond_ore: ['diamond'],
};

const FAILURE_PATTERNS = [
    'unable to reach',
    'could not find',
    'you do not have',
    "don't have",
    'failed to',
    'no ',
    'cannot ',
    'invalid ',
    'error:',
    'requires a crafting table',
    'not a command',
];

const FATAL_OR_NOOP_PATTERNS = [
    'actionwatchdogtimeout',
    'action interrupted/failed',
    'digtimeout',
    'zero_work_done',
    'no_op_sector_clean',
    '0 elementos decorativos instalados',
    '0 blocos de água vazada',
    'demolidos=0 blocos, buracos_tapados=0',
    '0 operações concluídas',
    '0 blocos/postes/flores instalados',
    'collected 0 ',
];

export function isActionFailureOutput(output) {
    if (!output || typeof output !== 'string') return false;
    const lower = output.toLowerCase();
    if (FATAL_OR_NOOP_PATTERNS.some(pat => lower.includes(pat))) {
        return true;
    }
    if (lower.includes('successfully') || lower.includes('you have reached') || lower.includes('placed ') || lower.includes('collected ') || lower.includes('dug walkable staircase')) {
        return false;
    }
    return FAILURE_PATTERNS.some(pat => lower.includes(pat));
}

export function getDecisionEngine(botOrAgent) {
    if (!isAdaptiveMoveEnabled() || !botOrAgent) return null;
    if (botOrAgent.decision_engine) return botOrAgent.decision_engine;
    return botToDecision.get(botOrAgent) || null;
}

export function registerDecisionEngine(agent) {
    if (!isAdaptiveMoveEnabled()) return null;
    return new DecisionEngine(agent);
}

/**
 * Seleciona automaticamente o melhor upgrade de ferramenta quando o LLM pede `wooden_*`
 * (ou `stone_*`) mas o inventário já contém `iron_ingot` ou `cobblestone`/`cobbled_deepslate`.
 */
export function selectUpgradedToolTarget(itemName, invCounts) {
    if (!itemName || !invCounts) return itemName;
    const match = /^(wooden|stone|iron)_(pickaxe|axe|shovel|sword|hoe)$/.exec(itemName);
    if (!match) return itemName;
    const [, curTier, kind] = match;
    const needed = TOOL_UPGRADE_COSTS[kind] || 3;

    const planksTotal = Object.entries(invCounts)
        .filter(([k]) => k.endsWith('_planks'))
        .reduce((s, [, v]) => s + v, 0);
    const logsTotal = Object.entries(invCounts)
        .filter(([k]) => k.endsWith('_log'))
        .reduce((s, [, v]) => s + v, 0);
    const sticksAvailable = (invCounts.stick || 0) + Math.floor((planksTotal + logsTotal * 4) / 2) * 4;
    if (sticksAvailable < 2) return itemName;

    const diamondCount = invCounts.diamond || 0;
    if (diamondCount >= needed) {
        return `diamond_${kind}`;
    }
    const ironCount = invCounts.iron_ingot || 0;
    if (ironCount >= needed && (curTier === 'wooden' || curTier === 'stone')) {
        return `iron_${kind}`;
    }
    if (curTier === 'wooden') {
        const stoneCount = (invCounts.cobblestone || 0) + (invCounts.cobbled_deepslate || 0) + (invCounts.blackstone || 0);
        if (stoneCount >= needed) {
            return `stone_${kind}`;
        }
    }
    return itemName;
}

/**
 * V8.0 FULL RECURSIVE CRAFT DAG:
 * Resolve recursivamente TODAS as sub-receitas intermediárias (até 6 níveis sobre as 803+ receitas
 * do `minecraft-data` — ex.: `sugar_cane -> paper -> book -> bookshelf`, `iron_ingot -> iron_nugget`
 * + `log -> planks -> stick -> torch` -> `lantern`, `string -> white_wool -> white_bed`, etc.),
 * além de garantir `crafting_table` quando o alvo ou sub-etapa exigir bancada 3×3!
 */
export async function autoResolveCraftPrerequisites(bot, itemName, num = 1, getInvCountsFn, logFn) {
    if (!bot || bot._inAutoPrereq) return [];
    bot._inAutoPrereq = true;
    const autoSteps = [];

    const craftViaBot = async (targetName, batches, tableBlock = null) => {
        if (batches <= 0) return false;
        const itemId = mc.getItemId(targetName);
        if (!itemId) return false;
        const recs = bot.recipesFor(itemId, null, 1, tableBlock);
        if (!recs || recs.length === 0) return false;
        await bot.craft(recs[0], batches, tableBlock);
        if (typeof bot._syncWindow === 'function') {
            try { await bot._syncWindow(bot.inventory); } catch {}
        }
        autoSteps.push(`${targetName}x${batches}`);
        return true;
    };

    const convertLogsToPlanks = async (minPlanksNeeded, preferredPlank = null) => {
        const inv = getInvCountsFn(bot);
        const families = preferredPlank
            ? WOOD_FAMILIES.filter(f => f.planks === preferredPlank).concat(WOOD_FAMILIES.filter(f => f.planks !== preferredPlank))
            : WOOD_FAMILIES;
        let gained = 0;
        for (const fam of families) {
            if (gained >= minPlanksNeeded) break;
            const haveLogs = inv[fam.log] || 0;
            if (haveLogs <= 0) continue;
            const batches = Math.min(haveLogs, Math.ceil((minPlanksNeeded - gained) / 4));
            if (await craftViaBot(fam.planks, batches, null)) {
                gained += batches * 4;
            }
        }
        return gained;
    };

    try {
        const resolvedName = resolveItemAlias(itemName, bot.version || null);
        const allRecipes = mc.getItemCraftingRecipes(resolvedName);
        if (!allRecipes || allRecipes.length === 0) return autoSteps;

        let inv = getInvCountsFn(bot);
        const plan = planRecursiveCraft(resolvedName, num, inv, {}, { version: bot.version || null, maxDepth: 6 });

        const findNearbyTable = () => {
            try {
                return bot.findBlock?.({
                    matching: b => b && b.name === 'crafting_table',
                    maxDistance: 16,
                }) || null;
            } catch {
                return null;
            }
        };

        // 1. Executa TODOS os passos intermediários (tudo exceto o item-alvo final) na ordem topológica!
        const intermediateSteps = (plan.found && plan.steps.length > 1) ? plan.steps.slice(0, -1) : [];
        for (const step of intermediateSteps) {
            inv = getInvCountsFn(bot);
            let ok = false;
            if (!step.needsTable) {
                ok = await craftViaBot(step.item, step.batches, null);
            }
            if (!ok) {
                const tableBlk = findNearbyTable();
                if (tableBlk && (!bot.entity?.position || bot.entity.position.distanceTo(tableBlk.position) <= 4.5)) {
                    ok = await craftViaBot(step.item, step.batches, tableBlk);
                }
            }
            if (!ok && step.item.endsWith('_planks')) {
                await convertLogsToPlanks(step.produced, step.item);
            }
        }

        // 2. Fallback rápido para `stick` / `_planks` caso alguma sub-receita tenha ficado parcial
        let chosenPlan = allRecipes[0][0];
        inv = getInvCountsFn(bot);
        for (const [p] of allRecipes) {
            const ok = Object.entries(p).every(([ing, cnt]) => {
                if (ing === 'stick' || ing.endsWith('_planks')) return true;
                return (inv[ing] || 0) >= cnt * num;
            });
            if (ok) {
                chosenPlan = p;
                break;
            }
        }
        for (const [ing, cnt] of Object.entries(chosenPlan)) {
            if (ing.endsWith('_planks')) {
                inv = getInvCountsFn(bot);
                const deficit = cnt * num - (inv[ing] || 0);
                if (deficit > 0) await convertLogsToPlanks(deficit, ing);
            }
        }
        if (chosenPlan.stick) {
            inv = getInvCountsFn(bot);
            const stickDeficit = chosenPlan.stick * num - (inv.stick || 0);
            if (stickDeficit > 0) {
                const stickBatches = Math.ceil(stickDeficit / 4);
                const planksNeeded = stickBatches * 2;
                const totalPlanks = Object.entries(inv)
                    .filter(([k]) => k.endsWith('_planks'))
                    .reduce((s, [, v]) => s + v, 0);
                if (totalPlanks < planksNeeded) await convertLogsToPlanks(planksNeeded - totalPlanks);
                await craftViaBot('stick', stickBatches, null);
            }
        }

        // 3. Se o alvo exige crafting_table (3x3) e não há bancada por perto nem na mochila, crafta crafting_table!
        const itemId = mc.getItemId(resolvedName);
        const direct2x2 = bot.recipesFor(itemId, null, 1, null);
        if ((!direct2x2 || direct2x2.length === 0) && resolvedName !== 'crafting_table') {
            inv = getInvCountsFn(bot);
            const nearbyTable = findNearbyTable();
            if (!nearbyTable && (inv.crafting_table || 0) === 0) {
                const reservedPlanks = Object.entries(chosenPlan)
                    .filter(([k]) => k.endsWith('_planks'))
                    .reduce((s, [, v]) => s + v * num, 0);
                let totalPlanks = Object.entries(inv)
                    .filter(([k]) => k.endsWith('_planks'))
                    .reduce((s, [, v]) => s + v, 0);
                if (totalPlanks - reservedPlanks < 4) {
                    await convertLogsToPlanks(4 - Math.max(0, totalPlanks - reservedPlanks));
                }
                await craftViaBot('crafting_table', 1, null);
            }
        }

        if (autoSteps.length > 0 && logFn) {
            logFn(bot, `[AutoCraft DAG v8.0] Prepared intermediates: ${autoSteps.join(' -> ')}.`);
        }
    } catch (err) {
        console.warn('[DecisionEngine] Aviso em autoResolveCraftPrerequisites:', err?.message || err);
    } finally {
        bot._inAutoPrereq = false;
    }
    return autoSteps;
}

export class DecisionEngine {
    constructor(agent) {
        this.agent = agent;
        this.bot = null;
        this.botDir = path.resolve(`./bots/${agent.name}`);
        this.filePath = path.join(this.botDir, 'decision_state.json');
        this.state = this._load();
        this._saveTimer = null;

        // TurnArbitrator state (evita corridas de LLM e coalesce mensagens de sistema)
        this._turnBusy = false;
        this._humanInterrupt = false;
        this._pendingQueue = [];
        this._recentWindow = []; // [{ sig, coarseSig, failed, ts, cmd }]
        this._committedUtilityAxis = 'MISSION_EXECUTION';

        // System-1 Jev 1.14.0 (TypeSafe / Defapi)
        this.jev = new JevClient();
        this.lastJevVerdict = null;
    }

    _load() {
        try {
            if (existsSync(this.filePath)) {
                const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8'));
                if (parsed && parsed.version === 1) {
                    parsed.action_stats = parsed.action_stats || {};
                    parsed.partner_goals = parsed.partner_goals || [];
                    parsed.active_mission = parsed.active_mission || '';
                    parsed.home_chest_contents = parsed.home_chest_contents || {};
                    parsed.chests_by_pos = parsed.chests_by_pos || {};
                    parsed.resource_hotspots = parsed.resource_hotspots || {};
                    parsed.episodic_pool = parsed.episodic_pool || [];
                    parsed.partner_constraints = parsed.partner_constraints || [
                        'Never dig straight down; always use !mineStaircase outside the protected core village.',
                        'Never dig or break blocks of the house floor or walls.',
                        `NEVER dig, mine, or quarry below Y=${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxY} inside Sítio Grande or the core village (${CORE_VILLAGE_UNDERGROUND_NO_DIG.minX}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxX}, z=${CORE_VILLAGE_UNDERGROUND_NO_DIG.minZ}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxZ}). Use Off-Site Mining District at (${OFFSITE_MINE_ANCHOR.x}, ${OFFSITE_MINE_ANCHOR.y}, ${OFFSITE_MINE_ANCHOR.z}).`,
                        `Protect North Ravine Natural Reserve (${NORTH_RAVINE_RESERVE.minX}..${NORTH_RAVINE_RESERVE.maxX}, z=${NORTH_RAVINE_RESERVE.minZ}..${NORTH_RAVINE_RESERVE.maxZ}): no ugly cobble/dirt/pillars; only restoration & natural rim railings/bridges.`,
                        'Build contour roads following terrain elevation (±1 stairs/slabs); NEVER cut straight flat trenches through mountains or hills.',
                    ];
                    return parsed;
                }
            }
        } catch {}
        return {
            version: 1,
            updated_at: new Date().toISOString(),
            action_stats: {},
            partner_goals: [],
            active_mission: '',
            home_chest_contents: {},
            chests_by_pos: {},
            resource_hotspots: {},
            episodic_pool: [],
            partner_constraints: [
                'Never dig straight down; always use !mineStaircase outside the protected core village.',
                'Never dig or break blocks of the house floor or walls.',
                `NEVER dig, mine, or quarry below Y=${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxY} inside Sítio Grande or the core village (${CORE_VILLAGE_UNDERGROUND_NO_DIG.minX}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxX}, z=${CORE_VILLAGE_UNDERGROUND_NO_DIG.minZ}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxZ}). Use Off-Site Mining District at (${OFFSITE_MINE_ANCHOR.x}, ${OFFSITE_MINE_ANCHOR.y}, ${OFFSITE_MINE_ANCHOR.z}).`,
                `Protect North Ravine Natural Reserve (${NORTH_RAVINE_RESERVE.minX}..${NORTH_RAVINE_RESERVE.maxX}, z=${NORTH_RAVINE_RESERVE.minZ}..${NORTH_RAVINE_RESERVE.maxZ}): no ugly cobble/dirt/pillars; only restoration & natural rim railings/bridges.`,
                'Build contour roads following terrain elevation (±1 stairs/slabs); NEVER cut straight flat trenches through mountains or hills.',
            ],
            jev_metrics: null,
            last_death: null,
        };
    }

    scheduleSave() {
        if (this._saveTimer) return;
        this._saveTimer = setTimeout(() => {
            this._saveTimer = null;
            this.flushSync();
        }, 1200);
    }

    flushSync() {
        try {
            mkdirSync(this.botDir, { recursive: true });
            this.state.updated_at = new Date().toISOString();
            const tmp = `${this.filePath}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf-8');
            renameSync(tmp, this.filePath);
        } catch {}
    }

    attachBot(bot) {
        this.bot = bot;
        botToDecision.set(bot, this);
        bot.on?.('death', () => {
            if (bot.entity?.position) {
                const p = bot.entity.position;
                this.state.last_death = {
                    x: Math.round(p.x),
                    y: Math.round(p.y),
                    z: Math.round(p.z),
                    ts: Math.floor(Date.now() / 1000),
                };
                this.scheduleSave();
            }
        });
    }

    // --------------------------------------------------------- Partner Goals
    notePartnerMessage(source, message) {
        if (!source || source === 'system' || source === this.agent?.name || !message) return;
        const clean = message.trim();
        if (clean.length < 3) return;
        this.state.partner_goals.push({
            from: source,
            text: clean.slice(0, 180),
            ts: Math.floor(Date.now() / 1000),
        });
        if (this.state.partner_goals.length > 5) {
            this.state.partner_goals = this.state.partner_goals.slice(-5);
        }
        this.scheduleSave();
    }

    // ------------------------------------------------------- Turn Arbitrator
    shouldAbortCurrentTurn(_isSelfPrompt) {
        // Qualquer nova mensagem humana na fila interrompe imediatamente tanto self-prompt quanto loops multi-step anteriores!
        return Boolean(this._humanInterrupt);
    }

    /**
     * Serializa `handleMessage` para impedir que 2 chamadas de LLM concorrentes corrompam
     * `agent.history` ou gerem respostas vazias, priorizando mensagens de humanos e
     * coalescendo notificações repetidas de `system`.
     */
    async runSerializedTurn(source, message, maxResponses, rawHandlerFn) {
        const isHuman = source !== 'system' && source !== this.agent?.name;
        if (isHuman) {
            this.notePartnerMessage(source, message);
        }

        if (this._turnBusy) {
            if (isHuman) {
                this._humanInterrupt = true;
            }
            return new Promise((resolve) => {
                // Se já houver outra mensagem `system` na fila, funde para não gerar N chamadas seguidas
                if (!isHuman) {
                    const existingSys = this._pendingQueue.find(item => !item.isHuman);
                    if (existingSys) {
                        existingSys.message = `${existingSys.message}\n${message}`.slice(-900);
                        existingSys.resolvers.push(resolve);
                        return;
                    }
                }
                const entry = { source, message, maxResponses, isHuman, resolvers: [resolve] };
                if (isHuman) {
                    // Humanos furam a fila à frente de auto-mensagens de `system`
                    const firstSysIdx = this._pendingQueue.findIndex(i => !i.isHuman);
                    if (firstSysIdx === -1) this._pendingQueue.push(entry);
                    else this._pendingQueue.splice(firstSysIdx, 0, entry);
                } else {
                    this._pendingQueue.push(entry);
                }
            });
        }

        this._turnBusy = true;
        let firstResult = false;
        try {
            this._humanInterrupt = false;
            firstResult = await rawHandlerFn(source, message, maxResponses);

            while (this._pendingQueue.length > 0) {
                const next = this._pendingQueue.shift();
                this._humanInterrupt = false;
                let r = false;
                try {
                    r = await rawHandlerFn(next.source, next.message, next.maxResponses);
                } catch (err) {
                    console.error('[DecisionEngine] Erro em turno enfileirado:', err);
                }
                for (const resFn of next.resolvers) {
                    resFn(r);
                }
            }
        } finally {
            this._turnBusy = false;
            this._humanInterrupt = false;
        }
        return firstResult;
    }

    // --------------------------------------------------- Action Policy Guard
    _signature(commandName, args) {
        return `${commandName}(${JSON.stringify(args || [])})`;
    }

    /**
     * Melhoria #6 (Coarse Signature Anti-Oscilação A-B-A-B):
     * Agrupa coordenadas numa grade espacial 4x4x4 e abstrai quantidades variáveis (`*`)
     * para detectar loops ping-pong (`A -> B -> A -> B`) mesmo quando args numéricos oscilam.
     */
    _coarseSignature(commandName, args = []) {
        const a = Array.isArray(args) ? args : [];
        if ((commandName === '!goToCoordinates' || commandName === '!digDown') && a.length >= 3 && typeof a[0] === 'number') {
            return `${commandName}@cell(${Math.floor(a[0]) >> 2},${Math.floor(a[1]) >> 2},${Math.floor(a[2]) >> 2})`;
        }
        if ((commandName === '!placeBlockAt' || commandName === '!breakBlockAt') && a.length >= 3) {
            const offset = typeof a[0] === 'string' ? 1 : 0;
            const label = typeof a[0] === 'string' ? `${a[0]}@` : '@';
            return `${commandName}:${label}cell(${Math.floor(a[offset] || 0) >> 2},${Math.floor(a[offset + 1] || 0) >> 2},${Math.floor(a[offset + 2] || 0) >> 2})`;
        }
        if (['!collectBlocks', '!craftRecipe', '!smeltItem', '!takeFromChest', '!putInChest'].includes(commandName) && typeof a[0] === 'string') {
            return `${commandName}(${a[0]},*)`;
        }
        return this._signature(commandName, a);
    }

    _getBagCounts() {
        const counts = {};
        const items = this.bot?.inventory?.items?.() || [];
        for (const it of items) {
            if (!it?.name) continue;
            counts[it.name] = (counts[it.name] || 0) + (it.count || 0);
        }
        return counts;
    }

    _getBestPickaxeRank(bagCounts = null) {
        const counts = bagCounts || this._getBagCounts();
        let best = 0;
        for (const [tier, rank] of Object.entries(PICKAXE_TIER_RANK)) {
            if (tier !== 'none' && (counts[`${tier}_pickaxe`] || 0) > 0 && rank > best) {
                // Ignora picareta valiosa com ItemSaver ativo (<= 8 durabilidade) se houver risco de quebrar
                const itemObj = this.bot?.inventory?.items?.()?.find(i => i.name === `${tier}_pickaxe`);
                if (itemObj && shouldSaveTool(itemObj, 8)) continue;
                best = rank;
            }
        }
        return best;
    }

    /**
     * Melhoria #7 (Optimus-1 HDKG — Hybrid Tech-Tree Planner sobre Mochila + Multi-Baús + Fornalha):
     * Sintetiza em 1 linha o plano mínimo determinístico para obter `targetItem`.
     */
    computeTechTreePlan(targetItem, qty = 1, bagOverride = null) {
        const bag = bagOverride || this._getBagCounts();
        const chest = this.state.home_chest_contents || {};
        const steps = [];
        const haveBag = bag[targetItem] || 0;
        if (haveBag >= qty) return [];

        let deficit = qty - haveBag;
        if ((chest[targetItem] || 0) > 0) {
            const pull = Math.min(deficit, chest[targetItem]);
            steps.push(`!takeFromChest("${targetItem}", ${pull})`);
            deficit -= pull;
            if (deficit <= 0) return steps;
        }

        const smeltEdge = SMELT_EDGES[targetItem];
        if (smeltEdge) {
            const rawInBag = bag[smeltEdge.raw] || 0;
            const rawInChest = chest[smeltEdge.raw] || 0;
            if (rawInChest > 0 && rawInBag < deficit) {
                steps.push(`!takeFromChest("${smeltEdge.raw}", ${Math.min(deficit - rawInBag, rawInChest)})`);
            }
            const needMine = Math.max(0, deficit - rawInBag - rawInChest);
            if (needMine > 0 && smeltEdge.ore) {
                steps.push(`!collectBlocks("${smeltEdge.ore}", ${needMine})`);
            }
            steps.push(`!smeltItem("${smeltEdge.raw}", ${deficit})`);
            return steps;
        }

        if (targetItem === 'stone_pickaxe') {
            const cobbleBag = (bag.cobblestone || 0) + (bag.cobbled_deepslate || 0);
            const cobbleChest = (chest.cobblestone || 0) + (chest.cobbled_deepslate || 0);
            if (cobbleBag < 3 && cobbleChest > 0) {
                steps.push(`!takeFromChest("cobblestone", ${Math.min(3 - cobbleBag, cobbleChest)})`);
            }
            if (cobbleBag + cobbleChest < 3) {
                if (this._getBestPickaxeRank(bag) < 1) {
                    steps.push('!craftRecipe("wooden_pickaxe", 1)');
                }
                steps.push(`!collectBlocks("stone", ${3 - (cobbleBag + cobbleChest)})`);
            }
            steps.push('!craftRecipe("stone_pickaxe", 1)');
            return steps;
        }

        if (targetItem === 'iron_pickaxe') {
            const ironPlan = this.computeTechTreePlan('iron_ingot', 3, bag);
            steps.push(...ironPlan, '!craftRecipe("iron_pickaxe", 1)');
            return steps;
        }

        const recipes = mc.getItemCraftingRecipes?.(targetItem);
        if (recipes && recipes.length > 0) {
            const [plan] = recipes[0];
            for (const [ing, cnt] of Object.entries(plan || {})) {
                const needIng = cnt * deficit;
                const inBag = bag[ing] || 0;
                if (inBag < needIng && (chest[ing] || 0) > 0) {
                    steps.push(`!takeFromChest("${ing}", ${Math.min(needIng - inBag, chest[ing])})`);
                } else if (inBag < needIng && SMELT_EDGES[ing]) {
                    steps.push(...this.computeTechTreePlan(ing, needIng - inBag, bag));
                }
            }
            steps.push(`!craftRecipe("${targetItem}", ${deficit})`);
        }
        return steps;
    }

    /**
     * Melhoria #2 (Utility AI de 6 Eixos Contínuos IAUS com Histerese +0.12):
     * Avalia prioridades vitais, cooperação e logística sem ping-pong de decisões.
     */
    evaluateUtilityAxes() {
        const bot = this.bot;
        if (!bot?.entity?.position) {
            return { winner: 'MISSION_EXECUTION', score: 0.62, axes: { MISSION_EXECUTION: 0.62 } };
        }
        const hp = bot.health ?? 20;
        const food = bot.food ?? 20;
        const tod = bot.time?.timeOfDay ?? 0;
        const items = bot.inventory?.items?.() || [];
        const hasFood = items.some(it => SAFE_FOODS.includes(it.name));
        const hasWeapon = items.some(it => it.name.includes('sword') || (it.name.includes('axe') && !it.name.includes('pickaxe')));
        const freeSlots = bot.inventory?.emptySlotCount?.() ?? 36;
        const distHome = bot.entity.position.distanceTo({ x: -3.5, y: 64, z: 219.5 });

        let partnerThreatDist = Infinity;
        for (const [uname, pl] of Object.entries(bot.players || {})) {
            if (uname === bot.username || !pl?.entity?.position) continue;
            for (const ent of Object.values(bot.entities || {})) {
                if (!ent?.position || !mc.isHostile(ent)) continue;
                const d = ent.position.distanceTo(pl.entity.position);
                if (d < partnerThreatDist) partnerThreatDist = d;
            }
        }

        const endangeredTool = items.find(it => shouldSaveTool(it, 8));

        const axes = {
            SURVIVAL_HEAL: scoreIAUS([
                Math.max(Curves.inverse(hp / 20, 1.4), Curves.inverse(food / 20, 1.8)),
                hasFood ? 1.0 : (hp <= 9 ? 0.85 : 0.35),
            ], 1.0),
            PARTNER_BODYGUARD: partnerThreatDist <= 10 && hasWeapon && hp >= 8
                ? scoreIAUS([Curves.inverse(partnerThreatDist / 12, 1.2), clamp01(hp / 16)], 0.96)
                : 0,
            DUSK_RETURN_HOME: (tod >= 12000 && tod <= 23200 && distHome > 24)
                ? scoreIAUS([clamp01((tod - 11500) / 1500), clamp01(distHome / 64)], 0.82)
                : 0,
            TOOL_SAVER_REPLACE: endangeredTool ? 0.76 : 0,
            DUMP_FULL_BAG: (freeSlots <= 2 && distHome <= 26)
                ? scoreIAUS([Curves.inverse(freeSlots / 6, 1.5), Curves.inverse(distHome / 32, 1.1)], 0.74)
                : 0,
            MISSION_EXECUTION: 0.62,
        };

        const HYSTERESIS_BONUS = 0.12;
        let winner = this._committedUtilityAxis || 'MISSION_EXECUTION';
        let bestAdjusted = -1;
        for (const [axis, rawScore] of Object.entries(axes)) {
            const adj = rawScore > 0 && axis === this._committedUtilityAxis ? rawScore + HYSTERESIS_BONUS : rawScore;
            if (adj > bestAdjusted) {
                bestAdjusted = adj;
                winner = axis;
            }
        }
        this._committedUtilityAxis = winner;
        return { winner, score: Number((axes[winner] || 0).toFixed(2)), axes, endangeredTool: endangeredTool?.name || null };
    }

    /**
     * Melhoria #4 (Voyager State-Delta Snapshot):
     * Fotografa estado físico compacto do mundo/inventário antes e depois de cada comando.
     */
    captureStateSnapshot() {
        const p = this.bot?.entity?.position;
        return {
            ts: Date.now(),
            pos: p ? { x: Number(p.x.toFixed(2)), y: Number(p.y.toFixed(2)), z: Number(p.z.toFixed(2)) } : null,
            hp: this.bot?.health ?? 20,
            food: this.bot?.food ?? 20,
            counts: this._getBagCounts(),
        };
    }

    verifyActionStateDelta(commandName, args = [], output = '', preSnap = null, postSnap = null) {
        if (!preSnap || !postSnap) return { verified: true, deltaNote: '' };
        const before = preSnap.counts || {};
        const after = postSnap.counts || {};
        const diffs = [];
        const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
        for (const k of allKeys) {
            const d = (after[k] || 0) - (before[k] || 0);
            if (d !== 0) diffs.push(`${k}${d > 0 ? '+' : ''}${d}`);
        }
        const deltaStr = diffs.slice(0, 5).join(', ');

        if (commandName === '!craftRecipe' && typeof args[0] === 'string') {
            const target = args[0];
            const gained = (after[target] || 0) - (before[target] || 0);
            if (gained <= 0 && !isActionFailureOutput(output)) {
                return {
                    verified: false,
                    deltaNote: `[StateDelta Warning: !craftRecipe("${target}") reported no inventory gain (bag delta: ${deltaStr || 'none'}). Check crafting_table proximity or recipe ingredients.]`,
                };
            }
        }
        if (commandName === '!collectBlocks' && typeof args[0] === 'string') {
            const blk = args[0];
            const aliases = BLOCK_DROP_ALIASES[blk] || [blk];
            const gained = aliases.reduce((s, name) => s + Math.max(0, (after[name] || 0) - (before[name] || 0)), 0);
            if (gained > 0 && postSnap.pos) {
                this.noteResourceHotspot(blk, postSnap.pos, gained);
            }
        }
        return { verified: true, deltaNote: deltaStr ? `[Bag delta: ${deltaStr}]` : '' };
    }

    /**
     * Melhoria #8 (Optimus-1 AMEP — Memória Espacial de Hotspots de Recursos + Episodic Pool):
     */
    noteResourceHotspot(resourceName, pos, gained = 1) {
        if (!resourceName || !pos) return;
        this.state.resource_hotspots = this.state.resource_hotspots || {};
        this.state.resource_hotspots[resourceName] = {
            x: Math.round(pos.x),
            y: Math.round(pos.y),
            z: Math.round(pos.z),
            last_gain: gained,
            ts: Math.floor(Date.now() / 1000),
        };
    }

    recordEpisodicSuccess(commandName, args = []) {
        const milestoneCmds = new Set([
            '!buildSimpleHouse', '!buildSecondFloor', '!buildRooftopGazebo',
            '!buildSwimmingPool', '!buildYardFence', '!craftRecipe', '!smeltItem',
        ]);
        if (!milestoneCmds.has(commandName)) return;
        const entry = `${commandName}(${(args || []).slice(0, 2).map(x => JSON.stringify(x)).join(',')})`;
        this.state.episodic_pool = this.state.episodic_pool || [];
        if (this.state.episodic_pool[this.state.episodic_pool.length - 1] !== entry) {
            this.state.episodic_pool.push(entry);
            if (this.state.episodic_pool.length > 12) {
                this.state.episodic_pool = this.state.episodic_pool.slice(-12);
            }
        }
    }

    /**
     * Melhoria #5 (DEPS — Describe, Explain, Plan, Select Failure Explainer na 1ª falha):
     * Diagnostica a causa física exata de uma falha e prescreve o plano corretivo imediato.
     */
    explainFailureAndPrescribe(commandName, args = [], output = '') {
        if (!output || typeof output !== 'string') return '';
        const lower = output.toLowerCase();
        const target = typeof args[0] === 'string' ? args[0] : '';
        const qty = typeof args[1] === 'number' && args[1] > 0 ? args[1] : 1;
        const chest = this.state.home_chest_contents || {};
        const bag = this._getBagCounts();

        // 1. Item ou ingrediente já disponível nos baús da casa!
        if (target && (chest[target] || 0) > 0 && (commandName === '!craftRecipe' || commandName === '!placeBlockAt' || commandName === '!smeltItem')) {
            return `[DEPS Diagnosis: AVAILABLE_IN_CHEST] You already have ${chest[target]} ${target} stored in Home Chests! Prescribe: !takeFromChest("${target}", ${Math.min(qty, chest[target])}).`;
        }

        // 2. Ingrediente precisa de fundição (ex.: falta iron_ingot/glass, mas há raw_iron/sand)
        if (commandName === '!craftRecipe' && target) {
            const plan = this.computeTechTreePlan(target, qty, bag);
            if (plan.length > 1) {
                return `[DEPS Diagnosis: TECH_TREE_PREREQUISITES] Missing intermediate steps for ${target}. Prescribed plan: !runPlan("${plan.slice(0, 4).join(' | ')}").`;
            }
        }
        if (target && SMELT_EDGES[target]) {
            const raw = SMELT_EDGES[target].raw;
            if ((bag[raw] || 0) + (chest[raw] || 0) > 0) {
                const steps = this.computeTechTreePlan(target, qty, bag);
                return `[DEPS Diagnosis: RAW_NEEDS_SMELTING] Convert ${raw} -> ${target} via: ${steps.join(' -> ')}.`;
            }
        }

        // 3. Depleção espacial local (`no <block> nearby`) -> consulta Hotspot AMEP ou escadaria
        if (commandName === '!collectBlocks' && (lower.includes('no ') && lower.includes(' nearby'))) {
            const hotspot = this.state.resource_hotspots?.[target];
            if (hotspot && this.bot?.entity?.position) {
                const dist = Math.round(this.bot.entity.position.distanceTo(hotspot));
                if (dist > 28) {
                    return `[DEPS Diagnosis: SPATIAL_DEPLETION] None within 64m, but AMEP memory recalls ${target} hotspot at (${hotspot.x}, ${hotspot.y}, ${hotspot.z}) (${dist}m away). Travel there with !goToCoordinates(${hotspot.x}, ${hotspot.y}, ${hotspot.z}, 3) or explore an unvisited sector with !moveAway(22).`;
                }
            }
            if (target.includes('ore') || target === 'stone' || target === 'cobblestone') {
                const bp = this.bot?.entity?.position;
                if (bp && isInsideBoxXZ(bp.x, bp.z, CORE_VILLAGE_UNDERGROUND_NO_DIG)) {
                    return `[DEPS Diagnosis: PROTECTED_CORE_NO_DIG] Surface lacks exposed ${target}, and digging under Sítio Grande/core village is FORBIDDEN. Head to the Off-Site Mining District via ${OFFSITE_MINE_GOTO}!`;
                }
                return `[DEPS Diagnosis: SPATIAL_DEPLETION] Surface lacks exposed ${target}. Descend safely at the Off-Site Mining District (${OFFSITE_MINE_ANCHOR.x}, ${OFFSITE_MINE_ANCHOR.y}, ${OFFSITE_MINE_ANCHOR.z}) with !mineStaircase(6) to expose underground veins.`;
            }
            return `[DEPS Diagnosis: SPATIAL_DEPLETION] Local area depleted of ${target}. Explore an unvisited sector via !moveAway(22).`;
        }

        // 4. Ferramenta insuficiente
        if (lower.includes('right tools to harvest') || lower.includes('right tools to break')) {
            const reqRank = HARVEST_MIN_TIER[target] || 2;
            const reqPick = RANK_TO_PICKAXE[reqRank] || 'stone_pickaxe';
            const plan = this.computeTechTreePlan(reqPick, 1, bag);
            return `[DEPS Diagnosis: MISSING_TOOL_TIER] ${target} requires at least ${reqPick}. Prescribed upgrade: ${plan.join(' -> ') || `!craftRecipe("${reqPick}", 1)`}.`;
        }

        return '';
    }

    /**
     * Avalia e melhora uma decisão antes da execução física:
     *   - Bloqueia 3ª repetição idêntica seguida OU oscilação A-B-A-B (`_coarseSignature`);
     *   - Bloqueia GOAP `HARVEST_MIN_TIER` antes de minerar minério sem a picareta mínima;
     *   - Promove `wooden_*` -> `stone_*` / `iron_*` quando já há recurso no inventário;
     *   - Auto-consome alimento rápido antes de ações longas quando ferido/faminto.
     */
    async evaluatePreAction(commandName, args, helpers = {}) {
        const sig = this._signature(commandName, args);
        const coarseSig = this._coarseSignature(commandName, args);
        const notes = [];

        const curBotY = this.bot?.entity?.position?.y ?? 64;
        const curTimeOfDay = this.bot?.time?.timeOfDay ?? 6000;
        const isNightNow = curTimeOfDay >= 12542 && curTimeOfDay <= 23458;
        // V25.1 Anti-Deadlock Subterrâneo & Noturno: NUNCA bloquear !goToSurface quando abaixo da superfície
        // nem !goToBed durante a noite nos guardas 1a/1b (evita deadlock entre LoopBreaker e Guarda Subterrânea!).
        const exemptRecoveryCmd = isAdaptiveMoveEnabled() && (
            (commandName === '!goToSurface' && curBotY < 60) ||
            (commandName === '!goToBed' && isNightNow) ||
            (commandName === '!moveAway' && curBotY < 58)
        );

        // MR-09 (VD-48 Viniccius13): Bloqueia viagem redundante a baús durante _noDepositNeededUntil (Kit Padrão limpo!)
        if (
            commandName === '!organizeAndDeposit' &&
            this.bot?._noDepositNeededUntil &&
            Date.now() < this.bot._noDepositNeededUntil &&
            (this.bot?.inventory?.emptySlotCount?.() ?? 9) >= 4
        ) {
            const altByRole = {
                Atlas: '!mineResourcesExpedition(10)',
                Flora: '!buildCommunityFarm(14, 64, 218)',
                Vega: '!tendTreeFarm("east")',
                Orion: '!tendTreeFarm("west")',
                Iris: '!tendTreeFarm("east")',
                Antigravity: '!tendTreeFarm("auto")',
            };
            const redirCmd = altByRole[this.agent?.name] || '!tendTreeFarm("auto")';
            return {
                blocked: true,
                reason: `[Viniccius13StorageGuard] Mochila já está no Kit Padrão limpo (>=4 slots livres) — sem viagem perdida aos baús! Execute agora ${redirCmd}.`,
                args,
                notes,
            };
        }

        // 1a. LoopBreaker exato: 2 falhas consecutivas com exatamente a mesma assinatura
        if (!exemptRecoveryCmd && this._recentWindow.length >= 2) {
            const a = this._recentWindow[this._recentWindow.length - 1];
            const b = this._recentWindow[this._recentWindow.length - 2];
            if (a.sig === sig && b.sig === sig && a.failed && b.failed && Date.now() - a.ts < 90000) {
                return {
                    blocked: true,
                    reason: `DecisionGuard blocked ${sig} because the exact same command failed twice in a row. Choose a different strategy (e.g., move to clearer ground with !moveAway(8), use !mineStaircase(6), craft missing tools, or try different coordinates).`,
                    args,
                    notes,
                };
            }
        }

        // 1b. Melhoria #6 (Anti-Oscilação A-B-A-B com _coarseSignature em toda a janela de 180s)
        // V20.2: Filtra o próprio comando bloqueado das sugestões alternativas para nunca sugerir o mesmo comando em loop!
        const nowPre = Date.now();
        const coarseFailures = exemptRecoveryCmd
            ? []
            : this._recentWindow.filter(w => w.coarseSig === coarseSig && w.failed && nowPre - w.ts < 180000);
        if (coarseFailures.length >= 2) {
            const lastDiag = coarseFailures[coarseFailures.length - 1].depsHint || '';
            const roleCandidates = this.agent?.name === 'Orion'
                ? ['!tendTreeFarm("west")', '!buildPavedRoad(-15,216,-62,216,64)', '!patrolAndLightPerimeter(-32,64,206,18)', '!clearVillageDebris("craters")']
                : this.agent?.name === 'Iris'
                    ? ['!tendTreeFarm("east")', '!buildCivicSpace("market",42,64,236)', '!organizeAndDeposit()', '!clearVillageDebris("ravine_restore")']
                    : this.agent?.name === 'Vega'
                        ? ['!clearVillageDebris("ravine_restore")', '!clearVillageDebris("rat_tunnels")', '!buildVillageHouse(105,64,221,"Vega")', '!tendTreeFarm("east")']
                        : this.agent?.name === 'Atlas'
                            ? (() => {
                                const ap = this.bot?.entity?.position;
                                const nearMine = ap && Math.hypot(ap.x - OFFSITE_MINE_ANCHOR.x, ap.z - OFFSITE_MINE_ANCHOR.z) <= 18;
                                return nearMine
                                    ? ['!smartSmelt()', '!tendTreeFarm("west")', '!forgeTeamGear()', '!buildCommunityFarm()']
                                    : [OFFSITE_MINE_GOTO, '!smartSmelt()', '!forgeTeamGear()', '!organizeAndDeposit()'];
                            })()
                            : this.agent?.name === 'Antigravity'
                                ? ['!clearVillageDebris("ravine_restore")', '!buildPavedRoad(5,216,62,216,64)', '!tendTreeFarm("auto")', '!buildCivicSpace("market",42,64,236)']
                                : ['!tendTreeFarm("auto")', '!husbandryAndBreed()', '!smartSmelt()', '!organizeAndDeposit()'];
            const recentFailedCmdNames = new Set(
                this._recentWindow
                    .filter(w => w.failed && nowPre - w.ts < 180000)
                    .map(w => String(w.coarseSig || '').split('(')[0])
            );
            const safeAlts = roleCandidates
                .filter(c => !c.startsWith(`${commandName}(`) && c !== commandName && !recentFailedCmdNames.has(c.split('(')[0]))
                .slice(0, 3);
            const altWork = safeAlts.length > 0
                ? `Execute ${safeAlts.join(', ')}!`
                : 'Mude completamente de tarefa ou local agora!';
            // V22.1 Anti-Deadlock: se o comando bloqueado por oscilação é o próprio Contrato de Obra Ativo, libera o contrato!
            if (this.bot?._activeWorkOrder?.cmd && String(this.bot._activeWorkOrder.cmd).startsWith(`${commandName}(`)) {
                this.bot._activeWorkOrder = null;
            }
            return {
                blocked: true,
                reason: `DecisionGuard blocked oscillatory loop on ${coarseSig} (failed/zero-progress ${coarseFailures.length}x in 180s). ${altWork} ${lastDiag}`.trim(),
                args,
                notes,
            };
        }

        // 1b2. Bloqueia repetição de !prepareBuildMaterials(mesmo_projeto) sem antes colher madeira/minério
        if (commandName === '!prepareBuildMaterials' && typeof args?.[0] === 'string') {
            const recentPrep = this._recentWindow.slice(-4).filter(
                w => w.cmd === '!prepareBuildMaterials' && w.sig === sig && nowPre - w.ts < 120000
            );
            if (recentPrep.length >= 2) {
                return {
                    blocked: true,
                    reason: `DecisionGuard: você já chamou ${sig} ${recentPrep.length}x seguidas sem resolver madeira/pedra. Execute !tendTreeFarm("auto") para colher toras, !mineResourcesExpedition(8) para minerar, ou vá direto construir com o estoque atual!`,
                    args,
                    notes,
                };
            }
        }

        // 1b3. V21.0 Work-Order Lock (Finish-What-You-Start): enquanto o agente tem Contrato de Obra Ativo e blocos na mochila,
        // bloqueia distrações (!organizeAndDeposit, !equipBestFromGuildChests, !prepareBuildMaterials repetido) para concluir a obra!
        // V23.0: Ordem ativa do jogador humano SEMPRE prevalece sobre qualquer WorkOrderLock!
        const hasHumanDirective = Boolean(this.bot?._humanDirective && Number(this.bot._humanDirective.expiresAt || 0) > nowPre);
        if (commandName === '!teamChat' && isAdaptiveMoveEnabled()) {
            const lastChat = Number(this._lastTeamChatTs || 0);
            const teamMsg = String(args?.[0] || '').trim();
            const normMsg = teamMsg.toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
            const isLeader = isMayor(this.agent?.name) || this.agent?.name === 'Iris';
            const isUrgentOrder = /(buraco|t[uú]nel|cav|mina|s[ií]tio|ravina|pare|redirecion|supriment|material|alerta|cuidado|-115|165|\bP0\b)/i.test(teamMsg);
            if (normMsg && this._lastTeamChatText === normMsg && (nowPre - lastChat) < 180000) {
                return {
                    blocked: true,
                    reason: '[DecisionGuard] Mensagem !teamChat duplicada em <180s. Execute uma ação física ou envie uma orientação nova específica!',
                    args,
                    notes,
                };
            }
            const minGapMs = isLeader ? (isUrgentOrder ? 20000 : 45000) : (isUrgentOrder ? 45000 : 90000);
            if (nowPre - lastChat < minGapMs) {
                return {
                    blocked: true,
                    reason: `[DecisionGuard] Menos conversa, mais foco! Você já usou !teamChat há menos de ${Math.round(minGapMs / 1000)}s. Execute uma ação física produtiva agora!`,
                    args,
                    notes,
                };
            }
            this._lastTeamChatTs = nowPre;
            this._lastTeamChatText = normMsg;
        }
        const activeOrder = !hasHumanDirective && this.bot?._activeWorkOrder && Number(this.bot._activeWorkOrder.expiresAt || 0) > nowPre
            ? this.bot._activeWorkOrder
            : null;
        // v93.0: Sobrevivência SEMPRE prevalece sobre WorkOrderLock (evita bloquear Iris com HP=3/20 buscando comida/escudo!)
        const inVitalNeed = (this.bot?.health ?? 20) <= 10 || (this.bot?.food ?? 20) <= 10;
        if (activeOrder && activeOrder.cmd && this.bot?.inventory && !inVitalNeed) {
            const bagNow = this._getBagCounts();
            const allowDirtInCount = activeOrder.kind === 'plaza' || activeOrder.kind === 'road';
            const buildBlocks = Object.entries(bagNow).reduce((sum, [k, v]) => (
                k.endsWith('_planks') || k.endsWith('_stairs') || k.endsWith('_slab') || k.endsWith('_log') ||
                k === 'stone_bricks' || k === 'cobblestone' || k === 'lantern' ||
                (allowDirtInCount && (k === 'dirt' || k === 'torch' || k.endsWith('_sapling')))
                    ? sum + Number(v || 0)
                    : sum
            ), 0);
            if (buildBlocks < 6) {
                // Materiais gastos na obra -> libera o contrato para poder reabastecer!
                this.bot._activeWorkOrder = null;
            } else {
                const isBuildMat = (nm) => {
                    const s = String(nm || '');
                    return s.endsWith('_planks') || s.endsWith('_stairs') || s.endsWith('_slab') || s.endsWith('_log') ||
                        s === 'stone_bricks' || s === 'cobblestone' || s === 'dirt' || s === 'lantern' || s === 'torch' ||
                        s.endsWith('_sapling');
                };
                const sharingBuildMat = commandName === '!shareWithAlly' && isBuildMat(args?.[1]);
                const redundantGoto = (() => {
                    if (commandName !== '!goToCoordinates' || !this.bot?.entity?.position) return false;
                    const gx = Number(args?.[0]);
                    const gy = Number(args?.[1]);
                    const gz = Number(args?.[2]);
                    if (!Number.isFinite(gx) || !Number.isFinite(gz)) return false;
                    // V22.1: checa também diferença vertical (dY <= 5) para NUNCA bloquear quem está no fundo da Ravina tentando subir!
                    if (Number.isFinite(gy) && Math.abs(this.bot.entity.position.y - gy) > 5) return false;
                    const d = Math.hypot(this.bot.entity.position.x - gx, this.bot.entity.position.z - gz);
                    return d <= 16;
                })();
                const invFullNow = (this.bot.inventory.emptySlotCount?.() ?? 9) <= 1;
                const plazaMissingBucket = activeOrder.kind === 'plaza' && !bagNow.water_bucket && !bagNow.bucket;
                const isDistraction = (
                    (!invFullNow && !plazaMissingBucket && commandName === '!organizeAndDeposit') ||
                    (!plazaMissingBucket && commandName === '!equipBestFromGuildChests') ||
                    sharingBuildMat ||
                    redundantGoto ||
                    (!plazaMissingBucket && commandName === '!prepareBuildMaterials' && String(args?.[0] || '') === String(activeOrder.kind))
                );
                if (Number(activeOrder.executions || 0) >= 4) {
                    // v100.1: Evita deadlock perpétuo quando o contrato tentou 4x sem conseguir gastar os blocos!
                    this.bot._activeWorkOrder = null;
                } else if (isDistraction && buildBlocks >= 12) {
                    let suggestedCmd = activeOrder.cmd;
                    const houseMatch = String(activeOrder.cmd || '').match(/^!buildVillageHouse\(\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/i);
                    if (houseMatch && this.bot?.entity?.position) {
                        const hx = Number(houseMatch[1]);
                        const hy = Number(houseMatch[2]);
                        const hz = Number(houseMatch[3]);
                        const hDist = Math.hypot(this.bot.entity.position.x - hx, this.bot.entity.position.z - hz);
                        if (hDist > 22) {
                            suggestedCmd = `!goToCoordinates(${hx + 3}, ${hy}, ${hz - 2}, 4)`;
                        }
                    }
                    const why = redundantGoto
                        ? `você já está a <=16m do canteiro`
                        : (sharingBuildMat ? `não doe ${args?.[1]} da sua própria obra ativa` : `PROIBIDO chamar ${commandName} antes de construir`);
                    return {
                        blocked: true,
                        reason: `[WorkOrderLock] Contrato de Obra ATIVO (${activeOrder.kind}) com ${buildBlocks} blocos na mochila (${why})! Execute AGORA ${suggestedCmd}!`,
                        args,
                        notes,
                    };
                }
                const orderCmdName = String(activeOrder.cmd).split('(')[0];
                if (commandName === orderCmdName) {
                    activeOrder.executions = Number(activeOrder.executions || 0) + 1;
                    activeOrder.expiresAt = Math.max(activeOrder.expiresAt, nowPre + 4 * 60 * 1000);
                }
            }
        }

        // 1b4. V22.4 Anti-Trigo-Cru: bloqueia !consume de itens não-comestíveis (ex.: wheat, seeds, sugar_cane)
        // e orienta craft imediato de bread ou consumo de alimento real da mochila!
        if (commandName === '!consume' && typeof args?.[0] === 'string' && this.bot?.inventory) {
            const rawFoodArg = String(args[0]).toLowerCase();
            if (/^(wheat|wheat_seeds|beetroot_seeds|pumpkin_seeds|melon_seeds|sugar_cane|bone_meal|hay_block)$/.test(rawFoodArg)) {
                const bagNow = this._getBagCounts();
                const wheatCnt = Number(bagNow.wheat || 0);
                const realEdible = Object.keys(bagNow).find(k =>
                    /^(cooked_|baked_potato|bread|golden_carrot|carrot|apple|sweet_berries|melon_slice|pumpkin_pie|cookie|beef|porkchop|mutton|chicken|rabbit|cod|salmon|potato|beetroot)/.test(k) && bagNow[k] > 0
                );
                const fixCmd = realEdible
                    ? `!consume("${realEdible}")`
                    : (wheatCnt >= 3 ? `!craftRecipe("bread", ${Math.min(4, Math.floor(wheatCnt / 3))})` : '!huntFoodDaytime()');
                return {
                    blocked: true,
                    reason: `[DecisionGuard] "${rawFoodArg}" NÃO é comestível no Minecraft! Execute AGORA ${fixCmd} para recuperar fome/HP!`,
                    args,
                    notes,
                };
            }
        }
        if (commandName === '!shareWithAlly' && String(args?.[1] || '').toLowerCase() === 'wheat' && this.bot?.inventory) {
            const bagNow = this._getBagCounts();
            const wheatCnt = Number(bagNow.wheat || 0);
            if (wheatCnt >= 3) {
                return {
                    blocked: true,
                    reason: `[DecisionGuard] Trigo cru (wheat) não alimenta aliados! Transforme seus ${wheatCnt} trigos em pão primeiro com !craftRecipe("bread", ${Math.min(4, Math.floor(wheatCnt / 3))}) e depois doe o pão!`,
                    args,
                    notes,
                };
            }
        }

        // 1b5. V22.8 / V25.1 / V96.0 Guarda Subterrânea: se um agente está preso abaixo de Y=54 em caverna
        // (não-minerador de dia, OU dentro da zona protegida sob o Sítio Grande/núcleo, OU qualquer agente à noite / HP<=6 / fome<=6)
        // redireciona limpo para !goToSurface() (que jamais é bloqueado pelo LoopBreaker!).
        const curBotPos = this.bot?.entity?.position || null;
        const inProtectedUndergroundNow = curBotPos
            ? isProtectedUnderground(curBotPos.x, curBotPos.y, curBotPos.z).protected
            : false;
        const isMinerDayShift = (this.agent?.name === 'Atlas' || this.agent?.name === 'Iris') &&
            !inProtectedUndergroundNow &&
            !isNightNow && (this.bot?.health ?? 20) > 6 && (this.bot?.food ?? 20) > 6 &&
            this._getBestPickaxeRank(this._getBagCounts()) > 0;
        const SURFACE_ONLY_CMDS = [
            '!takeFromChest', '!giveFoodTo', '!shareWithAlly', '!buildCivicSpace', '!buildPavedRoad',
            '!renovateSitioGrande', '!buildVillageHouse', '!buildGrandLibrary', '!buildLandmark',
            '!tendTreeFarm', '!clearVillageDebris', '!prepareBuildMaterials', '!huntFoodDaytime',
            '!husbandryAndBreed', '!organizeAndDeposit', '!equipBestFromGuildChests', '!forgeTeamGear',
        ];
        if (
            isAdaptiveMoveEnabled() &&
            this.bot?.entity?.position &&
            this.bot.entity.position.y < 54 &&
            !isMinerDayShift &&
            SURFACE_ONLY_CMDS.includes(commandName)
        ) {
            return {
                blocked: true,
                reason: `[DecisionGuard] Você está no subsolo (Y=${Math.floor(this.bot.entity.position.y)}) longe dos baús/obras da superfície! Execute !goToSurface() primeiro para subir!`,
                args,
                notes,
            };
        }

        // 1b6. V96.0 HARD ANTI-DESTRUCTION GUARDS:
        //   (a) PROIBIDO cavar/minerar/abrir pedreira sob o Sítio Grande ou a Vila Central (redireciona p/ Mina Off-Site -115,64,165);
        //   (b) PROIBIDO colocar cobble/terra/pilares feios ou construir moradias na Reserva Natural da Ravina Norte!
        if (!RESTORATION_EXEMPT_CMDS.has(commandName)) {
            const bp = this.bot?.entity?.position || null;
            const bx = bp ? Math.floor(bp.x) : null;
            const by = bp ? Math.floor(bp.y) : null;
            const bz = bp ? Math.floor(bp.z) : null;

            if (commandName === '!buildOrganizedMine') {
                const tx = Number(args?.[0] ?? bx);
                const tz = Number(args?.[2] ?? bz);
                const inCoreMine = isInsideBoxXZ(tx, tz, CORE_VILLAGE_UNDERGROUND_NO_DIG);
                const inRavineMine = isNorthRavineReserve(tx, tz);
                if (inCoreMine || inRavineMine) {
                    return {
                        blocked: true,
                        reason: `[AntiDestructionGuard] BLOQUEADO ${sig}! Portal/mina dentro do núcleo protegido (Sítio Grande/Vila Central) ou Reserva da Ravina Norte é PROIBIDO. O portal antigo (-32,64,206) está aposentado! Redirecione para o Distrito Minerador Off-Site: ${OFFSITE_MINE_GOTO} ou ${OFFSITE_MINE_PORTAL}!`,
                        args,
                        notes,
                    };
                }
            }

            if (commandName === '!mineResourcesExpedition' && bx !== null && bz !== null) {
                if (isInsideBoxXZ(bx, bz, CORE_VILLAGE_UNDERGROUND_NO_DIG) || isNorthRavineReserve(bx, bz)) {
                    return {
                        blocked: true,
                        reason: `[AntiDestructionGuard] BLOQUEADO !mineResourcesExpedition em (${bx},${by},${bz})! PROIBIDO minerar sob o Sítio Grande, Vila Central ou Ravina Norte. Vá ao Distrito Minerador Off-Site: ${OFFSITE_MINE_GOTO}!`,
                        args,
                        notes,
                    };
                }
            }

            if ((commandName === '!digDown' || commandName === '!mineStaircase') && bx !== null && bz !== null) {
                if (isInsideBoxXZ(bx, bz, CORE_VILLAGE_UNDERGROUND_NO_DIG) || isNorthRavineReserve(bx, bz)) {
                    return {
                        blocked: true,
                        reason: `[AntiDestructionGuard] BLOQUEADO ${commandName} em (${bx},${by},${bz})! PROIBIDO cavar túneis sob o Sítio Grande, Vila Central ou Ravina Norte. Redirecione para o Distrito Minerador Off-Site: ${OFFSITE_MINE_GOTO}!`,
                        args,
                        notes,
                    };
                }
            }

            if (commandName === '!collectBlocks' && typeof args?.[0] === 'string' && bx !== null && by !== null && bz !== null) {
                const targetBlk = String(args[0]).toLowerCase();
                const isSubsurfaceTarget = UNDERGROUND_DIG_BLOCKS.has(targetBlk) || targetBlk.endsWith('_ore');
                const isHardRockOrOre = targetBlk === 'stone' || targetBlk === 'deepslate' || targetBlk === 'cobblestone' || targetBlk.endsWith('_ore');
                if (isSubsurfaceTarget) {
                    const ugCheck = isProtectedUnderground(bx, by, bz);
                    const inSitioXZ = isInsideBoxXZ(bx, bz, SITIO_GRANDE_UNDERGROUND_NO_DIG);
                    if (ugCheck.protected || (inSitioXZ && isHardRockOrOre) || (isNorthRavineReserve(bx, bz) && by <= NORTH_RAVINE_RESERVE.topY)) {
                        return {
                            blocked: true,
                            reason: `[AntiDestructionGuard] BLOQUEADO !collectBlocks("${targetBlk}") em (${bx},${by},${bz}) (${ugCheck.zone || 'zona_protegida'})! PROIBIDO minerar pedra/terra/minério sob o Sítio Grande, Vila Central ou Ravina Norte. Vá ao Distrito Minerador Off-Site: ${OFFSITE_MINE_GOTO}!`,
                            args,
                            notes,
                        };
                    }
                }
            }

            if (commandName === '!breakBlockAt' && Array.isArray(args)) {
                const offset = typeof args[0] === 'string' ? 1 : 0;
                const tx = Number(args[offset]);
                const ty = Number(args[offset + 1]);
                const tz = Number(args[offset + 2]);
                if (Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(tz)) {
                    const ugBreak = isProtectedUnderground(tx, ty, tz);
                    if (ugBreak.protected && ty <= 62) {
                        return {
                            blocked: true,
                            reason: `[AntiDestructionGuard] BLOQUEADO !breakBlockAt(${tx},${ty},${tz}): subsolo protegido (${ugBreak.zone})! Use !clearVillageDebris("craters") ou !cleanRoofAndHoles() para restauração, ou minere em ${OFFSITE_MINE_GOTO}!`,
                            args,
                            notes,
                        };
                    }
                }
            }

            if (commandName === '!placeBlockAt' && typeof args?.[0] === 'string') {
                const blk = String(args[0]).toLowerCase();
                const tx = Number(args[1]);
                const ty = Number(args[2]);
                const tz = Number(args[3]);
                if (
                    Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(tz) &&
                    isNorthRavineReserve(tx, tz) &&
                    ty <= NORTH_RAVINE_RESERVE.topY + 2 &&
                    UGLY_RAVINE_BLOCKS.has(blk) &&
                    !RAVINE_ALLOWED_NATURAL_RE.test(blk)
                ) {
                    return {
                        blocked: true,
                        reason: `[AntiDestructionGuard] BLOQUEADO !placeBlockAt("${blk}", ${tx}, ${ty}, ${tz}): PROIBIDO colocar ${blk}/pilares soltos na Reserva Natural da Ravina Norte! Permitido apenas limpeza/restauro (!clearVillageDebris, !healTerrainAndCanopies), pontes, guarda-corpos naturais (fence/stairs/slab/lantern/wood)!`,
                        args,
                        notes,
                    };
                }
                // MR-09 (VD-47 DaviGamer): Veta paredes superiores (y=65..67) de cobble/terra/acácia nas 6 casas!
                if (
                    Number.isFinite(tx) && Number.isFinite(ty) && Number.isFinite(tz) &&
                    ty >= 65 && ty <= 67 &&
                    UGLY_UPPER_WALL_BLOCKS.has(blk)
                ) {
                    const SIX_HOUSES = [
                        [-44, 224], [-58, 210], [-58, 234], [58, 210], [58, 228], [105, 221],
                    ];
                    const inHouseUpper = SIX_HOUSES.some(([hx, hz]) => {
                        const isChimney = blk === 'cobblestone' && tx === hx + 5 && tz === hz + 5;
                        return !isChimney && tx >= hx && tx <= hx + 6 && tz >= hz && tz <= hz + 6;
                    });
                    if (inHouseUpper) {
                        return {
                            blocked: true,
                            reason: `[DaviGamerPaletteGuard] BLOQUEADO !placeBlockAt("${blk}", ${tx}, ${ty}, ${tz}): proibido construir parede superior residencial em ${blk}! Use !buildVillageHouse com madeira nobre (oak/spruce/birch).`,
                            args,
                            notes,
                        };
                    }
                }
            }

            if (commandName === '!buildVillageHouse' || commandName === '!buildSimpleHouse' || commandName === '!buildCivicSpace') {
                const tx = Number(commandName === '!buildVillageHouse' ? args?.[0] : args?.[1]);
                const tz = Number(commandName === '!buildVillageHouse' ? args?.[2] : args?.[3]);
                if (Number.isFinite(tx) && Number.isFinite(tz) && isNorthRavineReserve(tx, tz)) {
                    return {
                        blocked: true,
                        reason: `[AntiDestructionGuard] BLOQUEADO ${commandName} dentro da Reserva Natural da Ravina Norte (${tx},${tz})! Escolha um lote fora da Ravina (ex.: Casa Vega canto NW 105,64,221 no lote ${CASA_VEGA_LOT.minX}..${CASA_VEGA_LOT.maxX}, z=${CASA_VEGA_LOT.minZ}..${CASA_VEGA_LOT.maxZ}, ou anel 3x).`,
                        args,
                        notes,
                    };
                }
            }
        }

        // 1c. Melhoria #3 (GOAP Harvest Tier Precondition Gate antes de perder o minério!)
        // V19.2: Também bloqueia !collectBlocks em blocos manufaturados de obras/casas (stone_bricks, tábuas, portas, lanternas, etc.)!
        if (commandName === '!collectBlocks' && typeof args?.[0] === 'string' && this.bot?.inventory) {
            const targetBlock = args[0];
            if (
                targetBlock === 'stone_bricks' || targetBlock === 'bookshelf' || targetBlock === 'lantern' ||
                targetBlock === 'chest' || targetBlock === 'furnace' ||
                targetBlock.endsWith('_planks') || targetBlock.endsWith('_stairs') || targetBlock.endsWith('_slab') ||
                targetBlock.endsWith('_door') || targetBlock.endsWith('_fence') || targetBlock.endsWith('_wall')
            ) {
                const craftTip = targetBlock === 'stone_bricks'
                    ? 'Asse cobblestone em !smartSmelt() e use !craftRecipe("stone_bricks", 4) ou !prepareBuildMaterials("road")!'
                    : `Use !craftRecipe("${targetBlock}", 4) ou !prepareBuildMaterials("house") em vez de quebrar construções da vila!`;
                return {
                    blocked: true,
                    reason: `[DecisionGuard] Blocked !collectBlocks("${targetBlock}"): item manufaturado/estrutural nunca deve ser minerado de casas/estradas. ${craftTip}`,
                    args,
                    notes,
                };
            }
            const minRank = HARVEST_MIN_TIER[targetBlock] || 0;
            if (minRank > 0) {
                const bag = this._getBagCounts();
                const haveRank = this._getBestPickaxeRank(bag);
                if (haveRank < minRank) {
                    const reqPick = RANK_TO_PICKAXE[minRank] || 'stone_pickaxe';
                    const upgradeSteps = this.computeTechTreePlan(reqPick, 1, bag);
                    const planHint = upgradeSteps.length > 0
                        ? `Execute prerequisite plan first: !runPlan("${upgradeSteps.slice(0, 4).join(' | ')}")`
                        : `Craft or withdraw ${reqPick} first!`;
                    return {
                        blocked: true,
                        reason: `[GOAP Precondition Gate] Blocked !collectBlocks("${targetBlock}") because harvesting ${targetBlock} requires at least ${reqPick} (tier ${minRank}), and your best usable pickaxe is tier ${haveRank}. ${planHint}`,
                        args,
                        notes,
                    };
                }
            }
        }

        // 1c2. V24.0 RODADA 2 — Prevenção Preditiva de Mineração sem Picareta & SmartSmelt Vazio:
        if (isAdaptiveMoveEnabled() && (commandName === '!mineResourcesExpedition' || commandName === '!buildOrganizedMine') && this.bot?.inventory) {
            const bag = this._getBagCounts();
            const haveRank = this._getBestPickaxeRank(bag);
            const woodEquiv = Object.entries(bag).reduce((s, [k, v]) => s + (k.endsWith('_log') ? v * 4 : (k.endsWith('_planks') ? v : 0)), 0);
            if (haveRank === 0 && woodEquiv < 5) {
                const bagFull = (this.bot.inventory.emptySlotCount?.() ?? 9) <= 1;
                const depositFailedRecently = this._recentWindow.some(
                    (w) => String(w.coarseSig || '').startsWith('!organizeAndDeposit') && w.failed && nowPre - w.ts < 180000
                );
                const subHint = bagFull
                    ? (depositFailedRecently
                        ? (curBotY < 62
                            ? 'Mochila cheia e baús cheios! Execute !goToSurface() para subir à superfície e depois !clearVillageDebris("craters") para liberar espaço!'
                            : 'Mochila cheia e baús cheios! Execute !clearVillageDebris("craters") ou !buildPavedRoad(12,216,56,216,64) para gastar blocos e liberar espaço!')
                        : 'Sua mochila está CHEIA! Execute !organizeAndDeposit() primeiro para liberar espaço antes de buscar picareta/madeira!')
                    : (curBotY < 56
                        ? 'Execute !goToSurface() primeiro para subir à superfície e depois !equipBestFromGuildChests() ou !tendTreeFarm("auto")!'
                        : 'Execute !equipBestFromGuildChests() ou !tendTreeFarm("auto") primeiro!');
                return {
                    blocked: true,
                    reason: `[DecisionGuard] Nunca desça à Mina 3x3 sem picareta nem madeira para fabricar uma! ${subHint}`,
                    args,
                    notes,
                };
            }
        }
        if (isAdaptiveMoveEnabled() && commandName === '!smartSmelt' && this.bot?.inventory) {
            const bag = this._getBagCounts();
            const chestKnown = this.state.home_chest_contents || {};
            const hasKnownChests = Object.keys(chestKnown).length > 0;
            if (hasKnownChests) {
                const SMELTABLES = ['raw_iron', 'raw_copper', 'raw_gold', 'porkchop', 'beef', 'mutton', 'chicken', 'cod', 'salmon', 'potato', 'sand', 'cobblestone', 'clay_ball'];
                const totalSmeltable = SMELTABLES.reduce((s, k) => s + (bag[k] || 0) + (chestKnown[k] || 0), 0);
                const totalLogs = Object.entries({ ...bag }).reduce((s, [k, v]) => s + (k.endsWith('_log') ? v : 0), 0)
                    + Object.entries(chestKnown).reduce((s, [k, v]) => s + (k.endsWith('_log') ? v : 0), 0);
                if (totalSmeltable === 0 && totalLogs === 0) {
                    const nextAct = this.agent?.name === 'Flora' ? '!huntFoodDaytime()' : '!tendTreeFarm("auto") ou !mineResourcesExpedition(8)';
                    return {
                        blocked: true,
                        reason: `[DecisionGuard] !smartSmelt() pulado: 0 itens fundíveis e 0 toras na mochila/baús conhecidos. Execute ${nextAct} primeiro!`,
                        args,
                        notes,
                    };
                }
            }
        }

        // 1c3. V24.0 RODADA 3 — Eficiência de Skills (Macro-Skill Routing) & Auto-Pão Independente:
        if (isAdaptiveMoveEnabled() && this.bot?.inventory) {
            const bag = this._getBagCounts();
            try { this.agent?.team_coordinator?.autoResolveSatisfiedSupplyRequests?.(bag); } catch {}

            // Macro-Skill 1: 2x+ !collectBlocks em toras -> !tendTreeFarm("auto") (colhe + copa limpa + replanta + ilumina em 1 skill!)
            if (commandName === '!collectBlocks' && typeof args?.[0] === 'string' && args[0].endsWith('_log')) {
                const recentLogMicro = this._recentWindow.slice(-5).filter(
                    w => w.cmd === '!collectBlocks' && String(w.sig || '').includes('_log') && nowPre - w.ts < 120000
                );
                if (recentLogMicro.length >= 2) {
                    return {
                        blocked: true,
                        reason: '[SkillEfficiency] Mais eficiência: em vez de repetir !collectBlocks em árvores soltas, execute o macro-skill !tendTreeFarm("auto") (colhe toras, limpa folhas, replanta mudas e ilumina em 1 turno)!',
                        args,
                        notes,
                    };
                }
            }
            // Macro-Skill 2: 2x+ !smeltItem unitário -> !smartSmelt() em lote com auto-charcoal!
            if (commandName === '!smeltItem') {
                const recentSmeltMicro = this._recentWindow.slice(-5).filter(
                    w => w.cmd === '!smeltItem' && nowPre - w.ts < 120000
                );
                if (recentSmeltMicro.length >= 2) {
                    return {
                        blocked: true,
                        reason: '[SkillEfficiency] Mais eficiência: substitua múltiplos !smeltItem unitários pelo macro-skill !smartSmelt() (funde lotes inteiros e gera carvão vegetal renovável automaticamente)!',
                        args,
                        notes,
                    };
                }
            }
            // Macro-Skill 3: 3x+ !placeBlockAt manual em coordenadas de via/praça -> usar !buildPavedRoad / !buildCivicSpace!
            if (commandName === '!placeBlockAt') {
                const recentPlaceMicro = this._recentWindow.slice(-5).filter(
                    w => w.cmd === '!placeBlockAt' && nowPre - w.ts < 120000
                );
                if (recentPlaceMicro.length >= 3) {
                    return {
                        blocked: true,
                        reason: '[SkillEfficiency] Mais eficiência: evite construir bloco a bloco com !placeBlockAt repetido! Use os macro-skills estruturais (!buildVillageHouse, !buildPavedRoad, !buildCivicSpace ou !buildRavineSpiralStaircase) que instalam dezenas de blocos validados por turno!',
                        args,
                        notes,
                    };
                }
            }
        }

        // 2. Auto-upgrade de ferramenta em `!craftRecipe` e desconflito cooperativo (TW-18)
        let newArgs = Array.isArray(args) ? [...args] : [];
        const tcPre = this.agent?.team_coordinator;
        if (tcPre && commandName === '!renovateSitioGrande') {
            const nowSec = Math.floor(Date.now() / 1000);
            const allies = this.agent?.guild_board?.readActiveMembers?.(false) || [];
            const sitioRoofBusy = allies.find(a => a.work_leases?.['sitio:roof_climb'] && nowSec <= (a.work_leases['sitio:roof_climb'].expires_ts || 0));
            const sitioGroundBusy = allies.find(a => a.work_leases?.['sitio:ground_perimeter'] && nowSec <= (a.work_leases['sitio:ground_perimeter'].expires_ts || 0));
            if (sitioRoofBusy && sitioGroundBusy) {
                return {
                    blocked: true,
                    reason: `DecisionGuard: Sítio Grande já está em obra conjunta (${sitioRoofBusy.name} no telhado e ${sitioGroundBusy.name} no jardim). Avance para estrada, biblioteca, bosque ou casa!`,
                    args: newArgs,
                    notes,
                };
            }
        }
        if (tcPre && commandName === '!clearVillageDebris' && typeof newArgs[0] === 'string') {
            const pick = tcPre.pickUnclaimedDebrisSector(
                newArgs[0],
                ['ravine_restore', 'rat_tunnels', 'plaza_south', 'plaza_north', 'east_houses', 'west_alley', 'craters', 'global_sweep', 'old_library_ruin']
            );
            if (pick.redirected && pick.sector !== newArgs[0]) {
                notes.push(`[TeamworkRedirect: setor ${newArgs[0]} ocupado por ${pick.blockedBy} -> ${pick.sector}]`);
                newArgs[0] = pick.sector;
            }
        }
        if (commandName === '!craftRecipe' && typeof newArgs[0] === 'string' && helpers.getInvCounts && this.bot) {
            const inv = helpers.getInvCounts(this.bot);
            const upgraded = selectUpgradedToolTarget(newArgs[0], inv);
            if (upgraded !== newArgs[0]) {
                notes.push(`[DecisionGuard: upgraded ${newArgs[0]} -> ${upgraded} using better materials already in inventory]`);
                newArgs[0] = upgraded;
            }
        }

        // 2b. Pré-validação instantânea de sono diurno (V6.2): impede caminhar 60m até a cama ao meio-dia!
        if (commandName === '!goToBed' && this.bot?.time) {
            const tod = Number(this.bot.time.timeOfDay ?? 0);
            const isNightNow = tod >= 12542 && tod <= 23458;
            const isThunderNow = Boolean((this.bot.thunderState || 0) > 0);
            if (!isNightNow && !isThunderNow) {
                return {
                    blocked: true,
                    reason: `[DecisionGuard] Ainda é DIA (t=${tod} < 12542, sem tempestade) — NÃO use !goToBed agora! Continue construindo, coletando madeira/areia ou curando o terreno.`,
                    args: newArgs,
                    notes,
                };
            }
        }

        // 2c. Pré-validação e auto-clamp de inventário/baú (`!putInChest`, `!takeFromChest`, `!equip`)
        if ((commandName === '!putInChest' || commandName === '!equip') && typeof newArgs[0] === 'string' && this.bot?.inventory) {
            const targetItem = newArgs[0];
            const invItems = this.bot.inventory.items?.() || [];
            const bagCounts = {};
            for (const it of invItems) {
                bagCounts[it.name] = (bagCounts[it.name] || 0) + (it.count || 0);
            }
            const have = bagCounts[targetItem] || 0;
            if (have <= 0 && targetItem !== 'hand') {
                const summary = Object.entries(bagCounts).map(([k, v]) => `${k}:${v}`).join(', ') || 'empty';
                return {
                    blocked: true,
                    reason: `DecisionGuard skipped ${commandName}("${targetItem}") because you currently have 0 ${targetItem} in your inventory (current bag: ${summary}).`,
                    args: newArgs,
                    notes,
                };
            }
            if (commandName === '!putInChest' && typeof newArgs[1] === 'number' && newArgs[1] > have) {
                notes.push(`[DecisionGuard: clamped putInChest(${targetItem}) count ${newArgs[1]} -> ${have} to match actual inventory]`);
                newArgs[1] = have;
            }
        }
        if (commandName === '!takeFromChest' && typeof newArgs[0] === 'string') {
            const chestKnown = this.state.home_chest_contents || {};
            if (Object.keys(chestKnown).length > 0) {
                const targetItem = newArgs[0];
                const inChest = chestKnown[targetItem] || 0;
                if (inChest <= 0) {
                    const chestSummary = Object.entries(chestKnown).map(([k, v]) => `${k}:${v}`).join(', ');
                    const isFoodReq = /^(bread|cooked_|baked_potato|carrot|apple|sweet_berries|melon_slice|pumpkin_pie|beef|porkchop|mutton|chicken|potato)/i.test(String(targetItem || ''));
                    const altFood = isFoodReq
                        ? Object.keys(chestKnown).find(k => chestKnown[k] > 0 && /^(bread|cooked_|baked_potato|carrot|apple|sweet_berries|melon_slice|pumpkin_pie)/i.test(k))
                        : null;
                    const foodHint = isFoodReq
                        ? (altFood
                            ? ` Pegue "${altFood}" disponível no baú ou execute !huntFoodDaytime()!`
                            : ` NÃO repita !takeFromChest de comida vazia — execute !huntFoodDaytime() ou !husbandryAndBreed() agora!`)
                        : '';
                    return {
                        blocked: true,
                        reason: `DecisionGuard skipped !takeFromChest("${targetItem}") because Known Home Chest Contents has 0 ${targetItem} (chest has: ${chestSummary}).${foodHint} Use !viewChest only if another player added items.`,
                        args: newArgs,
                        notes,
                    };
                }
                if (typeof newArgs[1] === 'number' && newArgs[1] > inChest) {
                    notes.push(`[DecisionGuard: clamped takeFromChest(${targetItem}) count ${newArgs[1]} -> ${inChest} to match chest contents]`);
                    newArgs[1] = inChest;
                }
            }
        }

        // 3. System-1 Jev Auditor ("Verify and Escalate") apenas em comandos destrutivos/arriscados
        const riskyForAudit = new Set(['!digDown', '!attackPlayer']);
        const shouldAuditWithJev = (
            this.jev?.isConfigured() &&
            riskyForAudit.has(commandName)
        );
        if (shouldAuditWithJev) {
            const auditState = {
                current_context: this._buildSemanticSituation(),
                active_partner_constraints: this.state.partner_constraints.slice(-4),
                proposed_bot_command: this._signature(commandName, newArgs),
            };
            const auditRes = await this.jev.ask(auditState, COMMAND_AUDIT_QUESTIONS);
            if (auditRes?.answers) {
                this.state.jev_metrics = { ...this.jev.metrics };
                const verdict = evaluateAuditTruthTable(auditRes.answers);
                if (verdict.veto) {
                    this.scheduleSave();
                    return {
                        blocked: true,
                        reason: verdict.reason,
                        args: newArgs,
                        notes,
                    };
                }
            }
        }

        // 4. Auto-alimentação preventiva antes de ações longas/expostas
        const longActions = new Set([
            '!collectBlocks', '!mineStaircase', '!attack', '!goToCoordinates', '!goToPlayer',
            '!buildSimpleHouse', '!buildSecondFloor', '!buildRooftopGazebo', '!buildSwimmingPool', '!buildYardFence',
            '!gatherWoolAndSand', '!huntFoodDaytime',
        ]);
        if (longActions.has(commandName) && this.bot?.inventory && helpers.consumeFn) {
            const hp = this.bot.health ?? 20;
            const food = this.bot.food ?? 20;
            if ((hp <= 13 && food < 20) || food <= 11) {
                const foodItem = this.bot.inventory.items().find(it => SAFE_FOODS.includes(it.name));
                if (foodItem) {
                    try {
                        await helpers.consumeFn(this.bot, foodItem.name);
                        notes.push(`[DecisionGuard: ate 1 ${foodItem.name} to keep health regeneration active]`);
                    } catch {}
                }
            }
        }

        return { blocked: false, args: newArgs, notes, preSnapshot: this.captureStateSnapshot() };
    }

    recordPostAction(commandName, args, output, dtMs, preSnapshot = null) {
        const postSnapshot = this.captureStateSnapshot();
        const deltaCheck = this.verifyActionStateDelta(commandName, args, output, preSnapshot, postSnapshot);
        const failed = isActionFailureOutput(output) || !deltaCheck.verified;
        const sig = this._signature(commandName, args);
        const coarseSig = this._coarseSignature(commandName, args);
        const depsHint = failed ? this.explainFailureAndPrescribe(commandName, args, output) : '';

        this._recentWindow.push({ sig, coarseSig, failed, ts: Date.now(), cmd: commandName, depsHint });
        if (this._recentWindow.length > 8) {
            this._recentWindow.shift();
        }

        if (!failed) {
            this.recordEpisodicSuccess(commandName, args);
        }

        const st = this.state.action_stats[commandName] || { calls: 0, ok: 0, ema_ms: Math.round(dtMs) };
        st.calls += 1;
        if (!failed) st.ok += 1;
        st.ema_ms = Math.round(0.8 * (st.ema_ms || dtMs) + 0.2 * dtMs);
        this.state.action_stats[commandName] = st;
        this.scheduleSave();
        try { this.agent?.team_coordinator?.onCommandCompleted?.(commandName, args, failed); } catch {}
        // V21.5 / V22.2 / V22.3: Auto-libera Contrato de Obra Ativo se a obra reportou conclusão 10/10, 0 blocos construídos ou falta de blocos/materiais!
        if (this.bot?._activeWorkOrder && typeof output === 'string') {
            if (/JÁ ESTÁ 10\/10|CONCLUÍDA|sem materiais na mochila|sem blocos|0 blocos faltando|0 blocos\/elementos construídos|0 blocos\/postes\/flores instalados/i.test(output)) {
                this.bot._activeWorkOrder = null;
            }
        }

        // V24.0 RODADA 3 — Telemetria de Eficiência de Skills (sucesso, duração média e zero-delta):
        if (!this.state.skill_stats) this.state.skill_stats = {};
        const sk = this.state.skill_stats[commandName] || { calls: 0, successes: 0, zeroDelta: 0, totalMs: 0 };
        sk.calls += 1;
        if (!failed) sk.successes += 1;
        if (!deltaCheck.verified) sk.zeroDelta += 1;
        sk.totalMs += Math.max(0, Math.round(dtMs || 0));
        this.state.skill_stats[commandName] = sk;

        // V26.0 Quadro Vivo de Pendências da Cidade + V27.0 Aprendizado Episódico & Causal do Cérebro Bicameral:
        if (isAdaptiveMoveEnabled()) {
            try {
                if (this.agent?.bicameral_brain) {
                    const mcDay = Math.floor((this.bot?.time?.age ?? 0) / 24000);
                    const alliesNear = (this.agent?.guild_board?.readActiveMembers?.(false) || [])
                        .filter((a) => a.name && a.name !== this.agent.name)
                        .map((a) => a.name);
                    const expRes = this.agent.bicameral_brain.recordExperience({
                        commandName,
                        args,
                        output,
                        failed,
                        pos: this.bot?.entity?.position || null,
                        mcDay,
                        nearbyAllies: alliesNear,
                    });
                    if (expRes?.learnedRule) {
                        this.agent?.mind?.recordThought?.(`[Aprendizado Causal] ${expRes.learnedRule}`, 'sociedade');
                    }
                }
                const backlog = getSharedCityBacklog();
                if (!failed && this.agent?.name) {
                    const bRes = backlog.recordActionOutcome(this.agent.name, commandName, args, output);
                    if (bRes?.finishedNow) {
                        this.agent?.mind?.recordMilestone?.(`Concluiu pendência municipal ${bRes.id}: ${bRes.title}`);
                        if (bRes.isPixPatron) {
                            const amtFmt = Number(bRes.patronAmountBrl || 3).toFixed(2).replace('.', ',');
                            const cleanDone = String(bRes.completionSummary || output || 'atividade concluída').replace(/\s+/g, ' ').trim().slice(0, 105);
                            const thanksMsg = `[${bRes.id} Concluída!] ${bRes.patronSupporter}, fizemos o que você pediu (${cleanDone}). Muito obrigado pelo PIX de R$ ${amtFmt}!`;
                            this.agent?.openChat?.(thanksMsg)?.catch?.(() => {});
                            if (this.bot?._pixPatronDirective?.missionId === bRes.id) {
                                this.bot._pixPatronDirective = null;
                            }
                        }
                    }
                }
                if (this.bot && this.agent?.name) {
                    const created = backlog.scanAndCreateDynamicPendencias(this.bot, this.agent.name);
                    if (created) {
                        this.agent?.mind?.recordThought?.(`Percebi uma nova necessidade na cidade (${created.id}: ${created.title}) e registrei no quadro da comunidade.`, 'sociedade');
                    }
                }
            } catch {}
        }

        const extraNotes = [];
        if (!deltaCheck.verified && deltaCheck.deltaNote) extraNotes.push(deltaCheck.deltaNote);
        if (depsHint) extraNotes.push(depsHint);
        return { failed, extraNotes, deltaNote: deltaCheck.deltaNote };
    }

    _rebuildMergedHomeChests() {
        const merged = {};
        for (const entry of Object.values(this.state.chests_by_pos || {})) {
            for (const [itemName, cnt] of Object.entries(entry?.items || {})) {
                if (cnt > 0) merged[itemName] = (merged[itemName] || 0) + cnt;
            }
        }
        this.state.home_chest_contents = merged;
    }

    /**
     * V4.3 Anti-Fantasma: remove snapshots de baús mais antigos que `maxAgeSec` (20 min)
     * para evitar que itens já consumidos há horas fiquem travando a Guilda em loops de takeFromChest!
     */
    pruneStaleChests(maxAgeSec = 1200) {
        if (!this.state.chests_by_pos) return false;
        const now = Math.floor(Date.now() / 1000);
        let pruned = false;
        for (const [posKey, entry] of Object.entries(this.state.chests_by_pos)) {
            const ts = Number(entry?.ts || 0);
            if (ts > 0 && now - ts > maxAgeSec) {
                delete this.state.chests_by_pos[posKey];
                pruned = true;
            }
        }
        if (pruned) {
            this._rebuildMergedHomeChests();
            this.scheduleSave();
        }
        return pruned;
    }

    /**
     * V4.3 Negative-Cache Eviction: quando um agente confere baús locais e não acha `itemName`,
     * limpa imediatamente o item fantasma de baús naquele raio e sincroniza com a Guilda!
     */
    evictMissingChestItem(itemName, botPos = null, radius = 28) {
        if (!itemName || !this.state.chests_by_pos) return false;
        let changed = false;
        for (const [posKey, entry] of Object.entries(this.state.chests_by_pos)) {
            if (!entry?.items?.[itemName]) continue;
            if (botPos && typeof botPos.x === 'number') {
                const [cx, cy, cz] = posKey.split(',').map(Number);
                const dist = Math.hypot(cx - botPos.x, (cy - botPos.y) * 0.5, cz - botPos.z);
                if (dist > radius) continue;
            }
            delete entry.items[itemName];
            entry.ts = Math.floor(Date.now() / 1000);
            changed = true;
        }
        if (changed) {
            this._rebuildMergedHomeChests();
            this.scheduleSave();
            this.agent?.guild_board?.publishSnapshot(true);
        }
        return changed;
    }

    /**
     * Melhoria #10a (Persistência Multi-Baú indexada por coordenada `chests_by_pos`):
     * Mantém cada baú da casa separado por `"x,y,z"` e recalcula `home_chest_contents` como a soma global!
     */
    recordChestSnapshot(containerItems = [], chestPos = null) {
        const summary = {};
        for (const it of containerItems) {
            if (!it?.name) continue;
            summary[it.name] = (summary[it.name] || 0) + (it.count || 0);
        }
        if (chestPos && typeof chestPos.x === 'number') {
            this.state.chests_by_pos = this.state.chests_by_pos || {};
            const key = `${Math.floor(chestPos.x)},${Math.floor(chestPos.y)},${Math.floor(chestPos.z)}`;
            // Remove metade adjacente se já estava gravada sob a outra coordenada de um baú duplo (evita contar em dobro!)
            for (const existingKey of Object.keys(this.state.chests_by_pos)) {
                if (existingKey === key) continue;
                const [ex, ey, ez] = existingKey.split(',').map(Number);
                if (Math.abs(ex - Math.floor(chestPos.x)) + Math.abs(ey - Math.floor(chestPos.y)) + Math.abs(ez - Math.floor(chestPos.z)) === 1) {
                    // Em Mineflayer, containerItems() de um baú duplo retorna todos os 54 slots de uma vez; se len > 27 ou igualdade, consolida na chave canônica menor
                    delete this.state.chests_by_pos[existingKey];
                }
            }
            this.state.chests_by_pos[key] = {
                items: summary,
                ts: Math.floor(Date.now() / 1000),
            };
            this.pruneStaleChests(1200);
            this._rebuildMergedHomeChests();
        } else {
            this.state.home_chest_contents = summary;
        }
        this.scheduleSave();
        this.agent?.guild_board?.publishSnapshot(true);
    }

    // --------------------------------------------------- System-1 Jev Turn Assessment
    _buildSemanticSituation() {
        const bot = this.bot;
        if (!bot?.entity?.position) return 'spawning in world';
        const tod = bot.time?.timeOfDay ?? 0;
        const period = (tod >= 12542 && tod <= 23458) ? 'nighttime (dark, monsters spawn)' : 'daytime';
        const hp = Math.round(bot.health ?? 20);
        const food = Math.round(bot.food ?? 20);
        const healthBucket = hp <= 6 ? `critical low health (${hp}/20 HP)` : hp <= 13 ? `wounded (${hp}/20 HP)` : `healthy (${hp}/20 HP)`;
        const foodBucket = food <= 8 ? `starving (${food}/20 food)` : `fed (${food}/20 food)`;

        const items = bot.inventory?.items?.() || [];
        const hasWeapon = items.some(i => i.name.includes('sword') || (i.name.includes('axe') && !i.name.includes('pickaxe')));
        const weaponDesc = hasWeapon ? 'armed with melee weapon' : 'unarmed (no sword or axe)';

        const hostiles = [];
        for (const ent of Object.values(bot.entities || {})) {
            if (!ent?.position || ent === bot.entity) continue;
            const d = ent.position.distanceTo(bot.entity.position);
            if (d <= 20 && mc.isHostile(ent)) {
                hostiles.push(`${ent.name} at ${Math.round(d)}m`);
            }
        }
        const threatDesc = hostiles.length > 0
            ? `${hostiles.length} nearby hostile(s): ${hostiles.slice(0, 3).join(', ')}`
            : 'no nearby hostile monsters';

        return `${period}, ${healthBucket}, ${foodBucket}, ${weaponDesc}, ${threatDesc}`;
    }

    _buildHomesteadAndFoodSummary() {
        const bot = this.bot;
        if (!bot?.entity?.position) return 'unknown';
        const items = bot.inventory?.items?.() || [];
        const counts = {};
        for (const it of items) counts[it.name] = (counts[it.name] || 0) + it.count;

        const rawMeat = (counts.porkchop || 0) + (counts.beef || 0) + (counts.mutton || 0) + (counts.chicken || 0);
        const cookedFood = (counts.cooked_porkchop || 0) + (counts.cooked_beef || 0) + (counts.cooked_mutton || 0) + (counts.cooked_chicken || 0) + (counts.bread || 0);
        const hasChestBlock = Boolean(bot.findBlock?.({ matching: b => b && b.name === 'chest', maxDistance: 20 }));
        const hasFurnaceBlock = Boolean(bot.findBlock?.({ matching: b => b && b.name === 'furnace', maxDistance: 20 }));

        // Verifica buracos ou terra visível (sem mobília acima) no piso interno da casa (-5..-2, y=63, 218..221)
        let floorHoles = 0;
        let dirtFloorTiles = 0;
        let hasBedPlaced = false;
        let porchTorches = 0;
        const isFurnitureBlock = (n) => n === 'crafting_table' || n === 'furnace' || n === 'chest' || n.includes('bed') || n.includes('door');
        if (bot.entity.position.distanceTo({ x: -3.5, y: 64, z: 219.5 }) < 28) {
            for (let x = -5; x <= -2; x++) {
                for (let z = 218; z <= 221; z++) {
                    const above = bot.blockAt?.({ x, y: 64, z, floored() { return this; }, offset(dx, dy, dz) { return { x: x + dx, y: 64 + dy, z: z + dz }; } });
                    if (above && above.name?.includes('bed')) hasBedPlaced = true;
                    const b = bot.blockAt?.({ x, y: 63, z, floored() { return this; }, offset(dx, dy, dz) { return { x: x + dx, y: 63 + dy, z: z + dz }; } });
                    if (b) {
                        if (b.boundingBox !== 'block') floorHoles++;
                        else if ((b.name === 'dirt' || b.name === 'grass_block') && !(above && isFurnitureBlock(above.name || ''))) {
                            dirtFloorTiles++;
                        }
                    }
                }
            }
            for (const px of [-5, -2]) {
                const pb = bot.blockAt?.({ x: px, y: 65, z: 216, floored() { return this; }, offset(dx, dy, dz) { return { x: px + dx, y: 65 + dy, z: 216 + dz }; } });
                if (pb && pb.name?.includes('torch')) porchTorches++;
            }
        }
        const floorDesc = floorHoles > 0
            ? `house floor has ${floorHoles} hole(s) needing repair`
            : dirtFloorTiles > 0
                ? `house floor has ${dirtFloorTiles} visible dirt/grass tile(s) that can be upgraded with !beautifyHouse`
                : 'house floor is 100% clean wood planks';

        const chestMap = this.state.home_chest_contents || {};
        const cookedInChest = (chestMap.cooked_porkchop || 0) + (chestMap.cooked_beef || 0) + (chestMap.cooked_mutton || 0) + (chestMap.cooked_chicken || 0) + (chestMap.bread || 0);

        // Status do 2º andar (Y=68..71) quando próximo da base
        let upperDesc = 'second_floor=unknown';
        if (bot.entity.position.distanceTo({ x: -3.5, y: 66, z: 219.5 }) < 32) {
            let upperBedBlocks = 0;
            let upperWindows = 0;
            let upperRoofSolid = 0;
            for (let x = -6; x <= -1; x++) {
                for (let z = 217; z <= 222; z++) {
                    const rb = bot.blockAt?.({ x, y: 71, z, floored() { return this; }, offset(dx, dy, dz) { return { x: x + dx, y: 71 + dy, z: z + dz }; } });
                    if (rb && rb.boundingBox === 'block') upperRoofSolid++;
                    const wb = bot.blockAt?.({ x, y: 69, z, floored() { return this; }, offset(dx, dy, dz) { return { x: x + dx, y: 69 + dy, z: z + dz }; } });
                    if (wb && wb.name?.includes('glass')) upperWindows++;
                    if (x >= -5 && x <= -2 && z >= 218 && z <= 221) {
                        const bb = bot.blockAt?.({ x, y: 68, z, floored() { return this; }, offset(dx, dy, dz) { return { x: x + dx, y: 68 + dy, z: z + dz }; } });
                        if (bb && bb.name?.includes('bed')) upperBedBlocks++;
                    }
                }
            }
            upperDesc = `second_floor_roof=${upperRoofSolid}/36, second_floor_windows=${upperWindows}/8, second_floor_beds=${Math.floor(upperBedBlocks / 2)}/2`;
        }

        return `${floorDesc}; ${upperDesc}; bed_placed_in_house=${hasBedPlaced}; porch_torches=${porchTorches}/2; chest_placed_in_house=${hasChestBlock}; furnace_placed=${hasFurnaceBlock}; raw_meat_in_bag=${rawMeat}; cooked_food_in_bag=${cookedFood}; cooked_food_in_chest=${cookedInChest}; torches_in_bag=${counts.torch || 0}`;
    }

    async assessTurnWithJev(historyMessages = [], isHumanMessageTurn = false) {
        if (!this.jev?.isConfigured()) return null;

        const latestUtterance = this.state.partner_goals.length > 0
            ? this.state.partner_goals[this.state.partner_goals.length - 1].text
            : '';
        const selfGoal = this.agent?.self_prompter?.prompt || '';
        const activeMission = selfGoal || this.state.active_mission || latestUtterance || 'Keep the house organized and beautiful, place a chest, and hunt/cook nourishing food.';

        let lastActionOut = 'none';
        for (let i = historyMessages.length - 1; i >= 0; i--) {
            const m = historyMessages[i];
            if (m?.role === 'system' && typeof m.content === 'string' && m.content.includes('Action output:')) {
                lastActionOut = m.content.replace(/^Action output:\s*/i, '').trim().slice(0, 260);
                break;
            }
        }

        const statePayload = {
            latest_partner_utterance: isHumanMessageTurn ? latestUtterance : 'Continue working autonomously on `active_mission_goal`.',
            active_mission_goal: activeMission,
            homestead_and_food_status: this._buildHomesteadAndFoodSummary(),
            bot_vitals_and_threats: this._buildSemanticSituation(),
            last_action_result: lastActionOut,
        };

        const res = await this.jev.ask(statePayload, TURN_EVALUATION_QUESTIONS);
        if (!res?.answers) return null;

        const verdict = evaluateTurnTruthTable(res.answers, isHumanMessageTurn);
        verdict.provider = res.provider;
        verdict.model = res.model;
        verdict.latency_ms = res.latency_ms;
        this.lastJevVerdict = verdict;
        this.state.jev_metrics = { ...this.jev.metrics };

        // Só atualiza `active_mission` quando a fala do parceiro é um pedido de ação real (não uma pergunta!)
        // Se `pRedirect < 0.55` (ex.: "depois disso faça uma piscina e uma cerca"), acumula com a missão em andamento!
        if (isHumanMessageTurn && (verdict.probabilities?.pAction ?? 0) >= 0.50 && latestUtterance) {
            const pRedir = verdict.probabilities?.pRedirect ?? 0;
            if (pRedir >= 0.55 || !this.state.active_mission) {
                this.state.active_mission = latestUtterance;
            } else if (!this.state.active_mission.includes(latestUtterance)) {
                this.state.active_mission = `${this.state.active_mission} -> Em seguida: ${latestUtterance}`.slice(-450);
            }
        }
        if (verdict.cancelResume && this.agent?.actions) {
            this.agent.actions.cancelResume();
        }
        if (isHumanMessageTurn && (verdict.probabilities?.pMistake ?? 0) >= 0.68 && latestUtterance) {
            const ruleNote = `Partner rule feedback: "${latestUtterance.slice(0, 140)}"`;
            if (!this.state.partner_constraints.includes(ruleNote)) {
                this.state.partner_constraints.push(ruleNote);
                if (this.state.partner_constraints.length > 6) {
                    this.state.partner_constraints = [
                        this.state.partner_constraints[0],
                        this.state.partner_constraints[1],
                        ...this.state.partner_constraints.slice(-4),
                    ];
                }
            }
        }
        this.scheduleSave();
        console.log(
            `[Jev System-1] ${res.provider}/${res.model} (${res.latency_ms}ms) -> mode=${verdict.mode}, priority=${verdict.domain}, P(act)=${verdict.probabilities.pAction.toFixed(2)}`
        );
        return verdict;
    }

    // --------------------------------------------------- Spatial & Zone Awareness
    describeSpatialZone(pos = null) {
        const p = pos || this.bot?.entity?.position;
        if (!p || !Number.isFinite(Number(p.x)) || !Number.isFinite(Number(p.z))) return '';
        const x = Math.round(Number(p.x));
        const y = Math.round(Number(p.y ?? 64));
        const z = Math.round(Number(p.z));

        let zone = 'ANEL_3X_EXPANSAO';
        let rule = `Expansão 3x (${OPERATIONAL_RADIUS_3X.radius}m): respeite relevo e árvores.`;
        if (isNorthRavineReserve(x, z)) {
            zone = 'RESERVA_RAVINA_NORTE';
            rule = 'PROIBIDO cobble/terra/pilares ou casas; só restauro, guarda-corpos e pontes!';
        } else if (isInsideBoxXZ(x, z, SITIO_GRANDE_UNDERGROUND_NO_DIG)) {
            zone = y <= SITIO_GRANDE_UNDERGROUND_NO_DIG.maxY ? 'SITIO_GRANDE_SUBSOLO_NO_DIG' : 'SITIO_GRANDE_PROTEGIDO';
            rule = `PROIBIDO cavar abaixo Y=${SITIO_GRANDE_UNDERGROUND_NO_DIG.maxY}! Mina em (${OFFSITE_MINE_ANCHOR.x},${OFFSITE_MINE_ANCHOR.y},${OFFSITE_MINE_ANCHOR.z}).`;
        } else if (isInsideBoxXZ(x, z, CORE_VILLAGE_UNDERGROUND_NO_DIG)) {
            zone = y <= CORE_VILLAGE_UNDERGROUND_NO_DIG.maxY ? 'CORE_SUBSOLO_NO_DIG' : 'CORE_PROTEGIDO';
            rule = `PROIBIDO minerar sob núcleo (Y<=${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxY})! Mina em (${OFFSITE_MINE_ANCHOR.x},${OFFSITE_MINE_ANCHOR.y},${OFFSITE_MINE_ANCHOR.z}).`;
        } else if (isInsideBoxXZ(x, z, OFFSITE_MINING_DISTRICT)) {
            zone = 'MINA_OFFSITE';
            rule = 'Distrito Minerador autorizado (Mina 3x3 & galerias profundas).';
        } else if (isInsideBoxXZ(x, z, CASA_VEGA_LOT)) {
            zone = 'LOTE_CASA_VEGA';
            rule = 'Terraço cênico Casa Vega (Bairro Jardim Leste II).';
        } else if (Math.hypot(x - OPERATIONAL_RADIUS_3X.centerX, z - OPERATIONAL_RADIUS_3X.centerZ) > OPERATIONAL_RADIUS_3X.radius) {
            zone = 'FORA_RAIO_3X';
            rule = `Fora do raio 3x (${OPERATIONAL_RADIUS_3X.radius}m) — retorne ao redor de (${OPERATIONAL_RADIUS_3X.centerX},${OPERATIONAL_RADIUS_3X.centerZ}).`;
        }

        // Leitura leve de desnível local (±3m nas 4 direções cardeais)
        let slopeNote = `Y=${y}`;
        const bot = this.bot;
        if (bot?.blockAt) {
            const ys = [];
            for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
                let sy = null;
                for (let ty = y + 3; ty >= y - 4; ty--) {
                    try {
                        const b = bot.blockAt({
                            x: x + dx, y: ty, z: z + dz,
                            floored() { return this; },
                            offset(ox, oy, oz) { return { x: x + dx + ox, y: ty + oy, z: z + dz + oz }; },
                        });
                        if (b && b.boundingBox === 'block' && !String(b.name || '').endsWith('_leaves')) {
                            sy = ty + 1;
                            break;
                        }
                    } catch {
                        break;
                    }
                }
                if (sy !== null) ys.push(sy);
            }
            if (ys.length >= 2) {
                const span = Math.max(...ys) - Math.min(...ys);
                slopeNote = `Y=${y} Δ=${span}${span >= 2 ? '(encosta:±1)' : '(plano)'}`;
            }
        }
        return `ZONA=${zone} | ${slopeNote} | ${rule} Sem cortes retos em morros!`;
    }

    // ---------------------------------------------------------- Tactical HUD
    formatTacticalHUD() {
        const bot = this.bot;
        if (!bot?.entity?.position) return '';
        this.agent?.guild_board?.syncSharedKnowledgeToEngine(this);
        this.pruneStaleChests(1200);

        const tod = bot.time?.timeOfDay ?? 0;
        const isNight = tod >= 12542 && tod <= 23458;
        const phase = isNight ? `NIGHT (t=${tod}, hostile spawns active)` : `DAY (t=${tod})`;

        // Hostis num raio de 20 blocos
        const hostiles = [];
        for (const ent of Object.values(bot.entities || {})) {
            if (!ent?.position || ent === bot.entity) continue;
            const d = ent.position.distanceTo(bot.entity.position);
            if (d <= 20 && mc.isHostile(ent)) {
                hostiles.push(`${ent.name}@${Math.round(d)}m`);
            }
        }
        hostiles.sort((a, b) => parseInt(a.split('@')[1], 10) - parseInt(b.split('@')[1], 10));

        const items = bot.inventory?.items?.() || [];
        const counts = {};
        for (const it of items) {
            counts[it.name] = (counts[it.name] || 0) + it.count;
        }

        const bestOf = (suffix) => {
            const order = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden'];
            for (const t of order) {
                if (counts[`${t}_${suffix}`]) return `${t}_${suffix}`;
            }
            return 'none';
        };
        const pick = bestOf('pickaxe');
        const axe = bestOf('axe');
        const shovel = bestOf('shovel');
        const sword = bestOf('sword');

        const armorEquipped = [5, 6, 7, 8].filter(idx => Boolean(bot.inventory?.slots?.[idx])).length;
        const hasShield = Boolean(bot.inventory?.slots?.[45] || counts.shield);

        const recommendations = [];
        const stoneCnt = (counts.cobblestone || 0) + (counts.cobbled_deepslate || 0);
        const ironCnt = counts.iron_ingot || 0;
        const diamondCnt = counts.diamond || 0;
        if (diamondCnt >= 3 && !pick.startsWith('diamond_')) {
            recommendations.push('Diamond upgrade ready: !craftRecipe("diamond_pickaxe", 1)');
        } else if ((pick === 'none' || pick === 'wooden_pickaxe') && stoneCnt >= 3) {
            recommendations.push('Upgrade ready: !craftRecipe("stone_pickaxe", 1)');
        } else if (pick !== 'iron_pickaxe' && pick !== 'diamond_pickaxe' && ironCnt >= 3) {
            recommendations.push('Upgrade ready: !craftRecipe("iron_pickaxe", 1)');
        }
        if ((axe === 'none' || axe === 'wooden_axe') && (ironCnt >= 3 || stoneCnt >= 3)) {
            recommendations.push(`Upgrade axe: !craftRecipe("${ironCnt >= 3 ? 'iron_axe' : 'stone_axe'}", 1)`);
        }
        if ((shovel === 'none' || shovel === 'wooden_shovel') && (ironCnt >= 1 || stoneCnt >= 1)) {
            recommendations.push(`Craft !craftRecipe("${ironCnt >= 1 ? 'iron_shovel' : 'stone_shovel'}", 1) for dirt/sand`);
        }
        if ((sword === 'none' || sword === 'wooden_sword') && (ironCnt >= 2 || stoneCnt >= 2)) {
            recommendations.push(`Craft defense: !craftRecipe("${ironCnt >= 2 ? 'iron_sword' : 'stone_sword'}", 1)`);
        }
        if (armorEquipped < 4) {
            recommendations.push(`Armadura ${armorEquipped}/4: use !equipBestFromGuildChests() ou ${bot.username === 'Atlas' ? '!forgeTeamGear()' : 'forje couro/ferro'}`);
        }
        if ((counts.raw_iron || 0) > 0 && ((counts.coal || 0) > 0 || (counts.charcoal || 0) > 0)) {
            recommendations.push(`Smelt ${counts.raw_iron} raw_iron -> iron_ingot via !smeltItem("raw_iron", ${counts.raw_iron})`);
        }
        if ((counts.porkchop || 0) + (counts.beef || 0) + (counts.mutton || 0) >= 3 && (counts.furnace || 0) > 0) {
            recommendations.push('Cook raw meat in furnace for 2.6x better healing');
        }
        if (isNight && hostiles.length > 0 && axe === 'none' && sword === 'none') {
            recommendations.push('DANGER: unarmed at night — stay indoors or craft stone_axe/stone_sword immediately');
        }

        // Sugestões de estética legadas (desativadas em coop_26_3 onde o Raio-X 3D v4.0 guia as obras!)
        const chestMap = this.state.home_chest_contents || {};
        if (process.env.MINDCRAFT_WORLD_ID !== 'coop_26_3' && bot.entity.position.distanceTo({ x: -3.5, y: 64, z: 219.5 }) < 28) {
            let visibleDirtTiles = 0;
            let hasBed = false;
            let porchTorches = 0;
            let missingDoorX = null;
            const isFurn = (n) => n === 'crafting_table' || n === 'furnace' || n === 'chest' || n.includes('bed') || n.includes('door');
            for (const dx of [-4, -3]) {
                const db = bot.blockAt?.({ x: dx, y: 64, z: 217, floored() { return this; }, offset(ox, oy, oz) { return { x: dx + ox, y: 64 + oy, z: 217 + oz }; } });
                if (db && db.name === 'air') {
                    missingDoorX = dx;
                    break;
                }
            }
            for (let x = -5; x <= -2; x++) {
                for (let z = 218; z <= 221; z++) {
                    const above = bot.blockAt?.({ x, y: 64, z, floored() { return this; }, offset(dx, dy, dz) { return { x: x + dx, y: 64 + dy, z: z + dz }; } });
                    if (above && above.name?.includes('bed')) hasBed = true;
                    const b = bot.blockAt?.({ x, y: 63, z, floored() { return this; }, offset(dx, dy, dz) { return { x: x + dx, y: 63 + dy, z: z + dz }; } });
                    if (b && (b.name === 'dirt' || b.name === 'grass_block') && !(above && isFurn(above.name || ''))) {
                        visibleDirtTiles++;
                    }
                }
            }
            for (const px of [-5, -2]) {
                const pb = bot.blockAt?.({ x: px, y: 65, z: 216, floored() { return this; }, offset(dx, dy, dz) { return { x: px + dx, y: 65 + dy, z: 216 + dz }; } });
                if (pb && pb.name?.includes('torch')) porchTorches++;
            }
            if (missingDoorX !== null) {
                recommendations.unshift(`URGENT HOUSE SECURITY: front doorway (${missingDoorX}, 64, 217) is missing a door! Run !placeBlockAt("oak_door", ${missingDoorX}, 64, 217) or !beautifyHouse("acacia_planks", -6, 64, 217, 6, 6).`);
            }
            if (visibleDirtTiles > 0) {
                recommendations.push(`Finish 100% wood floor: ${visibleDirtTiles} visible dirt tile(s) left -> have >=${visibleDirtTiles} acacia_planks and run !beautifyHouse("acacia_planks", -6, 64, 217, 6, 6)`);
            }
            if (porchTorches < 2 && (counts.torch || 0) > 0) {
                recommendations.push(`Light front porch (${porchTorches}/2 torches) via !beautifyHouse("acacia_planks", -6, 64, 217, 6, 6)`);
            }
            if (!hasBed) {
                const bedItem = Object.keys(counts).find(k => k.endsWith('_bed') && counts[k] > 0);
                if (bedItem) {
                    recommendations.push(`Place ${bedItem} inside house via !placeBlockAt("${bedItem}", -3, 64, 219)`);
                } else {
                    const totalPlanksAvailable = Object.entries(counts)
                        .reduce((acc, [k, v]) => acc + (k.endsWith('_planks') ? v : k.endsWith('_log') ? v * 4 : 0), 0);
                    const woolKey = [...new Set([...Object.keys(counts), ...Object.keys(chestMap)])]
                        .find(k => k.endsWith('_wool') && ((counts[k] || 0) + (chestMap[k] || 0)) >= 3);
                    if (woolKey && totalPlanksAvailable >= 3) {
                        const color = woolKey.replace(/_wool$/, '');
                        const needFromChest = Math.max(0, 3 - (counts[woolKey] || 0));
                        const pullHint = needFromChest > 0 ? `!takeFromChest("${woolKey}", ${needFromChest}) then ` : '';
                        recommendations.push(`Comfort upgrade: ${pullHint}!craftRecipe("${color}_bed", 1) and !placeBlockAt("${color}_bed", -3, 64, 219)`);
                    }
                }
            }
        }

        const recentGoals = this.state.partner_goals.slice(-2)
            .map(g => `"${g.text}" (${Math.max(0, Math.floor(Date.now() / 1000) - g.ts)}s ago)`)
            .join(' | ');

        // Melhoria #2 & #14b: Utility AI (IAUS) + Alerta de Durabilidade ItemSaver & Saturação de Slots
        const utility = this.evaluateUtilityAxes();
        const freeSlots = bot.inventory?.emptySlotCount?.() ?? 36;
        const lowDurabilityTools = items
            .filter(it => shouldSaveTool(it, 8))
            .map(it => `${it.name}(${getRemainingDurability(it)} uses left!)`);
        if (lowDurabilityTools.length > 0) {
            recommendations.unshift(`ITEM SAVER: ${lowDurabilityTools.join(', ')} critically worn — craft replacement or store in chest!`);
        }

        let lines = [
            `\nTACTICAL HUD: ${phase} | Hostiles=${hostiles.length > 0 ? hostiles.slice(0, 3).join(',') : 'none'} | Gear=${pick}/${axe}/${shovel}/${sword} Arm=${armorEquipped}/4${hasShield ? '+sh' : ''} Bag=${freeSlots}/36 | IAUS=${utility.winner}`,
        ];
        if (recentGoals) {
            lines.push(`- Partner: ${recentGoals}`);
        }
        // V4.1: Filtra apenas os 16 itens-chave nos Baús Duplos (em vez de despejar 120+ itens de sucata a cada turno!)
        const KEY_CHEST_RE = /(?:_log|_planks|_stairs|_sapling|cobblestone|stone_bricks|^stone$|^dirt$|^sand$|^glass|iron_|raw_iron|^coal$|^charcoal$|^diamond$|lantern|^torch$|^bookshelf$|^book$|^paper$|^leather$|water_bucket|^bucket$|^bread$|cooked_|poppy|dandelion|lilac)/;
        const chestCount = Object.keys(this.state.chests_by_pos || {}).length;
        const chestEntries = Object.entries(this.state.home_chest_contents || {})
            .filter(([k, v]) => v > 0 && KEY_CHEST_RE.test(k))
            .sort((a, b) => b[1] - a[1])
            .slice(0, 16)
            .map(([k, v]) => `${k}:${v}`)
            .join(', ');
        if (chestEntries) {
            lines.push(`- Chests(${chestCount}): ${chestEntries}`);
        }
        // V8.0 Enciclopédia Universal de Craftings no HUD dinâmico (0 impacto no KV-cache compartilhado!)
        try {
            const cIdx = getCraftingIndex(bot.version || null);
            const readyCrafts = findCraftableNow(counts, this.state.home_chest_contents || {}, { limit: 10, version: bot.version || null });
            if (cIdx.totalCraftable > 0) {
                const sample = readyCrafts.length > 0 ? readyCrafts.map(c => c.name).join(', ') : 'consulte !searchRecipes("categorias")';
                lines.push(`- CraftBook(${cIdx.totalCraftable} receitas): pronto=[${sample}] | !searchRecipes("tema|item") !getCraftingPlan("item",N)`);
            }
        } catch {}
        if (recommendations.length > 0) {
            lines.push(`- Tips: ${recommendations.slice(0, 2).join(' ; ')}`);
        }
        if (isMayor(this.agent?.name) || this.agent?.name === 'Iris') {
            lines.push(`- Coord(${this.agent.name}): revise obras/buracos/suprimentos de Orion, Flora, Atlas e Vega via !teamChat (sem cavar Sítio Grande; mina (${OFFSITE_MINE_ANCHOR.x},${OFFSITE_MINE_ANCHOR.y},${OFFSITE_MINE_ANCHOR.z}); Ravina protegida).`);
        }
        const guildHud = this.agent?.guild_board?.formatGuildHUD(bot.entity.position) || '';
        if (guildHud) {
            lines.push(guildHud);
        }
        try {
            const ecoLedger = getSharedKnowledgeLedger();
            if (ecoLedger) {
                let biomeNow = 'plains';
                try { biomeNow = world.getBiomeName(bot) || 'plains'; } catch {}
                lines.push(ecoLedger.formatCompactEcoHUD(this.agent?.name || bot.username || 'Guild', biomeNow, bot.entity.position));
            }
        } catch {}
        return lines.join('\n');
    }

    /**
     * V24.0 RODADA 3 — Relatório estruturado de eficiência de skills:
     */
    getSkillEfficiencyReport() {
        const stats = this.state.skill_stats || {};
        const out = {};
        for (const [cmd, s] of Object.entries(stats)) {
            const calls = Math.max(1, Number(s.calls || 0));
            out[cmd] = {
                calls: Number(s.calls || 0),
                successRatePct: Math.round((Number(s.successes || 0) / calls) * 100),
                zeroDeltaRatePct: Math.round((Number(s.zeroDelta || 0) / calls) * 100),
                avgMs: Math.round(Number(s.totalMs || 0) / calls),
            };
        }
        return out;
    }
}
