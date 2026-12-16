/**
 * EcologyCodex & WorldKnowledgeLedger v16.0 — Conhecimento Científico Completo de Minecraft
 * + Motor de Aprendizado Contínuo Compartilhado pelos 5 Agentes da Guilda.
 *
 * Cobre 4 Rodadas evolutivas:
 *   - Rodada 1: Atlas de Biomas (65+ biomas via minecraft-data + terrain_survey_300) & Estratos Geológicos Y.
 *   - Rodada 2: Ciência de Materiais, Termodinâmica de Combustíveis & Cadeias de Transformação.
 *   - Rodada 3: Etologia Animal, Conservação de Casais, Reprodução & Tosquia Sustentável.
 *   - Rodada 4: Agronomia de Crescimento (Fileiras Alternadas 2x, Compostagem, Canavial, Luz & Irrigação)
 *               + Ledger de Aprendizado Contínuo (`world_knowledge.json`).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import minecraftData from 'minecraft-data';
import { isAdaptiveMoveEnabled } from './adaptive_nav.js';
import {
    WEB_REFERENCE_CATALOG_300,
    queryReferenceCatalog,
    BUILDING_ROUNDS_V25,
    SOCIETY_ROUNDS_V25,
    LIGHTING_PHYSICS_V25,
} from './civilization_architecture_v25.js';

// ---------------------------------------------------------------------------
// RODADA 1 — BIOMAS & ESTRATOS GEOLÓGICOS Y
// ---------------------------------------------------------------------------

export const BIOME_ATLAS = {
    plains: {
        climate: 'temperado_com_chuva',
        rain: true,
        trees: ['oak_log', 'oak_sapling'],
        plants: ['wheat_seeds', 'short_grass', 'dandelion', 'poppy', 'oxeye_daisy', 'cornflower'],
        fauna: ['cow', 'pig', 'sheep', 'chicken', 'horse', 'donkey', 'bee'],
        constructionTip: 'Planície ideal para Sítio, estradas largas 5x e hortas irrigadas a céu aberto.',
    },
    sunflower_plains: {
        climate: 'temperado_com_chuva',
        rain: true,
        trees: ['oak_log'],
        plants: ['sunflower', 'short_grass', 'wheat_seeds'],
        fauna: ['cow', 'sheep', 'pig', 'chicken', 'horse', 'bee'],
        constructionTip: 'Rica em girassóis (yellow_dye) e espaço plano aberto.',
    },
    forest: {
        climate: 'temperado_florestal',
        rain: true,
        trees: ['oak_log', 'birch_log'],
        plants: ['lily_of_the_valley', 'rose_bush', 'lilac', 'peony'],
        fauna: ['wolf', 'cow', 'pig', 'sheep', 'chicken', 'bee'],
        constructionTip: 'Fonte principal de oak_log e birch_log; replantar sempre após abate!',
    },
    flower_forest: {
        climate: 'temperado_floral',
        rain: true,
        trees: ['oak_log', 'birch_log'],
        plants: ['allium', 'azure_bluet', 'cornflower', 'lily_of_the_valley', 'oxeye_daisy', 'peony', 'tulips'],
        fauna: ['rabbit', 'bee'],
        constructionTip: 'Alta densidade de flores p/ paisagismo e reprodução de abelhas polinizadoras.',
    },
    birch_forest: {
        climate: 'temperado_florestal',
        rain: true,
        trees: ['birch_log'],
        plants: ['lily_of_the_valley', 'short_grass'],
        fauna: ['cow', 'sheep', 'pig', 'chicken', 'bee'],
        constructionTip: 'Bétula limpa (birch_planks) combina bem em interiores e biblioteca.',
    },
    dark_forest: {
        climate: 'sombrio_umido',
        rain: true,
        trees: ['dark_oak_log', 'oak_log', 'red_mushroom_block', 'brown_mushroom_block'],
        plants: ['red_mushroom', 'brown_mushroom', 'rose_bush'],
        fauna: ['cow', 'pig', 'sheep', 'chicken'],
        constructionTip: 'Copa densa gera sombra com monstros diurnos; iluminar ao extrair dark_oak_log (4 mudas 2x2).',
    },
    cherry_grove: {
        climate: 'montanhoso_floral',
        rain: true,
        trees: ['cherry_log', 'cherry_sapling'],
        plants: ['pink_petals'],
        fauna: ['pig', 'sheep', 'rabbit', 'bee'],
        constructionTip: 'Cerejeiras nobres valorizam praças e jardins; colha sempre com reposição de mudas.',
    },
    meadow: {
        climate: 'altitude_temperada',
        rain: true,
        trees: ['oak_log', 'birch_log'],
        plants: ['cornflower', 'azure_bluet', 'dandelion', 'poppy', 'oxeye_daisy'],
        fauna: ['donkey', 'sheep', 'rabbit', 'bee'],
        constructionTip: 'Bioma elevado excelente para mirantes e pastos com abelhas.',
    },
    savanna: {
        climate: 'seco_sem_chuva',
        rain: false,
        trees: ['acacia_log'],
        plants: ['short_grass', 'tall_grass'],
        fauna: ['llama', 'horse', 'cow', 'sheep', 'pig', 'chicken', 'armadillo'],
        constructionTip: 'Não chove (hortas precisam de água física!). No Sítio Grande, acácia deve virar carvão vegetal.',
    },
    sparse_jungle: {
        climate: 'tropical_umido',
        rain: true,
        trees: ['jungle_log', 'oak_log'],
        plants: ['melon', 'melon_seeds', 'bamboo', 'cocoa_beans'],
        fauna: ['parrot', 'ocelot', 'panda', 'chicken', 'pig', 'cow'],
        constructionTip: 'Presente ao NORTE do Sítio Grande! Fornece melancia e cacau sem perder visibilidade.',
    },
    jungle: {
        climate: 'tropical_denso',
        rain: true,
        trees: ['jungle_log'],
        plants: ['bamboo', 'melon', 'cocoa_beans', 'vine'],
        fauna: ['parrot', 'ocelot', 'panda', 'chicken'],
        constructionTip: 'Cacau cresce em troncos jungle_log; bamboo serve de andaime e combustível renovável.',
    },
    bamboo_jungle: {
        climate: 'tropical_denso',
        rain: true,
        trees: ['jungle_log'],
        plants: ['bamboo'],
        fauna: ['panda', 'parrot', 'chicken'],
        constructionTip: 'Bambu cresce rápido e fabrica scaffolding e sticks em abundância.',
    },
    river: {
        climate: 'fluvial_umido',
        rain: true,
        trees: [],
        plants: ['sugar_cane', 'seagrass', 'kelp'],
        fauna: ['salmon', 'squid', 'glow_squid'],
        constructionTip: 'Margem rica em sand, gravel, clay (tijolos) e sugar_cane (papel/livros) — ao SUL do Sítio Grande!',
    },
    beach: {
        climate: 'costeiro',
        rain: true,
        trees: [],
        plants: ['sugar_cane'],
        fauna: ['turtle'],
        constructionTip: 'Reserva abundante de sand (vidro) e gravel; preservar ninhos de tartaruga.',
    },
    ocean: {
        climate: 'marinho',
        rain: true,
        trees: [],
        plants: ['kelp', 'seagrass', 'sea_pickle'],
        fauna: ['cod', 'salmon', 'dolphin', 'squid'],
        constructionTip: 'Kelp assado e compactado vira dried_kelp_block (funde 20 itens!).',
    },
    swamp: {
        climate: 'pantanal_umido',
        rain: true,
        trees: ['oak_log'],
        plants: ['sugar_cane', 'blue_orchid', 'lily_pad', 'vine', 'brown_mushroom'],
        fauna: ['frog', 'slime'],
        constructionTip: 'Fonte de clay, lily_pad e slime_ball à noite com lua cheia.',
    },
    mangrove_swamp: {
        climate: 'pantanal_tropical',
        rain: true,
        trees: ['mangrove_log', 'mangrove_propagule'],
        plants: ['lily_pad', 'vine'],
        fauna: ['frog', 'tropical_fish'],
        constructionTip: 'Lama (mud) e madeira mangue resistente; propágulos crescem pendurados nas folhas.',
    },
    taiga: {
        climate: 'frio_boreal',
        rain: true,
        trees: ['spruce_log', 'spruce_sapling'],
        plants: ['sweet_berries', 'fern', 'large_fern'],
        fauna: ['fox', 'wolf', 'rabbit', 'sheep', 'pig', 'cow'],
        constructionTip: 'Spruce_log e sweet_berries abundantes; pinheiro 2x2 gera muita tora rapidamente.',
    },
    snowy_plains: {
        climate: 'polar_neve',
        rain: true,
        trees: ['spruce_log'],
        plants: [],
        fauna: ['rabbit', 'polar_bear', 'stray'],
        constructionTip: 'Água a céu aberto congela em gelo se não houver tocha/bloco por cima.',
    },
    desert: {
        climate: 'arido_sem_chuva',
        rain: false,
        trees: [],
        plants: ['cactus', 'dead_bush', 'sugar_cane'],
        fauna: ['rabbit', 'camel'],
        constructionTip: 'Reserva infinita de sand/sandstone e cactus (green_dye); nunca chove.',
    },
    badlands: {
        climate: 'arido_mineral',
        rain: false,
        trees: [],
        plants: ['cactus', 'dead_bush'],
        fauna: ['armadillo'],
        constructionTip: 'Rico em terracotta colorida e gold_ore até a superfície (Y=32..256)!',
    },
    lush_caves: {
        climate: 'subterraneo_fertil',
        rain: false,
        trees: ['azalea', 'oak_log'],
        plants: ['glow_berries', 'moss_block', 'clay', 'spore_blossom', 'dripleaf'],
        fauna: ['axolotl', 'glow_squid', 'tropical_fish'],
        constructionTip: 'Caverna segura com iluminação natural (glow_berries) e argila abundante.',
    },
    deep_dark: {
        climate: 'abissal_perigoso',
        rain: false,
        trees: [],
        plants: ['sculk', 'sculk_sensor', 'sculk_shrieker'],
        fauna: ['warden'],
        constructionTip: 'EXTREMO PERIGO: usar lã/agachar perto de sculk_shrieker para não invocar o Warden!',
    },
};

export const ORE_STRATA_GUIDE = {
    coal_ore: { minY: 0, maxY: 320, peakY: 96, surfaceSubY: '45..64', minTool: 'wooden_pickaxe', yieldItem: 'coal', tip: 'Abundante em montanhas/encostas e camadas Y=45..64.' },
    copper_ore: { minY: -16, maxY: 112, peakY: 48, surfaceSubY: '32..64', minTool: 'stone_pickaxe', yieldItem: 'raw_copper', tip: 'Pico triangular exato em Y=48; 2-5 minérios brutos por bloco.' },
    iron_ore: { minY: -24, maxY: 56, peakY: 16, surfaceSubY: '-16..48 (ou picos Y=232)', minTool: 'stone_pickaxe', yieldItem: 'raw_iron', tip: 'PICO SUBTERRÂNEO EM Y=16! Exige stone_pickaxe+ para dropar raw_iron.' },
    lapis_lazuli_ore: { minY: -64, maxY: 64, peakY: 0, surfaceSubY: '-16..16', minTool: 'stone_pickaxe', yieldItem: 'lapis_lazuli', tip: 'Pico em Y=0; gera muito XP e permite encantamentos.' },
    gold_ore: { minY: -64, maxY: 32, peakY: -16, surfaceSubY: '-32..0 (Badlands 32..256)', minTool: 'iron_pickaxe', yieldItem: 'raw_gold', tip: 'Exige iron_pickaxe+ para dropar!' },
    redstone_ore: { minY: -64, maxY: 16, peakY: -59, surfaceSubY: '-60..-48', minTool: 'iron_pickaxe', yieldItem: 'redstone', tip: 'Mais denso na deepslate Y=-59; exige iron_pickaxe+.' },
    diamond_ore: { minY: -64, maxY: 16, peakY: -58, surfaceSubY: '-54..-52 (seguro contra lava Y=-55)', minTool: 'iron_pickaxe', yieldItem: 'diamond', tip: 'Minerar em galeria na altura Y=-53/-54 com iron_pickaxe+ acima dos lagos de lava (Y=-55)!' },
};

let _cachedSurveySummary = null;
function loadTerrainSurveySummary() {
    if (_cachedSurveySummary) return _cachedSurveySummary;
    const candidates = [
        path.resolve('runs/v2_society_live/terrain_survey_300.json'),
        path.resolve('../runs/v2_society_live/terrain_survey_300.json'),
    ];
    for (const p of candidates) {
        if (!existsSync(p)) continue;
        try {
            const raw = JSON.parse(readFileSync(p, 'utf-8'));
            const topBiomes = (raw.biomes || []).slice(0, 6).map(([b, cnt]) => `${b}(${cnt})`).join(', ');
            const sectorHints = {};
            for (const [dir, info] of Object.entries(raw.sectors || {})) {
                const tops = (info.top_biomes || []).slice(0, 2).map(([b]) => b).join('+');
                sectorHints[dir] = `${tops} (Y=${info.y_range || '?'}, agua=${info.water || 0}, ravinas=${info.ravines || 0})`;
            }
            _cachedSurveySummary = {
                center: raw.center || { x: -5, z: 218 },
                radius: raw.radius || 300,
                topBiomes,
                sectorHints,
            };
            return _cachedSurveySummary;
        } catch {}
    }
    _cachedSurveySummary = {
        center: { x: -5, z: 218 },
        radius: 300,
        topBiomes: 'plains, savanna, river, forest, sparse_jungle',
        sectorHints: {
            N: 'plains+sparse_jungle (Ravina Norte Y=9..71)',
            S: 'river+plains (areia, argila, cascalho e cana)',
            E: 'plains+forest (carvalho, bétula, flores)',
            W: 'savanna+plains (Mina 3x3 em -32,64,206)',
        },
    };
    return _cachedSurveySummary;
}

export function resolveBiomeProfile(biomeName) {
    const raw = String(biomeName || 'plains').toLowerCase().trim().replace(/^minecraft:/, '');
    if (BIOME_ATLAS[raw]) return { id: raw, ...BIOME_ATLAS[raw] };
    for (const [key, prof] of Object.entries(BIOME_ATLAS)) {
        if (raw.includes(key) || key.includes(raw.split('_')[0])) {
            return { id: raw, matchedFamily: key, ...prof };
        }
    }
    let mcBiome = null;
    try {
        const mcData = minecraftData('1.21.4');
        mcBiome = Object.values(mcData.biomes || {}).find(b => b.name === raw) || null;
    } catch {}
    return {
        id: raw,
        climate: mcBiome?.has_precipitation === false ? 'seco' : 'temperado',
        rain: mcBiome?.has_precipitation !== false,
        trees: ['oak_log'],
        plants: ['short_grass'],
        fauna: ['cow', 'pig', 'sheep', 'chicken'],
        constructionTip: 'Observe blocos, água e cobertura vegetal local antes de construir.',
    };
}

// ---------------------------------------------------------------------------
// RODADA 2 — CIÊNCIA DE MATERIAIS, TERMODINÂMICA & CADEIAS DE VALOR
// ---------------------------------------------------------------------------

export const STRUCTURAL_BEST_PRACTICES = {
    foundations: 'Selo de Fundação (Y-1): nunca assente paredes ou fontes sobre ar/água/grama; sele primeiro o subpiso em stone_bricks ou cobblestone antes de subir paredes.',
    tripartitePalette: 'Paleta Tripartida (Escola DaviGamer/GDMC): base/alicerce em pedra (stone_bricks/cobblestone), pilares estruturais em tora (oak_log/spruce_log), vedação clara (oak_planks/birch_planks) e telhado A-frame em escadas (*_stairs) com beiral de 1 bloco.',
    antiSpawnLighting: 'Malha Anti-Spawn: postes com lanternas a cada 7 blocos nas avenidas de 5m; em minas 3x3, tocha à direita na descida a cada 6 blocos (na volta, tocha à esquerda aponta a saída!).',
    safeHydraulics: 'Hidráulica Contida: fontes 3x3 exigem piso inferior + 8 bordas seladas antes de verter water_bucket no centro único (0,0) — zero transbordamento!',
    modularStorage: 'Logística 54-Slots: 5 Baús Duplos separados por domínio (Madeiras, Alvenaria/Pedras, Minérios/Metalurgia, Alimentos/Sementes, Arsenal/Armaduras) com espaço livre de 1 bloco acima da tampa.',
    charcoalBootstrap: 'Autonomia Térmica 5.3x: sem carvão mineral, converta 1 tora em 4 tábuas de ignição e asse mais 4 toras em 4 charcoal -> combustível renovável para fundir 32 itens!',
};

export const MATERIAL_SCIENCE = {
    stone_bricks: { blastResistance: 6.0, flammable: false, gravity: false, bestTool: 'pickaxe', role: 'Alvenaria nobre para fundações, estradas e muralhas duráveis.' },
    cobblestone: { blastResistance: 6.0, flammable: false, gravity: false, bestTool: 'pickaxe', role: 'Base estrutural resistente a Creepers e matéria-prima de ferramentas, fornalhas e stone.' },
    cobbled_deepslate: { blastResistance: 6.0, flammable: false, gravity: false, bestTool: 'pickaxe', role: 'Substitui cobblestone em ferramentas/fornalhas e cria contrastes escuros nobres.' },
    oak_planks: { blastResistance: 3.0, flammable: true, gravity: false, bestTool: 'axe', role: 'Madeira nobre padrão para paredes enxaimel, telhados e bancadas.' },
    spruce_planks: { blastResistance: 3.0, flammable: true, gravity: false, bestTool: 'axe', role: 'Contraste escuro elegante para telhados e pisos.' },
    birch_planks: { blastResistance: 3.0, flammable: true, gravity: false, bestTool: 'axe', role: 'Madeira clara ideal para pisos internos e salas de leitura.' },
    obsidian: { blastResistance: 1200.0, flammable: false, gravity: false, bestTool: 'diamond_pickaxe', role: 'Indestrutível a explosões; exige diamond_pickaxe.' },
    sand: { blastResistance: 0.5, flammable: false, gravity: true, bestTool: 'shovel', role: 'Bloco gravitacional (cai sem suporte!). Fundir 1->1 em glass e 6 glass->16 glass_pane (2.66x rende).' },
    gravel: { blastResistance: 0.6, flammable: false, gravity: true, bestTool: 'shovel', role: 'Bloco gravitacional. Combina 2 gravel + 2 dirt -> 4 coarse_dirt para estradas sem crescer mato!' },
    clay: { blastResistance: 0.6, flammable: false, gravity: false, bestTool: 'shovel', role: 'Encontrada em leitos de rio/pântano; funde em brick (tijolos e vasos).' },
    sugar_cane: { blastResistance: 0.0, flammable: false, gravity: false, bestTool: 'none', role: 'Planta ribeirinha: 3->3 paper -> +leather = book -> +planks = bookshelf (Grande Biblioteca!).' },
    bookshelf: { blastResistance: 1.5, flammable: true, gravity: false, bestTool: 'axe', role: 'Exige 6 planks + 3 books (= 9 sugar_cane + 3 leather); quebra com machado!' },
};

export const FUEL_THERMODYNAMICS = {
    smeltsPerUnit: {
        lava_bucket: 100,
        coal_block: 80,
        dried_kelp_block: 20,
        coal: 8,
        charcoal: 8,
        oak_log_via_charcoal: 8, // 1 tora fundida em charcoal -> 8 itens!
        oak_log_via_4_planks: 6, // 1 tora -> 4 tábuas * 1.5 = 6 itens!
        oak_planks: 1.5,
        bamboo_block: 1.5,
        stick: 0.5,
    },
    stationSpeed: {
        furnace: '1.0x (10s/item — universal)',
        blast_furnace: '2.0x (5s/item — minérios brutos & metais, gasta mesma quantidade de combustível pela metade do tempo)',
        smoker: '2.0x (5s/item — todas as carnes, peixes, batata assada e kelp)',
    },
    goldenRule: 'NUNCA queime tora inteira direto (rende só 1.5)! Converta acácia/tora excedente em charcoal (rende 8 itens = 5.33x energia) ou tábuas (6 itens = 4x)!',
};

// ---------------------------------------------------------------------------
// RODADA 3 — ETOLOGIA ANIMAL, CONSERVAÇÃO & REPRODUÇÃO
// ---------------------------------------------------------------------------

export const ANIMAL_ETHOLOGY = {
    sheep: {
        breedFoods: ['wheat'],
        renewableTool: 'shears',
        yields: ['1-3x wool (shears s/ matar!)', 'mutton'],
        growthTip: 'Ovelhas tosquiadas regeneram lã após comerem grama/gramíneas; preserve >=2 adultos!',
    },
    cow: {
        breedFoods: ['wheat'],
        renewableTool: 'bucket',
        yields: ['milk_bucket (bucket)', 'beef', 'leather (crucial p/ livros & armadura)'],
        growthTip: 'Reproduza casais com trigo antes de abater excedentes (3º+ adulto) para garantir leather contínuo.',
    },
    pig: {
        breedFoods: ['carrot', 'potato', 'beetroot'],
        renewableTool: null,
        yields: ['porkchop'],
        growthTip: 'Aceita carrot/potato (abundantes nos Baús da Guilda!); filhotes crescem em 20 min ou aceleram c/ mesmo alimento.',
    },
    chicken: {
        breedFoods: ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds'],
        renewableTool: null,
        yields: ['egg (5-10 min vivas!)', 'feather', 'chicken (CUIDADO: crus têm risco; assar antes!)'],
        growthTip: 'Reproduza com excesso de sementes da horta.',
    },
    bee: {
        breedFoods: ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'sunflower'],
        renewableTool: 'glass_bottle / shears (c/ campfire embaixo)',
        yields: ['polinização gratuita (+crescimento de plantações!)', 'honeycomb', 'honey_bottle'],
        growthTip: 'NUNCA ataque abelhas! Ao passar com néctar sobre trigo/cenoura/batata, avançam estágios de crescimento.',
    },
    rabbit: { breedFoods: ['carrot', 'golden_carrot', 'dandelion'], renewableTool: null, yields: ['rabbit_hide', 'rabbit', 'rabbit_foot'], growthTip: 'Fugidios; aproxima-se segurando cenoura ou dandelion.' },
    wolf: { breedFoods: ['beef', 'porkchop', 'mutton', 'chicken', 'rotten_flesh'], tameFood: 'bone', yields: ['aliado protetor contra esqueletos e mobs'], growthTip: 'Domar com ossos (bone).' },
    horse: { breedFoods: ['golden_apple', 'golden_carrot'], tameAction: 'montar', yields: ['transporte veloz'], growthTip: 'Cavalos e burros carregam baús/celas.' },
};

export function getBreedingFoodsForAnimal(entityName) {
    const k = String(entityName || '').toLowerCase();
    return ANIMAL_ETHOLOGY[k]?.breedFoods ? [...ANIMAL_ETHOLOGY[k].breedFoods] : [];
}

export function shouldPreserveBreedingPair(speciesAdultCount, isBaby = false, criticalHunger = false) {
    if (isBaby) return true;
    if (criticalHunger) return false;
    return Number(speciesAdultCount || 0) <= 2;
}

// ---------------------------------------------------------------------------
// RODADA 4 — AGRONOMIA & MECÂNICA REAL DE CRESCIMENTO VEGETAL
// ---------------------------------------------------------------------------

export const GROWTH_MECHANICS = {
    alternatingRowsMultiplier: 'Plantar culturas DIFERENTES em fileiras alternadas (ex: trigo | cenoura | batata) DOBRA (2x) a taxa de crescimento; monocultura contígua reduz velocidade pela metade (÷ 2)!',
    irrigationRule: 'Um bloco de água no mesmo nível Y (ex: centro da Horta 5x5) hidrata farmland até 4 blocos em cada eixo (todo o 9x9 ao redor), multiplicando velocidade de crescimento em até 4x.',
    lightRule: 'Lavouras e mudas exigem nível de luz >= 9 acima delas para crescer durante a noite — por isso postes com tocha/lanterna ao redor da Horta mantêm crescimento 24h!',
    sugarCaneRule: 'Cana-de-açúcar só pode ser plantada em grass/dirt/sand ORTOGONALMENTE adjacente à água (mesmo Y). Ao colher, QUEBRE SEMPRE DO 2º BLOCO PARA CIMA (preservando a raiz no chão)!',
    treeGrowthSpace: 'Oak precisa >=5 blocos livres acima e 1 bloco ao redor sem bloqueio; Birch precisa >=6; Dark Oak exige 4 mudas em quadrado 2x2.',
    bonemealCycle: 'Converter excesso de wheat_seeds no Composter gera bone_meal gratuito para amadurecer instantaneamente colheitas e árvores do Bosque!',
};

const ROW_CROP_ROTATION = ['wheat_seeds', 'carrot', 'potato', 'beetroot_seeds'];

/**
 * Seleciona a semente ideal para a coluna `dx` alternando culturas disponíveis para garantir
 * o bônus real 2x de crescimento por fileiras alternadas do Minecraft!
 */
