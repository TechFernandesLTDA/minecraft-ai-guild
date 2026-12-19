/**
 * AdaptiveNavigator — Inteligência Motora Adaptativa (opt-in via MINDCRAFT_ADAPTIVE_MOVE=1).
 *
 * Aprende continuamente a se movimentar melhor combinando 4 mecanismos determinísticos:
 *   1. Seletor empírico UCB1-bps de estratégias de `pf.Movements` (corrige também o bug
 *      de 40 ms do `getPathTo` que jogava o MindCraft em escavação destrutiva sempre);
 *   2. Mapa espacial 3D (`2x2x2`) de células problemáticas (travamentos, quedas, timeouts,
 *      afogamento) injetado diretamente no A* via `movements.exclusionAreasStep`;
 *   3. Navegação em saltos curtos (`waypoint_hop` de 18 blocos num leque de 7 ângulos)
 *      + exploração `moveAway` guiada por setores ainda não visitados (fim do ping-pong);
 *   4. Bandit Contextual UCB1 para recuperação anti-stuck em 6s com 5 manobras motoras
 *      reais (`strafe_back_jump`, `swim_shore_escape`, `clear_head_and_step`,
 *      `pillar_or_stair_out`, `lateral_waypoint`), persistindo vitórias/velocidades em
 *      `./bots/<Nome>/nav_memory.json` sem matar o processo com `cleanKill`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import * as mc from '../utils/mcdata.js';
import { getTeamCoordinator } from './team_coordinator.js';

const botToNav = new WeakMap();

export function isAdaptiveMoveEnabled() {
    if (process.env.MINDCRAFT_ADAPTIVE_MOVE === '1') return true;
    for (const arg of process.argv) {
        if (/^[A-Za-z0-9_]{2,20}$/.test(arg) && existsSync(path.resolve(`./bots/${arg}/.adaptive_move`))) {
            return true;
        }
    }
    return false;
}

export function getAdaptiveNav(bot) {
    if (!isAdaptiveMoveEnabled() || !bot) return null;
    return botToNav.get(bot) || null;
}

// Melhoria #14 (Baritone ItemSaver Durability Guard)
export function getRemainingDurability(item) {
    if (!item || !item.maxDurability) return Infinity;
    const used = item.durabilityUsed ?? item.nbt?.value?.Damage?.value ?? 0;
    return Math.max(0, item.maxDurability - used);
}

export function shouldSaveTool(item, threshold = 8) {
    if (!item?.maxDurability) return false;
    const valuable = /^(iron|diamond|netherite)_/.test(item.name || '') || (Array.isArray(item.enchants) && item.enchants.length > 0);
    return valuable && getRemainingDurability(item) <= threshold;
}

export function getGearTierScore(itemName) {
    const n = String(itemName || '').toLowerCase();
    if (!n) return 0;
    if (n.startsWith('netherite_')) return 5;
    if (n.startsWith('diamond_')) return 4;
    if (n.startsWith('iron_')) return 3;
    if (n.startsWith('chainmail_')) return 2.5;
    if (n.startsWith('stone_')) return 2;
    if (n.startsWith('golden_')) return 1.5;
    if (n.startsWith('leather_') || n.startsWith('wooden_')) return 1;
    if (n === 'shield' || n === 'shears' || n === 'bow' || n === 'crossbow' || n === 'water_bucket') return 2;
    return 0;
}

const EDIBLE_FOOD_SET = new Set([
    'carrot', 'golden_carrot', 'potato', 'baked_potato', 'poisonous_potato',
    'bread', 'apple', 'golden_apple', 'enchanted_golden_apple',
    'sweet_berries', 'glow_berries', 'melon_slice', 'beetroot',
    'beetroot_soup', 'mushroom_stew', 'rabbit_stew', 'suspicious_stew',
    'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken',
    'cooked_rabbit', 'cooked_cod', 'cooked_salmon',
    'beef', 'porkchop', 'mutton', 'chicken', 'rabbit', 'cod', 'salmon',
    'tropical_fish', 'pufferfish', 'rotten_flesh', 'spider_eye',
    'cookie', 'pumpkin_pie', 'dried_kelp', 'chorus_fruit', 'honey_bottle',
]);

export function isEdibleFoodItem(itemName) {
    if (!itemName) return false;
    return EDIBLE_FOOD_SET.has(String(itemName).toLowerCase());
}

const INSTANT_BREAK_PLANT_RE = /^(?:short_grass|tall_grass|fern|large_fern|dead_bush|dandelion|poppy|cornflower|oxeye_daisy|azure_bluet|allium|blue_orchid|red_tulip|orange_tulip|white_tulip|pink_tulip|lily_of_the_valley|lilac|rose_bush|peony|sunflower|pink_petals|sugar_cane|wheat|carrots|potatoes|beetroots|fire|torch|wall_torch|soul_torch|soul_wall_torch|redstone_torch|redstone_wall_torch)$|_sapling$/;
const PICKAXE_BLOCK_RE = /(?:stone|cobble|andesite|diorite|granite|deepslate|tuff|calcite|dripstone|basalt|blackstone|netherrack|obsidian|brick|terracotta|concrete(?!_powder)|sandstone|quartz|prismarine|furnace|smoker|blast_furnace|anvil|lantern|chain|hopper|cauldron|brewing_stand|amethyst|rail|_ore|^iron_|^gold_|^copper_|^diamond_|^emerald_|^lapis_|^redstone_|^coal_block|^crafter$|^heavy_core$|^packed_mud$|^lodestone$|^bell$)/;
const SHOVEL_BLOCK_RE = /(?:^dirt$|^grass_block$|^podzol$|^mycelium$|^dirt_path$|^farmland$|^coarse_dirt$|^rooted_dirt$|^mud$|^muddy_|^sand$|^red_sand$|^gravel$|^clay$|^soul_sand$|^soul_soil$|^snow$|^snow_block$|^suspicious_sand$|^suspicious_gravel$|_concrete_powder$)/;
const AXE_BLOCK_RE = /(?:_log$|_wood$|_stem$|_hyphae$|_planks$|_fence$|_fence_gate$|_door$|_trapdoor$|_sign$|_hanging_sign$|^chest$|^trapped_chest$|^barrel$|^crafting_table$|^bookshelf$|^chiseled_bookshelf$|^lectern$|^composter$|^loom$|^cartography_table$|^fletching_table$|^smithing_table$|^ladder$|^pumpkin$|^carved_pumpkin$|^jack_o_lantern$|^melon$|^campfire$|^soul_campfire$|^note_block$|^jukebox$|^mangrove_roots$|^bamboo_block$|^stripped_bamboo_block$|^bamboo_mosaic|_banner$|_stairs$|_slab$)/;
const SHEARS_OR_HOE_BLOCK_RE = /_leaves$|vine$|glow_lichen$|_wool$|^hay_block$|^dried_kelp_block$|^sponge$|^wet_sponge$|^target$|^sculk|^moss_block$|^pale_moss_block$|^pale_hanging_moss$|_wart_block$|^shroomlight$/;

export function classifyRequiredToolForBlock(block) {
    if (!block) return null;
    const name = String(block.name || '').toLowerCase();
    const mat = String(block.material || '').toLowerCase();
    if (!name && !mat) return null;
    if (name && INSTANT_BREAK_PLANT_RE.test(name)) return 'none';
    if (mat.includes('pickaxe') || mat.includes('rock') || mat.includes('metal') || (name && PICKAXE_BLOCK_RE.test(name))) {
        return 'pickaxe';
    }
    if (mat.includes('shovel') || mat.includes('dirt') || mat.includes('earth') || (name && SHOVEL_BLOCK_RE.test(name))) {
        return 'shovel';
    }
    if (mat.includes('axe') || mat.includes('wood') || (name && AXE_BLOCK_RE.test(name))) {
        return 'axe';
    }
    if (name === 'cobweb') return 'sword_or_shears';
    if (mat.includes('hoe') || (name && SHEARS_OR_HOE_BLOCK_RE.test(name))) {
        return 'shears_or_hoe';
    }
    return null;
}

export function isDoorOrGateOpen(block) {
    if (!block) return false;
    const props = block.getProperties?.() || block._properties || {};
    if (typeof props.open === 'boolean') return props.open;
    if (typeof props.open === 'string') return props.open === 'true';
    if (typeof block.open === 'boolean') return block.open;
    return false;
}

export function isWoodenDoorOrGate(block) {
    if (!block?.name) return false;
    const n = block.name;
    if (n.includes('iron_door') || n.includes('iron_trapdoor')) return false;
    return n.endsWith('_door') || n.endsWith('_fence_gate');
}

export function registerAdaptiveNav(agent) {
    if (!isAdaptiveMoveEnabled()) return null;
    return new AdaptiveNavigator(agent);
}

const DEFAULT_STRATEGIES = () => ({
    parkour_sprint:  { runs: 0, ok: 0, dist_m: 0, time_s: 0, ema_bps: 4.2, ctx_bps: { flat: 4.4, rough: 3.1 } },
    non_destructive: { runs: 0, ok: 0, dist_m: 0, time_s: 0, ema_bps: 3.5, ctx_bps: { flat: 3.6, rough: 3.0 } },
    swim_surface:    { runs: 0, ok: 0, dist_m: 0, time_s: 0, ema_bps: 2.0, ctx_bps: { water: 2.0 } },
    dig_step:        { runs: 0, ok: 0, dist_m: 0, time_s: 0, ema_bps: 1.6, ctx_bps: { rough: 1.7, underground: 1.8 } },
});

const MANEUVERS = [
    'strafe_back_jump',
    'swim_shore_escape',
    'clear_head_and_step',
    'pillar_or_stair_out',
    'lateral_waypoint',
];

const CONTEXT_PRIORS = {
    in_liquid:    { swim_shore_escape: 2.5, strafe_back_jump: 0.8, pillar_or_stair_out: 0.4, clear_head_and_step: 0.3, lateral_waypoint: 0.6 },
    in_hole:      { pillar_or_stair_out: 2.4, clear_head_and_step: 1.4, strafe_back_jump: 0.8, lateral_waypoint: 0.5, swim_shore_escape: 0.1 },
    foliage_door: { clear_head_and_step: 2.3, strafe_back_jump: 1.5, lateral_waypoint: 1.1, pillar_or_stair_out: 0.6, swim_shore_escape: 0.1 },
    open:         { strafe_back_jump: 1.8, lateral_waypoint: 1.7, clear_head_and_step: 1.2, pillar_or_stair_out: 0.9, swim_shore_escape: 0.1 },
};

const PILLAR_ITEMS = [
    'dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack', 'andesite', 'diorite', 'granite',
    'oak_planks', 'spruce_planks', 'birch_planks', 'dark_oak_planks', 'jungle_planks', 'acacia_planks',
    'sandstone', 'sand', 'gravel',
];

const SURFACE_IGNORE = new Set([
    'air', 'cave_air', 'void_air', 'water', 'lava', 'short_grass', 'tall_grass', 'fern', 'large_fern',
    'dead_bush', 'snow', 'vine', 'dandelion', 'poppy', 'Kelp', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass',
]);

function cellKey(pos) {
    return `${Math.floor(pos.x) >> 1},${Math.floor(pos.y) >> 1},${Math.floor(pos.z) >> 1}`;
}

function sectorKey(pos) {
    return `${Math.floor(pos.x) >> 4},${Math.floor(pos.z) >> 4}`;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Executa o gerador A* do mineflayer-pathfinder até concluir ou atingir `budgetMs`
 * (corrige o bug em que `bot.pathfinder.getPathTo` parava em 40ms com `status === 'partial'`).
 */
export function computePathWithinBudget(bot, movements, goal, budgetMs = 220) {
    try {
        if (!bot?.entity?.position) {
            return { status: 'noPath', path: [], cost: Infinity };
        }
        if (movements.updateLavaAvoidance) {
            movements.updateLavaAvoidance();
        }
        const started = performance.now();
        const gen = bot.pathfinder.getPathFromTo(movements, bot.entity.position, goal, {
            timeout: budgetMs,
            tickTimeout: budgetMs,
        });
        let last = null;
        while (performance.now() - started <= budgetMs + 20) {
            const step = gen.next();
            if (step.value && step.value.result) {
                last = step.value.result;
            }
            if (step.done || (last && last.status !== 'partial')) {
                break;
            }
        }
        return last || { status: 'timeout', path: [], cost: Infinity };
    } catch (err) {
        console.warn('[AdaptiveNav] Erro em computePathWithinBudget:', err.message);
        return { status: 'error', path: [], cost: Infinity };
    }
}

