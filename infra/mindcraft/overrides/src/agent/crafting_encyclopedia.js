import minecraftData from 'minecraft-data';
import * as mc from '../utils/mcdata.js';

/**
 * ENCICLOPÉDIA UNIVERSAL DE CRAFTING v8.0 (Todas as 803+ receitas do Minecraft + Fundições)
 *
 * Constrói dinamicamente o catálogo completo a partir do `minecraft-data` ativo do servidor
 * (sem listas incompletas hardcoded!), oferecendo aos 5 agentes:
 *   1. Busca instantânea PT-BR / EN por nome, categoria ou ingrediente (`searchAllRecipes`);
 *   2. Planejador recursivo multi-etapas (DAG completo até 6 níveis, anti-ciclo, escolhendo a
 *      variante mais próxima do inventário + baús da Guilda — `planRecursiveCraft`);
 *   3. Descoberta instantânea de itens craftáveis agora (diretos + multi-etapas — `findCraftableNow`);
 *   4. Tabela completa de fundição (`SMELTING_RECIPES`) corrigida para os nomes reais do Minecraft.
 */

export const SMELTING_RECIPES = {
    iron_ingot: { input: 'raw_iron', altInputs: ['iron_ore', 'deepslate_iron_ore'], station: 'furnace/blast_furnace', category: 'ferramentas' },
    gold_ingot: { input: 'raw_gold', altInputs: ['gold_ore', 'deepslate_gold_ore'], station: 'furnace/blast_furnace', category: 'ferramentas' },
    copper_ingot: { input: 'raw_copper', altInputs: ['copper_ore', 'deepslate_copper_ore'], station: 'furnace/blast_furnace', category: 'construcao' },
    glass: { input: 'sand', altInputs: ['red_sand'], station: 'furnace', category: 'construcao' },
    stone: { input: 'cobblestone', altInputs: [], station: 'furnace', category: 'pedra' },
    smooth_stone: { input: 'stone', altInputs: [], station: 'furnace', category: 'pedra' },
    smooth_sandstone: { input: 'sandstone', altInputs: [], station: 'furnace', category: 'pedra' },
    smooth_red_sandstone: { input: 'red_sandstone', altInputs: [], station: 'furnace', category: 'pedra' },
    smooth_quartz: { input: 'quartz_block', altInputs: [], station: 'furnace', category: 'pedra' },
    cracked_stone_bricks: { input: 'stone_bricks', altInputs: [], station: 'furnace', category: 'pedra' },
    cracked_deepslate_bricks: { input: 'deepslate_bricks', altInputs: [], station: 'furnace', category: 'pedra' },
    deepslate: { input: 'cobbled_deepslate', altInputs: [], station: 'furnace', category: 'pedra' },
    brick: { input: 'clay_ball', altInputs: [], station: 'furnace', category: 'construcao' },
    terracotta: { input: 'clay', altInputs: [], station: 'furnace', category: 'construcao' },
    nether_brick: { input: 'netherrack', altInputs: [], station: 'furnace', category: 'construcao' },
    charcoal: { input: 'oak_log', altInputs: ['birch_log', 'spruce_log', 'acacia_log', 'jungle_log', 'dark_oak_log', 'cherry_log', 'mangrove_log'], station: 'furnace', category: 'iluminacao' },
    green_dye: { input: 'cactus', altInputs: [], station: 'furnace', category: 'corantes' },
    lime_dye: { input: 'sea_pickle', altInputs: [], station: 'furnace', category: 'corantes' },
    cooked_beef: { input: 'beef', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    cooked_porkchop: { input: 'porkchop', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    cooked_mutton: { input: 'mutton', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    cooked_chicken: { input: 'chicken', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    cooked_rabbit: { input: 'rabbit', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    cooked_cod: { input: 'cod', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    cooked_salmon: { input: 'salmon', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    baked_potato: { input: 'potato', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    dried_kelp: { input: 'kelp', altInputs: [], station: 'furnace/smoker', category: 'alimentos' },
    sponge: { input: 'wet_sponge', altInputs: [], station: 'furnace', category: 'utilitarios' },
    iron_nugget: { input: 'iron_sword', altInputs: [], station: 'furnace/blast_furnace', category: 'ferramentas' },
    gold_nugget: { input: 'golden_sword', altInputs: [], station: 'furnace/blast_furnace', category: 'ferramentas' },
};

// Evita loops infinitos de receitas reversíveis (ex.: iron_block <-> iron_ingot, hay_block <-> wheat)
const REVERSIBLE_BASE_ITEMS = new Set([
    'coal', 'charcoal', 'wheat', 'bone_meal', 'diamond', 'emerald', 'lapis_lazuli',
    'redstone', 'quartz', 'amethyst_shard', 'slime_ball', 'dried_kelp', 'honey_bottle',
    'raw_iron', 'raw_gold', 'raw_copper', 'iron_ingot', 'gold_ingot', 'copper_ingot',
    'netherite_ingot', 'netherite_scrap', 'bamboo', 'snowball', 'clay_ball', 'brick',
    'nether_brick', 'glowstone_dust', 'resin_clump', 'resin_brick',
]);

// Tradução PT-BR -> termos EN para busca natural pelos agentes em português!
const PT_TO_EN_ALIASES = {
    lanterna: 'lantern',
    lampiao: 'lantern',
    tocha: 'torch',
    vela: 'candle',
    fogueira: 'campfire',
    estante: 'bookshelf',
    biblioteca: 'bookshelf',
    livro: 'book',
    papel: 'paper',
    atril: 'lectern',
    leitor: 'lectern',
    cama: 'bed',
    bau: 'chest',
    barril: 'barrel',
    bancada: 'crafting_table',
    fornalha: 'furnace',
    defumador: 'smoker',
    altoforno: 'blast_furnace',
    'alto-forno': 'blast_furnace',
    bigorna: 'anvil',
    rebolo: 'grindstone',
    cortador: 'stonecutter',
    ferraria: 'smithing_table',
    tear: 'loom',
    cartografia: 'cartography_table',
    flecharia: 'fletching_table',
    composteira: 'composter',
    caldeirao: 'cauldron',
    suporte: 'brewing_stand',
    encantamento: 'enchanting_table',
    vidro: 'glass',
    vidraca: 'glass_pane',
    painel: 'glass_pane',
    porta: 'door',
    alcapao: 'trapdoor',
    veneziana: 'trapdoor',
    escada: 'stairs',
    escadinha: 'ladder',
    laje: 'slab',
    cerca: 'fence',
    portao: 'fence_gate',
    mureta: 'wall',
    muro: 'wall',
    placa: 'sign',
    quadro: 'painting',
    moldura: 'item_frame',
    vaso: 'flower_pot',
    tapete: 'carpet',
    bandeira: 'banner',
    estandarte: 'banner',
    armadura: 'armor',
    capacete: 'helmet',
    peitoral: 'chestplate',
    calca: 'leggings',
    bota: 'boots',
    escudo: 'shield',
    espada: 'sword',
    arco: 'bow',
    besta: 'crossbow',
    flecha: 'arrow',
    picareta: 'pickaxe',
    machado: 'axe',
    pa: 'shovel',
    enxada: 'hoe',
    tesoura: 'shears',
    isqueiro: 'flint_and_steel',
    balde: 'bucket',
    vara: 'fishing_rod',
    bussola: 'compass',
    relogio: 'clock',
    luneta: 'spyglass',
    mapa: 'map',
    barco: 'boat',
    trilho: 'rail',
    carrinho: 'minecart',
    pistao: 'piston',
    funil: 'hopper',
    observador: 'observer',
    repetidor: 'repeater',
    comparador: 'comparator',
    alavanca: 'lever',
    botao: 'button',
    lampada: 'redstone_lamp',
    liberador: 'dropper',
    ejetor: 'dispenser',
    bloco_musical: 'note_block',
    toca_discos: 'jukebox',
    pao: 'bread',
    bolo: 'cake',
    biscoito: 'cookie',
    torta: 'pumpkin_pie',
    sopa: 'stew',
    tigela: 'bowl',
    acucar: 'sugar',
    tijolo: 'brick',
    tijolos: 'bricks',
    pedra: 'stone',
    tabua: 'planks',
    tabuas: 'planks',
    graveto: 'stick',
    carvao: 'coal',
    ferro: 'iron',
    ouro: 'gold',
    diamante: 'diamond',
    cobre: 'copper',
    la: 'wool',
    corante: 'dye',
    corrente: 'chain',
    grade: 'iron_bars',
    feno: 'hay_block',
    andaime: 'scaffolding',
    cabide: 'armor_stand',
    manequim: 'armor_stand',
};

export const RECIPE_CATEGORIES = [
    'iluminacao',
    'decoracao',
    'estacoes',
    'construcao',
    'madeira',
    'pedra',
    'ferramentas',
    'combate',
    'armazenamento',
    'alimentos',
    'redstone',
    'transporte',
    'corantes',
];

function stripAccents(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

export function classifyItemCategory(name) {
    const n = String(name || '');
    if (/(torch|lantern|campfire|candle|glowstone|sea_lantern|shroomlight|jack_o_lantern|redstone_lamp|end_rod|beacon)/.test(n)) {
        return 'iluminacao';
    }
    if (/(crafting_table|furnace|smoker|blast_furnace|anvil|grindstone|stonecutter|smithing_table|loom|cartography_table|fletching_table|composter|cauldron|brewing_stand|enchanting_table|lectern|beehive)/.test(n)) {
        return 'estacoes';
    }
    if (/(chest|barrel|shulker_box|bundle|ender_chest|hopper)/.test(n)) {
        return 'armazenamento';
    }
    if (/(bookshelf|flower_pot|painting|item_frame|armor_stand|_bed$|_carpet$|_banner$|sign$|jukebox|note_block|decorated_pot|chain$|iron_bars|bell|lantern|candle)/.test(n)) {
        return 'decoracao';
    }
    if (/(sword|bow|crossbow|arrow|shield|helmet|chestplate|leggings|boots|mace|tnt|fire_charge)/.test(n)) {
        return 'combate';
    }
    if (/(pickaxe|axe|shovel|hoe|shears|flint_and_steel|bucket|fishing_rod|compass|clock|spyglass|brush|lead|map|spyglass|bone_meal|hay_block)/.test(n)) {
        return 'ferramentas';
    }
    if (/(bread|cake|cookie|pie|stew|soup|sugar|golden_apple|golden_carrot|cooked_|baked_|dried_kelp|honey|bowl|bottle)/.test(n)) {
        return 'alimentos';
    }
    if (/(redstone|piston|observer|repeater|comparator|lever|button|pressure_plate|tripwire|dropper|dispenser|crafter|daylight|target|note_block|sculk|tnt|hopper|calibrated)/.test(n)) {
        return 'redstone';
    }
    if (/(rail|minecart|boat|raft|saddle|carrot_on_a_stick|warped_fungus_on_a_stick|firework)/.test(n)) {
        return 'transporte';
    }
    if (/_dye$|stained_glass|concrete_powder|glazed_terracotta|_wool$/.test(n)) {
        return 'corantes';
    }
    if (/(stone|cobble|brick|deepslate|andesite|diorite|granite|sandstone|tuff|quartz|blackstone|basalt|prismarine|mud|terracotta|copper|obsidian|purpur|wall$)/.test(n)) {
        return 'pedra';
    }
    if (/(planks|stairs|slab|fence|door|trapdoor|wood$|log$|bamboo|scaffolding|ladder|stick)/.test(n)) {
        return 'madeira';
    }
    return 'construcao';
}

// Itens práticos/estéticos priorizados no resumo compacto CraftNow do HUD
const HIGH_VALUE_CRAFT_PRIORITY = [
    'lantern', 'soul_lantern', 'torch', 'campfire', 'bookshelf', 'lectern', 'barrel', 'chest',
    'crafting_table', 'furnace', 'smoker', 'blast_furnace', 'stonecutter', 'anvil', 'grindstone',
    'composter', 'cauldron', 'loom', 'cartography_table', 'smithing_table', 'enchanting_table',
    'flower_pot', 'painting', 'item_frame', 'armor_stand', 'jukebox', 'chain', 'iron_bars',
    'glass_pane', 'white_bed', 'oak_stairs', 'oak_slab', 'oak_door', 'oak_trapdoor', 'oak_fence',
    'oak_fence_gate', 'oak_sign', 'ladder', 'scaffolding', 'stone_bricks', 'stone_brick_stairs',
    'stone_brick_slab', 'stone_brick_wall', 'cobblestone_stairs', 'cobblestone_wall', 'chiseled_stone_bricks',
    'shield', 'bucket', 'shears', 'flint_and_steel', 'compass', 'clock', 'bow', 'arrow', 'fishing_rod',
    'iron_pickaxe', 'iron_axe', 'iron_shovel', 'iron_sword', 'iron_helmet', 'iron_chestplate',
    'iron_leggings', 'iron_boots', 'diamond_pickaxe', 'diamond_sword', 'stone_pickaxe', 'stone_axe',
    'stone_shovel', 'stone_hoe', 'bread', 'cake', 'pumpkin_pie', 'cookie', 'golden_apple',
    'rail', 'powered_rail', 'minecart', 'oak_boat', 'hopper', 'piston', 'observer', 'repeater',
    'lever', 'redstone_lamp', 'paper', 'book', 'hay_block', 'bone_meal', 'lead', 'brick', 'bricks',
];
const HIGH_VALUE_RANK = new Map(HIGH_VALUE_CRAFT_PRIORITY.map((name, idx) => [name, idx]));

let cachedVersion = null;
let cachedIndex = null;

function resolveRawMcData(versionHint = null) {
    try {
        const loaded = mc.ensureMcData(versionHint || '1.21.4');
        if (loaded && loaded.recipes && loaded.items) return loaded;
    } catch {}
    for (const v of [versionHint, '1.21.6', '1.21.4', '1.21.1', '1.20.4'].filter(Boolean)) {
        try {
            const d = minecraftData(v);
            if (d && d.recipes && d.items) return d;
        } catch {}
    }
    return null;
}

function recipeNeedsTable(rawRecipe) {
    if (rawRecipe.inShape) {
        if (rawRecipe.inShape.length > 2) return true;
        for (const row of rawRecipe.inShape) {
            if (Array.isArray(row) && row.length > 2) return true;
        }
        return false;
    }
    if (Array.isArray(rawRecipe.ingredients)) {
        return rawRecipe.ingredients.length > 4;
    }
    return true;
}

/**
 * Constrói (e cacheia em memória) o índice completo de TODAS as receitas craftáveis + fundíveis.
 */
export function getCraftingIndex(versionHint = null) {
    const raw = resolveRawMcData(versionHint);
    if (!raw) {
        return { version: 'unknown', totalCraftable: 0, totalVariants: 0, totalSmeltable: 0, byName: new Map(), byCategory: new Map(), byIngredient: new Map() };
    }
    const ver = raw.version?.minecraftVersion || versionHint || 'default';
    if (cachedIndex && cachedVersion === ver) {
        return cachedIndex;
    }

    const byName = new Map();
    const byCategory = new Map();
    const byIngredient = new Map();
    let totalVariants = 0;

    for (const [resultIdStr, recList] of Object.entries(raw.recipes || {})) {
        const resultItem = raw.items[Number(resultIdStr)];
        if (!resultItem || !resultItem.name || resultItem.name === 'air') continue;
        const itemName = resultItem.name;
        const variants = [];
        const seenKey = new Set();

        for (const r of recList || []) {
            const ingredients = {};
            const flat = r.ingredients ? r.ingredients : (r.inShape ? r.inShape.flat() : []);
            let valid = true;
            for (const ing of flat) {
                const ingId = (ing && typeof ing === 'object') ? ing.id : ing;
                if (ingId == null || ingId < 0) continue;
                const ingItem = raw.items[ingId];
                if (!ingItem || !ingItem.name || ingItem.name === 'air') {
                    valid = false;
                    break;
                }
                ingredients[ingItem.name] = (ingredients[ingItem.name] || 0) + 1;
            }
            const ingEntries = Object.entries(ingredients);
            if (!valid || ingEntries.length === 0) continue;
            // Evita receita degenerada onde o item requer a si próprio
            if (ingredients[itemName]) continue;
            const outCount = Math.max(1, Number(r.result?.count || 1));
            const needsTable = recipeNeedsTable(r);
            const sig = ingEntries.sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `${k}:${v}`).join(',') + `=>${outCount}`;
            if (seenKey.has(sig)) continue;
            seenKey.add(sig);
            variants.push({ ingredients, outCount, needsTable });
            totalVariants++;
        }

        if (variants.length === 0) continue;
        // Ordena variantes preferindo materiais comuns (carvalho, pedra, ferro, carvão)
        const commonSet = new Set(['oak_planks', 'oak_log', 'cobblestone', 'stone', 'iron_ingot', 'coal', 'stick', 'white_wool']);
        variants.sort((a, b) => {
            const sa = Object.keys(a.ingredients).reduce((s, k) => s + (commonSet.has(k) ? 2 : 0), 0);
            const sb = Object.keys(b.ingredients).reduce((s, k) => s + (commonSet.has(k) ? 2 : 0), 0);
            return sb - sa;
        });

        const category = classifyItemCategory(itemName);
        const entry = {
            name: itemName,
            id: resultItem.id,
            category,
            variants,
            smelt: SMELTING_RECIPES[itemName] || null,
        };
        byName.set(itemName, entry);

        if (!byCategory.has(category)) byCategory.set(category, []);
        byCategory.get(category).push(itemName);

        for (const v of variants) {
            for (const ingName of Object.keys(v.ingredients)) {
                if (!byIngredient.has(ingName)) byIngredient.set(ingName, new Set());
                byIngredient.get(ingName).add(itemName);
            }
        }
    }

    // Inclui também itens exclusivamente fundíveis (ex.: glass, stone, smooth_stone, cooked_beef, charcoal)
    for (const [smeltOut, smeltDef] of Object.entries(SMELTING_RECIPES)) {
        if (!byName.has(smeltOut)) {
            const itemObj = raw.itemsByName?.[smeltOut];
            const category = smeltDef.category || classifyItemCategory(smeltOut);
            byName.set(smeltOut, {
                name: smeltOut,
                id: itemObj?.id ?? null,
                category,
                variants: [],
                smelt: smeltDef,
            });
            if (!byCategory.has(category)) byCategory.set(category, []);
            byCategory.get(category).push(smeltOut);
        }
        const inputs = [smeltDef.input, ...(smeltDef.altInputs || [])];
        for (const inp of inputs) {
            if (!byIngredient.has(inp)) byIngredient.set(inp, new Set());
            byIngredient.get(inp).add(smeltOut);
        }
    }

    cachedVersion = ver;
    cachedIndex = {
        version: ver,
        totalCraftable: [...byName.values()].filter((e) => e.variants.length > 0).length,
        totalVariants,
        totalSmeltable: Object.keys(SMELTING_RECIPES).length,
        byName,
        byCategory,
        byIngredient,
    };
    return cachedIndex;
}

/**
 * Normaliza termo em português ou inglês para o nome oficial do item no Minecraft quando possível.
 */
export function resolveItemAlias(query, versionHint = null) {
    const idx = getCraftingIndex(versionHint);
    const raw = String(query || '').trim().toLowerCase().replace(/\s+/g, '_');
    if (idx.byName.has(raw)) return raw;
    const norm = stripAccents(query).replace(/\s+/g, '_');
    if (idx.byName.has(norm)) return norm;
    const mapped = PT_TO_EN_ALIASES[norm] || PT_TO_EN_ALIASES[norm.replace(/_/g, '')];
    if (mapped) {
        if (idx.byName.has(mapped)) return mapped;
        // Ex.: "bed" -> "white_bed", "stairs" -> "oak_stairs"
        const pref = idx.byName.has(`oak_${mapped}`)
            ? `oak_${mapped}`
            : idx.byName.has(`white_${mapped}`)
                ? `white_${mapped}`
                : [...idx.byName.keys()].find((k) => k.endsWith(`_${mapped}`));
        if (pref) return pref;
    }
    return raw;
}

function scoreVariantForInventory(variant, inv, chest = {}) {
    let missingFromBag = 0;
    let missingTotal = 0;
    for (const [ing, need] of Object.entries(variant.ingredients)) {
        const haveBag = inv[ing] || 0;
        const haveAll = haveBag + (chest[ing] || 0);
        if (haveBag < need) missingFromBag += (need - haveBag);
        if (haveAll < need) missingTotal += (need - haveAll);
    }
    // Prefere variante sem faltar nada na mochila; depois sem faltar nos baús; depois madeira oak/birch/spruce
    const nonNoblePenalty = Object.keys(variant.ingredients).some((k) => k.startsWith('acacia_') || k.startsWith('crimson_') || k.startsWith('warped_')) ? 0.5 : 0;
    return missingFromBag * 10 + missingTotal * 100 + nonNoblePenalty;
}

/**
 * Planejador Recursivo Completo (DAG de até 6 níveis) sobre TODAS as 803+ receitas do Minecraft.
 * Escolhe a melhor variante por disponibilidade real no inventário (e nos baús) sem ciclos infinitos.
 */
export function planRecursiveCraft(targetItem, count = 1, invCounts = {}, chestCounts = {}, opts = {}) {
    const versionHint = opts.version || null;
    const maxDepth = opts.maxDepth ?? 6;
    const idx = getCraftingIndex(versionHint);
    const resolvedTarget = resolveItemAlias(targetItem, versionHint);
    const qty = Math.max(1, Math.floor(Number(count) || 1));

    const entry = idx.byName.get(resolvedTarget);
    if (!entry) {
        return {
            ok: false,
            found: false,
            target: resolvedTarget,
            qty,
            steps: [],
            smeltSteps: [],
            missing: { [resolvedTarget]: qty },
            chestAvailable: {},
            leftovers: {},
            needsTable: false,
        };
    }

    const workInv = { ...invCounts };
    // Não reutiliza o próprio item-alvo já presente na mochila ao planejar a produção de +qty novos itens
    if (!opts.reuseTargetInBag) {
        workInv[resolvedTarget] = 0;
    }
    const leftovers = {};
    const steps = [];
    const smeltSteps = [];
    const missing = {};
    let needsTable = false;

    const visit = (itemName, needQty, depth, visiting) => {
        if (needQty <= 0) return;

        // 1. Consome sobras de sub-receitas e estoque atual da mochila
        const availLeft = leftovers[itemName] || 0;
        const useLeft = Math.min(availLeft, needQty);
        if (useLeft > 0) {
            leftovers[itemName] = availLeft - useLeft;
            needQty -= useLeft;
        }
        const availBag = workInv[itemName] || 0;
        const useBag = Math.min(availBag, needQty);
        if (useBag > 0) {
            workInv[itemName] = availBag - useBag;
            needQty -= useBag;
        }
        if (needQty <= 0) return;

        const e = idx.byName.get(itemName);
        const isRoot = (depth === 0);
        if (!e || depth >= maxDepth || visiting.has(itemName) || (!isRoot && REVERSIBLE_BASE_ITEMS.has(itemName))) {
            // Se for fundível, registra passo de fornalha!
            if (e?.smelt && depth < maxDepth && !visiting.has(itemName)) {
                const rawIn = e.smelt.input;
                smeltSteps.push({ output: itemName, input: rawIn, qty: needQty, station: e.smelt.station });
                missing[rawIn] = (missing[rawIn] || 0) + needQty;
                return;
            }
            missing[itemName] = (missing[itemName] || 0) + needQty;
            return;
        }

        // Caso exclusivamente fundível (ex.: glass, stone, smooth_stone, cooked_beef)
        if (e.variants.length === 0 && e.smelt) {
            const inpCandidates = [e.smelt.input, ...(e.smelt.altInputs || [])];
            const bestInput = inpCandidates.find((inp) => (workInv[inp] || 0) > 0) || e.smelt.input;
            smeltSteps.push({ output: itemName, input: bestInput, qty: needQty, station: e.smelt.station });
            const haveRaw = workInv[bestInput] || 0;
            if (haveRaw >= needQty) {
                workInv[bestInput] = haveRaw - needQty;
            } else {
                workInv[bestInput] = 0;
                missing[bestInput] = (missing[bestInput] || 0) + (needQty - haveRaw);
            }
            return;
        }

        // Escolhe a variante com melhor cobertura (simulando 1 nível de sub-materiais para madeira/ferro)
        let bestVariant = e.variants[0];
        let bestScore = Infinity;
        for (const v of e.variants) {
            let sc = scoreVariantForInventory(v, workInv, chestCounts);
            // Bônus se variante usa planks de uma madeira cujo log o bot TEM na mochila!
            for (const ing of Object.keys(v.ingredients)) {
                if (ing.endsWith('_planks')) {
                    const logName = ing.replace(/_planks$/, '_log');
                    if ((workInv[logName] || 0) > 0) sc -= 8;
                }
            }
            if (sc < bestScore) {
                bestScore = sc;
                bestVariant = v;
            }
        }

        const batches = Math.ceil(needQty / bestVariant.outCount);
        const produced = batches * bestVariant.outCount;
        if (bestVariant.needsTable) needsTable = true;

        const nextVisiting = new Set(visiting);
        nextVisiting.add(itemName);
        for (const [ingName, ingPerBatch] of Object.entries(bestVariant.ingredients)) {
            visit(ingName, ingPerBatch * batches, depth + 1, nextVisiting);
        }

        if (produced > needQty) {
            leftovers[itemName] = (leftovers[itemName] || 0) + (produced - needQty);
        }
        steps.push({
            item: itemName,
            batches,
            produced,
            ingredients: Object.fromEntries(Object.entries(bestVariant.ingredients).map(([k, v]) => [k, v * batches])),
            needsTable: bestVariant.needsTable,
        });
    };

    visit(resolvedTarget, qty, 0, new Set());

    const chestAvailable = {};
    for (const [mItem, mQty] of Object.entries(missing)) {
        if ((chestCounts[mItem] || 0) > 0) {
            chestAvailable[mItem] = Math.min(mQty, chestCounts[mItem]);
        }
    }

    return {
        ok: Object.keys(missing).length === 0 && smeltSteps.length === 0,
        found: true,
        target: resolvedTarget,
        qty,
        category: entry.category,
        steps,
        smeltSteps,
        missing,
        chestAvailable,
        leftovers,
        needsTable,
    };
}

/**
 * Descobre em poucos milissegundos os itens mais úteis craftáveis AGORA
 * (incluindo receitas multi-etapas que o AutoCraft DAG resolve em 1 turno!).
 */
export function findCraftableNow(invCounts = {}, chestCounts = {}, opts = {}) {
    const limit = opts.limit ?? 18;
    const versionHint = opts.version || null;
    const idx = getCraftingIndex(versionHint);

    // Expande inventário virtual com 1 passo simples (log -> planks -> stick, ingot -> nugget, sugar_cane -> paper)
    // para descobrir rapidamente candidatos plausíveis no índice invertido sem testar 803 receitas cegamente!
    const reachableSeeds = new Set(Object.entries(invCounts).filter(([, v]) => v > 0).map(([k]) => k));
    for (const item of [...reachableSeeds]) {
        if (item.endsWith('_log')) {
            const p = item.replace(/_log$/, '_planks');
            reachableSeeds.add(p);
            reachableSeeds.add('stick');
            reachableSeeds.add('crafting_table');
        }
        if (item.endsWith('_planks')) {
            reachableSeeds.add('stick');
            reachableSeeds.add('crafting_table');
        }
        if (item === 'iron_ingot') reachableSeeds.add('iron_nugget');
        if (item === 'gold_ingot') reachableSeeds.add('gold_nugget');
        if (item === 'sugar_cane') reachableSeeds.add('paper');
        if (item === 'string') reachableSeeds.add('white_wool');
        if (item === 'coal' || item === 'charcoal') reachableSeeds.add('torch');
        if (item === 'stone') reachableSeeds.add('stone_bricks');
    }
    if (reachableSeeds.has('paper') && reachableSeeds.has('leather')) {
        reachableSeeds.add('book');
    }
    if (reachableSeeds.has('stick') && (reachableSeeds.has('coal') || reachableSeeds.has('charcoal'))) {
        reachableSeeds.add('torch');
    }

    const candidates = new Set();
    for (const seed of reachableSeeds) {
        const list = idx.byIngredient.get(seed);
        if (!list) continue;
        for (const outName of list) {
            candidates.add(outName);
        }
    }

    const craftable = [];
    for (const cand of candidates) {
        const e = idx.byName.get(cand);
        if (!e || e.variants.length === 0) continue;
        const plan = planRecursiveCraft(cand, 1, invCounts, chestCounts, { version: versionHint, maxDepth: 4 });
        if (plan.ok) {
            craftable.push({
                name: cand,
                category: e.category,
                multiStep: plan.steps.length > 1,
                steps: plan.steps.length,
                rank: HIGH_VALUE_RANK.has(cand) ? HIGH_VALUE_RANK.get(cand) : 1000,
            });
        }
    }

    craftable.sort((a, b) => (a.rank - b.rank) || a.name.localeCompare(b.name));
    return craftable.slice(0, limit);
}

/**
 * Busca enciclopédica em TODAS as 803+ receitas + fundições (por nome PT-BR/EN, categoria ou ingrediente).
 */
export function searchAllRecipes(query = '', invCounts = {}, chestCounts = {}, opts = {}) {
    const limit = opts.limit ?? 14;
    const versionHint = opts.version || null;
    const idx = getCraftingIndex(versionHint);
    const rawQ = stripAccents(query);

    if (!rawQ || rawQ === 'categorias' || rawQ === 'all' || rawQ === 'help' || rawQ === 'ajuda') {
        const catSummary = RECIPE_CATEGORIES
            .map((cat) => `${cat}(${(idx.byCategory.get(cat) || []).length})`)
            .join(', ');
        const now = findCraftableNow(invCounts, chestCounts, { limit: 12, version: versionHint });
        return [
            `ENCICLOPÉDIA UNIVERSAL DE CRAFTING (${idx.totalCraftable} itens craftáveis, ${idx.totalVariants} receitas oficiais + ${idx.totalSmeltable} fundições):`,
            `Categorias: ${catSummary}`,
            `Exemplos de busca: !searchRecipes("iluminacao"), !searchRecipes("decoracao"), !searchRecipes("lanterna"), !searchRecipes("iron_ingot"), !searchRecipes("redstone")`,
            `Prontos p/ craftar AGORA (com AutoCraft DAG multi-etapas): ${now.length > 0 ? now.map((c) => c.name).join(', ') : 'colete madeira/pedra/ferro ou retire dos baús'}`,
        ].join('\n');
    }

    // 1. Checa se a query é uma categoria
    const normCat = rawQ.replace(/\s+/g, '_');
    const matchedCat = RECIPE_CATEGORIES.find((c) => c === normCat || c.startsWith(normCat));
    let matches = [];
    if (matchedCat) {
        matches = (idx.byCategory.get(matchedCat) || []).slice();
    } else {
        const terms = new Set([rawQ, rawQ.replace(/\s+/g, '_')]);
        const alias = PT_TO_EN_ALIASES[rawQ] || PT_TO_EN_ALIASES[rawQ.replace(/\s+/g, '_')] || PT_TO_EN_ALIASES[rawQ.replace(/[\s_-]/g, '')];
        if (alias) terms.add(alias);

        // Busca exata, por nome parcial e por ingrediente!
        const scored = [];
        for (const [name, entry] of idx.byName.entries()) {
            let sc = 0;
            for (const t of terms) {
                if (name === t) sc = Math.max(sc, 100);
                else if (name.endsWith(`_${t}`) || name.startsWith(`${t}_`)) sc = Math.max(sc, 80);
                else if (name.includes(t)) sc = Math.max(sc, 60);
                else if (entry.variants.some((v) => Object.keys(v.ingredients).some((ing) => ing === t || ing.includes(t)))) sc = Math.max(sc, 40);
                else if (entry.smelt && (entry.smelt.input === t || entry.smelt.input.includes(t))) sc = Math.max(sc, 45);
            }
            if (sc > 0) {
                const rankBoost = HIGH_VALUE_RANK.has(name) ? (20 - Math.min(19, HIGH_VALUE_RANK.get(name) / 5)) : 0;
                scored.push({ name, score: sc + rankBoost });
            }
        }
        scored.sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name));
        matches = scored.map((s) => s.name);
    }

    if (matches.length === 0) {
        return `Nenhuma receita encontrada para "${query}" nas ${idx.totalCraftable} receitas do Minecraft. Use !searchRecipes("categorias") para ver todas as categorias.`;
    }

    // Ordena matches de categoria colocando itens mais úteis e craftáveis primeiro
    if (matchedCat) {
        matches.sort((a, b) => {
            const ra = HIGH_VALUE_RANK.has(a) ? HIGH_VALUE_RANK.get(a) : 1000;
            const rb = HIGH_VALUE_RANK.has(b) ? HIGH_VALUE_RANK.get(b) : 1000;
            return (ra - rb) || a.localeCompare(b);
        });
    }

    const totalFound = matches.length;
    const shown = matches.slice(0, limit);
    const lines = [
        `RECEITAS ENCONTRADAS PARA "${query}" (${shown.length}/${totalFound} de ${idx.totalCraftable} totais):`,
    ];

    for (const itemName of shown) {
        const entry = idx.byName.get(itemName);
        if (!entry) continue;
        const plan = planRecursiveCraft(itemName, 1, invCounts, chestCounts, { version: versionHint, maxDepth: 4 });
        let recipeStr = '';
        if (entry.variants.length > 0) {
            const v = entry.variants[0];
            const ings = Object.entries(v.ingredients).map(([k, q]) => `${q}x ${k}`).join(' + ');
            recipeStr = `${ings} -> ${v.outCount}x ${itemName} [${v.needsTable ? '3x3' : '2x2'}]`;
        } else if (entry.smelt) {
            recipeStr = `fundir ${entry.smelt.input} -> ${itemName} [${entry.smelt.station}]`;
        }
        let status = '';
        if (plan.ok) {
            status = plan.steps.length > 1 ? '[PRONTO via AutoCraft DAG!]' : '[PRONTO AGORA!]';
        } else if (Object.keys(plan.chestAvailable).length > 0) {
            const inCh = Object.entries(plan.chestAvailable).map(([k, q]) => `${k}:${q}`).join(',');
            status = `[nos baús: ${inCh}]`;
        } else if (Object.keys(plan.missing).length > 0) {
            const miss = Object.entries(plan.missing).slice(0, 3).map(([k, q]) => `${k}:${q}`).join(',');
            status = `[falta: ${miss}]`;
        }
        lines.push(`- ${itemName}: ${recipeStr} ${status}`);
    }
    if (totalFound > shown.length) {
        lines.push(`(+${totalFound - shown.length} variantes; use !getCraftingPlan("item", 1) para ver plano completo ou !craftRecipe("item", 1) com AutoCraft DAG!)`);
    }
    return lines.join('\n');
}

/**
 * Formata um plano completo e acionável em PT-BR para qualquer item do Minecraft.
 */
export function formatDetailedGuildCraftingPlan(targetItem, count = 1, invCounts = {}, chestCounts = {}, opts = {}) {
    const plan = planRecursiveCraft(targetItem, count, invCounts, chestCounts, opts);
    if (!plan.found) {
        return `Item "${targetItem}" não possui receita de crafting/fundição conhecida. Use !searchRecipes("${targetItem}") para procurar nomes próximos.`;
    }
    const lines = [
        `PLANO COMPLETO DE CRAFTING: ${plan.qty}x ${plan.target} [categoria: ${plan.category}${plan.needsTable ? ', requer crafting_table' : ', 2x2'}]`,
    ];
    if (plan.ok) {
        lines.push(`STATUS: PRONTO AGORA! Basta executar !craftRecipe("${plan.target}", ${plan.qty}) — o AutoCraft DAG executa todas as etapas automaticamente!`);
    } else {
        if (Object.keys(plan.missing).length > 0) {
            lines.push('FALTAM MATERIAIS BASE:');
            for (const [mItem, mQty] of Object.entries(plan.missing)) {
                const inChest = chestCounts[mItem] || 0;
                const chestNote = inChest > 0 ? ` (BAÚ DA GUILDA TEM ${inChest}! use !takeFromChest("${mItem}", ${Math.min(mQty, inChest)}))` : '';
                lines.push(`- ${mQty}x ${mItem}${chestNote}`);
            }
        }
        if (plan.smeltSteps.length > 0) {
            lines.push('ETAPAS DE FORNALHA:');
            for (const s of plan.smeltSteps) {
                lines.push(`- !smeltItem("${s.input}", ${s.qty}) -> ${s.qty}x ${s.output} (${s.station})`);
            }
        }
    }
    if (plan.steps.length > 0) {
        lines.push('CADEIA DE CRAFTING (em ordem):');
        plan.steps.forEach((st, i) => {
            const ingTxt = Object.entries(st.ingredients).map(([k, q]) => `${q}x ${k}`).join(' + ');
            lines.push(`${i + 1}. ${ingTxt} -> ${st.produced}x ${st.item}${st.needsTable ? ' [3x3]' : ' [2x2]'}`);
        });
    }
    return lines.join('\n');
}

/**
 * V24.0 RODADA 1 — Kits Estruturais Padronizados & Boas Práticas de Engenharia:
 * Recomenda o kit completo de construção/engenharia por projeto e verifica prontidão via AutoCraft DAG.
 */
export const STRUCTURAL_PROJECT_KITS = {
    house: { label: 'Chalé A-Frame 2 Cômodos', items: { oak_planks: 48, oak_stairs: 32, stone_bricks: 24, oak_door: 1, glass_pane: 8, lantern: 2, oak_sign: 1 } },
    plaza: { label: 'Praça Cívica & Fonte 3x3', items: { stone_bricks: 36, oak_stairs: 8, oak_fence: 8, lantern: 4, oak_sign: 1 } },
    market: { label: 'Mercado Comunitário', items: { oak_planks: 24, oak_fence: 12, chest: 4, lantern: 2, oak_sign: 2 } },
    road: { label: 'Avenida 5m com Meio-Fio & Postes', items: { stone_bricks: 32, cobblestone: 32, oak_fence: 8, lantern: 4 } },
    ravine_stairs: { label: 'Escadaria Espiral da Ravina', items: { stone_bricks: 32, cobblestone_stairs: 24, oak_fence: 16, lantern: 4 } },
    mine: { label: 'Mina Organizada 3x3', items: { stone_pickaxe: 2, torch: 24, oak_fence: 8, chest: 2, furnace: 2 } },
};

export function recommendStructuralKit(projectKind = 'house', invCounts = {}, chestCounts = {}) {
    const key = String(projectKind || 'house').toLowerCase().trim();
    const spec = STRUCTURAL_PROJECT_KITS[key] || STRUCTURAL_PROJECT_KITS.house;
    const ready = [];
    const craftableNow = [];
    const missingBase = {};
    for (const [item, qty] of Object.entries(spec.items)) {
        const have = (invCounts[item] || 0) + (chestCounts[item] || 0);
        if (have >= qty) {
            ready.push(`${qty}x ${item}`);
            continue;
        }
        const need = qty - have;
        const p = planRecursiveCraft(item, need, invCounts, chestCounts);
        if (p.ok) {
            craftableNow.push(`${need}x ${item}`);
        } else {
            for (const [m, mq] of Object.entries(p.missing || {})) {
                missingBase[m] = (missingBase[m] || 0) + mq;
            }
        }
    }
    return {
        project: key,
        label: spec.label,
        allReadyOrCraftable: Object.keys(missingBase).length === 0,
        ready,
        craftableNow,
        missingBase,
    };
}