export function chooseAlternatingRowSeed(dx, availableCounts = {}) {
    const avail = ROW_CROP_ROTATION.filter(k => (availableCounts[k] || 0) > 0);
    if (avail.length === 0) return null;
    if (avail.length === 1) return avail[0];
    const col = Math.abs(Math.floor(Number(dx) || 0));
    return avail[col % avail.length];
}

// ---------------------------------------------------------------------------
// MOTOR DE APRENDIZADO CONTÍNUO (`WorldKnowledgeLedger`)
// ---------------------------------------------------------------------------

const DEFAULT_LEDGER_STATE = () => ({
    version: '16.0',
    updated_at: new Date().toISOString(),
    biomes: {},
    materials: {},
    fauna: {},
    agronomy: {},
    agents: {},
    insights: [],
});

export class WorldKnowledgeLedger {
    constructor(botsRootDir = null) {
        this.botsRoot = botsRootDir ? path.resolve(botsRootDir) : path.resolve('./bots');
        this.filePath = path.join(this.botsRoot, 'world_knowledge.json');
        this._lastPersistMs = 0;
        this._lastReadMs = 0;
        this.state = this._load();
    }

    _load() {
        try {
            if (existsSync(this.filePath)) {
                const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8'));
                if (parsed && parsed.biomes && parsed.materials) {
                    return {
                        ...DEFAULT_LEDGER_STATE(),
                        ...parsed,
                        biomes: parsed.biomes || {},
                        materials: parsed.materials || {},
                        fauna: parsed.fauna || {},
                        agronomy: parsed.agronomy || {},
                        agents: parsed.agents || {},
                        insights: Array.isArray(parsed.insights) ? parsed.insights : [],
                    };
                }
            }
        } catch {}
        return DEFAULT_LEDGER_STATE();
    }