export async function pillarUp(bot, height = 3) {
    const blocksToUp = Math.max(1, Math.min(24, Math.floor(height)));
    let climbed = 0;
    bot.pathfinder.stop();
    bot.clearControlStates();

    const tc = getTeamCoordinator(bot);
    const basePos = bot.entity?.position?.floored?.();
    if (tc && basePos) {
        tc.registerScaffold(basePos.x, basePos.y, basePos.y + blocksToUp + 1, basePos.z, 'pillarUp', 95);
    }

    const isProtectedMansionAbove = (p) => (
        process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
        p && p.x >= -21 && p.x <= 22 && p.y >= 61 && p.y <= 82 && p.z >= 192 && p.z <= 236
    );

    const prevNoAutoCraft = bot._inAutoEnsureTool;
    bot._inAutoEnsureTool = true;
    const pillarT0 = Date.now();
    try {
        for (let step = 0; step < blocksToUp; step++) {
            if (bot.interrupt_code || bot._isStaleAction?.() || Date.now() - pillarT0 > 42000) break;
            const placeItem = bot.inventory.items().find(it => PILLAR_ITEMS.includes(it.name));
            if (!placeItem) break;

            let curFloor = bot.entity.position.floored();
            // v75.0: Só bloqueia em zona protegida se houver bloco SÓLIDO acima (não no ar livre de andaimes internos do Sítio Grande!)
            const aboveCheck = bot.blockAt(curFloor.offset(0, 2, 0));
            const aboveIsAir = !aboveCheck || aboveCheck.name === 'air' || aboveCheck.name === 'cave_air' || aboveCheck.name === 'void_air';
            if (!aboveIsAir && isProtectedMansionAbove(curFloor.offset(0, 2, 0))) break;

            // V25.4: Se estiver sem picareta e o teto imediato y+2 for minério/ardósia dura (hardness>=3.0, 15s na mão),
            // verifica se há coluna vizinha a 1 bloco já aberta em y..y+2 para desviar instantaneamente sem perder 15s!
            const hasPickNow = (bot.inventory?.items?.() || []).some(i => i.name?.endsWith('_pickaxe'));
            const curCeil = bot.blockAt(curFloor.offset(0, 2, 0));
            if (!hasPickNow && curCeil && curCeil.boundingBox === 'block' && (curCeil.hardness ?? 1.5) >= 2.9) {
                for (const [sdx, sdz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const f0 = bot.blockAt(curFloor.offset(sdx, -1, sdz));
                    const b0 = bot.blockAt(curFloor.offset(sdx, 0, sdz));
                    const b1 = bot.blockAt(curFloor.offset(sdx, 1, sdz));
                    const b2 = bot.blockAt(curFloor.offset(sdx, 2, sdz));
                    if (
                        f0?.boundingBox === 'block' &&
                        b0 && (b0.name === 'air' || b0.name === 'cave_air') &&
                        b1 && (b1.name === 'air' || b1.name === 'cave_air') &&
                        b2 && ((b2.name === 'air' || b2.name === 'cave_air') || (b2.diggable && (b2.hardness ?? 1.5) < 2.0))
                    ) {
                        try {
                            await bot.lookAt(new Vec3(curFloor.x + sdx + 0.5, bot.entity.position.y + 1.6, curFloor.z + sdz + 0.5), true);
                            bot.setControlState('forward', true);
                            await sleep(360);
                            bot.setControlState('forward', false);
                            curFloor = bot.entity.position.floored();
                        } catch {
                            try { bot.clearControlStates(); } catch {}
                        }
                        break;
                    }
                }
            }

            // V25.2: Centraliza o agente em (x+0.5, z+0.5) para a hitbox +-0.30 NUNCA bater na quina de blocos vizinhos ao pular em poço 1x1!
            const cx = curFloor.x + 0.5;
            const cz = curFloor.z + 0.5;
            if (Math.hypot(bot.entity.position.x - cx, bot.entity.position.z - cz) > 0.16) {
                try {
                    await bot.lookAt(new Vec3(cx, bot.entity.position.y + 1.6, cz), true);
                    bot.setControlState('sneak', true);
                    bot.setControlState('forward', true);
                    const centerT0 = Date.now();
                    while (Date.now() - centerT0 < 240 && Math.hypot(bot.entity.position.x - cx, bot.entity.position.z - cz) > 0.14) {
                        await sleep(25);
                    }
                    bot.setControlState('forward', false);
                    bot.setControlState('sneak', false);
                } catch {
                    try { bot.clearControlStates(); } catch {}
                }
            }

            // TW-10: Evita pular/escavar se houver outro agente imediatamente acima na coluna
            const allyOverhead = Object.entries(bot.players || {}).some(([uname, pl]) => {
                if (!uname || uname === bot.username || !pl?.entity?.position) return false;
                const ap = pl.entity.position;
                return Math.hypot(ap.x - cx, ap.z - cz) <= 1.25
                    && ap.y >= curFloor.y + 1.0 && ap.y <= curFloor.y + 3.0;
            });
            if (allyOverhead) break;

            // Verifica lava/água logo acima antes de quebrar o teto
            const above3 = bot.blockAt(curFloor.offset(0, 3, 0));
            const above2Center = bot.blockAt(curFloor.offset(0, 2, 0));
            if (
                (above2Center && (above2Center.name === 'lava' || above2Center.name === 'water')) ||
                (above3 && (above3.name === 'lava' || above3.name === 'water'))
            ) {
                break;
            }

            // Limpa qualquer bloco de teto em y+2 que intercepte a AABB +-0.30 real do jogador
            const px = bot.entity.position.x;
            const pz = bot.entity.position.z;
            const seenCeil = new Set();
            let blockedCeil = false;
            for (const [ox, oz] of [[0, 0], [-0.29, -0.29], [-0.29, 0.29], [0.29, -0.29], [0.29, 0.29]]) {
                const bx = Math.floor(px + ox);
                const bz = Math.floor(pz + oz);
                const key = `${bx},${curFloor.y + 2},${bz}`;
                if (seenCeil.has(key)) continue;
                seenCeil.add(key);
                const headBlk = bot.blockAt(new Vec3(bx, curFloor.y + 2, bz));
                if (!headBlk || headBlk.name === 'air' || headBlk.name === 'cave_air' || headBlk.boundingBox !== 'block') continue;
                if (!headBlk.diggable || headBlk.name === 'bedrock' || isProtectedMansionAbove(headBlk.position)) {
                    blockedCeil = true;
                    break;
                }
                const aboveHead = bot.blockAt(new Vec3(bx, curFloor.y + 3, bz));
                if (aboveHead && (aboveHead.name === 'lava' || aboveHead.name === 'water')) {
                    blockedCeil = true;
                    break;
                }
                if (Date.now() - pillarT0 > 42000) {
                    blockedCeil = true;
                    break;
                }
                try { await bot.tool?.equipForBlock?.(headBlk); } catch {}
                try { await bot.dig(headBlk, true); } catch {}
            }
            if (blockedCeil) break;

            const footPos = bot.entity.position.floored();
            // V25.3: Se houver tocha, estalactite, placa de pressão ou flor ocupando o bloco dos pés (ex.: torch em (-12,36,225)),
            // o Minecraft recusa placeBlock naquele espaço! Quebra instantaneamente (0.05s) antes de pular!
            const footOcc = bot.blockAt(footPos);
            if (
                footOcc &&
                footOcc.name !== 'air' &&
                footOcc.name !== 'cave_air' &&
                footOcc.name !== 'void_air' &&
                footOcc.name !== 'water' &&
                footOcc.name !== 'lava' &&
                footOcc.diggable
            ) {
                try { await bot.dig(footOcc, true); } catch {}
            }
            const supportBlock = bot.blockAt(footPos.offset(0, -1, 0));
            if (!supportBlock || supportBlock.boundingBox !== 'block') break;

            const freshPlaceItem = bot.inventory.items().find(it => PILLAR_ITEMS.includes(it.name));
            if (!freshPlaceItem) break;
            await bot.equip(freshPlaceItem, 'hand');
            await bot.look(bot.entity.yaw, -Math.PI / 2, true);

            const startY = bot.entity.position.y;
            bot.setControlState('jump', true);
            let placed = false;
            const t0 = Date.now();
            while (Date.now() - t0 < 950) {
                await sleep(20);
                if (bot.entity.position.y - startY >= 1.01) {
                    try {
                        await bot.placeBlock(supportBlock, new Vec3(0, 1, 0));
                        placed = true;
                    } catch {}
                    if (placed) break;
                }
            }
            bot.setControlState('jump', false);
            await sleep(140);
            if (placed || bot.entity.position.y >= startY + 0.85) {
                climbed++;
            } else {
                break;
            }
        }
        return climbed;
    } finally {
        bot._inAutoEnsureTool = prevNoAutoCraft;
    }
}

export async function staircaseDown(bot, depth = 6) {
    /**
     * Cava uma escadaria caminhável 1x3 (pé-direito de 3 blocos para subir/descer a pé sem
     * bater a cabeça), verificando lava, água e cavernas abertas a cada degrau e salvando
     * `mine_entrance` no `AdaptiveNavigator` para retorno limpo sem precisar de `pillarUp`.
     **/
    const steps = Math.max(1, Math.min(24, Math.floor(depth)));
    bot.pathfinder.stop();
    bot.clearControlStates();

    const startPos = bot.entity.position.floored();
    const nav = getAdaptiveNav(bot);
    if (nav) {
        nav.notePoi('mine_entrance', startPos);
    }

    // Escolhe a direção cardeal mais sólida e longe de água/lava/construções
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let bestDir = dirs[0];
    let bestScore = -Infinity;
    for (const [dx, dz] of dirs) {
        let score = 0;
        for (let k = 1; k <= 4; k++) {
            for (let dy = -k - 1; dy <= 1; dy++) {
                const b = bot.blockAt(startPos.offset(dx * k, dy, dz * k));
                if (!b) continue;
                if (b.name === 'lava' || b.name === 'water') score -= 50;
                if (b.name.includes('planks') || b.name === 'crafting_table' || b.name === 'furnace' || b.name === 'chest') {
                    score -= 40;
                }
                if (dy <= -k && b.boundingBox === 'block') score += 4;
            }
        }
        if (score > bestScore) {
            bestScore = score;
            bestDir = [dx, dz];
        }
    }

    const [dx, dz] = bestDir;
    let descended = 0;

    for (let s = 0; s < steps; s++) {
        if (bot.interrupt_code) break;
        const cur = bot.entity.position.floored();
        const stepPos = cur.offset(dx, -1, dz);
        const floorBelow = bot.blockAt(cur.offset(dx, -2, dz));

        if (!floorBelow) {
            return { descended, reason: 'open_cave_below' };
        }
        if (floorBelow.name === 'lava' || floorBelow.name === 'water') {
            return { descended, reason: floorBelow.name };
        }
        if (floorBelow.boundingBox !== 'block') {
            return { descended, reason: 'open_cave_below' };
        }

        // Checa blocos adjacentes ao degrau contra inundação de lava/água
        let liquidHazard = null;
        for (const [ox, oy, oz] of [
            [dx, 1, dz], [dx, 0, dz], [dx, -1, dz],
            [dx * 2, 0, dz * 2], [dx * 2, -1, dz * 2],
            [dx + dz, -1, dz + dx], [dx - dz, -1, dz - dx],
        ]) {
            const nb = bot.blockAt(cur.offset(ox, oy, oz));
            if (nb && (nb.name === 'lava' || nb.name === 'water')) {
                liquidHazard = nb.name;
                break;
            }
        }
        if (liquidHazard) {
            return { descended, reason: liquidHazard };
        }

        // Abre pé-direito de 3 blocos: acima da cabeça atual + coluna frontal (1, 0, -1)
        const targets = [
            cur.offset(0, 2, 0),
            cur.offset(dx, 1, dz),
            cur.offset(dx, 0, dz),
            stepPos,
        ];
        for (const tp of targets) {
            if (bot.interrupt_code) break;
            const blk = bot.blockAt(tp);
            if (!blk || blk.boundingBox === 'empty' || blk.name === 'air' || blk.name === 'cave_air') continue;
            if (!blk.diggable || blk.name === 'bedrock') {
                return { descended, reason: `unbreakable_${blk.name}` };
            }
            await bot.tool.equipForBlock(blk);
            const heldId = bot.heldItem ? bot.heldItem.type : null;
            if (!blk.canHarvest(heldId)) {
                return { descended, reason: `need_better_pickaxe_for_${blk.name}` };
            }
            try {
                await bot.dig(blk, true);
            } catch {
                return { descended, reason: `dig_failed_${blk.name}` };
            }
        }

        // Avança suavemente para o centro do novo degrau
        const destCenter = stepPos.offset(0.5, 0, 0.5);
        await bot.lookAt(destCenter.offset(0, 1.0, 0), true);
        bot.setControlState('forward', true);
        const t0 = Date.now();
        while (Date.now() - t0 < 1200 && !bot.interrupt_code) {
            await sleep(50);
            if (Math.hypot(bot.entity.position.x - destCenter.x, bot.entity.position.z - destCenter.z) < 0.42) {
                break;
            }
        }
        bot.clearControlStates();
        await sleep(100);
        if (bot.entity.position.y <= cur.y - 0.5) {
            descended++;
        } else {
            // Fallback curto via pathfinder para alinhar no degrau (sem jamais permitir torres 1x1!)
            try {
                const mv = new pf.Movements(bot);
                mv.allow1by1towers = false;
                mv.scafoldingBlocks = [];
                bot.pathfinder.setMovements(mv);
                await bot.pathfinder.goto(new pf.goals.GoalBlock(stepPos.x, stepPos.y, stepPos.z));
                descended++;
            } catch {
                break;
            }
        }
    }
    return { descended, reason: 'ok' };
}

export async function swimShoreEscape(bot, maxMs = 4500) {
    bot.pathfinder.stop();
    bot.clearControlStates();
    bot.setControlState('jump', true);

    // Procura o bloco seco sólido mais próximo num raio de 12 blocos
    const origin = bot.entity.position.floored();
    let bestDry = null;
    let bestDist = Infinity;
    for (let dx = -12; dx <= 12; dx += 2) {
        for (let dz = -12; dz <= 12; dz += 2) {
            for (let dy = -1; dy <= 4; dy++) {
                const p = origin.offset(dx, dy, dz);
                const floor = bot.blockAt(p);
                const body = bot.blockAt(p.offset(0, 1, 0));
                const head = bot.blockAt(p.offset(0, 2, 0));
                if (
                    floor && floor.boundingBox === 'block' && floor.name !== 'water' && floor.name !== 'lava' &&
                    body && (body.name === 'air' || body.name === 'cave_air' || body.name === 'short_grass') &&
                    head && (head.name === 'air' || head.name === 'cave_air')
                ) {
                    const d = bot.entity.position.distanceTo(p);
                    if (d < bestDist) {
                        bestDist = d;
                        bestDry = p.offset(0.5, 1, 0.5);
                    }
                }
            }
        }
    }

    const started = Date.now();
    while (Date.now() - started < maxMs && !bot.interrupt_code) {
        if (bestDry) {
            try { await bot.lookAt(bestDry, true); } catch {}
            bot.setControlState('forward', true);
        }
        bot.setControlState('jump', true);
        await sleep(150);
        const headBlock = bot.blockAt(bot.entity.position.offset(0, 1, 0));
        const feetBlock = bot.blockAt(bot.entity.position);
        const outOfWater = (!headBlock || headBlock.name !== 'water') && (!feetBlock || feetBlock.name !== 'water');
        if (outOfWater && bot.entity.onGround) break;
    }
    bot.clearControlStates();
}

export class AdaptiveNavigator {
    constructor(agent) {
        this.agent = agent;
        this.bot = null;
        this.botDir = path.resolve(`./bots/${agent.name}`);
        this.filePath = path.join(this.botDir, 'nav_memory.json');
        this.worldId = process.env.MINDCRAFT_WORLD_ID || 'default_world';
        this.data = this._load();
        this._saveTimer = null;
        this._activeNavId = 0;
        this.lastGroundedPos = null;
        this._lastPoiScan = 0;
        this._lastDecay = Date.now();
        this._stuckState = {
            anchor: null,
            elapsedS: 0,
            lastTs: Date.now(),
            triedInEpisode: new Set(),
            recovering: false,
        };
    }

    _load() {
        try {
            if (existsSync(this.filePath)) {
                const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8'));
                if (parsed && parsed.version === 1) {
                    parsed.strategies = { ...DEFAULT_STRATEGIES(), ...(parsed.strategies || {}) };
                    parsed.unstuck_bandit = parsed.unstuck_bandit || { total_pulls: {}, arms: {} };
                    parsed.worlds = parsed.worlds || {};
                    return parsed;
                }
            }
        } catch (err) {
            console.warn('[AdaptiveNav] Falha ao ler nav_memory.json, iniciando limpo:', err.message);
        }
        return {
            version: 1,
            updated_at: new Date().toISOString(),
            strategies: DEFAULT_STRATEGIES(),
            unstuck_bandit: { total_pulls: {}, arms: {} },
            worlds: {},
        };
    }

    _worldMem() {
        if (!this.data.worlds[this.worldId]) {
            this.data.worlds[this.worldId] = { hazards: {}, pois: {}, visited_sectors: {}, places: {}, protected_zones: [] };
        }
        const wm = this.data.worlds[this.worldId];
        wm.hazards = wm.hazards || {};
        wm.pois = wm.pois || {};
        wm.visited_sectors = wm.visited_sectors || {};
        wm.places = wm.places || {};
        wm.protected_zones = wm.protected_zones || [];
        return wm;
    }

    noteHomeBounds(ox, oy, oz, width, length, height) {
        const wm = this._worldMem();
        const zone = {
            xMin: Math.floor(ox),
            xMax: Math.floor(ox + width - 1),
            yMin: Math.floor(oy - 1),
            yMax: Math.floor(oy + height),
            zMin: Math.floor(oz),
            zMax: Math.floor(oz + length - 1),
        };
        const existing = wm.protected_zones.find(
            z => z.xMin === zone.xMin && z.zMin === zone.zMin && z.xMax === zone.xMax && z.zMax === zone.zMax
        );
        if (existing) {
            if (zone.yMax > existing.yMax || zone.yMin < existing.yMin) {
                existing.yMax = Math.max(existing.yMax, zone.yMax);
                existing.yMin = Math.min(existing.yMin, zone.yMin);
                this.scheduleSave();
            }
        } else {
            wm.protected_zones.push(zone);
            this.scheduleSave();
        }
    }

    isProtectedHomeBlock(pos) {
        if (!pos) return false;
        const x = Math.floor(pos.x);
        const y = Math.floor(pos.y);
        const z = Math.floor(pos.z);
        if (this.worldId === 'coop_26_3' && x >= -21 && x <= 22 && y >= 62 && y <= 82 && z >= 192 && z <= 236) {
            return true;
        }
        const zones = this._worldMem().protected_zones;
        for (const zn of zones) {
            if (x >= zn.xMin && x <= zn.xMax && y >= zn.yMin && y <= zn.yMax && z >= zn.zMin && z <= zn.zMax) {
                return true;
            }
        }
        return false;
    }

    scheduleSave() {
        if (this._saveTimer) return;
        this._saveTimer = setTimeout(() => {
            this._saveTimer = null;
            this.flushSync();
        }, 1000);
    }

    flushSync() {
        try {
            mkdirSync(this.botDir, { recursive: true });
            this.data.updated_at = new Date().toISOString();
            if (this.agent?.memory_bank) {
                this._worldMem().places = { ...this.agent.memory_bank.memory };
            }
            const tmp = `${this.filePath}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8');
            renameSync(tmp, this.filePath);
        } catch (err) {
            console.warn('[AdaptiveNav] Erro ao salvar nav_memory.json:', err.message);
        }
    }

    attachBot(bot) {
        this.bot = bot;
        botToNav.set(bot, this);

        bot.once('spawn', () => {
            if (!process.env.MINDCRAFT_WORLD_ID && bot.entity?.position) {
                const p = bot.entity.position.floored();
                let h = 2166136261;
                for (let dx = -4; dx <= 4; dx += 4) {
                    for (let dz = -4; dz <= 4; dz += 4) {
                        const b = bot.blockAt(p.offset(dx, -1, dz));
                        const s = `${b?.name || 'u'}:${bot.game?.dimension || 'ow'}`;
                        for (let i = 0; i < s.length; i++) {
                            h ^= s.charCodeAt(i);
                            h = Math.imul(h, 16777619);
                        }
                    }
                }
                this.worldId = `w_${(h >>> 0).toString(16)}`;
            }
            // Restaura lugares salvos no MemoryBank
            const savedPlaces = this._worldMem().places;
            if (savedPlaces && this.agent?.memory_bank) {
                for (const [k, coords] of Object.entries(savedPlaces)) {
                    if (Array.isArray(coords) && coords.length === 3) {
                        this.agent.memory_bank.rememberPlace(k, coords[0], coords[1], coords[2]);
                    }
                }
            }
            this.lastGroundedPos = bot.entity.position.clone();
        });

        bot.on('path_reset', (reason) => {
            if ((reason === 'stuck' || reason === 'dig_error' || reason === 'place_error') && bot.entity?.position) {
                this.recordHazard(bot.entity.position, `path_${reason}`, 24);
            }
        });

        // Melhoria #15a (Water-Bucket MLG Clutch em physicsTick 20 TPS + Auto-Recolhimento)
        this._mlgBusy = false;
        bot.on('physicsTick', () => {
            // 1. Sensor Proativo Vetorial de Portas & Portões Duplos (~5 Hz em movimento):
            // Abre AMBAS as folhas de portas/portões fechados a <= 3.0m na direção do movimento
            // e NUNCA faz toggle em porta/portão que já está aberto!
            const nowMs = Date.now();
            if (!this._lastDoorProbeMs || nowMs - this._lastDoorProbeMs >= 180) {
                this._lastDoorProbeMs = nowMs;
                const moving = bot.pathfinder?.isMoving?.() || bot.controlState?.forward || bot.controlState?.sprint;
                if (moving && bot.entity?.position) {
                    this._proactivelyOpenDoorsAhead(bot, nowMs);
                }
            }

            if (this._mlgBusy || !bot.entity?.position || bot.entity.onGround || bot.entity.isInWater) return;
            if (bot.game?.dimension === 'the_nether') return;
            const vy = bot.entity.velocity?.y ?? 0;
            const fallDist = this.lastGroundedPos ? (this.lastGroundedPos.y - bot.entity.position.y) : 0;
            if (vy > -0.62 || fallDist < 4.4) return;
            const bucket = bot.inventory?.items?.().find(i => i.name === 'water_bucket');
            if (!bucket) return;

            const pos = bot.entity.position;
            let ground = null;
            for (let dy = 1; dy <= 5; dy++) {
                const b = bot.blockAt(pos.offset(0, -dy, 0));
                if (b && b.boundingBox === 'block') {
                    ground = b;
                    break;
                }
            }
            if (!ground) return;
            const distToGround = pos.y - (ground.position.y + 1);
            if (distToGround > 0.2 && distToGround <= 3.3) {
                this._mlgBusy = true;
                (async () => {
                    try {
                        bot.pathfinder?.stop?.();
                        await bot.equip(bucket, 'hand');
                        await bot.look(bot.entity.yaw, -Math.PI / 2, true);
                        await bot.placeBlock(ground, new Vec3(0, 1, 0));
                        const waterPos = ground.position.offset(0, 1, 0);
                        await sleep(600);
                        const emptyBucket = bot.inventory?.items?.().find(i => i.name === 'bucket');
                        const placedWater = bot.blockAt(waterPos);
                        if (emptyBucket && placedWater?.name === 'water') {
                            await bot.equip(emptyBucket, 'hand');
                            await bot.lookAt(waterPos.offset(0.5, 0.5, 0.5), true);
                            bot.activateItem();
                        }
                    } catch {} finally {
                        setTimeout(() => { this._mlgBusy = false; }, 500);
                    }
                })();
            }
        });

        // SmartToolManager v15.0: Classificador Universal de Bloco + Auto-Equip + Interceptador bot.dig + Anti-Comida na Mão!
        const patchToolPlugin = () => {
            const durableSuffixes = ['_pickaxe', '_axe', '_shovel', '_sword', '_hoe', 'shears'];
            const isDurableTool = (name) => name && durableSuffixes.some(s => name.endsWith(s) || name === s);
            const matchesToolClass = (reqClass, name) => {
                if (!reqClass || !name || reqClass === 'none') return false;
                if (reqClass === 'pickaxe') return name.endsWith('_pickaxe');
                if (reqClass === 'shovel') return name.endsWith('_shovel');
                if (reqClass === 'axe') return name.endsWith('_axe') && !name.endsWith('_pickaxe');
                if (reqClass === 'hoe') return name.endsWith('_hoe');
                if (reqClass === 'shears_or_hoe') return name === 'shears' || name.endsWith('_hoe');
                if (reqClass === 'sword_or_shears') return name === 'shears' || name.endsWith('_sword');
                return false;
            };
            const pickBestForClass = (reqClass, blockName = '') => {
                const items = bot.inventory?.items?.() || [];
                const healthLow = (bot.health ?? 20) <= 8;
                const byTierDesc = (a, b) =>
                    (getGearTierScore(b.name) - getGearTierScore(a.name)) ||
                    (getRemainingDurability(b) - getRemainingDurability(a));

                let pool = [];
                if (reqClass === 'pickaxe' || reqClass === 'shovel' || reqClass === 'hoe') {
                    pool = items.filter(it => it.name?.endsWith(`_${reqClass}`)).sort(byTierDesc);
                } else if (reqClass === 'axe') {
                    pool = items.filter(it => it.name?.endsWith('_axe') && !it.name?.endsWith('_pickaxe')).sort(byTierDesc);
                } else if (reqClass === 'shears_or_hoe') {
                    const isLeafOrWool = /_leaves$|vine$|glow_lichen$|_wool$/.test(String(blockName).toLowerCase());
                    const shearsList = items.filter(it => it.name === 'shears' && getRemainingDurability(it) > 4).sort(byTierDesc);
                    const hoeList = items.filter(it => it.name?.endsWith('_hoe')).sort(byTierDesc);
                    if (isLeafOrWool) {
                        pool = shearsList.length > 0 ? shearsList : hoeList.filter(h => h.name !== 'wooden_hoe');
                    } else {
                        pool = hoeList.length > 0 ? hoeList : shearsList;
                    }
                } else if (reqClass === 'sword_or_shears') {
                    const shearsList = items.filter(it => it.name === 'shears').sort(byTierDesc);
                    const swordList = items.filter(it => it.name?.endsWith('_sword')).sort(byTierDesc);
                    pool = [...shearsList, ...swordList];
                }
                if (pool.length === 0) return null;
                const top = pool[0];
                if (shouldSaveTool(top, 8) && !healthLow) {
                    const safeAlt = pool.find(it => it !== top && !shouldSaveTool(it, 8) && getRemainingDurability(it) > 8);
                    return safeAlt || null;
                }
                return top;
            };

            const origEquip = bot.tool && !bot.tool._adaptivePatched && typeof bot.tool.equipForBlock === 'function'
                ? bot.tool.equipForBlock.bind(bot.tool)
                : null;

            const smartSelectAndEquipForBlock = async (block, options = {}, cb = undefined, allowAutoCraft = false) => {
                if (!block || bot._inSmartToolEquip) return;
                bot._inSmartToolEquip = true;
                try {
                    const reqClass = classifyRequiredToolForBlock(block);
                    let bestTool = reqClass && reqClass !== 'none' ? pickBestForClass(reqClass, block.name) : null;

                    if (
                        !bestTool &&
                        allowAutoCraft &&
                        (reqClass === 'pickaxe' || reqClass === 'axe' || reqClass === 'shovel' || reqClass === 'hoe' || reqClass === 'shears_or_hoe') &&
                        typeof bot._autoEnsureToolClass === 'function' &&
                        !bot._inAutoEnsureTool
                    ) {
                        const craftCls = reqClass === 'shears_or_hoe' ? 'hoe' : reqClass;
                        bot._lastAutoCraftAttempt = bot._lastAutoCraftAttempt || {};
                        const nowMs = Date.now();
                        if (nowMs - (bot._lastAutoCraftAttempt[craftCls] || 0) > 15000) {
                            bot._lastAutoCraftAttempt[craftCls] = nowMs;
                            try { await bot._autoEnsureToolClass(craftCls); } catch {}
                            bestTool = pickBestForClass(reqClass, block.name);
                        }
                    }

                    if (bestTool) {
                        if (bot.heldItem !== bestTool && typeof bot.equip === 'function') {
                            await bot.equip(bestTool, 'hand');
                        }
                        return;
                    }

                    if (reqClass === null && origEquip) {
                        try { await origEquip(block, options, cb); } catch {}
                    }

                    const held = bot.heldItem;
                    const heldIsFood = Boolean(held && isEdibleFoodItem(held.name));
                    const heldIsWrongDurable = Boolean(
                        held && isDurableTool(held.name) && (reqClass === 'none' || !matchesToolClass(reqClass, held.name))
                    );
                    if (heldIsFood || heldIsWrongDurable) {
                        let fasterWithHeld = false;
                        if (!heldIsFood && reqClass !== 'none' && typeof bot.tool?.getDigTime === 'function') {
                            try {
                                const tHeld = bot.tool.getDigTime(block, held);
                                const tHand = bot.tool.getDigTime(block, null);
                                if (typeof tHeld === 'number' && typeof tHand === 'number' && tHeld < tHand) {
                                    fasterWithHeld = true;
                                }
                            } catch {}
                        }
                        if (!fasterWithHeld) {
                            const items = bot.inventory?.items?.() || [];
                            const filler = items.find(it => !isDurableTool(it.name) && !isEdibleFoodItem(it.name));
                            if (filler && typeof bot.equip === 'function') {
                                await bot.equip(filler, 'hand');
                            } else if ((bot.inventory?.emptySlotCount?.() ?? 0) >= 1 && typeof bot.unequip === 'function') {
                                await bot.unequip('hand');
                            }
                        }
                    }
                } catch {} finally {
                    bot._inSmartToolEquip = false;
                }
            };

            if (bot.tool && !bot.tool._adaptivePatched) {
                bot.tool._adaptivePatched = true;
                bot.tool.equipForBlock = async (block, options = {}, cb) => {
                    await smartSelectAndEquipForBlock(block, options, cb, false);
                };
            }

            if (typeof bot.dig === 'function' && !bot._smartDigPatched) {
                bot._smartDigPatched = true;
                const origDig = bot.dig.bind(bot);
                const UNDIGGABLE_OR_LIQUID = new Set(['air', 'cave_air', 'void_air', 'water', 'lava', 'bedrock', 'barrier', 'light']);
                bot.dig = async (block, ...args) => {
                    if (!block || UNDIGGABLE_OR_LIQUID.has(block.name) || block.diggable === false) {
                        return;
                    }
                    const tc = getTeamCoordinator(bot);
                    if (tc && block.position) {
                        const under = tc.isBlockUnderLiveAlly(bot, block.position);
                        if (under.protected) {
                            tc.recordTeamworkEvent('pillar_saves', under.allyName, `${block.name}@${block.position.x},${block.position.y},${block.position.z}`);
                            return;
                        }
                        const scaf = tc.isBlockProtectedByAllyScaffold(bot, block.position);
                        if (scaf.protected) {
                            tc.recordTeamworkEvent('pillar_saves', scaf.allyName, `scaf@${block.position.x},${block.position.y},${block.position.z}`);
                            return;
                        }
                    }
                    try {
                        await smartSelectAndEquipForBlock(block, {}, undefined, true);
                    } catch {}
                    let digTimer = null;
                    try {
                        return await Promise.race([
                            origDig(block, ...args),
                            new Promise((_, reject) => {
                                digTimer = setTimeout(() => {
                                    try { bot.stopDigging?.(); } catch {}
                                    reject(new Error('DigTimeout(20.5s)'));
                                }, 20500);
                            }),
                        ]);
                    } finally {
                        if (digTimer) clearTimeout(digTimer);
                    }
                };
            }

            // V20.0 Olhar Preditivo de Ferramentas: observa continuamente o bloco ou ameaça à frente
            // e equipa previamente espada, picareta, machado, pá ou foice/enxada antes de agir!
            if (!bot._lookAheadToolPatched && typeof bot.on === 'function') {
                bot._lookAheadToolPatched = true;
                let lastLookAheadMs = 0;
                const HOSTILE_NAMES = new Set([
                    'zombie', 'husk', 'drowned', 'skeleton', 'stray', 'creeper', 'spider',
                    'cave_spider', 'witch', 'pillager', 'vindicator', 'phantom', 'enderman', 'slime',
                ]);
                bot.on('physicsTick', () => {
                    const nowMs = Date.now();
                    if (nowMs - lastLookAheadMs < 1200) return;
                    if (bot._inSmartToolEquip || bot._inAutoEnsureTool || (bot._inStructuredBuild || 0) > 0 || bot.currentWindow || bot.interrupt_code) return;
                    if (!bot.entity?.position || !bot.inventory) return;
                    lastLookAheadMs = nowMs;
                    try {
                        // 1. Mob hostil próximo à frente -> equipa melhor espada imediatamente
                        const nearHostile = Object.values(bot.entities || {}).find((e) =>
                            e && e.position && HOSTILE_NAMES.has(String(e.name || '').toLowerCase())
                            && e.position.distanceTo(bot.entity.position) <= 5.5
                        );
                        if (nearHostile) {
                            const bestSword = pickBestForClass('sword_or_shears');
                            if (bestSword && bestSword.name?.endsWith('_sword') && bot.heldItem !== bestSword) {
                                bot.equip(bestSword, 'hand').catch(() => {});
                            }
                            return;
                        }
                        // 2. Bloco na linha de visão (cursor até 4.5m) ou 1 bloco adiante na direção yaw
                        let frontBlk = typeof bot.blockAtCursor === 'function' ? bot.blockAtCursor(4.5) : null;
                        if (!frontBlk || frontBlk.boundingBox === 'empty') {
                            const yaw = Number(bot.entity.yaw || 0);
                            const fx = -Math.sin(yaw);
                            const fz = -Math.cos(yaw);
                            const p = bot.entity.position;
                            const eyeAhead = bot.blockAt?.(new Vec3(Math.floor(p.x + fx * 1.4), Math.floor(p.y + 1), Math.floor(p.z + fz * 1.4)));
                            const feetAhead = bot.blockAt?.(new Vec3(Math.floor(p.x + fx * 1.4), Math.floor(p.y), Math.floor(p.z + fz * 1.4)));
                            frontBlk = (eyeAhead && eyeAhead.boundingBox !== 'empty') ? eyeAhead : feetAhead;
                        }
                        if (!frontBlk || frontBlk.boundingBox === 'empty') return;
                        const reqClass = classifyRequiredToolForBlock(frontBlk);
                        if (!reqClass || reqClass === 'none') return;
                        const bestTool = pickBestForClass(reqClass, frontBlk.name);
                        if (bestTool && bot.heldItem !== bestTool) {
                            bot.equip(bestTool, 'hand').catch(() => {});
                        }
                    } catch {}
                });
            }
        };
        patchToolPlugin();
        bot.once('spawn', patchToolPlugin);
    }

    // --------------------------------------------------------- Hazards & POIs
    recordHazard(pos, kind = 'stuck', deltaPenalty = 25) {
        if (!pos) return;
        const wm = this._worldMem();
        const key = cellKey(pos);
        const cur = wm.hazards[key] || { penalty: 0, hits: 0, kind, ts: 0 };
        cur.penalty = Math.min(200, cur.penalty + deltaPenalty);
        cur.hits += 1;
        cur.kind = kind;
        cur.ts = Math.floor(Date.now() / 1000);
        wm.hazards[key] = cur;

        // Mantém no máximo 256 células por mundo
        const keys = Object.keys(wm.hazards);
        if (keys.length > 256) {
            keys.sort((a, b) => wm.hazards[a].penalty - wm.hazards[b].penalty);
            for (let i = 0; i < keys.length - 220; i++) {
                delete wm.hazards[keys[i]];
            }
        }
        this.scheduleSave();
    }

    getStepPenalty(pos) {
        if (!pos) return 0;
        // Jamais penaliza a célula imediata onde o próprio bot está pisando,
        // caso contrário o A* fica impedido de dar o primeiro passo para sair!
        const bp = this.bot?.entity?.position;
        if (bp && Math.hypot(pos.x - bp.x, pos.y - bp.y, pos.z - bp.z) < 2.2) {
            return 0;
        }
        const hazards = this._worldMem().hazards;
        const nowSec = Math.floor(Date.now() / 1000);
        const effPenalty = (h) => {
            if (!h || !h.penalty) return 0;
            const age = h.ts ? Math.max(0, nowSec - h.ts) : 0;
            // V22.0 Decaimento de hazards temporários (stuck/hop/path): estradas consertadas deixam de ficar bloqueadas!
            const isTransient = h.kind === 'stuck' || h.kind === 'hop_fail' || h.kind === 'hop_stalled' || h.kind === 'path_timeout' || h.kind === 'collect_fail';
            if (isTransient && age > 1800) return 0;
            if (isTransient && age > 900) return Math.round(h.penalty * 0.5);
            return h.penalty;
        };
        const cx = Math.floor(pos.x) >> 1;
        const cy = Math.floor(pos.y) >> 1;
        const cz = Math.floor(pos.z) >> 1;
        const center = hazards[`${cx},${cy},${cz}`];
        let total = effPenalty(center);
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const n = hazards[`${cx + dx},${cy},${cz + dz}`];
            if (n) total += Math.round(n.penalty * 0.2);
        }
        if (center?.kind === 'death' && total >= 110) {
            return 1000;
        }
        total = Math.min(80, total);
        // Melhoria #16a (PIANO Social Awareness / BioShock Frustum Avoidance + Anti-Colisão de Aliados):
        // Penaliza pisar diretamente no cone frontal de mira/construção (30 graus, <= 4m) de humanos
        // e evita empurrar outro agente aliado parado na mesma estação (< 1.3m)!
        let sightlinePenalty = 0;
        for (const [uname, pl] of Object.entries(this.bot?.players || {})) {
            if (uname === this.bot?.username || !pl?.entity?.position) continue;
            const ep = pl.entity.position;
            const dx = pos.x - ep.x;
            const dz = pos.z - ep.z;
            const distH = Math.hypot(dx, dz);
            if (distH < 1.25 && Math.abs(pos.y - ep.y) <= 1.5) {
                sightlinePenalty = Math.max(sightlinePenalty, 22);
            }
            if (distH > 0.3 && distH <= 4.0 && Math.abs(pos.y - ep.y) <= 2) {
                const lookX = -Math.sin(pl.entity.yaw || 0);
                const lookZ = -Math.cos(pl.entity.yaw || 0);
                const dot = (dx / distH) * lookX + (dz / distH) * lookZ;
                if (dot >= 0.85) {
                    sightlinePenalty = 35;
                }
            }
        }
        return Math.min(85, total + sightlinePenalty);
    }

    evalHostileZonesPenalty(pos, hostileZones = [], bpNow = null) {
        if (!pos || !hostileZones || hostileZones.length === 0) return 0;
        if (bpNow && Math.hypot(pos.x - bpNow.x, pos.z - bpNow.z) < 2.0) return 0;
        let pen = 0;
        for (const z of hostileZones) {
            const d = Math.hypot(pos.x - z.x, pos.y - z.y, pos.z - z.z);
            if (d < z.lethalCore) return 100;
            if (d < z.radius) {
                pen += Math.round(z.coeff * Math.pow((z.radius - d) / z.radius, 2) * 28);
            }
        }
        return pen;
    }

    // Melhoria #12 (Baritone Avoidance.java: Mapa Dinâmico de Evitação Radial de Hostis no A*)
    _snapshotHostileZones(bot, targetVec = null) {
        const zones = [];
        if (!bot?.entities || !bot.entity?.position) return zones;
        for (const ent of Object.values(bot.entities)) {
            if (!ent?.position || ent === bot.entity || !mc.isHostile(ent)) continue;
            if (ent.position.distanceTo(bot.entity.position) > 28) continue;
            if (targetVec && Math.hypot(ent.position.x - targetVec.x, ent.position.z - targetVec.z) < 2.5) continue;
            const isCreeper = ent.name === 'creeper';
            const isRanged = ent.name === 'skeleton' || ent.name === 'stray' || ent.name === 'witch' || ent.name === 'pillager';
            zones.push({
                x: ent.position.x,
                y: ent.position.y,
                z: ent.position.z,
                radius: isCreeper ? 10 : isRanged ? 11 : 7,
                coeff: isCreeper ? 2.6 : isRanged ? 1.8 : 1.5,
                lethalCore: isCreeper ? 3.5 : 1.8,
            });
        }
        return zones;
    }

    notePoi(name, pos, extra = {}) {
        if (!pos) return;
        const wm = this._worldMem();
        const p = {
            x: Math.floor(pos.x),
            y: Math.floor(pos.y),
            z: Math.floor(pos.z),
            ts: Math.floor(Date.now() / 1000),
            ...extra,
        };
        wm.pois[name] = p;
        if (this.agent?.memory_bank) {
            this.agent.memory_bank.rememberPlace(name, p.x, p.y, p.z);
        }
        this.scheduleSave();
    }

    removePoi(name) {
        const wm = this._worldMem();
        if (wm.pois[name]) {
            delete wm.pois[name];
            if (this.agent?.memory_bank?.memory) {
                delete this.agent.memory_bank.memory[name];
            }
            this.scheduleSave();
        }
    }

    getPoi(name) {
        const poi = this._worldMem().pois[name];
        if (!poi || !this.bot) return poi || null;
        const pos = new Vec3(poi.x, poi.y, poi.z);
        if (this.bot.entity?.position && this.bot.entity.position.distanceTo(pos) < 16) {
            const blk = this.bot.blockAt(pos);
            if (blk && (name === 'crafting_table' || name === 'furnace' || name === 'chest') && blk.name !== name) {
                this.removePoi(name);
                return null;
            }
        }
        return poi;
    }

    onDamage(amount) {
        if (!this.bot?.entity) return;
        const pos = this.bot.entity.position;
        if (this.lastGroundedPos && pos.y - this.lastGroundedPos.y <= -3.5 && amount >= 1) {
            this.recordHazard(this.lastGroundedPos, 'fall_edge', 40);
        }
        const head = this.bot.blockAt(pos.offset(0, 1, 0));
        if (head?.name === 'water' || pos.inWater) {
            this.recordHazard(pos, 'drown', 50);
        }
    }

    onDeath() {
        if (this.bot?.entity?.position) {
            this.recordHazard(this.bot.entity.position, 'death', 75);
        }
        this.flushSync();
    }

    tick(_delta) {
        const bot = this.bot;
        if (!bot?.entity?.position) return;
        const pos = bot.entity.position;
        if (bot.entity.onGround && !bot.entity.isInWater) {
            this.lastGroundedPos = pos.clone();
        }
        if (bot.pathfinder?.goal && getTeamCoordinator(bot)?.shouldYieldNarrowPassage(bot)) {
            try {
                bot.setControlState('forward', false);
                bot.setControlState('sprint', false);
            } catch {}
        }

        // Marca setor 16x16 visitado para exploração inteligente em `moveAway`
        const wm = this._worldMem();
        const sk = sectorKey(pos);
        wm.visited_sectors[sk] = (wm.visited_sectors[sk] || 0) + 1;

        const now = Date.now();
        if (now - this._lastPoiScan >= 3000) {
            this._lastPoiScan = now;
            for (const [uname, pl] of Object.entries(bot.players || {})) {
                if (uname !== bot.username && pl?.entity?.position) {
                    this.notePoi(`partner:${uname}`, pl.entity.position);
                }
            }
            for (const station of ['crafting_table', 'furnace', 'chest']) {
                const found = bot.findBlock({ matching: b => b && b.name === station, maxDistance: 20 });
                if (found) this.notePoi(station, found.position);
            }
            // Etiqueta Social Dia/Noite de Portas:
            // - De DIA (sem hostis próximos): deixa portas e portões abertos para os 5 agentes transitarem sem colisão!
            // - À NOITE (ou com hostil a <= 20m): fecha porta externa aberta SOMENTE se nenhum jogador/aliado
            //   estiver num raio de 3.6m do vão (jamais bate a porta na cara de um colega!).
            if (!bot.pathfinder?.isMoving?.()) {
                const tod = bot.time?.timeOfDay ?? 0;
                const isNight = tod >= 12300 && tod <= 23600;
                const hostileNear = Object.values(bot.entities || {}).some(
                    e => e?.position && mc.isHostile(e) && e.position.distanceTo(bot.entity.position) <= 20
                );
                if (isNight || hostileNear) {
                    const openDoor = bot.findBlock({
                        matching: b => isWoodenDoorOrGate(b) && b.name.endsWith('_door') && isDoorOrGateOpen(b),
                        maxDistance: 4.0,
                    });
                    if (openDoor?.position && bot.entity.position.distanceTo(openDoor.position) >= 1.6) {
                        const someoneInDoorway = Object.values(bot.players || {}).some(
                            pl => pl?.entity?.position && pl.entity.position.distanceTo(openDoor.position) < 3.6
                        );
                        if (!someoneInDoorway) {
                            bot.activateBlock(openDoor).catch(() => {});
                        }
                    }
                }
            }
            // Auto-equipa e faz UPGRADE automático de armadura (netherite > diamond > iron > chainmail > leather),
            // escudo na off-hand e melhor arma na mão durante momentos ociosos!
            if (this.agent?.isIdle?.() && bot.inventory) {
                const armorRank = (name = '') => {
                    if (name.startsWith('netherite_')) return 6;
                    if (name.startsWith('diamond_')) return 5;
                    if (name.startsWith('iron_')) return 4;
                    if (name.startsWith('chainmail_')) return 3;
                    if (name.startsWith('golden_')) return 2;
                    if (name.startsWith('leather_')) return 1;
                    return 0;
                };
                const armorSlots = [
                    { suffix: '_helmet', dest: 'head', slotIdx: 5 },
                    { suffix: '_chestplate', dest: 'torso', slotIdx: 6 },
                    { suffix: '_leggings', dest: 'legs', slotIdx: 7 },
                    { suffix: '_boots', dest: 'feet', slotIdx: 8 },
                ];
                let equippedSomething = false;
                for (const { suffix, dest, slotIdx } of armorSlots) {
                    const cur = bot.inventory.slots[slotIdx];
                    const curRank = cur ? armorRank(cur.name) : 0;
                    const better = bot.inventory.items()
                        .filter(it => it.name.endsWith(suffix) && armorRank(it.name) > curRank)
                        .sort((a, b) => armorRank(b.name) - armorRank(a.name))[0];
                    if (better) {
                        bot.equip(better, dest).catch(() => {});
                        equippedSomething = true;
                        break;
                    }
                }
                if (!equippedSomething && !bot.inventory.slots[45]) {
                    const shield = bot.inventory.items().find(it => it.name === 'shield');
                    if (shield) {
                        bot.equip(shield, 'off-hand').catch(() => {});
                        equippedSomething = true;
                    }
                }
                if (!equippedSomething) {
                    const weaponRank = (n = '') => n.startsWith('diamond_') ? 5 : n.startsWith('iron_') ? 4 : n.startsWith('stone_') ? 3 : n.startsWith('wooden_') ? 1 : 0;
                    const bestWeapon = bot.inventory.items()
                        .filter(it => it.name.endsWith('_sword') || (it.name.endsWith('_axe') && !it.name.endsWith('_pickaxe')))
                        .sort((a, b) => weaponRank(b.name) - weaponRank(a.name))[0];
                    if (bestWeapon && bot.heldItem?.name !== bestWeapon.name) {
                        bot.equip(bestWeapon, 'hand').catch(() => {});
                    }
                }

                // Reflexo de Coleta Segura (Zero-GoalChanged & Zero-Ravine):
                // NUNCA sobrescreve `bot.pathfinder.goal` ativo/pensando nem caminha em círculos cegos perto de abismos!
                if (
                    this.agent?.isIdle?.() &&
                    !this.agent?.actions?.executing &&
                    !bot.pathfinder?.goal &&
                    !bot.pathfinder?.isMoving?.() &&
                    !bot.pathfinder?.isThinking?.() &&
                    !bot.isSleeping
                ) {
                    const drop = Object.values(bot.entities || {}).find(
                        e => (
                            e?.name === 'item' &&
                            e.position &&
                            e.position.distanceTo(pos) <= 6.0 &&
                            Math.abs(e.position.y - pos.y) <= 2.2 &&
                            (!bot._ignorePickupUntil || now > bot._ignorePickupUntil)
                        )
                    );
                    if (drop?.position && this._findWalkableSurfaceY(bot, drop.position.x, drop.position.z, pos.y) !== null) {
                        try {
                            const mv = this.buildMovements(bot, 'parkour_sprint');
                            bot.pathfinder.setMovements(mv);
                            bot.pathfinder.setGoal(new pf.goals.GoalNear(drop.position.x, drop.position.y, drop.position.z, 1.2), false);
                        } catch {}
                    }
                }
            }
        }

        if (now - this._lastDecay >= 45000) {
            this._lastDecay = now;
            for (const [k, h] of Object.entries(wm.hazards)) {
                h.penalty = Math.max(0, Math.round(h.penalty * 0.9 - 2));
                if (h.penalty <= 0) delete wm.hazards[k];
            }
            this.scheduleSave();
        }
    }

    _proactivelyOpenDoorsAhead(bot, nowMs) {
        this._doorCooldowns = this._doorCooldowns || new Map();
        const p = bot.entity.position;
        const vx = bot.entity.velocity?.x || 0;
        const vz = bot.entity.velocity?.z || 0;
        const speedH = Math.hypot(vx, vz);
        const dirX = speedH > 0.03 ? vx / speedH : -Math.sin(bot.entity.yaw || 0);
        const dirZ = speedH > 0.03 ? vz / speedH : -Math.cos(bot.entity.yaw || 0);

        const probePoints = [
            p.offset(dirX * 1.1, 0, dirZ * 1.1),
            p.offset(dirX * 2.1, 0, dirZ * 2.1),
            p.offset(0, 0, 0),
        ];

        for (const pt of probePoints) {
            const basePos = pt.floored();
            for (const dy of [0, 1]) {
                for (const [ox, oz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const checkPos = basePos.offset(ox, dy, oz);
                    if (checkPos.distanceTo(p) > 3.1) continue;
                    const blk = bot.blockAt(checkPos);
                    if (!isWoodenDoorOrGate(blk) || isDoorOrGateOpen(blk)) continue;
                    const lowerPos = (blk.name.endsWith('_door') && blk.getProperties?.()?.half === 'upper')
                        ? checkPos.offset(0, -1, 0)
                        : checkPos;
                    const key = `${lowerPos.x},${lowerPos.y},${lowerPos.z}`;
                    if (nowMs - (this._doorCooldowns.get(key) || 0) < 950) continue;
                    this._doorCooldowns.set(key, nowMs);
                    const targetBlk = bot.blockAt(lowerPos) || blk;
                    bot.activateBlock(targetBlk).catch(() => {});

                    // Abre também a folha irmã fechada ao lado em portas/portões duplos!
                    for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                        const sibPos = lowerPos.offset(sx, 0, sz);
                        const sibBlk = bot.blockAt(sibPos);
                        if (isWoodenDoorOrGate(sibBlk) && !isDoorOrGateOpen(sibBlk)) {
                            const sibKey = `${sibPos.x},${sibPos.y},${sibPos.z}`;
                            if (nowMs - (this._doorCooldowns.get(sibKey) || 0) >= 950) {
                                this._doorCooldowns.set(sibKey, nowMs);
                                setTimeout(() => {
                                    try {
                                        const curSib = bot.blockAt(sibPos);
                                        if (isWoodenDoorOrGate(curSib) && !isDoorOrGateOpen(curSib)) {
                                            bot.activateBlock(curSib).catch(() => {});
                                        }
                                    } catch {}
                                }, 90);
                            }
                        }
                    }
                    return;
                }
            }
        }
    }

    // --------------------------------------------------- Movements & Seletor
    buildMovements(bot, strategyName, targetVec = null) {
        const m = new pf.Movements(bot);
        m.canOpenDoors = true;
        for (const protectedBlockName of [
            'glass', 'glass_pane', 'crafting_table', 'furnace', 'blast_furnace', 'smoker', 'chest', 'trapped_chest',
            'oak_door', 'acacia_door', 'spruce_door', 'birch_door', 'dark_oak_door', 'jungle_door',
            'oak_fence_gate', 'acacia_fence_gate', 'spruce_fence_gate', 'birch_fence_gate',
            'oak_fence', 'acacia_fence', 'spruce_fence', 'birch_fence', 'cobblestone_wall',
            'farmland', 'wheat', 'carrots', 'potatoes', 'bookshelf', 'lantern', 'torch', 'wall_torch',
            'oak_stairs', 'spruce_stairs', 'acacia_stairs', 'birch_stairs', 'cobblestone_stairs', 'stone_brick_stairs',
            'oak_slab', 'spruce_slab', 'acacia_slab', 'birch_slab', 'stone_bricks',
            'oak_sign', 'spruce_sign', 'acacia_sign', 'birch_sign',
        ]) {
            const bid = mc.getBlockId(protectedBlockName);
            if (bid) m.blocksCantBreak.add(bid);
        }

        m.maxDropDown = 4; // permite descer degraus naturais sem sofrer dano severo
        m.infiniteLiquidDropdownDistance = false;
        // Melhoria #13a (Baritone avoidUpdatingFallingBlocks)
        m.dontMineUnderFallingBlock = true;
        const hostileZones = this._snapshotHostileZones(bot, targetVec);
        const bpNow = bot.entity?.position;
        m.exclusionAreasStep.push((block) => {
            if (!block?.position) return 0;
            let pen = this.getStepPenalty(block.position);
            const hPen = this.evalHostileZonesPenalty(block.position, hostileZones, bpNow);
            if (hPen >= 100) return 100;
            return Math.min(95, pen + hPen);
        });
        const isFallingGravityBlock = (n) => n === 'sand' || n === 'red_sand' || n === 'gravel' || (n && n.endsWith('_concrete_powder'));
        const isProtectedWallMat = (n) => Boolean(n && (
            n.endsWith('_planks') || n.endsWith('_log') || n.endsWith('_wood') ||
            n === 'cobblestone' || n === 'stone_bricks' || n === 'polished_andesite'
        ));
        const inVillageStructureLot = (pos) => {
            const bx = Math.floor(pos.x);
            const bz = Math.floor(pos.z);
            return (
                (bx >= -15 && bx <= 5 && bz >= 215 && bz <= 231) ||   // Casa Grande
                (bx >= 36 && bx <= 48 && bz >= 210 && bz <= 222) ||   // Praça Central
                (bx >= -46 && bx <= -36 && bz >= 222 && bz <= 232) || // Casa Antigravity
                (bx >= -60 && bx <= -50 && bz >= 208 && bz <= 218) || // Casa Atlas
                (bx >= -60 && bx <= -50 && bz >= 232 && bz <= 242) || // Casa Orion
                (bx >= 56 && bx <= 66 && bz >= 208 && bz <= 218) ||   // Casa Flora
                (bx >= 56 && bx <= 66 && bz >= 226 && bz <= 236) ||   // Casa Iris
                (bx >= -13 && bx <= 1 && bz >= 235 && bz <= 245) ||   // Grande Biblioteca
                (bx >= 37 && bx <= 47 && bz >= 233 && bz <= 239)      // Mercado
            );
        };
        m.exclusionAreasBreak.push((block) => {
            if (!block?.position) return 0;
            const above = bot.blockAt?.(block.position.offset(0, 1, 0));
            if (above && (isFallingGravityBlock(above.name) || above.name === 'lava' || above.name === 'water')) {
                return 100;
            }
            if (!(bot._inStructuredBuild > 0 || bot._allowSitioRenovation)
                && block.position.y >= 64
                && isProtectedWallMat(block.name)
                && inVillageStructureLot(block.position)) {
                return 100;
            }
            return 0;
        });

        if (strategyName === 'parkour_sprint') {
            m.canDig = false;
            m.allowSprinting = true;
            m.allowParkour = true;
            m.scafoldingBlocks = [];
            m.allow1by1towers = false;
            m.liquidCost = 10;
        } else if (strategyName === 'non_destructive') {
            // Prioriza contornar a pé (digCost alto), mas permite limpar folhas/grama/terra
            // leve no caminho para nunca travar em florestas ou desníveis de 1 bloco,
            // proibindo quebrar blocos construídos ou cavar túneis para baixo.
            m.canDig = true;
            m.digCost = 14;
            m.allowSprinting = true;
            m.allowParkour = true;
            m.scafoldingBlocks = [];
            m.allow1by1towers = false;
            m.liquidCost = 8;
            const botY = Math.floor(bot.entity.position.y);
            m.exclusionAreasBreak.push((block) => {
                if (!block) return 0;
                if (block.position && this.isProtectedHomeBlock(block.position)) return 100;
                const name = block.name || '';
                const softNatural = (
                    name.includes('leaves') || name.includes('vine') || name === 'snow'
                );
                if (!softNatural) return 100;
                if (block.position && block.position.y < botY) return 100;
                return 0;
            });
        } else if (strategyName === 'swim_surface') {
            m.canDig = false;
            m.allowSprinting = false;
            m.allowParkour = false;
            m.scafoldingBlocks = [];
            m.allow1by1towers = false;
            m.liquidCost = 2;
        } else {
            // `dig_step`: cava apenas blocos colhíveis com as ferramentas atuais e
            // evita cavar buracos verticais sob os pés quando o destino está na superfície.
            m.canDig = true;
            m.digCost = 4;
            m.placeCost = 20;
            m.scafoldingBlocks = [];
            m.allow1by1towers = false;
            m.allowParkour = true;
            m.allowSprinting = true;
            m.liquidCost = 12;
            const botY = Math.floor(bot.entity.position.y);
            const goingDeep = targetVec && targetVec.y < botY - 4;
            const isUrbanSurface = (p) => (
                process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
                p && p.y >= 56 &&
                p.x >= -74 && p.x <= 78 && p.z >= 184 && p.z <= 254 &&
                !(p.x >= -34 && p.x <= -30 && p.z >= 190 && p.z <= 207)
            );
            m.exclusionAreasBreak.push((block) => {
                if (!block) return 0;
                if (block.position && this.isProtectedHomeBlock(block.position)) return 100;
                const name = block.name || '';
                // V3.0: Na superfície urbana da vila (Y>=56), o pathfinder JAMAIS cava buracos no chão, paredes ou ruas!
                if (block.position && isUrbanSurface(block.position)) {
                    const softFoliage = name.includes('leaves') || name.includes('vine') || name === 'snow' || name === 'short_grass' || name === 'tall_grass';
                    if (!softFoliage) return 100;
                }
                if (
                    name.includes('planks') || name.includes('door') || name.includes('stairs') || name.includes('slab') ||
                    name.includes('log') || name.includes('bed') || name.includes('sign') ||
                    name === 'crafting_table' || name === 'furnace' || name === 'chest' || name === 'bookshelf' || name === 'lantern'
                ) {
                    return 100;
                }
                const best = bot.pathfinder.bestHarvestTool(block);
                const itemId = best ? best.type : null;
                if (!block.canHarvest(itemId)) return 100;
                if (!goingDeep && block.position && block.position.y < botY - 1 && botY >= 58) {
                    // Evita o bug de "cavar túnel para baixo" na superfície, mas permite degrau y >= botY - 1
                    return 100;
                }
                return 0;
            });
        }
        return m;
    }

    classifyContext(bot, targetPos) {
        const pos = bot.entity.position;
        const feet = bot.blockAt(pos);
        const head = bot.blockAt(pos.offset(0, 1, 0));
        if (feet?.name === 'water' || head?.name === 'water') return 'water';
        if (targetPos) {
            const tb = bot.blockAt(new Vec3(Math.floor(targetPos.x), Math.floor(targetPos.y), Math.floor(targetPos.z)));
            if (tb?.name === 'water') return 'water';
            if (pos.y < 56 && Math.abs(targetPos.y - pos.y) > 4) return 'underground';
            if (Math.abs(targetPos.y - pos.y) > 3) return 'rough';
        }
        return 'flat';
    }

    rankStrategies(ctx) {
        const order = ctx === 'water'
            ? ['swim_surface', 'non_destructive', 'parkour_sprint', 'dig_step']
            : ctx === 'underground'
                ? ['non_destructive', 'dig_step', 'parkour_sprint']
                : ['parkour_sprint', 'non_destructive', 'dig_step'];

        const totalRuns = Object.values(this.data.strategies).reduce((s, v) => s + (v.runs || 0), 0);
        return order.slice().sort((a, b) => {
            const sa = this.data.strategies[a] || DEFAULT_STRATEGIES()[a];
            const sb = this.data.strategies[b] || DEFAULT_STRATEGIES()[b];
            const score = (st) => {
                const bps = st.ctx_bps?.[ctx] ?? st.ema_bps ?? 2.5;
                const sr = (st.ok + 1) / (st.runs + 2);
                const bonus = 0.45 * Math.sqrt(Math.log(totalRuns + 2) / (st.runs + 1));
                return bps * sr + bonus;
            };
            // Sempre tenta estratégias não-destrutivas antes de `dig_step`!
            if (a === 'dig_step' && b !== 'dig_step') return 1;
            if (b === 'dig_step' && a !== 'dig_step') return -1;
            return score(sb) - score(sa);
        });
    }

    recordLegOutcome(strategyName, ctx, netDist, dtS, ok) {
        const st = this.data.strategies[strategyName];
        if (!st) return;
        st.runs += 1;
        if (ok) st.ok += 1;
        st.dist_m = Number((st.dist_m + Math.max(0, netDist)).toFixed(2));
        st.time_s = Number((st.time_s + Math.max(0.1, dtS)).toFixed(2));
        if (dtS >= 0.25 && netDist >= 0.5) {
            const bps = Math.min(8.0, netDist / dtS);
            st.ema_bps = Number((0.8 * (st.ema_bps || bps) + 0.2 * bps).toFixed(3));
            const prevCtx = st.ctx_bps?.[ctx] ?? st.ema_bps;
            st.ctx_bps = st.ctx_bps || {};
            st.ctx_bps[ctx] = Number((0.75 * prevCtx + 0.25 * bps).toFixed(3));
        }
        if (ok && netDist >= 2.0 && this.bot?.entity?.position) {
            const wm = this._worldMem();
            const ck = cellKey(this.bot.entity.position);
            if (wm?.hazards?.[ck]) {
                wm.hazards[ck].penalty = Math.max(0, wm.hazards[ck].penalty - 25);
                if (wm.hazards[ck].penalty <= 0) delete wm.hazards[ck];
            }
        }
        this.scheduleSave();
    }

    cancelActiveNav(bot = this.bot) {
        this._activeNavId = (this._activeNavId || 0) + 1;
        try {
            bot?.pathfinder?.setGoal?.(null);
            bot?.clearControlStates?.();
        } catch {}
    }

    async executeGoalSmart(bot, goal, targetVec = null, hopTimeoutMs = 11500) {
        if (bot._isStaleAction?.()) {
            throw new Error('StaleActionEpoch');
        }
        const startPos = bot.entity.position.clone();
        const ctx = this.classifyContext(bot, targetVec);
        const candidates = this.rankStrategies(ctx);

        let chosen = candidates[candidates.length - 1];
        let chosenMovements = this.buildMovements(bot, chosen, targetVec);
        for (const strat of candidates) {
            const mov = this.buildMovements(bot, strat, targetVec);
            const probe = computePathWithinBudget(bot, mov, goal, strat === 'dig_step' ? 280 : 180);
            if (probe.status === 'success') {
                chosen = strat;
                chosenMovements = mov;
                break;
            }
        }

        // v97.9: Reduz tickTimeout/thinkTimeout para evitar saturação de 2 OCPUs com 6 agentes simultâneos.
        bot.pathfinder.thinkTimeout = 3200;
        bot.pathfinder.tickTimeout = 18;
        bot.pathfinder.setMovements(chosenMovements);

        let floatInterval = null;
        if (chosen === 'swim_surface') {
            floatInterval = setInterval(() => {
                if (bot.entity?.isInWater || bot.blockAt(bot.entity.position.offset(0, 1, 0))?.name === 'water') {
                    bot.setControlState('jump', true);
                }
            }, 120);
        }

        const t0 = performance.now();
        let ok = false;
        let hopTimer = null;
        let hopTimedOut = false;
        try {
            const gotoPromise = bot.pathfinder.goto(goal);
            if (hopTimeoutMs > 0) {
                await Promise.race([
                    gotoPromise,
                    new Promise((_, reject) => {
                        hopTimer = setTimeout(() => {
                            hopTimedOut = true;
                            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                            reject(new Error(`HopTimeout(${hopTimeoutMs}ms)`));
                        }, hopTimeoutMs);
                    }),
                ]);
            } else {
                await gotoPromise;
            }
            ok = true;
            return true;
        } catch (err) {
            if (hopTimedOut) {
                try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
            }
            if (err && (err.name === 'Timeout' || String(err.message).includes('Took to long') || hopTimedOut)) {
                this.recordHazard(bot.entity.position, 'path_timeout', 20);
            }
            throw err;
        } finally {
            if (hopTimer) clearTimeout(hopTimer);
            if (floatInterval) clearInterval(floatInterval);
            const dtS = (performance.now() - t0) / 1000;
            const endPos = bot.entity.position;
            const netDist = targetVec
                ? Math.max(0, startPos.distanceTo(targetVec) - endPos.distanceTo(targetVec))
                : startPos.distanceTo(endPos);
            this.recordLegOutcome(chosen, ctx, netDist, dtS, ok);
        }
    }

    _findWalkableSurfaceY(bot, x, z, refY) {
        const ix = Math.floor(x);
        const iz = Math.floor(z);
        for (let dy = 6; dy >= -5; dy--) {
            const y = Math.floor(refY) + dy;
            const floor = bot.blockAt(new Vec3(ix, y - 1, iz));
            const body = bot.blockAt(new Vec3(ix, y, iz));
            const head = bot.blockAt(new Vec3(ix, y + 1, iz));
            if (
                floor && (floor.boundingBox === 'block' || floor.name === 'water') && floor.name !== 'lava' &&
                body && (body.boundingBox === 'empty' || body.name === 'water') && body.name !== 'lava' &&
                head && head.boundingBox === 'empty'
            ) {
                return y;
            }
        }
        // Coluna sem piso dentro de [-5..+6] blocos: abismo/ravina aberta! Registra hazard severo e rejeita waypoint.
        this.recordHazard(new Vec3(ix, Math.floor(refY), iz), 'abyss_drop', 95);
        return null;
    }

    async stepDownFromElevatedLedge(bot, targetVec = null) {
        /**
         * Quando o bot está em cima de um telhado, árvore ou plataforma elevada onde todos os
         * lados têm queda de 4-6 blocos (acima do `maxDropDown` do A*), encontra a borda mais
         * baixa e segura, caminha até ela e desce suavemente sem quebrar nenhum bloco.
         **/
        const start = bot.entity.position.floored();
        let bestEdge = null;
        let bestLand = null;
        let bestScore = Infinity;

        for (let dx = -7; dx <= 7; dx++) {
            for (let dz = -7; dz <= 7; dz++) {
                const edge = start.offset(dx, 0, dz);
                const edgeFloor = bot.blockAt(edge.offset(0, -1, 0));
                const edgeBody = bot.blockAt(edge);
                const edgeHead = bot.blockAt(edge.offset(0, 1, 0));
                if (
                    !edgeFloor || edgeFloor.boundingBox !== 'block' ||
                    !edgeBody || edgeBody.boundingBox !== 'empty' ||
                    !edgeHead || edgeHead.boundingBox !== 'empty'
                ) {
                    continue;
                }
                for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const outCol = edge.offset(ox, 0, oz);
                    const b0 = bot.blockAt(outCol);
                    const b1 = bot.blockAt(outCol.offset(0, 1, 0));
                    if (!b0 || b0.boundingBox !== 'empty' || !b1 || b1.boundingBox !== 'empty') continue;

                    // Procura o piso de pouso 2 a 6 blocos abaixo
                    for (let drop = 2; drop <= 6; drop++) {
                        const airCheck = bot.blockAt(outCol.offset(0, -drop + 1, 0));
                        if (!airCheck || (airCheck.boundingBox !== 'empty' && airCheck.name !== 'water')) break;
                        const ground = bot.blockAt(outCol.offset(0, -drop, 0));
                        if (!ground) continue;
                        if (ground.name === 'lava' || ground.name === 'cactus' || ground.name === 'sweet_berry_bush' || ground.name === 'magma_block') {
                            break;
                        }
                        if (ground.boundingBox === 'block' || ground.name === 'water') {
                            const landPos = outCol.offset(0, -drop + 1, 0);
                            const waterBonus = ground.name === 'water' ? -4 : 0;
                            const distTarget = targetVec ? landPos.distanceTo(targetVec) * 0.35 : 0;
                            const distSelf = start.distanceTo(edge) * 0.2;
                            const score = drop * 3.0 + waterBonus + distTarget + distSelf;
                            if (score < bestScore) {
                                bestScore = score;
                                bestEdge = edge;
                                bestLand = landPos;
                            }
                            break;
                        }
                    }
                }
            }
        }

        if (!bestEdge || !bestLand) return false;

        try {
            if (bot.entity.position.distanceTo(bestEdge.offset(0.5, 0, 0.5)) > 1.2) {
                bot.pathfinder.setMovements(this.buildMovements(bot, 'parkour_sprint'));
                await bot.pathfinder.goto(new pf.goals.GoalBlock(bestEdge.x, bestEdge.y, bestEdge.z));
            }
            await bot.lookAt(bestLand.offset(0.5, 0.8, 0.5), true);
            bot.setControlState('forward', true);
            const t0 = Date.now();
            while (Date.now() - t0 < 2400 && !bot.interrupt_code) {
                await sleep(50);
                if (bot.entity.position.y <= bestEdge.y - 1.5 && (bot.entity.onGround || bot.entity.isInWater)) {
                    break;
                }
            }
            bot.clearControlStates();
            await sleep(120);
            return bot.entity.position.y < bestEdge.y - 1.0;
        } catch {
            bot.clearControlStates();
            return false;
        }
    }

    /**
     * V4.5 Escape Survival Anti-Encarceramento:
     * Quando `canDig=false` deixa o agente preso dentro de uma obra inacabada sem porta
     * (ex.: Orion e Iris presos por 2h na Biblioteca 41..43,64..65,198..199), abre 1 passagem 1x2
     * quebrando apenas blocos comuns (terra/pedra/tábuas/cerca — JAMAIS baú, cama, fornalha,
     * vidro, estante, tora estrutural ou Casa Grande histórica) e sai para campo aberto!
     */
    async tryEscapeSelfEnclosure(bot, target = null) {
        if (!bot?.entity?.position || !bot.dig) return false;
        const fp = bot.entity.position.floored();
        // Nunca cava paredes da Casa Grande histórica (-15..6, z=215..232)
        if (fp.x >= -15 && fp.x <= 6 && fp.z >= 215 && fp.z <= 232 && fp.y >= 63 && fp.y <= 73) {
            return false;
        }
        const BREAKABLE_WALLS = new Set([
            'dirt', 'grass_block', 'coarse_dirt', 'cobblestone', 'stone',
            'granite', 'diorite', 'andesite', 'sand', 'gravel',
            'acacia_planks', 'oak_planks', 'birch_planks', 'spruce_planks', 'jungle_planks',
            'oak_fence', 'acacia_fence', 'spruce_fence', 'birch_fence', 'cobblestone_wall',
        ]);
        const isSafeBreakable = (blk) => {
            if (!blk || blk.boundingBox === 'empty') return false;
            const n = String(blk.name || '');
            if (BREAKABLE_WALLS.has(n) || n.endsWith('_leaves')) return true;
            return false;
        };

        const dirs = [
            { dx: 1, dz: 0 },
            { dx: -1, dz: 0 },
            { dx: 0, dz: 1 },
            { dx: 0, dz: -1 },
        ];
        if (target) {
            dirs.sort((a, b) => {
                const da = Math.hypot((fp.x + a.dx * 2) - target.x, (fp.z + a.dz * 2) - target.z);
                const db = Math.hypot((fp.x + b.dx * 2) - target.x, (fp.z + b.dz * 2) - target.z);
                return da - db;
            });
        }

        for (const { dx, dz } of dirs) {
            const b0 = bot.blockAt(fp.offset(dx, 0, dz));
            const b1 = bot.blockAt(fp.offset(dx, 1, dz));
            // Precisa haver pelo menos 1 bloco bloqueando e todos os blocos bloqueando nessa direção serem seguros
            const blockers = [b1, b0].filter((b) => b && b.boundingBox !== 'empty');
            if (blockers.length === 0) continue;
            if (!blockers.every(isSafeBreakable)) continue;
            // Prefere direção que dá para espaço aberto 2 blocos adiante (nunca cava para dentro de morro sólido)
            const beyond0 = bot.blockAt(fp.offset(dx * 2, 0, dz * 2));
            const beyond1 = bot.blockAt(fp.offset(dx * 2, 1, dz * 2));
            const beyondOpen = (!beyond1 || beyond1.boundingBox === 'empty') && (!beyond0 || beyond0.boundingBox === 'empty' || isSafeBreakable(beyond0));
            if (!beyondOpen) continue;

            try {
                for (const blk of blockers) {
                    if (bot.interrupt_code || bot._isStaleAction?.()) return false;
                    await bot.dig(blk);
                }
                await bot.lookAt(fp.offset(dx * 2 + 0.5, 1.0, dz * 2 + 0.5), true);
                bot.setControlState('forward', true);
                bot.setControlState('jump', true);
                await new Promise((r) => setTimeout(r, 950));
                bot.clearControlStates();
                console.log(`[AdaptiveNav] Self-enclosure escape abriu passagem 1x2 em (${fp.x + dx},${fp.y},${fp.z + dz})!`);
                return bot.entity.position.distanceTo(fp) >= 1.2;
            } catch (err) {
                try { bot.clearControlStates(); } catch {}
                console.warn(`[AdaptiveNav] Falha no self-enclosure escape: ${err?.message || err}`);
            }
        }
        return false;
    }

    async navigateWaypoints(bot, x, y, z, minDistance = 2, maxTotalMs = 42000) {
        this._activeNavId = (this._activeNavId || 0) + 1;
        const myNavId = this._activeNavId;
        const target = new Vec3(x, y, z);
        const navStart = Date.now();
        let hops = 0;
        let stalledHops = 0;
        let escapedEnclosure = false;
        const maxHops = Math.max(6, Math.ceil(bot.entity.position.distanceTo(target) / 12) + 4);

        while (hops < maxHops && (Date.now() - navStart) < maxTotalMs && !bot.interrupt_code && !bot._isStaleAction?.() && this._activeNavId === myNavId) {
            const pos = bot.entity.position;
            const dist = pos.distanceTo(target);
            if (dist <= minDistance + 1) return true;

            const dx = target.x - pos.x;
            const dz = target.z - pos.z;
            const dist2D = Math.hypot(dx, dz);

            if (dist2D <= 22) {
                try {
                    await this.executeGoalSmart(bot, new pf.goals.GoalNear(x, y, z, minDistance), target);
                    if (this._activeNavId !== myNavId) return false;
                    if (bot.entity.position.distanceTo(target) <= minDistance + 1.5) return true;
                } catch (err) {
                    const msg = String(err?.message || err);
                    if (this._activeNavId !== myNavId || msg.includes('StaleActionEpoch') || msg.includes('goal was changed') || msg.includes('Path was stopped')) {
                        return false;
                    }
                    // V22.6: Se já está ao alcance de interação (<=2.6m XZ e <=2.5m Y), considera alcançado em vez de falhar com HopTimeout em 1m!
                    const curP = bot.entity?.position;
                    if (curP && Math.hypot(curP.x - x, curP.z - z) <= Math.max(2.6, minDistance + 1.2) && Math.abs(curP.y - y) <= 2.5) {
                        return true;
                    }
                    console.warn(`[AdaptiveNav] Falha no trecho final (${Math.round(dist2D)}m): ${msg}`);
                }
                if (this._activeNavId !== myNavId || bot._isStaleAction?.()) return false;
                if (bot.entity.position.distanceTo(target) <= minDistance + 1.5) return true;
                // Se estiver preso num telhado/copa elevada (queda de 4-6 blocos), desce pela borda mais segura!
                if (bot.entity.position.y - target.y >= 3.2) {
                    const stepped = await this.stepDownFromElevatedLedge(bot, target);
                    if (stepped) {
                        hops++;
                        continue;
                    }
                }
                // Se travou na aproximação direta curta, faz 1 contorno lateral de 10 blocos antes de desistir
                const sideAng = Math.atan2(dz, dx) + (hops % 2 === 0 ? Math.PI / 3 : -Math.PI / 3);
                const sx = pos.x + Math.cos(sideAng) * 10;
                const sz = pos.z + Math.sin(sideAng) * 10;
                const sy = this._findWalkableSurfaceY(bot, sx, sz, pos.y);
                hops++;
                if (sy !== null) {
                    try {
                        await this.executeGoalSmart(bot, new pf.goals.GoalNear(sx, sy, sz, 2), new Vec3(sx, sy, sz));
                        await this.executeGoalSmart(bot, new pf.goals.GoalNear(x, y, z, minDistance), target);
                    } catch {}
                }
                return bot.entity.position.distanceTo(target) <= minDistance + 1.5;
            }

            // Escolhe waypoint a ~18 blocos (e fallback de 10 blocos incluindo contorno 145°/180° se bloqueado por casa/cerca!)
            const baseAngle = Math.atan2(dz, dx);
            const anglesDeg = [0, 25, -25, 55, -55, 85, -85, 115, -115, 145, -145];
            let bestWp = null;
            let bestScore = Infinity;

            for (const stepLen of [Math.min(18, dist2D), Math.min(10, dist2D)]) {
                for (const deg of anglesDeg) {
                    const ang = baseAngle + (deg * Math.PI) / 180;
                    const wx = pos.x + Math.cos(ang) * stepLen;
                    const wz = pos.z + Math.sin(ang) * stepLen;
                    // Desvia da Fonte/Bancos da Praça Central (38..46, z=212..220) se não for o destino final
                    if (wx >= 38 && wx <= 46 && wz >= 212 && wz <= 220 && !(x >= 36 && x <= 48 && z >= 210 && z <= 222)) {
                        continue;
                    }
                    const wy = this._findWalkableSurfaceY(bot, wx, wz, pos.y);
                    if (wy === null) continue;
                    // Verifica também o ponto médio do segmento contra fendas estreitas no meio do passo!
                    const mx = (pos.x + wx) / 2;
                    const mz = (pos.z + wz) / 2;
                    const my = this._findWalkableSurfaceY(bot, mx, mz, pos.y);
                    if (my === null) continue;
                    const wp = new Vec3(wx, wy, wz);
                    const mid = new Vec3(mx, my, mz);
                    const hazardCost = this.getStepPenalty(wp) + 0.7 * this.getStepPenalty(mid);
                    const score = wp.distanceTo(target) + 1.5 * hazardCost + Math.abs(deg) * 0.08;
                    if (score < bestScore) {
                        bestScore = score;
                        bestWp = wp;
                    }
                }
                if (bestWp) break;
            }

            if (!bestWp) break;
            hops++;
            const beforeHop = bot.entity.position.clone();
            try {
                await this.executeGoalSmart(bot, new pf.goals.GoalNear(bestWp.x, bestWp.y, bestWp.z, 2), bestWp);
                if (this._activeNavId !== myNavId) return false;
            } catch (err) {
                const msg = String(err?.message || err);
                if (this._activeNavId !== myNavId || msg.includes('StaleActionEpoch') || msg.includes('goal was changed') || msg.includes('Path was stopped')) {
                    return false;
                }
                console.warn(`[AdaptiveNav] Hop falhou em (${Math.round(bestWp.x)},${Math.round(bestWp.y)},${Math.round(bestWp.z)}): ${msg}`);
                this.recordHazard(bestWp, 'hop_fail', 18);
            }
            if (this._activeNavId !== myNavId || bot._isStaleAction?.()) return false;
            if (bot.entity.position.distanceTo(beforeHop) < 1.2) {
                this.recordHazard(bestWp, 'hop_stalled', 20);
                stalledHops++;
                if (stalledHops >= 2 && !escapedEnclosure) {
                    escapedEnclosure = true;
                    const freed = await this.tryEscapeSelfEnclosure(bot, target);
                    if (freed) {
                        stalledHops = 0;
                        continue;
                    }
                }
            } else {
                stalledHops = 0;
            }
        }
        return bot.entity.position.distanceTo(target) <= minDistance + 1.5;
    }

    /**
     * Exploração inteligente sem ping-pong: escolhe a direção menos visitada e com menor hazard.
     */
    async smartMoveAway(bot, distance) {
        const pos = bot.entity.position.clone();
        const wm = this._worldMem();
        const radius = Math.max(6, Math.min(64, distance));
        const candidates = [];

        for (let idx = 0; idx < 8; idx++) {
            const ang = (idx * Math.PI) / 4;
            const tx = pos.x + Math.cos(ang) * radius;
            const tz = pos.z + Math.sin(ang) * radius;
            const ty = this._findWalkableSurfaceY(bot, tx, tz, pos.y);
            const cand = new Vec3(tx, ty, tz);
            const visits = wm.visited_sectors[sectorKey(cand)] || 0;
            const hazard = this.getStepPenalty(cand);
            const blk = bot.blockAt(cand.offset(0, -1, 0));
            const waterPen = blk?.name === 'water' ? 25 : 0;
            const score = visits * 8 + hazard * 2 + waterPen;
            candidates.push({ cand, score, ang });
        }
        candidates.sort((a, b) => a.score - b.score);

        // V4.4: Tenta até 3 direções distintas (e passo curto de 6 blocos se o alvo distante estiver cercado)
        for (const item of candidates.slice(0, 3)) {
            await this.navigateWaypoints(bot, item.cand.x, item.cand.y, item.cand.z, 2);
            if (bot.entity.position.distanceTo(pos) >= 2.0) return true;
            if (radius > 10) {
                const sx = pos.x + Math.cos(item.ang) * 6;
                const sz = pos.z + Math.sin(item.ang) * 6;
                const sy = this._findWalkableSurfaceY(bot, sx, sz, pos.y);
                await this.navigateWaypoints(bot, sx, sy, sz, 1.5);
                if (bot.entity.position.distanceTo(pos) >= 2.0) return true;
            }
        }

        // Escape físico de última instância (pulo + avanço em direção a bloco vizinho livre)
        try {
            const fp = pos.floored();
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (const [dx, dz] of dirs) {
                const headBlk = bot.blockAt(fp.offset(dx, 1, dz));
                const footBlk = bot.blockAt(fp.offset(dx, 0, dz));
                if (headBlk && headBlk.boundingBox === 'empty' && (!footBlk || footBlk.boundingBox === 'empty' || footBlk.name?.includes('slab') || footBlk.name?.includes('stairs'))) {
                    await bot.lookAt(fp.offset(dx + 0.5, 1.2, dz + 0.5), true);
                    bot.setControlState('forward', true);
                    bot.setControlState('jump', true);
                    await new Promise(r => setTimeout(r, 900));
                    bot.clearControlStates();
                    if (bot.entity.position.distanceTo(pos) >= 1.5) return true;
                }
            }
        } catch {
            try { bot.clearControlStates(); } catch {}
        }
        if (bot.entity.position.distanceTo(pos) < 1.5) {
            await this.tryEscapeSelfEnclosure(bot, null);
        }
        return bot.entity.position.distanceTo(pos) >= 1.5;
    }

    async smartGoToSurface(bot) {
        const pos = bot.entity.position.floored();
        // Procura o verdadeiro piso da superfície (ignorando folhas de árvores e água)
        let surfaceY = null;
        for (let y = 319; y > pos.y; y--) {
            const blk = bot.blockAt(new Vec3(pos.x, y, pos.z));
            if (!blk || SURFACE_IGNORE.has(blk.name) || blk.name.includes('leaves')) continue;
            const above1 = bot.blockAt(new Vec3(pos.x, y + 1, pos.z));
            const above2 = bot.blockAt(new Vec3(pos.x, y + 2, pos.z));
            if (above1 && SURFACE_IGNORE.has(above1.name) && above2 && SURFACE_IGNORE.has(above2.name)) {
                surfaceY = y + 1;
                break;
            }
        }
        if (surfaceY === null || surfaceY <= pos.y + 1) return true;

        // V25.3: Se está sem picareta no subsolo mas JÁ carrega crafting_table portátil + gravetos + pedra na mochila,
        // forja stone_pickaxe em 1s no próprio nicho antes de cavar (acelera a subida em 12x: 0.6s vs 7.5s por pedra)!
        try {
            const itemsNow = bot.inventory?.items?.() || [];
            const hasPick = itemsNow.some(i => i.name?.endsWith('_pickaxe'));
            const hasPortableTbl = itemsNow.some(i => i.name === 'crafting_table');
            if (!hasPick && hasPortableTbl && typeof bot._autoEnsureToolClass === 'function' && !bot._inAutoEnsureTool) {
                await bot._autoEnsureToolClass('pickaxe');
            }
        } catch {}

        // V25.1: Impede que bot.dig tente caminhar até crafting_table subterrânea inacessível durante fuga de caverna!
        const prevNoAutoCraft = bot._inAutoEnsureTool;
        bot._inAutoEnsureTool = true;
        const escapeT0 = Date.now();
        try {
            // 1. Tentativa rápida (5.5s) de rota A* direta se houver abertura/escada próxima
            let directTo = false;
            let reached = false;
            try {
                reached = await Promise.race([
                    this.navigateWaypoints(bot, pos.x, surfaceY, pos.z, 1),
                    new Promise((r) => setTimeout(() => { directTo = true; r(false); }, 5500)),
                ]);
            } catch {}
            if (directTo) {
                try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
            }
            if (reached || bot.entity.position.y >= surfaceY - 1) return true;

            // 2. V25.2 Subida Vertical 1x1 Centralizada (3x mais rápida que escada diagonal quando sem picareta!):
            // Se estiver sob a Casa Grande, sobe verticalmente até Y=58 (5m abaixo do piso da Casa Grande) e depois sai na horizontal;
            // fora da Casa Grande, sobe direto até surfaceY!
            const inCasaXZNow = pos.x >= -23 && pos.x <= 24 && pos.z >= 189 && pos.z <= 239;
            const maxVerticalTargetY = inCasaXZNow ? Math.min(58, surfaceY) : surfaceY;
            const verticalSpan = maxVerticalTargetY - Math.floor(bot.entity.position.y);
            let climbed = 0;
            if (verticalSpan >= 1) {
                climbed = await pillarUp(bot, Math.min(20, verticalSpan));
            }
            if (bot.entity.position.y >= surfaceY - 1) return true;
            if (climbed >= 3 && Date.now() - escapeT0 > 28000) return true;

            // 3. V25.1 Fuga Subterrânea Robusta (100% Survival):
            // Só tenta a saída da Mina Oeste (-32,64,206) se estiver realmente perto dela (<=22m);
            // caso contrário, escava escadaria contínua (até 14 degraus / 36s) sem auto-craft, rotacionando direção em retries
            // e saindo da projeção da Casa Grande antes de romper Y>=59!
            if (bot.entity.position.y < surfaceY - 1 && !bot.interrupt_code && !bot._isStaleAction?.()) {
                const distMine = Math.hypot(bot.entity.position.x - (-32), bot.entity.position.z - 206);
                const attemptNum = (bot._surfaceEscapeAttempt = (bot._surfaceEscapeAttempt || 0) + 1);
                if (distMine <= 22 && attemptNum % 2 === 1) {
                    let mineTo = false;
                    let mineExitOk = false;
                    try {
                        mineExitOk = await Promise.race([
                            this.navigateWaypoints(bot, -32, 64, 206, 3),
                            new Promise((r) => setTimeout(() => { mineTo = true; r(false); }, 5500)),
                        ]);
                    } catch {}
                    if (mineTo) {
                        try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                    }
                    if (mineExitOk || bot.entity.position.y >= 62) return true;
                }

                const curP = bot.entity.position.floored();
                const inCasaGrandeXZ = (x, z) => x >= -23 && x <= 24 && z >= 189 && z <= 239;
                let baseDirs;
                if (inCasaGrandeXZ(curP.x, curP.z)) {
                    // Prioriza a borda mais próxima para sair de baixo da Casa Grande antes de chegar ao piso Y=63
                    const exits = [
                        { d: [-1, 0], dist: curP.x - (-24) },
                        { d: [0, 1], dist: 240 - curP.z },
                        { d: [1, 0], dist: 25 - curP.x },
                        { d: [0, -1], dist: curP.z - 188 },
                    ].sort((a, b) => a.dist - b.dist);
                    baseDirs = exits.map(e => e.d);
                } else {
                    baseDirs = curP.x < 0
                        ? [[-1, 0], [0, -1], [0, 1], [1, 0]]
                        : [[1, 0], [0, 1], [0, -1], [-1, 0]];
                }
                const rot = (attemptNum - 1) % baseDirs.length;
                const candidateDirs = [...baseDirs.slice(rot), ...baseDirs.slice(0, rot)];

                const findFillerItem = () => bot.inventory?.items?.().find(it => (
                    ['cobblestone', 'cobbled_deepslate', 'dirt', 'coarse_dirt', 'rooted_dirt', 'stone',
                     'andesite', 'diorite', 'granite', 'tuff', 'gravel', 'sand', 'sandstone', 'netherrack'].includes(it.name) ||
                    it.name?.endsWith('_planks')
                ));

                const hasFiller = Boolean(findFillerItem());
                let chosenDir = null;
                for (const [cx, cz] of candidateDirs) {
                    let liquid = false;
                    for (let s = 1; s <= 2; s++) {
                        for (const dy of [-1, 0, 1, 2]) {
                            const nb = bot.blockAt(curP.offset(cx * s, s + dy, cz * s));
                            if (nb && (nb.name === 'lava' || nb.name === 'water')) liquid = true;
                        }
                    }
                    if (liquid) continue;
                    if (!hasFiller) {
                        const stepBlk = bot.blockAt(curP.offset(cx, 0, cz));
                        const flatFloor = bot.blockAt(curP.offset(cx, -1, cz));
                        if (stepBlk?.boundingBox !== 'block' && flatFloor?.boundingBox !== 'block') continue;
                    }
                    chosenDir = [cx, cz];
                    break;
                }
                if (!chosenDir) chosenDir = candidateDirs[0];
                const [dirX, dirZ] = chosenDir;

                const startY = bot.entity.position.y;
                let stepsMoved = 0;
                for (let step = 0; step < 14; step++) {
                    if (bot.interrupt_code || bot._isStaleAction?.() || Date.now() - escapeT0 > 38000) break;
                    const pNow = bot.entity.position.floored();
                    if (pNow.y >= surfaceY - 1) return true;

                    // Se chegou a Y>=58 ainda sob a Casa Grande, avança na horizontal (dy=0) até sair da cerca antes de subir Y=59..64!
                    const underCasaFloor = pNow.y >= 58 && inCasaGrandeXZ(pNow.x, pNow.z);
                    let stepDy = underCasaFloor ? 0 : 1;
                    let nextBase = pNow.offset(dirX, stepDy, dirZ);

                    let hazardLiquid = false;
                    for (const dy of [-1, 0, 1, 2]) {
                        const nb = bot.blockAt(nextBase.offset(0, dy, 0));
                        if (nb && (nb.name === 'lava' || nb.name === 'water')) hazardLiquid = true;
                    }
                    if (hazardLiquid) break;

                    try {
                        // Se queremos subir (stepDy=1), mas o bloco de degrau à frente é ar e não temos filler,
                        // verifica se há piso plano (caverna aberta) para caminhar 1 bloco até encontrar a parede sólida!
                        if (stepDy === 1) {
                            const frontStepBlk = bot.blockAt(pNow.offset(dirX, 0, dirZ));
                            const frontFlatFloor = bot.blockAt(pNow.offset(dirX, -1, dirZ));
                            if (frontStepBlk && frontStepBlk.boundingBox !== 'block' && !findFillerItem() && frontFlatFloor?.boundingBox === 'block') {
                                stepDy = 0;
                                nextBase = pNow.offset(dirX, 0, dirZ);
                            }
                        }

                        const blocksToClear = stepDy === 1
                            ? [pNow.offset(0, 2, 0), nextBase, nextBase.offset(0, 1, 0)]
                            : [nextBase, nextBase.offset(0, 1, 0)];
                        for (const targetPos of blocksToClear) {
                            if (Date.now() - escapeT0 > 38000) break;
                            const b = bot.blockAt(targetPos);
                            if (b && b.boundingBox === 'block' && b.diggable && b.name !== 'bedrock') {
                                try { await bot.tool?.equipForBlock?.(b); } catch {}
                                await bot.dig(b, true);
                            }
                        }

                        // Garante piso sólido sob nextBase
                        const floorB = bot.blockAt(nextBase.offset(0, -1, 0));
                        if (floorB && floorB.boundingBox !== 'block') {
                            const filler = findFillerItem();
                            if (filler) {
                                try {
                                    await bot.equip(filler, 'hand');
                                    const ref = stepDy === 1 ? bot.blockAt(pNow.offset(0, -1, 0)) : bot.blockAt(pNow.offset(0, -1, 0));
                                    if (ref && ref.boundingBox === 'block') {
                                        await bot.lookAt(ref.position.offset(0.5 + dirX * 0.4, 0.5, 0.5 + dirZ * 0.4), true);
                                        await bot.placeBlock(ref, new Vec3(dirX, stepDy === 1 ? 0 : 0, dirZ));
                                    }
                                } catch {}
                            }
                        }

                        // Avança fisicamente para nextBase
                        try {
                            await bot.lookAt(new Vec3(nextBase.x + 0.5, nextBase.y + 0.5, nextBase.z + 0.5), true);
                            bot.setControlState('forward', true);
                            if (stepDy === 1) bot.setControlState('jump', true);
                            await new Promise((r) => setTimeout(r, stepDy === 1 ? 650 : 420));
                            bot.setControlState('jump', false);
                            bot.setControlState('forward', false);
                        } catch {
                            try { bot.clearControlStates?.(); } catch {}
                        }

                        if (
                            bot.entity.position.y > pNow.y + 0.4 ||
                            Math.hypot(bot.entity.position.x - (nextBase.x + 0.5), bot.entity.position.z - (nextBase.z + 0.5)) <= 0.95
                        ) {
                            stepsMoved++;
                        } else {
                            break;
                        }
                    } catch {
                        break;
                    }
                }
                if (bot.entity.position.y >= startY + 2) {
                    // Se a direção atual está funcionando e ganhando altura, mantém a mesma direção na próxima chamada!
                    bot._surfaceEscapeAttempt = Math.max(0, attemptNum - 1);
                }
                return stepsMoved > 0 || bot.entity.position.y >= surfaceY - 1;
            }
            return false;
        } finally {
            bot._inAutoEnsureTool = prevNoAutoCraft;
        }
    }

    // ------------------------------------------------- Bandit UCB1 Anti-Stuck
    _detectStuckContext(bot) {
        const pos = bot.entity.position.floored();
        const feet = bot.blockAt(pos);
        const head = bot.blockAt(pos.offset(0, 1, 0));
        if (feet?.name === 'water' || head?.name === 'water' || feet?.name === 'lava') {
            return 'in_liquid';
        }
        let walls = 0;
        let foliageOrDoor = false;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const b0 = bot.blockAt(pos.offset(dx, 0, dz));
            const b1 = bot.blockAt(pos.offset(dx, 1, dz));
            for (const b of [b0, b1]) {
                if (!b) continue;
                if (b.name.includes('leaves') || b.name.includes('vine') || b.name.includes('door') || b.name.includes('gate')) {
                    foliageOrDoor = true;
                }
            }
            if (b0 && b0.boundingBox === 'block' && b1 && b1.boundingBox === 'block') {
                walls++;
            }
        }
        if (walls >= 3) return 'in_hole';
        if (foliageOrDoor) return 'foliage_door';
        return 'open';
    }

    _selectManeuverUCB(ctx, triedSet) {
        const bandit = this.data.unstuck_bandit;
        const totalCtx = bandit.total_pulls[ctx] || 0;
        const priors = CONTEXT_PRIORS[ctx] || CONTEXT_PRIORS.open;
        let available = MANEUVERS.filter(m => !triedSet.has(m));
        if (available.length === 0) {
            triedSet.clear();
            available = MANEUVERS.slice();
        }
        let best = available[0];
        let bestVal = -Infinity;
        for (const m of available) {
            const key = `${ctx}:${m}`;
            const arm = bandit.arms[key] || { pulls: 0, wins: 0, gain_m: 0 };
            const priorTerm = (priors[m] || 1.0) / (arm.pulls + 1);
            const empRate = arm.pulls > 0 ? arm.wins / arm.pulls : 0;
            const ucb = 0.55 * Math.sqrt(Math.log(totalCtx + 2) / (arm.pulls + 1));
            const score = priorTerm + empRate + ucb;
            if (score > bestVal) {
                bestVal = score;
                best = m;
            }
        }
        return best;
    }

    async _runManeuver(bot, maneuver) {
        bot.pathfinder.stop();
        bot.stopDigging();
        bot.clearControlStates();

        if (maneuver === 'swim_shore_escape') {
            await swimShoreEscape(bot, 3200);
            return;
        }

        if (maneuver === 'pillar_or_stair_out') {
            const posNow = bot.entity.position.floored();
            const inUrbanSurface = (
                process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
                posNow.y >= 56 &&
                posNow.x >= -74 && posNow.x <= 78 && posNow.z >= 184 && posNow.z <= 254
            );
            const stuckCtxNow = this._detectStuckContext(bot);
            // V3.0: Na superfície urbana aberta (fora de buraco fechado com 3+ paredes), NUNCA empilha pilares 1x1 nem cava buracos no gramado!
            if (inUrbanSurface && stuckCtxNow !== 'in_hole') {
                bot.setControlState('back', true);
                await sleep(300);
                bot.setControlState('back', false);
                await bot.look(bot.entity.yaw + Math.PI / 2, 0, true);
                bot.setControlState('forward', true);
                bot.setControlState('jump', true);
                await sleep(650);
                bot.clearControlStates();
                return;
            }
            const climbed = await pillarUp(bot, 3);
            if (climbed > 0) {
                // Avança para a borda sólida adjacente no topo
                const pos = bot.entity.position.floored();
                for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const f = bot.blockAt(pos.offset(dx, -1, dz));
                    const b = bot.blockAt(pos.offset(dx, 0, dz));
                    if (f && f.boundingBox === 'block' && b && b.boundingBox === 'empty') {
                        await bot.lookAt(pos.offset(dx, 0, dz).offset(0.5, 1, 0.5), true);
                        bot.setControlState('forward', true);
                        await sleep(450);
                        bot.clearControlStates();
                        break;
                    }
                }
                return;
            }
            // Se não tiver blocos para empilhar e NÃO estiver na superfície urbana, cava degrau frontal para subir!
            if (inUrbanSurface) {
                bot.setControlState('jump', true);
                bot.setControlState('forward', true);
                await sleep(650);
                bot.clearControlStates();
                return;
            }
            const pos = bot.entity.position.floored();
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const low = bot.blockAt(pos.offset(dx, 1, dz));
                const high = bot.blockAt(pos.offset(dx, 2, dz));
                for (const blk of [low, high]) {
                    if (blk && blk.diggable && blk.name !== 'bedrock' && !this.isProtectedHomeBlock(blk.position)) {
                        await bot.tool.equipForBlock(blk);
                        if (blk.canHarvest(bot.heldItem ? bot.heldItem.type : null)) {
                            try { await bot.dig(blk); } catch {}
                        }
                    }
                }
                await bot.lookAt(pos.offset(dx, 1, dz).offset(0.5, 0.5, 0.5), true);
                bot.setControlState('jump', true);
                bot.setControlState('forward', true);
                await sleep(650);
                bot.clearControlStates();
                break;
            }
            return;
        }

        if (maneuver === 'clear_head_and_step') {
            const pos = bot.entity.position.floored();
            for (const [dx, dy, dz] of [[0, 1, 0], [0, 2, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1]]) {
                const blk = bot.blockAt(pos.offset(dx, dy, dz));
                if (!blk) continue;
                if (blk.name.includes('door') || blk.name.includes('fence_gate') || blk.name.includes('trapdoor')) {
                    try { await bot.activateBlock(blk); } catch {}
                } else if (!this.isProtectedHomeBlock(blk.position) && (blk.name.includes('leaves') || blk.name.includes('vine'))) {
                    await bot.tool.equipForBlock(blk);
                    try { await bot.dig(blk); } catch {}
                }
            }
            bot.setControlState('forward', true);
            bot.setControlState('jump', true);
            await sleep(600);
            bot.clearControlStates();
            return;
        }

        if (maneuver === 'lateral_waypoint') {
            await this.smartMoveAway(bot, 8);
            return;
        }

        // Default: `strafe_back_jump` — recua, gira para o quadrante mais aberto e salta
        bot.setControlState('back', true);
        await sleep(350);
        bot.setControlState('back', false);

        const pos = bot.entity.position.floored();
        let bestYaw = bot.entity.yaw + Math.PI / 2;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const b0 = bot.blockAt(pos.offset(dx * 2, 0, dz * 2));
            const b1 = bot.blockAt(pos.offset(dx * 2, 1, dz * 2));
            if (b0 && b0.boundingBox === 'empty' && b1 && b1.boundingBox === 'empty') {
                bestYaw = Math.atan2(-dx, -dz);
                break;
            }
        }
        await bot.look(bestYaw, 0, true);
        bot.setControlState('forward', true);
        bot.setControlState('sprint', true);
        bot.setControlState('jump', true);
        await sleep(750);
        bot.clearControlStates();
    }

    async checkAndRecoverStuck(agent, executeModeFn, sayFn) {
        const bot = agent.bot;
        const st = this._stuckState;
        const now = Date.now();
        const dt = Math.min(2.0, (now - st.lastTs) / 1000);
        st.lastTs = now;

        const stationaryActions = new Set([
            'action:givePlayer', 'action:buildSimpleHouse', 'action:buildSecondFloor',
            'action:buildRooftopGazebo', 'action:buildSwimmingPool', 'action:buildYardFence',
            'action:beautifyHouse', 'action:placeBlockAt', 'action:placeHere',
            'action:craftRecipe', 'action:smeltItem', 'action:clearFurnace', 'action:putInChest',
            'action:takeFromChest', 'action:viewChest', 'action:stay', 'action:discard',
            'action:mineStaircase', 'action:digDown', 'action:organizeGuildDoubleChests',
            'action:equipBestFromGuildChests', 'action:forgeTeamGear', 'action:buildCommunityFarm',
            'action:buildGuildPlaza', 'action:buildWatchtower', 'action:craftGuildComfortAndBeds',
            'action:cleanFloatingCanopiesAndTerrain', 'action:mineResourcesExpedition',
            'action:buildVillageHouse', 'action:buildPavedRoad', 'action:buildCivicSpace',
            'action:cleanRoofAndHoles', 'action:healTerrainAndCanopies', 'action:healSitioPerimeter',
            'action:buildOrganizedMine', 'action:buildRavineSpiralStaircase', 'action:prepareBuildMaterials',
            'action:clearVillageDebris', 'action:tendTreeFarm', 'action:gatherWoolAndSand', 'action:buildFootbridge', 'action:buildLandmark',
        ]);
        const curLabel = agent.actions?.currentActionLabel || '';
        const activelyMoving = Boolean(bot.pathfinder?.isMoving?.() || bot.controlState?.forward);

        if (agent.isIdle() || st.recovering || stationaryActions.has(curLabel) || !activelyMoving) {
            st.anchor = bot.entity?.position ? bot.entity.position.clone() : null;
            st.elapsedS = 0;
            return true;
        }

        if (bot.targetDigBlock) {
            st.anchor = bot.entity.position.clone();
            st.elapsedS = 0;
            return true;
        }

        if (!st.anchor || st.anchor.distanceTo(bot.entity.position) >= 1.1) {
            st.anchor = bot.entity.position.clone();
            st.elapsedS = 0;
            st.triedInEpisode.clear();
            return true;
        }

        st.elapsedS += dt;
        if (st.elapsedS < 8.0) return true;

        st.elapsedS = 0;
        st.recovering = true;
        const stuckOrigin = bot.entity.position.clone();
        this.recordHazard(stuckOrigin, 'stuck', 32);

        const ctx = this._detectStuckContext(bot);
        const maneuver = this._selectManeuverUCB(ctx, st.triedInEpisode);
        st.triedInEpisode.add(maneuver);

        executeModeFn(async () => {
            try {
                sayFn(`Destravando (${ctx} -> ${maneuver})...`);
                await this._runManeuver(bot, maneuver);
                await sleep(300);
                const gain = bot.entity.position.distanceTo(stuckOrigin);
                const dyGain = bot.entity.position.y - stuckOrigin.y;
                const won = gain >= 2.0 || dyGain >= 1.0;

                const bandit = this.data.unstuck_bandit;
                bandit.total_pulls[ctx] = (bandit.total_pulls[ctx] || 0) + 1;
                const armKey = `${ctx}:${maneuver}`;
                const arm = bandit.arms[armKey] || { pulls: 0, wins: 0, gain_m: 0 };
                arm.pulls += 1;
                if (won) arm.wins += 1;
                arm.gain_m = Number((arm.gain_m + gain).toFixed(2));
                bandit.arms[armKey] = arm;
                this.flushSync();

                if (won) {
                    st.triedInEpisode.clear();
                }
            } finally {
                st.recovering = false;
                st.anchor = bot.entity.position.clone();
            }
        });
        return true;
    }

    formatStatsSummary() {
        const wm = this._worldMem();
        const hazardCount = Object.keys(wm.hazards).length;
        const poiList = Object.entries(wm.pois)
            .slice(-3)
            .map(([k, p]) => `${k}@(${p.x},${p.y},${p.z})`)
            .join(', ');
        return `\nNAV: hazards=${hazardCount}${poiList ? ` | POIs=${poiList}` : ''}`;
    }
}
