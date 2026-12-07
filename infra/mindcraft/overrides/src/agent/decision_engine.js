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
import { isAdaptiveMoveEnabled } from './adaptive_nav.js';
import { JevClient } from './jev_client.js';
import {
    TURN_EVALUATION_QUESTIONS,
    COMMAND_AUDIT_QUESTIONS,
    evaluateTurnTruthTable,
    evaluateAuditTruthTable,
} from './jev_questions.js';
import * as mc from '../utils/mcdata.js';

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

export function isActionFailureOutput(output) {
    if (!output || typeof output !== 'string') return false;
    const lower = output.toLowerCase();
    if (lower.includes('successfully') || lower.includes('you have reached') || lower.includes('placed ') || lower.includes('collected ') || lower.includes('dug walkable staircase')) {
        // Verifica se "collected 0 " ocorreu
        if (lower.includes('collected 0 ')) return true;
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
    const match = /^(wooden|stone)_(pickaxe|axe|shovel|sword|hoe)$/.exec(itemName);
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

    const ironCount = invCounts.iron_ingot || 0;
    if (ironCount >= needed) {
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
 * Resolve recursivamente sub-receitas intermediárias (`log -> planks -> stick / crafting_table`)
 * para que `!craftRecipe("stone_pickaxe", 1)` funcione em 1 único turno a partir de toras brutas.
 */
export async function autoResolveCraftPrerequisites(bot, itemName, num = 1, getInvCountsFn, logFn) {
    if (!bot || bot._inAutoPrereq) return [];
    bot._inAutoPrereq = true;
    const autoSteps = [];

    const craftSimple2x2 = async (targetName, batches) => {
        if (batches <= 0) return false;
        const itemId = mc.getItemId(targetName);
        if (!itemId) return false;
        const recs = bot.recipesFor(itemId, null, 1, null);
        if (!recs || recs.length === 0) return false;
        await bot.craft(recs[0], batches, null);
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
            if (await craftSimple2x2(fam.planks, batches)) {
                gained += batches * 4;
            }
        }
        return gained;
    };

    try {
        const allRecipes = mc.getItemCraftingRecipes(itemName);
        if (!allRecipes || allRecipes.length === 0) return autoSteps;

        let inv = getInvCountsFn(bot);

        // Escolhe a variante da receita mais próxima do inventário atual
        let chosenPlan = allRecipes[0][0];
        for (const [plan] of allRecipes) {
            const ok = Object.entries(plan).every(([ing, cnt]) => {
                if (ing === 'stick' || ing.endsWith('_planks')) return true;
                return (inv[ing] || 0) >= cnt * num;
            });
            if (ok) {
                chosenPlan = plan;
                break;
            }
        }

        // 1. Garante tábuas específicas se pedidas diretamente na receita (ex. oak_door, chest, crafting_table)
        for (const [ing, cnt] of Object.entries(chosenPlan)) {
            if (ing.endsWith('_planks')) {
                inv = getInvCountsFn(bot);
                const deficit = cnt * num - (inv[ing] || 0);
                if (deficit > 0) {
                    await convertLogsToPlanks(deficit, ing);
                }
            }
        }

        // 2. Garante gravetos (`stick`) se exigidos pela receita
        if (chosenPlan.stick) {
            inv = getInvCountsFn(bot);
            const stickDeficit = chosenPlan.stick * num - (inv.stick || 0);
            if (stickDeficit > 0) {
                const stickBatches = Math.ceil(stickDeficit / 4);
                const planksNeeded = stickBatches * 2;
                const totalPlanks = Object.entries(inv)
                    .filter(([k]) => k.endsWith('_planks'))
                    .reduce((s, [, v]) => s + v, 0);
                if (totalPlanks < planksNeeded) {
                    await convertLogsToPlanks(planksNeeded - totalPlanks);
                }
                await craftSimple2x2('stick', stickBatches);
            }
        }

        // 3. Se a receita exige crafting_table (não é 2x2) e não há bancada no inventário nem por perto,
        //    mas sobraram >= 4 tábuas (ou >= 1 tora), crafta a crafting_table automaticamente!
        const itemId = mc.getItemId(itemName);
        const direct2x2 = bot.recipesFor(itemId, null, 1, null);
        const tableRecipes = (!direct2x2 || direct2x2.length === 0) ? bot.recipesFor(itemId, null, 1, true) : [];
        if ((!direct2x2 || direct2x2.length === 0) && itemName !== 'crafting_table') {
            inv = getInvCountsFn(bot);
            const nearbyTable = bot.findBlock?.({
                matching: b => b && b.name === 'crafting_table',
                maxDistance: 16,
            });
            if (!nearbyTable && (inv.crafting_table || 0) === 0) {
                // Calcula quantas tábuas a própria receita final ainda vai consumir
                const reservedPlanks = Object.entries(chosenPlan)
                    .filter(([k]) => k.endsWith('_planks'))
                    .reduce((s, [, v]) => s + v * num, 0);
                let totalPlanks = Object.entries(inv)
                    .filter(([k]) => k.endsWith('_planks'))
                    .reduce((s, [, v]) => s + v, 0);
                if (totalPlanks - reservedPlanks < 4) {
                    await convertLogsToPlanks(4 - Math.max(0, totalPlanks - reservedPlanks));
                }
                await craftSimple2x2('crafting_table', 1);
            } else if (tableRecipes && tableRecipes.length > 0) {
                // Já tem bancada por perto ou na mochila
            }
        }

        if (autoSteps.length > 0 && logFn) {
            logFn(bot, `[AutoCraft DAG] Prepared intermediates: ${autoSteps.join(' -> ')}.`);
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
        this._recentWindow = []; // [{ sig, failed, ts, cmd }]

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
                    parsed.partner_constraints = parsed.partner_constraints || [
                        'Never dig straight down; always use !mineStaircase to dig a walkable staircase.',
                        'Never dig or break blocks of the house floor or walls.',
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
            partner_constraints: [
                'Never dig straight down; always use !mineStaircase to dig a walkable staircase.',
                'Never dig or break blocks of the house floor or walls.',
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
     * Avalia e melhora uma decisão antes da execução física:
     *   - Bloqueia 3ª repetição idêntica seguida de comando que acabou de falhar 2x;
     *   - Promove `wooden_*` -> `stone_*` / `iron_*` quando já há recurso no inventário;
     *   - Auto-consome alimento rápido antes de ações longas quando ferido/faminto.
     */
    async evaluatePreAction(commandName, args, helpers = {}) {
        const sig = this._signature(commandName, args);
        const notes = [];

        // 1. LoopBreaker: 2 falhas consecutivas com exatamente a mesma assinatura
        if (this._recentWindow.length >= 2) {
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

        // 2. Auto-upgrade de ferramenta em `!craftRecipe`
        let newArgs = Array.isArray(args) ? [...args] : [];
        if (commandName === '!craftRecipe' && typeof newArgs[0] === 'string' && helpers.getInvCounts && this.bot) {
            const inv = helpers.getInvCounts(this.bot);
            const upgraded = selectUpgradedToolTarget(newArgs[0], inv);
            if (upgraded !== newArgs[0]) {
                notes.push(`[DecisionGuard: upgraded ${newArgs[0]} -> ${upgraded} using better materials already in inventory]`);
                newArgs[0] = upgraded;
            }
        }

        // 2b. Pré-validação e auto-clamp de inventário/baú (`!putInChest`, `!takeFromChest`, `!equip`)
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
                    return {
                        blocked: true,
                        reason: `DecisionGuard skipped !takeFromChest("${targetItem}") because Known Home Chest Contents has 0 ${targetItem} (chest has: ${chestSummary}). Use !viewChest only if another player added items.`,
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

        return { blocked: false, args: newArgs, notes };
    }

    recordPostAction(commandName, args, output, dtMs) {
        const failed = isActionFailureOutput(output);
        const sig = this._signature(commandName, args);
        this._recentWindow.push({ sig, failed, ts: Date.now(), cmd: commandName });
        if (this._recentWindow.length > 8) {
            this._recentWindow.shift();
        }

        const st = this.state.action_stats[commandName] || { calls: 0, ok: 0, ema_ms: Math.round(dtMs) };
        st.calls += 1;
        if (!failed) st.ok += 1;
        st.ema_ms = Math.round(0.8 * (st.ema_ms || dtMs) + 0.2 * dtMs);
        this.state.action_stats[commandName] = st;
        this.scheduleSave();
    }

    recordChestSnapshot(containerItems = []) {
        const summary = {};
        for (const it of containerItems) {
            if (!it?.name) continue;
            summary[it.name] = (summary[it.name] || 0) + (it.count || 0);
        }
        this.state.home_chest_contents = summary;
        this.scheduleSave();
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

    // ---------------------------------------------------------- Tactical HUD
    formatTacticalHUD() {
        const bot = this.bot;
        if (!bot?.entity?.position) return '';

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
        if ((pick === 'none' || pick === 'wooden_pickaxe') && stoneCnt >= 3) {
            recommendations.push('Upgrade ready: !craftRecipe("stone_pickaxe", 1)');
        } else if (pick !== 'iron_pickaxe' && pick !== 'diamond_pickaxe' && ironCnt >= 3) {
            recommendations.push('Upgrade ready: !craftRecipe("iron_pickaxe", 1)');
        }
        if (axe === 'none' && stoneCnt >= 3) {
            recommendations.push('Craft weapon/wood tool: !craftRecipe("stone_axe", 1)');
        }
        if (shovel === 'none' && stoneCnt >= 1 && pick !== 'none') {
            recommendations.push('Craft !craftRecipe("stone_shovel", 1) for 4x faster dirt/grass digging');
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

        // Sugestões de estética e conforto da casa quando próximo da base
        const chestMap = this.state.home_chest_contents || {};
        if (bot.entity.position.distanceTo({ x: -3.5, y: 64, z: 219.5 }) < 28) {
            let visibleDirtTiles = 0;
            let hasBed = false;
            let porchTorches = 0;
            let missingFrontDoor = false;
            const isFurn = (n) => n === 'crafting_table' || n === 'furnace' || n === 'chest' || n.includes('bed') || n.includes('door');
            for (const dx of [-4, -3]) {
                const db = bot.blockAt?.({ x: dx, y: 64, z: 217, floored() { return this; }, offset(ox, oy, oz) { return { x: dx + ox, y: 64 + oy, z: 217 + oz }; } });
                if (db && db.name === 'air') missingFrontDoor = true;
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
            if (missingFrontDoor) {
                recommendations.unshift('URGENT HOUSE SECURITY: front doorway (-3, 64, 217) is missing a door! Run !beautifyHouse("acacia_planks", -6, 64, 217, 6, 6) to auto-install oak_door from chest.');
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

        let lines = [
            '\nTACTICAL DECISION ENGINE HUD:',
            `- World & Threat: ${phase} | Nearby hostiles (<20m): ${hostiles.length > 0 ? hostiles.slice(0, 4).join(', ') : 'none'}`,
            `- Gear Matrix: pick=${pick}, axe=${axe}, shovel=${shovel}, sword=${sword} | Armor=${armorEquipped}/4${hasShield ? '+shield' : ''}`,
        ];
        if (recentGoals) {
            lines.push(`- Recent Partner Requests: ${recentGoals}`);
        }
        const chestEntries = Object.entries(this.state.home_chest_contents || {})
            .map(([k, v]) => `${k}:${v}`)
            .join(', ');
        if (chestEntries) {
            lines.push(`- Known Home Chest Contents: ${chestEntries}`);
        }
        if (recommendations.length > 0) {
            lines.push(`- Tactical Suggestions: ${recommendations.slice(0, 3).join(' ; ')}`);
        }
        if (this.lastJevVerdict) {
            const v = this.lastJevVerdict;
            const p = v.probabilities || {};
            lines.push(
                `- System-1 Jev (${v.provider}/${v.model}, ${v.latency_ms}ms): mode=${v.mode} | domain=${v.domain || 'n/a'} | P(action)=${(p.pAction ?? 0).toFixed(2)}, P(redirect)=${(p.pRedirect ?? 0).toFixed(2)}, danger=${(p.dangerScore ?? 0).toFixed(2)}`
            );
            if (v.directives?.length > 0) {
                lines.push(`- System-1 Directives: ${v.directives.join(' | ')}`);
            }
        }
        lines.push('- Engine Capabilities: `!craftRecipe` auto-crafts planks/sticks/table in 1 step; `!runPlan("cmd1 | cmd2 | cmd3")` chains up to 4 deterministic commands in a single turn.');
        return lines.join('\n');
    }
}