    _refreshIfStale() {
        const now = Date.now();
        if (now - this._lastReadMs < 2500) return;
        this._lastReadMs = now;
        try {
            if (!existsSync(this.filePath)) return;
            const disk = JSON.parse(readFileSync(this.filePath, 'utf-8'));
            if (!disk || !disk.agents) return;
            for (const [bName, bObj] of Object.entries(disk.biomes || {})) {
                if (!this.state.biomes[bName]) this.state.biomes[bName] = bObj;
            }
            for (const [mName, mObj] of Object.entries(disk.materials || {})) {
                const cur = this.state.materials[mName];
                if (!cur || (mObj.totalCount || 0) > (cur.totalCount || 0)) this.state.materials[mName] = mObj;
            }
            for (const [fName, fObj] of Object.entries(disk.fauna || {})) {
                const cur = this.state.fauna[fName];
                if (!cur || (fObj.events || 0) > (cur.events || 0)) this.state.fauna[fName] = fObj;
            }
            for (const [aName, aObj] of Object.entries(disk.agronomy || {})) {
                const cur = this.state.agronomy[aName];
                if (!cur || (aObj.events || 0) > (cur.events || 0)) this.state.agronomy[aName] = aObj;
            }
            for (const [agName, agObj] of Object.entries(disk.agents || {})) {
                const cur = this.state.agents[agName];
                if (!cur || (agObj.xp || 0) > (cur.xp || 0)) this.state.agents[agName] = agObj;
            }
        } catch {}
    }

    _ensureAgent(agentName) {
        const nm = String(agentName || 'Guild');
        if (!this.state.agents[nm]) {
            this.state.agents[nm] = {
                xp: 0,
                level: 1,
                biomes_xp: 0,
                materials_xp: 0,
                fauna_xp: 0,
                agronomy_xp: 0,
                biomes_visited: [],
                discoveries: 0,
            };
        }
        return this.state.agents[nm];
    }

    _awardXp(agentName, domainField, deltaXp) {
        const ag = this._ensureAgent(agentName);
        const add = Math.max(1, Math.round(Number(deltaXp) || 1));
        ag[domainField] = (ag[domainField] || 0) + add;
        ag.xp = (ag.xp || 0) + add;
        const prevLevel = ag.level || 1;
        ag.level = 1 + Math.floor(Math.sqrt(ag.xp / 18));
        return { prevLevel, newLevel: ag.level, leveledUp: ag.level > prevLevel };
    }

    _pushInsight(text) {
        const clean = String(text || '').trim().slice(0, 220);
        if (!clean) return;
        if (!this.state.insights.includes(clean)) {
            this.state.insights.push(clean);
            if (this.state.insights.length > 32) {
                this.state.insights = this.state.insights.slice(-32);
            }
        }
    }

    persist(force = false) {
        const now = Date.now();
        if (!force && now - this._lastPersistMs < 3500) return;
        this._lastPersistMs = now;
        try {
            mkdirSync(this.botsRoot, { recursive: true });
            this.state.updated_at = new Date().toISOString();
            const tmp = `${this.filePath}.${process.pid}.tmp`;
            writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf-8');
            renameSync(tmp, this.filePath);
        } catch {}
    }

    recordBiomeObservation(agentName, biomeName, pos = null, nearbyResources = [], nearbyAnimals = []) {
        this._refreshIfStale();
        const bKey = String(biomeName || 'unknown').toLowerCase().trim().replace(/^minecraft:/, '');
        if (!bKey || bKey === 'unknown') return { isNewBiome: false, leveledUp: false };
        const nowSec = Math.floor(Date.now() / 1000);
        let isNewBiome = false;
        if (!this.state.biomes[bKey]) {
            isNewBiome = true;
            this.state.biomes[bKey] = {
                first_discovered_by: agentName || 'Guild',
                first_seen_ts: nowSec,
                visits: 0,
                sample_pos: pos ? { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) } : null,
                observed_resources: [],
                observed_fauna: [],
            };
        }
        const entry = this.state.biomes[bKey];
        entry.visits = (entry.visits || 0) + 1;
        entry.last_seen_ts = nowSec;
        for (const r of (nearbyResources || []).slice(0, 12)) {
            if (r && !entry.observed_resources.includes(r) && entry.observed_resources.length < 24) {
                entry.observed_resources.push(r);
            }
        }
        for (const a of (nearbyAnimals || []).slice(0, 10)) {
            if (a && !entry.observed_fauna.includes(a) && entry.observed_fauna.length < 16) {
                entry.observed_fauna.push(a);
            }
        }

        const ag = this._ensureAgent(agentName);
        const firstForAgent = !ag.biomes_visited.includes(bKey);
        if (firstForAgent) {
            ag.biomes_visited.push(bKey);
            ag.discoveries = (ag.discoveries || 0) + 1;
        }
        const xpInfo = this._awardXp(agentName, 'biomes_xp', isNewBiome ? 18 : firstForAgent ? 10 : 1);
        if (isNewBiome) {
            const prof = resolveBiomeProfile(bKey);
            this._pushInsight(`${agentName} mapeou bioma ${bKey} (${prof.climate}): ${prof.constructionTip}`);
        }
        this.persist(isNewBiome || firstForAgent);
        return { isNewBiome, firstForAgent, ...xpInfo };
    }

    recordMaterialLearning(agentName, itemName, actionKind = 'crafted', pos = null, qty = 1) {
        this._refreshIfStale();
        const key = String(itemName || '').toLowerCase().trim();
        if (!key) return null;
        const n = Math.max(1, Math.round(Number(qty) || 1));
        if (!this.state.materials[key]) {
            this.state.materials[key] = {
                totalCount: 0,
                actions: {},
                minY: null,
                maxY: null,
                first_learned_by: agentName || 'Guild',
            };
        }
        const m = this.state.materials[key];
        const firstEver = m.totalCount === 0;
        m.totalCount += n;
        m.actions[actionKind] = (m.actions[actionKind] || 0) + n;
        if (pos && Number.isFinite(Number(pos.y))) {
            const yVal = Math.round(Number(pos.y));
            m.minY = m.minY === null ? yVal : Math.min(m.minY, yVal);
            m.maxY = m.maxY === null ? yVal : Math.max(m.maxY, yVal);
        }
        const xpGain = firstEver ? 12 : actionKind === 'smelted' ? Math.min(8, n * 2) : Math.min(6, n);
        const xpInfo = this._awardXp(agentName, 'materials_xp', xpGain);
        if (firstEver) {
            const sci = MATERIAL_SCIENCE[key]?.role || ORE_STRATA_GUIDE[key]?.tip || `Dominado em ${actionKind}`;
            this._pushInsight(`${agentName} dominou material ${key} (${actionKind}): ${sci}`);
        }
        this.persist(firstEver);
        return { firstEver, ...xpInfo };
    }

    recordFaunaLearning(agentName, species, eventKind = 'spotted', biomeName = 'plains', qty = 1) {
        this._refreshIfStale();
        const sp = String(species || '').toLowerCase().trim();
        if (!sp) return null;
        const n = Math.max(1, Math.round(Number(qty) || 1));
        if (!this.state.fauna[sp]) {
            this.state.fauna[sp] = { events: 0, bred: 0, sheared: 0, harvested: 0, biomes: [] };
        }
        const f = this.state.fauna[sp];
        const firstEver = f.events === 0;
        f.events += n;
        if (eventKind === 'bred') f.bred += n;
        else if (eventKind === 'sheared') f.sheared += n;
        else if (eventKind === 'harvested_surplus') f.harvested += n;
        if (biomeName && !f.biomes.includes(biomeName) && f.biomes.length < 12) f.biomes.push(biomeName);
        const xpGain = eventKind === 'bred' ? 12 * n : eventKind === 'sheared' ? 8 * n : firstEver ? 8 : 2;
        const xpInfo = this._awardXp(agentName, 'fauna_xp', xpGain);
        if (eventKind === 'bred' || eventKind === 'sheared' || firstEver) {
            this._pushInsight(`${agentName} praticou ${eventKind} em ${sp} (${biomeName})`);
        }
        this.persist(firstEver || eventKind === 'bred' || eventKind === 'sheared');
        return { firstEver, ...xpInfo };
    }

    recordAgronomyLearning(agentName, cropOrTree, eventKind = 'mature_harvested', qty = 1) {
        this._refreshIfStale();
        const cr = String(cropOrTree || '').toLowerCase().trim();
        if (!cr) return null;
        const n = Math.max(1, Math.round(Number(qty) || 1));
        if (!this.state.agronomy[cr]) {
            this.state.agronomy[cr] = { events: 0, planted: 0, harvested: 0, bonemealed: 0 };
        }
        const a = this.state.agronomy[cr];
        const firstEver = a.events === 0;
        a.events += n;
        if (eventKind.includes('planted')) a.planted += n;
        if (eventKind.includes('harvested')) a.harvested += n;
        if (eventKind.includes('bonemeal')) a.bonemealed += n;
        const xpGain = eventKind === 'alternating_row_planted' ? Math.min(14, n * 3) : Math.min(10, n * 2);
        const xpInfo = this._awardXp(agentName, 'agronomy_xp', xpGain);
        if (eventKind === 'alternating_row_planted' || eventKind === 'cane_top_harvested') {
            this._pushInsight(`${agentName} aplicou ${eventKind} em ${cr} (${n}x)`);
        }
        this.persist(firstEver || eventKind === 'alternating_row_planted');
        return { firstEver, ...xpInfo };
    }

    getAgentMasterySummary(agentName) {
        this._refreshIfStale();
        const ag = this._ensureAgent(agentName);
        return {
            agent: agentName,
            level: ag.level || 1,
            xp: ag.xp || 0,
            biomesKnown: Object.keys(this.state.biomes).length,
            materialsKnown: Object.keys(this.state.materials).length,
            faunaKnown: Object.keys(this.state.fauna).length,
            agronomyKnown: Object.keys(this.state.agronomy).length,
            breakdown: {
                biomes_xp: ag.biomes_xp || 0,
                materials_xp: ag.materials_xp || 0,
                fauna_xp: ag.fauna_xp || 0,
                agronomy_xp: ag.agronomy_xp || 0,
            },
        };
    }

    formatCompactEcoHUD(agentName, biomeName = 'plains', pos = null) {
        const s = this.getAgentMasterySummary(agentName);
        const prof = resolveBiomeProfile(biomeName);
        const yStr = pos && Number.isFinite(Number(pos.y)) ? `Y=${Math.round(Number(pos.y))}` : 'Y=64';
        let tip = prof.constructionTip;
        if (pos && Number(pos.y) <= 40) {
            tip = 'Subterrâneo: pico Ferro Y=16, Diamante seguro em Y=-53/-54!';
        } else if (prof.id === 'river') {
            tip = 'Rio Sul: colha areia, clay e cana do 2º bloco p/ cima!';
        }
        return `- EcoMind(Lv.${s.level} XP=${s.xp} | Biomas=${s.biomesKnown} Mat=${s.materialsKnown} Fauna=${s.faunaKnown} Agro=${s.agronomyKnown}): Bioma=${prof.id}(${yStr}) | ${tip}`;
    }

    queryCodex(topic = '', agentName = 'Guild') {
        this._refreshIfStale();
        const q = String(topic || '').toLowerCase().trim();
        const summary = this.getAgentMasterySummary(agentName);
        const survey = loadTerrainSurveySummary();

        if (!q || q === 'resumo' || q === 'aprendizado' || q === 'stats') {
            const topMat = Object.entries(this.state.materials)
                .sort((a, b) => (b[1].totalCount || 0) - (a[1].totalCount || 0))
                .slice(0, 6)
                .map(([k, v]) => `${k}(${v.totalCount}${v.minY !== null ? ` Y=${v.minY}..${v.maxY}` : ''})`)
                .join(', ') || 'nenhum ainda';
            const topInsights = this.state.insights.slice(-3).join(' | ') || 'explorando mundo';
            return [
                `CODEX & SABEDORIA (${agentName} Lv.${summary.level}, XP=${summary.xp}):`,
                `- Conhecidos pela Guilda: Biomas=${Object.keys(this.state.biomes).join(',') || 'plains'} | Materiais=${summary.materialsKnown} | Fauna=${summary.faunaKnown} | Agronomia=${summary.agronomyKnown}`,
                `- Materiais mais praticados: ${topMat}`,
                `- Regiões do Sítio Grande (r=${survey.radius}): N=${survey.sectorHints.N || '?'} | S=${survey.sectorHints.S || '?'} | L=${survey.sectorHints.E || '?'} | O=${survey.sectorHints.W || '?'}`,
                `- Insights recentes: ${topInsights}`,
                `- Tópicos detalhados: !consultCodex("biomas"), "materiais", "animais", "plantacoes", "crescimento" ou nome de item/bioma.`,
            ].join('\n');
        }

        if (q === 'biomas' || q === 'bioma' || q === 'geologia' || q === 'minerios') {
            const strata = Object.entries(ORE_STRATA_GUIDE)
                .map(([k, v]) => `  * ${k}: pico Y=${v.peakY} (${v.surfaceSubY}), mín ${v.minTool}`)
                .join('\n');
            const visited = Object.keys(this.state.biomes).join(', ') || 'plains';
            return [
                `CODEX RODADA 1 — BIOMAS & ESTRATOS Y:`,
                `- Biomas mapeados nesta partida: ${visited}`,
                `- Raio 300 ao redor de (-5,218): ${survey.topBiomes}`,
                `- Estratos Minerais 1.18–26.4:\n${strata}`,
            ].join('\n');
        }

        if (q === 'materiais' || q === 'material' || q === 'combustivel' || q === 'fornalha') {
            const fuels = Object.entries(FUEL_THERMODYNAMICS.smeltsPerUnit)
                .map(([k, v]) => `${k}:${v}x`)
                .join(', ');
            const mats = Object.entries(MATERIAL_SCIENCE)
                .slice(0, 7)
                .map(([k, v]) => `  * ${k} (resist=${v.blastResistance}, grav=${v.gravity}): ${v.role}`)
                .join('\n');
            return [
                `CODEX RODADA 2 — CIÊNCIA DOS MATERIAIS & TERMODINÂMICA:`,
                `- Regra de ouro térmica: ${FUEL_THERMODYNAMICS.goldenRule}`,
                `- Rendimentos por unidade: ${fuels}`,
                `- Estações 2x: ${FUEL_THERMODYNAMICS.stationSpeed.blast_furnace} | ${FUEL_THERMODYNAMICS.stationSpeed.smoker}`,
                `- Materiais-chave:\n${mats}`,
            ].join('\n');
        }

        if (q === 'animais' || q === 'animal' || q === 'fauna' || q === 'pecuaria') {
            const lines = Object.entries(ANIMAL_ETHOLOGY)
                .map(([k, v]) => `  * ${k}: reproduz com [${v.breedFoods.join(', ')}]${v.renewableTool ? ` | renovável via ${v.renewableTool}` : ''} -> ${v.growthTip}`)
                .join('\n');
            return `CODEX RODADA 3 — ETOLOGIA ANIMAL & CONSERVAÇÃO (preserve sempre >= 2 adultos por espécie!):\n${lines}`;
        }

        if (q === 'plantacoes' || q === 'crescimento' || q === 'agro' || q === 'agricultura' || q === 'horta') {
            return [
                `CODEX RODADA 4 — AGRONOMIA & CRESCIMENTO ACELERADO:`,
                `- Bônus 2x Fileiras Alternadas: ${GROWTH_MECHANICS.alternatingRowsMultiplier}`,
                `- Irrigação 4x: ${GROWTH_MECHANICS.irrigationRule}`,
                `- Luz 24h: ${GROWTH_MECHANICS.lightRule}`,
                `- Cana-de-açúcar: ${GROWTH_MECHANICS.sugarCaneRule}`,
                `- Compostagem & Silvicultura: ${GROWTH_MECHANICS.bonemealCycle} ${GROWTH_MECHANICS.treeGrowthSpace}`,
            ].join('\n');
        }

        // V25.0: Acesso direto aos 310 Referenciais Web, 10 Rodadas Sociais e 30 Rodadas de Construção & Iluminação!
        if (q.includes('referencia') || q.includes('catalogo') || q.includes('300')) {
            return queryReferenceCatalog(q.replace(/referencias?|catalogo|300/g, '').trim(), 6);
        }
        if (q.includes('telhado') || q.includes('roof') || q.includes('beiral') || q.includes('a-frame')) {
            const rules = BUILDING_ROUNDS_V25.filter((r) => r.category === 'telhados').map((r) => `  * [${r.id}] ${r.title}: ${r.rule}`).join('\n');
            return `ENGENHARIA DE TELHADOS V25.0 (${WEB_REFERENCE_CATALOG_300.length} refs):\n${rules}\n${queryReferenceCatalog('roof_architecture', 3)}`;
        }
        if (q.includes('tocha') || q.includes('lanterna') || q.includes('espacamento') || q.includes('luz')) {
            const rules = BUILDING_ROUNDS_V25.filter((r) => r.category === 'tochas').map((r) => `  * [${r.id}] ${r.title}: ${r.rule}`).join('\n');
            return `FÍSICA DE ILUMINAÇÃO & ESPAÇAMENTO MANHATTAN V25.0 (Mina=${LIGHTING_PHYSICS_V25.optimalSpacing.mine_3x3}m, RuaZigZag=${LIGHTING_PHYSICS_V25.optimalSpacing.road_5m_zigzag}m, Malha=${LIGHTING_PHYSICS_V25.optimalSpacing.plaza_open}m):\n${rules}`;
        }
        if (q.includes('rua') || q.includes('estrada') || q.includes('avenida') || q.includes('ponte')) {
            const rules = BUILDING_ROUNDS_V25.filter((r) => r.category === 'ruas').map((r) => `  * [${r.id}] ${r.title}: ${r.rule}`).join('\n');
            return `ENGENHARIA VIÁRIA V25.0:\n${rules}\n${queryReferenceCatalog('roads_bridges', 3)}`;
        }
        if (q.includes('decoracao') || q.includes('paisagismo') || q.includes('jardim') || q.includes('praca')) {
            const rules = BUILDING_ROUNDS_V25.filter((r) => r.category === 'decoracao').map((r) => `  * [${r.id}] ${r.title}: ${r.rule}`).join('\n');
            return `DECORAÇÃO & PAISAGISMO V25.0:\n${rules}\n${queryReferenceCatalog('decoration_plazas', 3)}`;
        }
        if (q.includes('sociedade') || q.includes('grandes_objetivos') || q.includes('civilizacao')) {
            const sLines = SOCIETY_ROUNDS_V25.map((s) => `  * [${s.id}] ${s.title}: ${s.focus}`).join('\n');
            return `10 RODADAS DE VIVÊNCIA EM SOCIEDADE V25.0:\n${sLines}`;
        }
        if (q.includes('estrutura') || q.includes('engenharia') || q.includes('boas_praticas') || q.includes('fundacao') || q.includes('drenagem') || q.includes('iluminacao')) {
            return [
                'CODEX RODADA 5 — ESTRUTURA, ENGENHARIA & BOAS PRÁTICAS SURVIVAL:',
                `- ${STRUCTURAL_BEST_PRACTICES.foundations}`,
                `- ${STRUCTURAL_BEST_PRACTICES.tripartitePalette}`,
                `- ${STRUCTURAL_BEST_PRACTICES.antiSpawnLighting}`,
                `- ${STRUCTURAL_BEST_PRACTICES.safeHydraulics}`,
                `- ${STRUCTURAL_BEST_PRACTICES.modularStorage}`,
                `- ${STRUCTURAL_BEST_PRACTICES.charcoalBootstrap}`,
            ].join('\n');
        }
        if (q.includes('rotacao') || q.includes('agricultura') || q.includes('comida')) {
            return 'ROTAÇÃO AGRÍCOLA METROPOLITANA: intercale fileiras de trigo + batata (assar em !smartSmelt() para 5 fome/unidade!) + cenoura + beterraba com água a <=4m, tochas noturnas e cana-de-açúcar na margem do Rio Sul (colher só Y>=65 para preservar a raiz).';
        }
        if (BIOME_ATLAS[q] || Object.keys(BIOME_ATLAS).some(b => q.includes(b))) {
            const p = resolveBiomeProfile(q);
            return `BIOMA ${p.id} (${p.climate}, chuva=${p.rain}): árvores=[${p.trees.join(', ')}] | plantas=[${p.plants.join(', ')}] | fauna=[${p.fauna.join(', ')}] | Dica: ${p.constructionTip}`;
        }
        if (ANIMAL_ETHOLOGY[q]) {
            const a = ANIMAL_ETHOLOGY[q];
            return `ANIMAL ${q}: reproduz=[${a.breedFoods.join(', ')}], recurso=${a.yields.join(', ')}, renovável=${a.renewableTool || 'não'} | ${a.growthTip}`;
        }
        if (MATERIAL_SCIENCE[q]) {
            const m = MATERIAL_SCIENCE[q];
            return `MATERIAL ${q}: explosão=${m.blastResistance}, inflamável=${m.flammable}, gravidade=${m.gravity}, ferramenta=${m.bestTool} | ${m.role}`;
        }
        if (ORE_STRATA_GUIDE[q]) {
            const o = ORE_STRATA_GUIDE[q];
            return `MINÉRIO ${q}: Y=${o.minY}..${o.maxY} (pico Y=${o.peakY}), ideal=${o.surfaceSubY}, picareta mín=${o.minTool} | ${o.tip}`;
        }

        const emp = this.state.materials[q];
        if (emp) {
            return `APRENDIZADO EMPÍRICO ${q}: observado ${emp.totalCount}x (Y=${emp.minY ?? '?'}..${emp.maxY ?? '?'}), ações=${JSON.stringify(emp.actions)}.`;
        }
        return this.queryCodex('resumo', agentName);
    }
}

let _sharedLedger = null;
export function getSharedKnowledgeLedger(botsRootDir = null) {
    if (!isAdaptiveMoveEnabled() && !botsRootDir) return null;
    if (!_sharedLedger || (botsRootDir && path.resolve(botsRootDir) !== _sharedLedger.botsRoot)) {
        _sharedLedger = new WorldKnowledgeLedger(botsRootDir);
    }
    return _sharedLedger;
}
