/**
 * UrbanMasterPlan — Prefeitura Municipal, Plano Diretor Urbano (300m) & Catálogo AU-001..AU-100.
 *
 * Módulo folha (zero imports de skills/adaptive_nav/guild_board/agent_mind) para evitar ciclos ESM.
 * Consolidando:
 *   - Designação do Prefeito (`Antigravity`) e 5 Secretarias Municipais;
 *   - Levantamento Topográfico Real de 300 blocos ao redor do Sítio Grande (-5, 64, 218);
 *   - 4 Eixos Estruturantes, 15 Distritos de Zoneamento e Código de Obras v18.0;
 *   - Catálogo completo AU-001..AU-100 de Arquitetura e Urbanismo (100 regras operacionais).
 */

export const MAYOR_AGENT_NAME = 'Antigravity';
export const MAYOR_TITLE = 'Prefeito Metropolitano da República Cooperativa da Nova Alvorada (Raio Operacional 3x = 270m · Plano 700m)';

// =========================================================================
// CANONICAL SPATIAL CONTRACT (Single Source of Truth — v96.0)
// =========================================================================
export const CITY_CENTER = Object.freeze({ x: -5, y: 64, z: 218 });

export const OPERATIONAL_RADIUS_3X = Object.freeze({
    centerX: -5,
    centerY: 64,
    centerZ: 218,
    coreRadius: 90,
    radius: 270,
    minX: -275,
    maxX: 265,
    minZ: -52,
    maxZ: 488,
    minY: -60,
    maxY: 160,
});

export const SITIO_GRANDE_UNDERGROUND_NO_DIG = Object.freeze({
    id: 'sitio_grande_underground_no_dig',
    minX: -24,
    maxX: 24,
    minZ: 196,
    maxZ: 250,
    maxY: 63,
    label: 'Subsolo Protegido do Sítio Grande & Biblioteca (NO-DIG)',
});

export const CORE_VILLAGE_UNDERGROUND_NO_DIG = Object.freeze({
    id: 'core_village_underground_no_dig',
    minX: -72,
    maxX: 74,
    minZ: 190,
    maxZ: 252,
    maxY: 63,
    label: 'Subsolo Protegido da Vila Central (inclui 5 casas, Praça, Mercado, Biblioteca & portal antigo -32,64,206)',
});

export const NORTH_RAVINE_RESERVE = Object.freeze({
    id: 'north_ravine_natural_reserve',
    minX: -14,
    maxX: 28,
    minZ: 162,
    maxZ: 194,
    topY: 64,
    bottomY: 7,
    rimGuardZ: 192,
    label: 'Reserva Natural da Grande Ravina Norte',
});

export const OFFSITE_MINING_DISTRICT = Object.freeze({
    id: 'distrito_mineracao_externo',
    anchor: Object.freeze({ x: -115, y: 64, z: 165 }),
    minX: -145,
    maxX: -90,
    minZ: 135,
    maxZ: 190,
    minY: -54,
    maxY: 85,
    steward: 'Atlas',
    retiredCorePortal: Object.freeze({ x: -32, y: 64, z: 206 }),
    label: 'Distrito de Mineração Externo (Oeste-Noroeste)',
});

export const CASA_VEGA_LOT = Object.freeze({
    id: 'casa_vega_lote',
    owner: 'Vega',
    anchor: Object.freeze({ x: 108, y: 64, z: 228 }),
    door: Object.freeze({ x: 108, y: 64, z: 220 }),
    minX: 100,
    maxX: 116,
    minZ: 220,
    maxZ: 236,
    districtId: 'bairro_jardim_leste_2',
    label: 'Casa Vega — Mirante Paisagístico Leste (Bairro Jardim Leste II)',
});

export function isWithinOperationalRadius3x(x, z) {
    const nx = Number(x);
    const nz = Number(z);
    if (!Number.isFinite(nx) || !Number.isFinite(nz)) return false;
    return (
        nx >= OPERATIONAL_RADIUS_3X.minX &&
        nx <= OPERATIONAL_RADIUS_3X.maxX &&
        nz >= OPERATIONAL_RADIUS_3X.minZ &&
        nz <= OPERATIONAL_RADIUS_3X.maxZ
    );
}

export function isNorthRavineReserve(x, z) {
    const nx = Number(x);
    const nz = Number(z);
    if (!Number.isFinite(nx) || !Number.isFinite(nz)) return false;
    return (
        nx >= NORTH_RAVINE_RESERVE.minX &&
        nx <= NORTH_RAVINE_RESERVE.maxX &&
        nz >= NORTH_RAVINE_RESERVE.minZ &&
        nz <= NORTH_RAVINE_RESERVE.maxZ
    );
}

export function isProtectedUnderground(x, y, z) {
    const nx = Number(x);
    const ny = Number(y);
    const nz = Number(z);
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
        return { protected: false, zone: null, reason: '' };
    }
    if (ny > CORE_VILLAGE_UNDERGROUND_NO_DIG.maxY) {
        return { protected: false, zone: null, reason: '' };
    }
    if (
        nx >= SITIO_GRANDE_UNDERGROUND_NO_DIG.minX &&
        nx <= SITIO_GRANDE_UNDERGROUND_NO_DIG.maxX &&
        nz >= SITIO_GRANDE_UNDERGROUND_NO_DIG.minZ &&
        nz <= SITIO_GRANDE_UNDERGROUND_NO_DIG.maxZ
    ) {
        return {
            protected: true,
            zone: SITIO_GRANDE_UNDERGROUND_NO_DIG.id,
            reason: `Subsolo estrito do Sítio Grande/Biblioteca (${nx},${ny},${nz}) é área NO-DIG! Use o Distrito de Mineração Externo em (-115, 64, 165).`,
        };
    }
    if (
        nx >= CORE_VILLAGE_UNDERGROUND_NO_DIG.minX &&
        nx <= CORE_VILLAGE_UNDERGROUND_NO_DIG.maxX &&
        nz >= CORE_VILLAGE_UNDERGROUND_NO_DIG.minZ &&
        nz <= CORE_VILLAGE_UNDERGROUND_NO_DIG.maxZ
    ) {
        return {
            protected: true,
            zone: CORE_VILLAGE_UNDERGROUND_NO_DIG.id,
            reason: `Subsolo protegido da Vila Central (${nx},${ny},${nz}) — proibido escavar/minerar sob casas, Praça, Mercado ou portal antigo (-32,64,206)! Use o Distrito de Mineração Externo em (-115, 64, 165).`,
        };
    }
    return { protected: false, zone: null, reason: '' };
}

export const METROPOLITAN_VISION_5X = {
    name: 'Plano Diretor Metropolitano 5x — Grande Nova Alvorada',
    center: { x: -5, y: 64, z: 218 },
    baseRadiusBlocks: 300,
    radiusBlocks: 700,
    diameterBlocks: 1400,
    areaMultiplier: 5.44,
    totalPlannedAreaSqBlocks: 1539380,
    macroSectors: [
        { id: 'nucleo_historico', radius: '0..90m', focus: 'Sítio Grande, 5 Casas 10/10, Praça Central, Mercado, Grande Biblioteca (SUBSOLO NO-DIG y<=63; portal antigo selado)' },
        { id: 'anel_urbano_expandido_3x', radius: '90..270m', focus: 'Raio Operacional 3x: Bairro Jardim Leste II & Casa Vega (108,64,228), Vila dos Artesãos Oeste II, Distrito de Mineração Externo (-115,64,165) e Fazenda Cooperativa Sul' },
        { id: 'reserva_natural_ravina_norte', radius: 'x=-14..28, z=162..194', focus: 'Reserva Natural da Grande Ravina Norte: ZERO blocos flutuantes, ZERO muros de cobble, ZERO túneis de rato; mirantes e guarda-corpos naturais' },
        { id: 'orla_comercial_sul', radius: 'z=245..420', focus: 'Portinho Sul, Ponte Monumental do Rio Sul, Grande Cais Comercial e Parque Botânico' },
        { id: 'cinturao_metropolitano', radius: '270..700m', focus: 'Rodoanel Metropolitano, Reservas Florestais Leste/Oeste e Torres de Fronteira (expansão futura)' },
    ],
};

export const MUNICIPAL_SECRETARIATS = {
    Antigravity: {
        role: 'Prefeito & Arquiteto-Chefe do Plano Diretor',
        badge: 'PREFEITO',
        focus: 'Ordens hierárquicas, Zoneamento 3x (270m), proteção do subsolo do Sítio Grande, Praça Central, Avenidas orgânicas e Despachos Municipais',
    },
    Atlas: {
        role: 'Mestre Minerador & Metalurgista da Vila',
        badge: 'MINERADOR',
        focus: 'Mineração EXCLUSIVA no Distrito Externo (-115,64,165) de Ferro, Cobre, Carvão, Ouro, Redstone e Diamante; Forja de Ferramentas/Lanternas (ZERO escavação sob o núcleo!)',
    },
    Flora: {
        role: 'Agrônoma-Chefe, Nutricionista & Jardineira',
        badge: 'SEC-VERDE',
        focus: 'Horta Irrigada 24/24 com Foice/Enxada, Comida Assada em Escala, Pecuária, Mercado e Jardins Floridos',
    },
    Orion: {
        role: 'Zelador-Chefe da Vila (Casas, Asfalto & Calçadas)',
        badge: 'ZELADOR',
        focus: 'Manutenção de TODAS as 6 Casas 10/10 sem furos, Vias em contorno natural, Bosques e Zero Buracos',
    },
    Iris: {
        role: 'Engenheira-Chefe da Vila & Quartermaster',
        badge: 'ENGENHEIRA',
        focus: 'Direção técnica de obras (Pontes, Moinho, Torre, Biblioteca, Mercado), revisão de ordens destrutivas e Logística de 5 Baús Duplos',
    },
    Vega: {
        role: 'Arquiteta Paisagista & Guardiã da Topografia',
        badge: 'PAISAGISTA',
        focus: 'Estradas orgânicas em curvas de nível (sem cortar montanhas!), cura da Ravina Norte, vedação de túneis de rato sob o Sítio Grande, integração com árvores/vales e Casa Vega (108,64,228)',
    },
};

export function isMayor(agentName) {
    return String(agentName || '').trim().toLowerCase() === 'antigravity';
}

export const TOPOGRAPHIC_SURVEY_300M = {
    center: { x: -5, y: 64, z: 218 },
    radiusBlocks: 700,
    metropolitanScale: '5x',
    chunksMapped: 1101,
    metropolitanChunksPlanned: 5980,
    zones: {
        planalto_leste: {
            minX: 28, maxX: 140, minZ: 200, maxZ: 248, baseY: 64,
            soil: 'Planície + Savana seca (desnível 0-1 bloco)',
            use: 'Distrito Cívico Leste (Praça, Mercado), Chalés Flora & Iris e Bosque Leste',
        },
        planalto_oeste: {
            minX: -95, maxX: -28, minZ: 204, maxZ: 268, baseY: 64,
            soil: 'Savana plana contínua',
            use: 'Bairro Residencial Oeste, Mina 3x3, Torre de Vigia e Bosque Oeste',
        },
        grande_ravina_norte: {
            minX: -14, maxX: 28, minZ: 162, maxZ: 194, topY: 64, bottomY: 7,
            soil: 'Cânion profundo de 66 blocos com veios minerais expostos (RESERVA NATURAL)',
            use: 'RESERVA NATURAL PROTEGIDA: proibido bloco flutuante, muro de cobble, túnel de rato ou moradia; apenas limpeza, mirantes de borda e escadaria cênica',
        },
        distrito_mineracao_externo: {
            minX: -145, maxX: -90, minZ: 135, maxZ: 190, baseY: 64,
            soil: 'Terraço/montanha externa Oeste-Noroeste (~122m do núcleo)',
            use: 'ÚNICO Distrito Oficial de Mineração Profunda (-115,64,165); substitui o portal antigo selado (-32,64,206)',
        },
        rio_e_baia_sul: {
            minX: -30, maxX: 70, minZ: 246, maxZ: 280, waterY: 62,
            soil: 'Margem fluvial e várzea de areia/argila',
            use: 'Faixa ripária preservada, Portinho & Píer Sul, cana-de-açúcar e captação hídrica',
        },
        cordilheiras_externas: {
            eastPeakX: [232, 280], westPeakX: [-296, -240], peakY: 115,
            soil: 'Anel montanhoso periférico (103 chunks)',
            use: 'Moldura paisagística natural e horizonte protegido',
        },
    },
};

export const URBAN_STRUCTURAL_AXES = [
    {
        id: 'eixo_historico_central',
        label: 'Eixo Histórico Sítio-Biblioteca',
        bounds: 'x=-22..22, z=198..245',
        width: 5,
        purpose: 'Preservar Casa Grande, Pérgola, 5 Baús Duplos, Horta Leste e Grande Biblioteca (-6,64,240)',
    },
    {
        id: 'eixo_monumental_leste',
        label: 'Avenida Leste & Eixo Cívico',
        bounds: 'z=214..218 (x=5..62) e x=40..44 (z=210..238)',
        width: 5,
        purpose: 'Ligar Sítio Grande à Praça Central (42,64,216), Mercado (42,64,236) e Chalés Leste',
    },
    {
        id: 'eixo_industrial_mineiro_oeste',
        label: 'Avenida Oeste & Circuito Mineiro',
        bounds: 'z=214..218 (x=-62..-15) e x=-58..-54 (z=206..240)',
        width: 5,
        purpose: 'Conectar Sítio Grande ao Portal da Mina 3x3 (-32,64,206) e Bairro Oeste',
    },
    {
        id: 'eixo_panoramico_norte',
        label: 'Alameda Panorâmica Ravina-Colina',
        bounds: 'x=-26..18, z=176..208',
        width: 3,
        purpose: 'Integrar Colina Norte, Torre de Vigia (-26,67,195), Mirante e Escadaria Espiral (6,64->8,185)',
    },
    {
        id: 'rodovia_imperial_leste',
        label: 'Rodovia Imperial Leste (Expansão 5x)',
        bounds: 'z=214..218 (x=62..260)',
        width: 5,
        purpose: 'Prolongar a Avenida Leste conectando o Bairro Jardim Leste II (x=120), Reserva Florestal Leste e Fronteira +260',
    },
    {
        id: 'rodovia_imperial_oeste',
        label: 'Rodovia Imperial Oeste (Expansão 5x)',
        bounds: 'z=214..218 (x=-260..-62)',
        width: 5,
        purpose: 'Prolongar a Avenida Oeste ligando Vila dos Artesãos (-120), Distrito das Forjas (-140) e Fronteira -260',
    },
    {
        id: 'boulevard_fluvial_sul',
        label: 'Boulevard Fluvial & Grande Ponte Sul (Expansão 5x)',
        bounds: 'x=8..12 (z=244..380)',
        width: 5,
        purpose: 'Atravessar o Rio Sul via ponte peatonal conectando Portinho, Grande Fazenda Cooperativa e Cais Comercial',
    },
    {
        id: 'rodoanel_nova_alvorada',
        label: 'Rodoanel Metropolitano da Nova Alvorada (Anel 5x)',
        bounds: 'Anel perimetral r=160..240 ao redor de (-5,64,218)',
        width: 5,
        purpose: 'Interligar os 4 pontos cardeais, Torres de Fronteira e bairros satélites em escala de cidade 5x maior',
    },
];

const BANNED_NOBLE_MATS = ['acacia_planks', 'acacia_stairs', 'acacia_door', 'acacia_slab', 'acacia_log', 'dirt_pillar'];

export const MASTER_PLAN_DISTRICTS = [
    {
        id: 'residencial_casa', minX: -15, maxX: 5, minZ: 215, maxZ: 231, label: 'Sítio Grande (Casa Principal & 6 Camas)',
        protected: true, maxHeight: 74, minSetback: 4, roadHierarchy: 'nucleo_historico',
        allowedPalette: ['oak_log', 'oak_planks', 'stone_bricks', 'cobblestone', 'glass_pane'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Antigravity', recommendedCmd: '!renovateSitioGrande()',
    },
    {
        id: 'industrial_baus', minX: -12, maxX: 4, minZ: 204, maxZ: 214, label: 'Pérgola Industrial & 5 Baús Duplos',
        protected: true, maxHeight: 72, minSetback: 2, roadHierarchy: 'alameda_3m',
        allowedPalette: ['oak_log', 'oak_slab', 'cobblestone', 'stone_bricks', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Iris', recommendedCmd: '!organizeGuildDoubleChests()',
    },
    {
        id: 'agricola_horta', minX: 6, maxX: 22, minZ: 210, maxZ: 226, label: 'Horta Comunitária Irrigada',
        protected: true, maxHeight: 68, minSetback: 3, roadHierarchy: 'alameda_3m',
        allowedPalette: ['oak_fence', 'farmland', 'oak_log', 'composter', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Flora', recommendedCmd: '!buildCommunityFarm(14, 64, 218)',
    },
    {
        id: 'paisagismo_colina', minX: -22, maxX: -8, minZ: 192, maxZ: 208, label: 'Colina Norte & Canteiros',
        protected: true, maxHeight: 75, minSetback: 4, roadHierarchy: 'trilha_parque',
        allowedPalette: ['grass_block', 'oak_fence', 'lantern', 'poppy', 'cornflower'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Antigravity', recommendedCmd: '!cleanFloatingCanopiesAndTerrain(40)',
    },
    {
        id: 'mirante_ravina_norte', minX: -14, maxX: 28, minZ: 162, maxZ: 194, label: 'Reserva Natural da Grande Ravina Norte (Mirantes & Restauração)',
        protected: true, maxHeight: 72, minSetback: 4, roadHierarchy: 'trilha_parque',
        allowedPalette: ['oak_log', 'oak_fence', 'stone_bricks', 'cobblestone_stairs', 'lantern', 'grass_block'],
        bannedMaterials: [...BANNED_NOBLE_MATS, 'cobbled_deepslate'], steward: 'Vega', recommendedCmd: '!clearVillageDebris("ravine_restore")',
    },
    {
        id: 'grande_biblioteca_sitio', minX: -13, maxX: 1, minZ: 235, maxZ: 245, label: 'Grande Biblioteca do Sítio (-6,64,240)',
        protected: false, maxHeight: 73, minSetback: 4, roadHierarchy: 'avenida_5m',
        allowedPalette: ['oak_log', 'oak_planks', 'stone_bricks', 'oak_stairs', 'bookshelf', 'glass_pane', 'oak_door'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Iris', recommendedCmd: '!buildGrandLibrary(-6, 64, 240)',
    },
    {
        id: 'distrito_civico_leste', minX: 34, maxX: 50, minZ: 190, maxZ: 244, label: 'Distrito Cívico Leste (Praça & Mercado)',
        protected: false, maxHeight: 72, minSetback: 4, roadHierarchy: 'avenida_5m',
        allowedPalette: ['stone_bricks', 'polished_andesite', 'oak_planks', 'oak_stairs', 'lantern', 'oak_sign'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Antigravity', recommendedCmd: '!buildCivicSpace("plaza", 42, 64, 216)',
    },
    {
        id: 'bairro_residencial_leste', minX: 53, maxX: 70, minZ: 204, maxZ: 240, label: 'Bairro Residencial Leste (Flora & Iris)',
        protected: false, maxHeight: 72, minSetback: 4, roadHierarchy: 'avenida_5m',
        allowedPalette: ['oak_log', 'birch_log', 'oak_planks', 'birch_planks', 'stone_bricks', 'oak_stairs'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Flora', recommendedCmd: '!buildVillageHouse(58, 64, 210, "Flora")',
    },
    {
        id: 'bairro_residencial_oeste', minX: -66, maxX: -36, minZ: 204, maxZ: 244, label: 'Bairro Residencial Oeste (Antigravity, Atlas & Orion)',
        protected: false, maxHeight: 72, minSetback: 4, roadHierarchy: 'avenida_5m',
        allowedPalette: ['oak_log', 'spruce_log', 'oak_planks', 'spruce_planks', 'stone_bricks', 'cobblestone'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Orion', recommendedCmd: '!buildVillageHouse(-58, 64, 210, "Atlas")',
    },
    {
        id: 'distrito_mineiro_oeste', minX: -36, maxX: -26, minZ: 198, maxZ: 214, label: 'Antigo Portal Mineiro Oeste (-32,64,206) [DESATIVADO/SELADO — Use -115,64,165]',
        protected: true, maxHeight: 72, minSetback: 3, roadHierarchy: 'alameda_3m',
        allowedPalette: ['grass_block', 'dirt', 'stone', 'stone_bricks', 'oak_fence', 'lantern'],
        bannedMaterials: ['acacia_planks', 'acacia_door'], steward: 'Vega', recommendedCmd: '!clearVillageDebris("rat_tunnels")',
    },
    {
        id: 'distrito_mineracao_externo', minX: -145, maxX: -90, minZ: 135, maxZ: 190, label: 'Distrito de Mineração Externo Oficial (-115,64,165)',
        protected: false, maxHeight: 85, minSetback: 5, roadHierarchy: 'alameda_3m',
        allowedPalette: ['oak_log', 'stone_bricks', 'cobblestone', 'cobblestone_stairs', 'lantern'],
        bannedMaterials: ['acacia_planks', 'acacia_door'], steward: 'Atlas', recommendedCmd: '!buildOrganizedMine(-115, 64, 165)',
    },
    {
        id: 'bosque_leste', minX: 72, maxX: 90, minZ: 204, maxZ: 226, label: 'Bosque Sustentável Leste',
        protected: false, maxHeight: 78, minSetback: 4, roadHierarchy: 'trilha_parque',
        allowedPalette: ['oak_sapling', 'birch_sapling', 'spruce_sapling', 'torch', 'grass_block'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Orion', recommendedCmd: '!tendTreeFarm("east")',
    },
    {
        id: 'bosque_oeste', minX: -90, maxX: -72, minZ: 204, maxZ: 226, label: 'Bosque Sustentável Oeste',
        protected: false, maxHeight: 78, minSetback: 4, roadHierarchy: 'trilha_parque',
        allowedPalette: ['oak_sapling', 'birch_sapling', 'spruce_sapling', 'torch', 'grass_block'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Orion', recommendedCmd: '!tendTreeFarm("west")',
    },
    {
        id: 'moinho_agricola', minX: 21, maxX: 27, minZ: 221, maxZ: 227, label: 'Marco Craft Games: Moinho Agrícola (24,64,224)',
        protected: false, maxHeight: 78, minSetback: 4, roadHierarchy: 'alameda_3m',
        allowedPalette: ['oak_log', 'oak_planks', 'white_wool', 'oak_fence', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Flora', recommendedCmd: '!buildLandmark("windmill", 24, 64, 224)',
    },
    {
        id: 'torre_vigia_oeste', minX: -29, maxX: -23, minZ: 192, maxZ: 198, label: 'Marco Craft Games: Torre de Vigia (-26,67,195)',
        protected: false, maxHeight: 82, minSetback: 4, roadHierarchy: 'trilha_parque',
        allowedPalette: ['stone_bricks', 'cobblestone_wall', 'oak_log', 'oak_planks', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Orion', recommendedCmd: '!buildLandmark("watchtower", -26, 67, 195)',
    },
    {
        id: 'portinho_rio_sul', minX: 6, maxX: 14, minZ: 243, maxZ: 254, label: 'Marco Craft Games: Portinho do Rio Sul (10,64,246)',
        protected: false, maxHeight: 72, minSetback: 4, roadHierarchy: 'alameda_3m',
        allowedPalette: ['oak_log', 'oak_planks', 'oak_slab', 'oak_fence', 'barrel', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Iris', recommendedCmd: '!buildLandmark("port", 10, 64, 246)',
    },
    // --- EXPANSÃO METROPOLITANA 5X (10 NOVOS DISTRITOS — RAIO 700m) ---
    {
        id: 'bairro_jardim_leste_2', minX: 95, maxX: 170, minZ: 195, maxZ: 245, label: 'Expansão 3x: Bairro Jardim Leste II (Terraço Paisagístico & Casa Vega)',
        protected: false, maxHeight: 76, minSetback: 6, roadHierarchy: 'avenida_5m',
        allowedPalette: ['oak_log', 'birch_log', 'oak_planks', 'stone_bricks', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Vega', recommendedCmd: '!buildPavedRoad(62, 216, 130, 216, 64)',
    },
    {
        id: 'casa_vega_lote', minX: 100, maxX: 116, minZ: 220, maxZ: 236, label: 'Casa Vega — Mirante Paisagístico Leste (108,64,228)',
        protected: false, maxHeight: 76, minSetback: 4, roadHierarchy: 'trilha_parque',
        allowedPalette: ['oak_log', 'birch_log', 'spruce_planks', 'stone_bricks', 'glass_pane', 'oak_fence', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Vega', recommendedCmd: '!buildVillageHouse(105, 64, 221, "Vega")',
    },
    {
        id: 'vila_artesaos_oeste_2', minX: -170, maxX: -95, minZ: 195, maxZ: 250, label: 'Expansão 5x: Vila dos Artesãos Oeste II',
        protected: false, maxHeight: 76, minSetback: 6, roadHierarchy: 'avenida_5m',
        allowedPalette: ['spruce_log', 'oak_planks', 'stone_bricks', 'cobblestone', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Orion', recommendedCmd: '!buildPavedRoad(-62, 216, -130, 216, 64)',
    },
    {
        id: 'distrito_forjas_siderurgia', minX: -150, maxX: -90, minZ: 140, maxZ: 192, label: 'Expansão 3x: Distrito das Forjas & Siderurgia (adjacente à Mina Externa -115,64,165)',
        protected: false, maxHeight: 78, minSetback: 5, roadHierarchy: 'avenida_5m',
        allowedPalette: ['stone_bricks', 'deepslate_bricks', 'blast_furnace', 'copper_block', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Atlas', recommendedCmd: '!mineResourcesExpedition(12)',
    },
    {
        id: 'grande_fazenda_cooperativa_sul', minX: -40, maxX: 60, minZ: 270, maxZ: 350, label: 'Expansão 5x: Grande Fazenda Cooperativa Sul',
        protected: false, maxHeight: 74, minSetback: 6, roadHierarchy: 'alameda_3m',
        allowedPalette: ['oak_log', 'farmland', 'hay_block', 'oak_fence', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Flora', recommendedCmd: '!husbandryAndBreed()',
    },
    {
        id: 'cidadela_colina_norte', minX: -40, maxX: 40, minZ: 80, maxZ: 155, label: 'Expansão 5x: Cidadela & Farol da Colina Norte',
        protected: false, maxHeight: 92, minSetback: 6, roadHierarchy: 'avenida_5m',
        allowedPalette: ['stone_bricks', 'oak_log', 'oak_planks', 'lantern', 'glass_pane'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Antigravity', recommendedCmd: '!buildLandmark("watchtower", -26, 67, 195)',
    },
    {
        id: 'ponte_cais_comercial_sul', minX: -5, maxX: 30, minZ: 255, maxZ: 320, label: 'Expansão 5x: Grande Ponte & Cais Comercial Sul',
        protected: false, maxHeight: 74, minSetback: 4, roadHierarchy: 'avenida_5m',
        allowedPalette: ['oak_log', 'oak_planks', 'oak_fence', 'stone_bricks', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Iris', recommendedCmd: '!buildFootbridge(10, 250, 10, 274, 64)',
    },
    {
        id: 'reserva_florestal_leste', minX: 175, maxX: 340, minZ: 160, maxZ: 280, label: 'Expansão 5x: Reserva Florestal Sustentável Leste',
        protected: false, maxHeight: 90, minSetback: 8, roadHierarchy: 'trilha_parque',
        allowedPalette: ['oak_sapling', 'birch_sapling', 'spruce_sapling', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Flora', recommendedCmd: '!tendTreeFarm("east")',
    },
    {
        id: 'reserva_florestal_oeste', minX: -340, maxX: -175, minZ: 160, maxZ: 280, label: 'Expansão 5x: Reserva Florestal Sustentável Oeste',
        protected: false, maxHeight: 90, minSetback: 8, roadHierarchy: 'trilha_parque',
        allowedPalette: ['oak_sapling', 'spruce_sapling', 'birch_sapling', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Orion', recommendedCmd: '!tendTreeFarm("west")',
    },
    {
        id: 'estacao_mineral_profunda', minX: -120, maxX: 120, minZ: 40, maxZ: 120, label: 'Expansão 5x: Estação Mineral Profunda (Cobre/Ferro/Diamante)',
        protected: false, maxHeight: 74, minSetback: 5, roadHierarchy: 'alameda_3m',
        allowedPalette: ['stone_bricks', 'cobblestone_stairs', 'oak_log', 'lantern'],
        bannedMaterials: ['acacia_planks', 'acacia_door'], steward: 'Atlas', recommendedCmd: '!mineResourcesExpedition(12)',
    },
    {
        id: 'cinturao_fronteira_700m', minX: -700, maxX: 700, minZ: -480, maxZ: 920, label: 'Expansão 5x: Cinturão Metropolitano & Torres de Fronteira (Raio 700m)',
        protected: false, maxHeight: 115, minSetback: 10, roadHierarchy: 'rodoanel_5m',
        allowedPalette: ['stone_bricks', 'oak_log', 'cobblestone_wall', 'lantern'],
        bannedMaterials: BANNED_NOBLE_MATS, steward: 'Antigravity', recommendedCmd: '!consultMasterPlan("metropole")',
    },
];

export const ARCHITECTURAL_CODE_V18 = {
    plinthFoundation: 'Todo edifício assenta sobre alicerce sólido de stone_bricks/cobblestone (y=63..64) sem blocos flutuantes.',
    cornerColumns: 'Pilares estruturais de tora nobre (*_log) salientes nos 4 cantos, nunca misturando acácia.',
    recessedFacade: 'Paredes enxaimel recuadas em tábuas uniformes com janelas envidraçadas (glass_pane) e venezianas (*_trapdoor).',
    pitchedRoof: 'Telhado A-frame em duas águas com escadas (*_stairs), cumeeira em lajes (*_slab) e beiral +1.',
    roadHierarchy: 'Avenidas principais de 5 blocos e alamedas de 3 blocos seguindo curvas de nível naturais (sem cortes retos em montanhas!).',
    contourRoads: 'Estradas acompanham a elevação natural (surfY) com degraus/lajes ±1, rampas suaves em vales e pontes sobre ravinas/rios.',
    lanternSpacing: 'Postes medievais (2 cercas + lanterna no topo) a cada 7-9 blocos; zero spam aleatório de tochas no gramado.',
    hydraulicSealing: 'Fontes e espelhos d\'água só podem ser preenchidos após vedação 100% da bacia (bordas + sub-base y-1).',
    cliffSetback: 'Qualquer obra próxima à Reserva Natural da Grande Ravina Norte (x=-14..28, z=162..194) exige guarda-corpo natural e zero blocos flutuantes.',
    undergroundProtection: 'Subsolo sob o Sítio Grande (-24..24, 196..250, y<=63) e Vila Central (-72..74, 190..252, y<=63) é NO-DIG absoluto.',
    offsiteMining: 'Toda mineração oficial ocorre exclusivamente no Distrito de Mineração Externo (-115, 64, 165; x=-145..-90, z=135..190).',
};

// 100 Melhorias Concretas de Arquitetura & Urbanismo (AU-001..AU-100, 25 por categoria)
const AU_TEMPLATES = {
    plano_diretor: [
        ['Carta Topográfica 300m', 'Mapear os 1.101 chunks reais separando planaltos secos (Y=64), ravina (minY=7), rio Sul (Y=62) e montanhas.'],
        ['Chefia Executiva do Prefeito', 'Investir Antigravity como Prefeito com visão consolidada de auditoria 3D e estoque da cidade.'],
        ['Secretarias Municipais Temáticas', 'Dividir atribuições entre Gabinete do Prefeito, Obras, Agricultura, Defesa Civil e Cultura.'],
        ['Reserva de Planalto Leste', 'Destinar o patamar x=28..140, z=200..248 para expansão cívica, residencial leste e bosque.'],
        ['Reserva de Planalto Oeste', 'Destinar o patamar x=-95..-28, z=204..268 para casas oeste, mina oficial e bosque.'],
        ['Faixa Non-Aedificandi da Ravina', 'Proibir edificações residenciais na calha da Ravina Norte (x=-8..24, z=168..190).'],
        ['Buffer Ripário do Rio Sul', 'Preservar margem de 4 blocos ao longo de z=246..280 para Portinho, cana-de-açúcar e argila.'],
        ['Tombo Histórico do Sítio Grande', 'Bloquear caixotes e empilhamentos invasivos dentro do perímetro -15..5, z=215..231.'],
        ['Alvará Automático Pré-Bloco', 'Validar cada colocação avulsa via validateUrbanPermit antes de tocar blocos urbanos.'],
        ['Recuo Mínimo Entre Lotes', 'Exigir pelo menos 4 blocos livres ou rua entre casas vizinhas para ventilação e fachada visível.'],
        ['Gabarito Máximo Horizontal', 'Restringir residências a Y<=74 e marcos verticais (Torre/Moinho) ao teto de Y=86.'],
        ['Zonas de Uso Misto Controlado', 'Separar zona industrial de Baús/Fornalhas da ala de dormitórios e camas individuais.'],
        ['Distrito Cívico Centralizado', 'Alinhar Praça Central (42,64,216) e Mercado (42,64,236) ao longo do eixo x=42.'],
        ['Eixo Acadêmico Sul do Sítio', 'Posicionar Grande Biblioteca (-6,64,240) alinhada ao portão traseiro do Sítio Grande.'],
        ['Portão Único de Mineração', 'Concentrar descida mineral no pórtico estruturado 3x3 em (-32,64,206).'],
        ['Cinturão Verde Periférico', 'Posicionar Viveiros Leste (x=74..86) e Oeste (x=-86..-74) fora do miolo construído.'],
        ['Corredores de Segurança Visual', 'Manter linhas de visada abertas entre a Casa Grande, a Praça e o Mirante Norte.'],
        ['Saneamento de Ruínas Antigas', 'Priorizar demolição total da ruína norte da Praça (x=36..48, z=190..202) para reciclagem.'],
        ['Selo Anti-Buraco de Superfície', 'Zerar crateras 1x1 e escavações rasas dentro de todos os distritos urbanos.'],
        ['Abolição de Túneis de Rato 1x2', 'Fechar túneis estreitos irregulares e substituí-los por escadarias iluminadas >= 3x3.'],
        ['Índice de Conformidade do Plano', 'Medir pontuação agregada (0..10) por eixos viários, edificações, bosques e paisagem.'],
        ['Despachos Não-Colidentes do Prefeito', 'Atribuir frentes distintas aos 5 secretários evitando superposição de obras.'],
        ['Proibição de Acácia Remendada', 'Vetar acácia avulsa em bairros de carvalho/bétula/pinheiro mantendo unidade cromática.'],
        ['Banco de Lotes Futuros', 'Prever extensão ordenada para norte (z=192..204 Leste) apenas após notas >= 9.0 no núcleo.'],
        ['Prestação de Contas em Crônica', 'Registrar decretos e boletins da Prefeitura em city_chronicle.md e HUD ao vivo.'],
    ],
    arquitetura: [
        ['Alicerce em Pedra Nobre', 'Executar rodapé de stone_bricks ou cobblestone em todo o perímetro dy=0 das casas e biblioteca.'],
        ['Esqueleto Saliente em Toras', 'Erguer pilares contínuos *_log nos 4 cantos e módulos estruturais antes de fechar paredes.'],
        ['Monocultura de Madeira por Casa', 'Travar 1 família coerente (oak, spruce ou birch) por residência eliminando mistura de tábuas.'],
        ['Rejeição Cirúrgica de Acácia', 'Substituir automaticamente acacia_stairs, acacia_door e acacia_planks por blocos nobres sem abrir vácuo.'],
        ['Troca Atômica 1-por-1 em Paredes', 'Demolir bloco dissonante apenas quando o bloco substituto estiver disponível no inventário.'],
        ['Telhado A-Frame em Duas Águas', 'Construir caimento progressivo dy=3..5 com escadas orientadas por lookDir e cumeeira de lajes.'],
        ['Beiral Saliente (+1 Bloco)', 'Estender o telhado em dz=-1 e dz=+7 nas empenas para sombra arquitetônica e proteção da chuva.'],
        ['Chaminé de Pedra e Mureta', 'Incluir duto em stone_bricks coroado com cobblestone_wall em cada residência completa.'],
        ['Varanda Frontal Acolhedora', 'Garantir degrau de acesso, banco e cobertura leve na entrada principal das moradias.'],
        ['Divisória Interna Funcional', 'Organizar o interior 5x5 em sala-oficina frontal e dormitório reservado nos fundos.'],
        ['Venezianas e Jardineiras de Janela', 'Aplicar trapdoors laterais e flores sob aberturas envidraçadas com glass_pane.'],
        ['Portas Duplas e Simples Alinhadas', 'Assentar portas sobre piso sólido com abertura coerente e livre de obstáculos à frente.'],
        ['Grande Biblioteca em 10 Pilares', 'Estruturar o salão 13x9 com colunata de carvalho, 8 janelões e piso de madeira nobre.'],
        ['Auto-Craft de Porta da Biblioteca', 'Produzir porta de madeira nobre automaticamente quando faltar no inventário da construtora.'],
        ['Acervo Interno de Leitura', 'Dispor até 12 estantes (bookshelf/chiseled_bookshelf), atril central e bancos laterais.'],
        ['Escadaria Espiral 16 Pontos na Ravina', 'Descer da cota Y=64 a Y=8 com núcleo em tora/pedra, degraus de 2 blocos e guarda-corpo.'],
        ['Portal Monumental da Mina 3x3', 'Enquadrar a entrada de mineração com arco em pedra, degraus limpos, placa e iluminação rítmica.'],
        ['Barracas Modulares do Mercado', 'Cobrir postos gêmeos (-3 e +3) com toldos em lajes, baús de troca e lanternas frontais.'],
        ['Torre de Vigia Escalonada DaviGamer', 'Adaptar fundação à topografia da colina oeste com ameias e farol superior.'],
        ['Moinho Agrícola com Pás de Lã', 'Integrar celeiro à Horta Leste com pás em cruz de cerca/lã e barris decorativos.'],
        ['Píer Fluvial sobre Pilares Submersos', 'Apoiar o Portinho do Rio Sul em estacas firmes até o leito do rio com trapiches iluminados.'],
        ['Pérgola Aberta Anti-Congestionamento', 'Substituir salas fechadas de baús por pérgola coberta que permite fluxo paralelo dos 5 agentes.'],
        ['Altura de Pé-Direito Confortável', 'Garantir mínimo de 3 blocos livres internos entre piso e forro/telhado nas oficinas e bibliotecas.'],
        ['Preservação de Mobília Útil', 'Blindar baús, fornalhas, camas individuais, estantes e composteiras durante reformas.'],
        ['Andaimes Zero-Poluição', 'Montar colunas externas temporárias apenas quando necessário e desmontar 100% na descida.'],
    ],
    desenho_urbano: [
        ['Avenidas Principais de 5 Blocos', 'Traçar espinha central em stone_bricks, faixas em gravel/dirt_path e meios-fios laterais.'],
        ['Alamedas Secundárias de 3 Blocos', 'Padronizar ligações de bairros e distrito cívico com largura transitável mínima de 3 blocos.'],
        ['Texturização Orgânica DaviGamer', 'Alternar deterministicamente stone_bricks, cobble, andesite, coarse_dirt e dirt_path nas vias.'],
        ['Continuidade Viária Leste-Oeste', 'Conectar do portão oeste ao bairro -62 e do portão leste até +62 sem descontinuidade.'],
        ['Ramal Sul da Grande Biblioteca', 'Consolidar a Alameda (-8..-4, z=231..245) ligando o portão traseiro do Sítio ao salão de leitura.'],
        ['Drenagem Completa da Praça Central', 'Varrer raio ±9 blocos de cima para baixo (Y=67..63) eliminando alagamentos antes de pavimentar.'],
        ['Vedação Hidráulica de Sub-Base', 'Selar os 8 blocos da borda E suas sub-bases y-1 antes de despejar a água da fonte central.'],
        ['Piso Desenhado em Cruzeta na Praça', 'Combinar anel externo de stone_bricks e miolo geométrico de tábuas nobres no piso 11x11.'],
        ['Bancos Sociais Orientados à Fonte', 'Instalar assentos de escadas (*_stairs) nas 4 faces cardeais voltados ao centro da Praça.'],
        ['Postes de Lanterna com Espaçamento 7m', 'Instalar postes de 2 cercas + lanterna a cada 7 blocos nas avenidas evitando poluição luminosa.'],
        ['Transição Segura em Desníveis', 'Criar degraus suaves onde o terreno varia +-1..2 blocos ao longo de passeios e praças.'],
        ['Rotatória / Contorno da Fonte', 'Orientar navegação entre distritos contornando a bacia da fonte central sem pisar dentro d\'água.'],
        ['Alinhamento Ortogonal de Portões', 'Abrir os 4 portões do Sítio Grande diretamente sobre os eixos das avenidas correspondentes.'],
        ['Sinalização Urbana por Placas Reais', 'Instalar placas de madeira identificando Praça, Grande Biblioteca, Mercado, Mina, Estradas e Casas.'],
        ['Micro-Urbanismo de Calçada (!beautifyCivicDetail)', 'Permitir que os agentes instalem bancos de rua, postes e floreiras ao longo das vias livres.'],
        ['Zonas Livres de Andaimes nas Esquinas', 'Desimpedir cruzamentos entre x=40..44 e z=214..218 para trânsito simultâneo dos bots.'],
        ['Saneamento de Pedras Soltas em Vias', 'Remover cobblestone, granito ou diorito intrusos sobre o leito pavimentado y=64..65.'],
        ['Calçadas Perimetrais em Lotes', 'Envolver casas com saia limpa nivelada que elimina degraus abruptos e buracos junto às paredes.'],
        ['Iluminação de Mercado nas Barracas', 'Posicionar lanternas em postes frontais (Y=66) garantindo visibilidade noturna das bancas.'],
        ['Faróis Cênicos no Mirante Norte', 'Marcar a borda do Mirante da Ravina com lanternas sobre postes de cerca e banco panorâmico.'],
        ['Reaproveitamento de Entulho em Vias', 'Reutilizar pedra e terra removidas de ruínas para pavimentar estradas e fechar crateras.'],
        ['Conexão Porta-Estrada sem Obstáculos', 'Garantir espaço plano de 2 blocos diante de todas as portas e portões de cerca dupla.'],
        ['Separação Clara entre Passeio e Pasto', 'Delimitar horta e currais com cercas contínuas fora do alinhamento das avenidas principais.'],
        ['Prevenção de Congestionamento de Baús', 'Distribuir pontos de entrega entre Pérgola e Mercado Leste (42,64,236).'],
        ['Auditoria Geométrica Pós-Obra', 'Mensurar porcentagem pavimentada, luzes e buracos remanescentes em cada avenida nomeada.'],
    ],
    paisagismo_patrimonio: [
        ['Quatro Árvores Ornamentais na Praça', 'Plantar mudas nos cantos internos da Praça Central em terra fértil devidamente iluminada.'],
        ['Canteiros Floridos Diversificados', 'Alternar poppy, dandelion, cornflower, oxeye_daisy e rose_bush em bordas de praça, casas e vias.'],
        ['Bosques Sustentáveis Grade 4x4', 'Cultivar carvalho, bétula e pinheiro em espaçamento fixo nos Bosques Leste e Oeste.'],
        ['Iluminação Botânica 24h', 'Inserir tochas estratégicas nos viveiros para permitir crescimento contínuo dia e noite.'],
        ['Poda Integral de Troncos Aéreos', 'Detectar troncos órfãos desconectados do solo em toda a árvore (inclusive galhos diagonais de acácia).'],
        ['Desaparecimento Natural de Copas', 'Eliminar pontas aéreas para extinguir blocos de folhas flutuando sobre o Sítio e estradas.'],
        ['Cura de Terreno de Camada Dupla', 'Tampar não apenas o nível y=63 mas o suporte y=62 para evitar reabertura de crateras.'],
        ['Guarda-Corpo Anti-Abismo na Ravina', 'Erguer barreira contínua de cerca/pedra nas bordas externas norte (z=198..199) onde há queda livre.'],
        ['Preservação da Árvore Cerejeira e Jardim', 'Proteger elementos ornamentais históricos do Sítio Grande contra corte indiscriminado.'],
        ['Horta Comunitária em Fileiras Alternadas', 'Combinar trigo, cenoura e batata ao redor de fonte hídrica central para máxima taxa de crescimento.'],
        ['Composteira Orgânica Anexa à Horta', 'Transformar excedente de sementes/plantas em bone_meal para adubar mudas nobres e flores.'],
        ['Cultivo Sustentável de Cana no Rio Sul', 'Colher apenas os segmentos y>=65 preservando as raízes originais à beira d\'água.'],
        ['Descarte Ecológico Fora de Áreas Nobres', 'Nunca despejar blocos feios sobre gramados cívicos, praças ou margens de rio.'],
        ['Floreiras de Fachada e Varanda', 'Embelezar entradas da Biblioteca, Mercado e Chalés com pares simétricos de flores.'],
        ['Banco Panorâmico da Ravina Norte', 'Posicionar escadas orientadas ao abismo no Mirante contemplando a escadaria espiral.'],
        ['Jardins de Bolso (!beautifyCivicDetail)', 'Criar pequenos recantos verdes com muda, lanterna e 3 flores em vãos livres da vila.'],
        ['Harmonia de Materiais Naturais e Minerais', 'Casar troncos descascados/inteiros e pedra lavrada com vegetação nativa sem artificialidade.'],
        ['Replantio Imediato Pós-Colheita', 'Repor 1 muda nobre para cada árvore madura colhida mantendo saldo arbóreo positivo.'],
        ['Proteção de Abelhas e Fauna Polinizadora', 'Respeitar colmeias, flores e pastos produtivos mantendo ecossistema vivo ao redor do Sítio.'],
        ['Borda Limpa do Jardim Leste do Sítio', 'Drenar qualquer poça derramada entre x=6..13, z=217..225 restaurando gramado nivelado.'],
        ['Limpeza Total do Telhado Histórico', 'Manter o telhado original da Casa Grande livre de caixotes antigos e blocos soltos.'],
        ['Drenagem e Recuperação de Barrancos', 'Recompor barrancos naturais próximos a estradas sem escavar paredões retos artificiais.'],
        ['Balanço Visual Noturno por Lanternas', 'Preferir lanternas em pontos nobres (praça, biblioteca, mercado, mirante) a tochas no chão.'],
        ['Legibilidade do Patrimônio para Visitantes', 'Permitir que o parceiro humano navegue intuitivamente entre Sítio, Praça, Biblioteca e Mina.'],
        ['Sustentabilidade Geracional da Vila', 'Planejar cada intervenção pensando em beleza duradoura, manutenção simples e estoque renovável.'],
    ],
};

export const URBAN_IMPROVEMENTS_CATALOG_100 = Object.entries(AU_TEMPLATES).flatMap(([category, entries]) =>
    entries.map(([title, rule]) => ({ category, title, rule }))
).map((item, idx) => ({
    id: `AU-${String(idx + 1).padStart(3, '0')}`,
    ...item,
}));

export function getDistrictMasterPlanAt(x, z) {
    const nx = Number(x);
    const nz = Number(z);
    if (!Number.isFinite(nx) || !Number.isFinite(nz)) return null;
    for (const d of MASTER_PLAN_DISTRICTS) {
        if (nx >= d.minX && nx <= d.maxX && nz >= d.minZ && nz <= d.maxZ) {
            return d;
        }
    }
    return null;
}

/**
 * AU-009: Valida alvará urbano para colocação de blocos individuais avulsos (!placeBlockAt).
 */
export function validateUrbanPermit(x, y, z, blockName, actorName = '') {
    const bx = Math.floor(Number(x));
    const by = Math.floor(Number(y));
    const bz = Math.floor(Number(z));
    const blk = String(blockName || '').toLowerCase();

    // Preserva telhado/fachada da Casa Principal contra empilhamento avulso
    if (bx >= -15 && bx <= 5 && bz >= 215 && bz <= 231 && by >= 64) {
        const utilityOk = /(?:torch|lantern|_bed|chest|barrel|furnace|crafting_table|_sign|_door|bookshelf|flower|poppy|dandelion)/i.test(blk);
        if (!utilityOk) {
            return {
                permitted: false,
                districtId: 'residencial_casa',
                reason: `Alvará negado pelo Plano Diretor: proibido colocar ${blk} dentro da Casa Grande (${bx},${by},${bz}). Use os lotes oficiais ou !renovateSitioGrande().`,
            };
        }
    }

    // Protege subsolo do Sítio Grande & Vila Central (NO-DIG y<=63; permite apenas cura/vedação natural)
    const ugProt = isProtectedUnderground(bx, by, bz);
    if (ugProt.protected) {
        const healOk = /^(?:grass_block|dirt|coarse_dirt|stone|cobblestone|stone_bricks|oak_planks|farmland|water|torch|lantern)$/i.test(blk);
        if (!healOk) {
            return {
                permitted: false,
                districtId: ugProt.zone,
                reason: `Alvará negado: ${ugProt.reason} Apenas vedação/cura natural é permitida aqui.`,
            };
        }
    }

    // Protege a Reserva Natural da Grande Ravina Norte contra moradias, muros de cobble aleatórios e pilares
    if (isNorthRavineReserve(bx, bz)) {
        const naturalOrRimOk = /(?:grass_block|dirt|coarse_dirt|stone|stone_bricks|oak_fence|oak_log|cobblestone_stairs|oak_stairs|lantern|poppy|dandelion|cornflower|oxeye_daisy|air)/i.test(blk);
        const bannedInRavine = /(?:_bed|_door|bookshelf|acacia_planks|dirt_pillar|cobbled_deepslate|cobblestone_wall)/i.test(blk);
        if (bannedInRavine || !naturalOrRimOk) {
            return {
                permitted: false,
                districtId: NORTH_RAVINE_RESERVE.id,
                reason: `Alvará negado: Reserva Natural da Grande Ravina Norte (${bx},${by},${bz}) proíbe "${blk}"! Permitidos apenas limpeza, restauração natural, mirantes e guarda-corpos de madeira/stone_bricks.`,
            };
        }
    }

    const district = getDistrictMasterPlanAt(bx, bz);
    if (district && district.bannedMaterials?.includes(blk)) {
        return {
            permitted: false,
            districtId: district.id,
            reason: `Alvará negado em ${district.label}: material "${blk}" banido pela paleta arquitetônica de ${actorName || 'Prefeitura'}. Prefira carvalho/bétula/pinheiro ou stone_bricks.`,
        };
    }
    return { permitted: true, districtId: district?.id || 'externa' };
}

/**
 * Painel executivo consolidado do Prefeito Antigravity sobre o Plano Diretor 300m.
 */
export function computeMasterPlanReport(auditData = {}, ledger = {}, activeMembers = []) {
    const d = auditData?.landscape_defects || {};
    const buildings = Array.isArray(auditData?.buildings) ? auditData.buildings : [];
    const roads = Array.isArray(auditData?.roads) ? auditData.roads : [];
    const findB = (prefix) => buildings.find(b => String(b?.name || '').toLowerCase().includes(prefix.toLowerCase()));

    const plaza = findB('Praça Central');
    const lib = findB('Biblioteca');
    const mkt = findB('Mercado');
    const ravine = findB('Escadaria Ravina');
    const atlasHouse = findB('Casa Atlas');
    const floraHouse = findB('Casa Flora');
    const irisHouse = findB('Casa Iris');
    const antHouse = findB('Casa Antigravity');
    const orionHouse = findB('Casa Orion');
    const vegaHouse = findB('Casa Vega');

    const sitioIssues = Number(d.sitio_pillars_and_spills || 0) + Number(d.sitio_roof_debris || 0);
    const sitioUgCavities = Number(d.sitio_underground_cavities || d.rat_tunnels_under_sitio || 0);
    const ravineArtificial = Number(d.ravine_artificial_blocks || d.ravine_floating_blocks || 0);
    const ruinLeft = Number(d.old_library_ruin_blocks || 0);
    const craters = Number(d.surface_craters || 0);
    const roadAvg = roads.length > 0
        ? roads.reduce((s, r) => s + Number(r.paved_pct || 0), 0) / roads.length
        : 0;
    const avgCity = Number(auditData?.avg_city_score || 0);
    const avgGdmc = Number(auditData?.gdmc_scores?.overall || 0);

    const priority_deficits = [];
    if ((ledger?.total_cooked_food || 0) < 8 && (ledger?.total_smeltable_food || 0) >= 8) {
        priority_deficits.push(`Assar ${ledger.total_smeltable_food} alimentos crus (comida assada=${ledger.total_cooked_food || 0})`);
    }
    if (plaza && ((plaza.water || 0) > 6 || Number(plaza.score || 0) < 9.5)) {
        priority_deficits.push(`Praça Central (${plaza.score}/10, água=${plaza.water || 0})`);
    }
    if (lib && Number(lib.score || 0) < 9.5) {
        priority_deficits.push(`Grande Biblioteca (${lib.score}/10: estantes/telhado/porta)`);
    }
    if (mkt && Number(mkt.score || 0) < 9.0) {
        priority_deficits.push(`Mercado (${mkt.score}/10: lanternas/placa)`);
    }
    if (sitioUgCavities > 0) {
        priority_deficits.push(`Selar ${sitioUgCavities} cavidades/túneis sob o Sítio Grande (NO-DIG)`);
    }
    if (ravineArtificial > 0) {
        priority_deficits.push(`Restaurar Reserva da Ravina Norte (${ravineArtificial} blocos artificiais/flutuantes)`);
    }
    if (sitioIssues > 0) {
        priority_deficits.push(`Sítio Grande (${sitioIssues} pilares/águas/telhado)`);
    }
    if (vegaHouse && Number(vegaHouse.score || 0) < 9.5) {
        priority_deficits.push(`Casa Vega (${vegaHouse.score}/10 em 108,64,228)`);
    }
    if (ravine && Number(ravine.score || 0) < 8.5) {
        priority_deficits.push(`Escadaria Ravina (${ravine.score}/10, prof=${ravine.depth_pct || 0}%)`);
    }
    if (craters > 25) {
        priority_deficits.push(`Curar crateras urbanas (${craters} restantes)`);
    }
    if (roadAvg < 85) {
        priority_deficits.push(`Pavimentar eixos viários (média ${roadAvg.toFixed(1)}%)`);
    }

    const baseScore = avgCity > 0 || avgGdmc > 0
        ? ((avgCity * 0.45) + (avgGdmc * 0.35) + (Math.min(10, roadAvg / 10) * 0.20))
        : 5.0;
    const penalty = Math.min(2.0, (sitioIssues * 0.015) + (ruinLeft * 0.02));
    const master_plan_score = Number(Math.max(0, Math.min(10, baseScore - penalty)).toFixed(2));

    const unfinishedRoad = roads.find(r => Number(r.paved_pct || 0) < 95.0);
    // v97.6: Não despachar Praça Central em loop quando falta ferro (<3) para o balde d'água da fonte.
    const plazaNeedsIronForFountain = Boolean(plaza && (plaza.water ?? 0) <= 6 && (ledger?.total_iron_ingot || 0) < 3 && Number(plaza.score || 0) < 9.5);
    const dispatches_by_citizen = {
        Antigravity: (plaza && (plaza.water || 0) > 6)
            ? { cmd: '!buildCivicSpace("plaza",42,64,216)', mission: 'Conter vazamento da Praça Central', district: 'distrito_civico_leste' }
            : (antHouse && Number(antHouse.score || 10) < 9.0)
                ? { cmd: '!buildVillageHouse(-44,64,224,"Antigravity")', mission: 'Reparar Chalé do Prefeito', district: 'bairro_residencial_oeste' }
                : (sitioIssues > 0
                    ? { cmd: '!renovateSitioGrande()', mission: 'Sítio Grande + Alvará Urbano', district: 'residencial_casa' }
                    : (plaza && !plazaNeedsIronForFountain && Number(plaza.score || 0) < 9.5)
                        ? { cmd: '!buildCivicSpace("plaza",42,64,216)', mission: 'Praça Central 10/10', district: 'distrito_civico_leste' }
                        : (unfinishedRoad
                            ? { cmd: '!buildPavedRoad(5,216,62,216,64)', mission: 'Eixo Leste-Oeste 5m', district: 'distrito_civico_leste' }
                            : { cmd: '!beautifyCivicDetail("auto")', mission: 'Micro-Urbanismo & Monumentos', district: 'distrito_civico_leste' })),
        Atlas: (atlasHouse && Number(atlasHouse.score || 10) < 8.2)
            ? { cmd: '!buildVillageHouse(-58,64,210,"Atlas")', mission: 'Concluir Casa-Oficina Atlas', district: 'bairro_residencial_oeste' }
            : (((ledger?.total_iron_ingot || 0) < 6 || (ledger?.total_coal || 0) < 10 || (ledger?.total_cobblestone || 0) < 32)
                ? { cmd: '!mineResourcesExpedition(10)', mission: 'Mineração no Distrito Externo (-115,64,165) — Ferro/Carvão/Pedra', district: 'distrito_mineracao_externo' }
                : (ravine && Number(ravine.score || 0) < 8.5
                    ? { cmd: '!buildOrganizedMine(-115,64,165)', mission: 'Consolidar Portal Oficial da Mina Externa (-115,64,165)', district: 'distrito_mineracao_externo' }
                    : ((atlasHouse && Number(atlasHouse.score || 10) < 9.9)
                        ? { cmd: '!buildVillageHouse(-58,64,210,"Atlas")', mission: 'Concluir Casa-Oficina Atlas', district: 'bairro_residencial_oeste' }
                        : { cmd: '!mineResourcesExpedition(10)', mission: 'Mineração Externa (-115,64,165) — ZERO escavação no núcleo!', district: 'distrito_mineracao_externo' }))),
        Flora: ((ledger?.total_cooked_food || 0) < 8 && (ledger?.total_smeltable_food || 0) >= 8)
            ? { cmd: '!smartSmelt()', mission: 'Assar estoque alimentar da Guilda', district: 'industrial_baus' }
            : ((ledger?.total_cooked_food || 0) < 6
                ? { cmd: '!huntFoodDaytime()', mission: 'Abastecimento Alimentar de Emergência', district: 'agro_horta' }
                : (floraHouse && Number(floraHouse.score || 10) < 9.9
                    ? { cmd: '!buildVillageHouse(58,64,210,"Flora")', mission: 'Reconstruir Chalé Jardim sem acácia', district: 'bairro_residencial_leste' }
                    : (mkt && Number(mkt.score || 10) < 8.5 && (!plaza || Number(plaza.score || 0) >= 9.0 || plazaNeedsIronForFountain)
                        ? { cmd: '!buildCivicSpace("market",42,64,236)', mission: 'Mercado Comunitário, Placa & Lanternas', district: 'distrito_civico_leste' }
                        : (plazaNeedsIronForFountain
                            ? { cmd: '!husbandryAndBreed()', mission: 'Pecuária & Nutrição (aguardando ferro p/ fonte da Praça)', district: 'agro_horta' }
                            : { cmd: '!buildCivicSpace("plaza",42,64,216)', mission: 'Paisagismo e Flores da Praça', district: 'distrito_civico_leste' })))),
        Orion: ruinLeft > 0
            ? { cmd: '!clearVillageDebris("old_library_ruin")', mission: 'Demolição da Ruína Antiga Norte', district: 'distrito_civico_leste' }
            : (craters > 25
                ? { cmd: '!clearVillageDebris("craters")', mission: 'Operação Zero Crateras Urbanas', district: 'externa' }
                : (orionHouse && Number(orionHouse.score || 10) < 9.9
                    ? { cmd: '!buildVillageHouse(-58,64,234,"Orion")', mission: 'Acabamento Cabana Florestal', district: 'bairro_residencial_oeste' }
                    : { cmd: '!tendTreeFarm("west")', mission: 'Silvicultura Sustentável', district: 'bosque_oeste' })),
        Iris: (lib && Number(lib.score || 10) < 9.5)
            ? { cmd: '!buildGrandLibrary(-6,64,240)', mission: 'Grande Biblioteca 13x9 & Estantes', district: 'grande_biblioteca_sitio' }
            : (irisHouse && Number(irisHouse.score || 10) < 9.9
                ? { cmd: '!buildVillageHouse(58,64,228,"Iris")', mission: 'Ateliê Envidraçado sem acácia', district: 'bairro_residencial_leste' }
                : ((mkt && Number(mkt.score || 10) < 9.0 && (ledger?.total_iron_ingot || 0) >= 1)
                    ? { cmd: '!buildCivicSpace("market",42,64,236)', mission: 'Mercado Comunitário & Lanternas', district: 'distrito_civico_leste' }
                    : ((ravine && Number(ravine.score || 0) < 9.5)
                        ? { cmd: '!buildRavineSpiralStaircase(6,64,185,8)', mission: 'Escadaria Cênica Ravina (sem blocos feios)', district: 'mirante_ravina_norte' }
                        : { cmd: '!buildCivicSpace("market",42,64,236)', mission: 'Mercado Comunitário & Lanternas', district: 'distrito_civico_leste' }))),
        Vega: ((!vegaHouse || Number(vegaHouse.score || 0) < 8.0) && (ledger?.total_logs || 0) >= 6)
            ? { cmd: '!buildVillageHouse(105,64,221,"Vega")', mission: 'Erguer Casa Vega padrão DaviGamer (105..111, z=221..227)', district: 'casa_vega_lote' }
            : ((!vegaHouse || Number(vegaHouse.score || 0) < 8.0) && (ledger?.total_logs || 0) < 6)
                ? { cmd: '!tendTreeFarm("east")', mission: 'Repor madeira nobre no Bosque Leste para Casa Vega', district: 'bosque_leste' }
                : (ravineArtificial > 0
                    ? { cmd: '!clearVillageDebris("ravine_restore")', mission: 'Restaurar Reserva Natural da Ravina Norte', district: 'mirante_ravina_norte' }
                    : (sitioUgCavities > 0
                        ? { cmd: '!clearVillageDebris("rat_tunnels")', mission: 'Selar túneis de rato sob o Sítio Grande', district: 'residencial_casa' }
                        : (!vegaHouse || Number(vegaHouse.score || 0) < 9.5
                            ? { cmd: '!buildVillageHouse(105,64,221,"Vega")', mission: 'Acabamento Casa Vega no Mirante Leste (105..111, z=221..227)', district: 'casa_vega_lote' }
                            : { cmd: '!buildPavedRoad(62,216,108,220,64)', mission: 'Trilha orgânica em curvas de nível até Casa Vega', district: 'bairro_jardim_leste_2' }))),
    };

    const district_status = {
        casa_antigravity: antHouse?.score ?? null,
        casa_atlas: atlasHouse?.score ?? null,
        casa_flora: floraHouse?.score ?? null,
        casa_orion: orionHouse?.score ?? null,
        casa_iris: irisHouse?.score ?? null,
        casa_vega: vegaHouse?.score ?? null,
        plaza: plaza?.score ?? null,
        library: lib?.score ?? null,
        market: mkt?.score ?? null,
        ravine: ravine?.score ?? null,
        sitio_underground_cavities: sitioUgCavities,
        ravine_artificial_blocks: ravineArtificial,
        road_avg_pct: Number(roadAvg.toFixed(1)),
    };

    const coreReadyFor5x = avgCity >= 8.5 && roadAvg >= 60;
    const completedBuildings = buildings.filter((b) => Number(b?.score || 0) >= 9.0).length;
    const completionRatePct = buildings.length > 0 ? Math.round((completedBuildings / buildings.length) * 100) : 0;
    const closestToTen = buildings
        .filter((b) => Number(b?.score || 10) < 9.8)
        .sort((a, b) => Number(b?.score || 0) - Number(a?.score || 0))[0] || null;
    const metropolitan_vision = {
        radius_blocks: METROPOLITAN_VISION_5X.radiusBlocks,
        area_multiplier: METROPOLITAN_VISION_5X.areaMultiplier,
        districts_total: MASTER_PLAN_DISTRICTS.length,
        axes_total: URBAN_STRUCTURAL_AXES.length,
        completed_buildings: completedBuildings,
        completion_rate_pct: completionRatePct,
        closest_to_finish: closestToTen ? `${closestToTen.name} (${closestToTen.score}/10)` : 'Núcleo 100% concluído',
        expansion_phase: coreReadyFor5x ? 'Fase II — Expansão Metropolitana 5x (Rodovias Imperiais, Ponte Sul & Bairros Satélites)' : 'Fase I — Consolidação do Núcleo Histórico',
        next_macro_targets: [
            'Rodovia Imperial Leste (x=62->130)',
            'Rodovia Imperial Oeste (x=-62->-130)',
            'Grande Ponte & Fazenda Sul (z=250->320)',
            'Escadaria Ravina Y=8 & Distrito das Forjas',
        ],
    };

    return {
        mayor: MAYOR_AGENT_NAME,
        master_plan_score,
        priority_deficits,
        district_status,
        dispatches_by_citizen,
        active_citizens: activeMembers.length,
        metropolitan_vision,
        operational_radius_3x: OPERATIONAL_RADIUS_3X,
        protected_underground: { sitio: SITIO_GRANDE_UNDERGROUND_NO_DIG, core: CORE_VILLAGE_UNDERGROUND_NO_DIG },
        ravine_reserve: NORTH_RAVINE_RESERVE,
        offsite_mining_district: OFFSITE_MINING_DISTRICT,
        casa_vega_lot: CASA_VEGA_LOT,
    };
}

/**
 * Consulta estruturada em PT-BR para o comando `!consultMasterPlan(topic)`.
 */
export function queryMasterPlan(topic = 'geral', requesterName = 'Antigravity', auditData = null, ledger = null) {
    const q = String(topic || 'geral').toLowerCase().trim();
    const lines = [];

    if (/(?:prefeito|secretaria|govern|gabinete)/i.test(q)) {
        lines.push(`[PREFEITURA MUNICIPAL] ${MAYOR_TITLE} (${MAYOR_AGENT_NAME}):`);
        for (const [nm, info] of Object.entries(MUNICIPAL_SECRETARIATS)) {
            lines.push(`• [${info.badge}] ${nm}: ${info.role} — ${info.focus}.`);
        }
        return lines.join('\n');
    }

    if (/(?:topograf|ravina|rio|montanha|planalto|300)/i.test(q)) {
        const z = TOPOGRAPHIC_SURVEY_300M.zones;
        lines.push(`[LEVANTAMENTO TOPOGRÁFICO 300m — ${TOPOGRAPHIC_SURVEY_300M.chunksMapped} chunks]:`);
        lines.push(`• Planalto Leste: x=${z.planalto_leste.minX}..${z.planalto_leste.maxX}, z=${z.planalto_leste.minZ}..${z.planalto_leste.maxZ} (${z.planalto_leste.use})`);
        lines.push(`• Planalto Oeste: x=${z.planalto_oeste.minX}..${z.planalto_oeste.maxX}, z=${z.planalto_oeste.minZ}..${z.planalto_oeste.maxZ} (${z.planalto_oeste.use})`);
        lines.push(`• Ravina Norte: x=${z.grande_ravina_norte.minX}..${z.grande_ravina_norte.maxX}, z=${z.grande_ravina_norte.minZ}..${z.grande_ravina_norte.maxZ}, fundo Y=${z.grande_ravina_norte.bottomY} (${z.grande_ravina_norte.use})`);
        lines.push(`• Rio & Baía Sul: z=${z.rio_e_baia_sul.minZ}..${z.rio_e_baia_sul.maxZ} Y=${z.rio_e_baia_sul.waterY} (${z.rio_e_baia_sul.use})`);
        return lines.join('\n');
    }

    if (/(?:eixo|rua|avenida|alameda|via)/i.test(q)) {
        lines.push('[EIXOS ESTRUTURANTES DO PLANO DIRETOR]:');
        for (const ax of URBAN_STRUCTURAL_AXES) {
            lines.push(`• ${ax.label} (${ax.bounds}, largura=${ax.width}m): ${ax.purpose}`);
        }
        return lines.join('\n');
    }

    if (/(?:codigo|arquitetura|obra|regra|paleta)/i.test(q)) {
        lines.push('[CÓDIGO DE OBRAS & ARQUITETURA v18.0]:');
        for (const [k, rule] of Object.entries(ARCHITECTURAL_CODE_V18)) {
            lines.push(`• ${k}: ${rule}`);
        }
        return lines.join('\n');
    }

    if (/(?:metropol|5x|700|expans|rodoanel|macro)/i.test(q)) {
        lines.push(`[VISÃO METROPOLITANA 5X — ${METROPOLITAN_VISION_5X.name}]`);
        lines.push(`• Escala: Raio ${METROPOLITAN_VISION_5X.radiusBlocks}m (${METROPOLITAN_VISION_5X.diameterBlocks}x${METROPOLITAN_VISION_5X.diameterBlocks} = ${METROPOLITAN_VISION_5X.areaMultiplier}x a área anterior) | ${MASTER_PLAN_DISTRICTS.length} distritos | ${URBAN_STRUCTURAL_AXES.length} eixos viários`);
        for (const ms of METROPOLITAN_VISION_5X.macroSectors) {
            lines.push(`• [${ms.radius}] ${ms.id}: ${ms.focus}`);
        }
        return lines.join('\n');
    }

    if (/(?:distrito|zoneamento|zona|lote)/i.test(q)) {
        lines.push(`[ZONEAMENTO DOS ${MASTER_PLAN_DISTRICTS.length} DISTRITOS METROPOLITANOS (5X)]:`);
        for (const d of MASTER_PLAN_DISTRICTS) {
            lines.push(`• ${d.label} [x=${d.minX}..${d.maxX}, z=${d.minZ}..${d.maxZ}] | Resp=${d.steward} | ${d.recommendedCmd}`);
        }
        return lines.join('\n');
    }

    const report = computeMasterPlanReport(auditData || {}, ledger || {}, []);
    const matchedDistrict = MASTER_PLAN_DISTRICTS.find(d =>
        d.id.includes(q) || d.label.toLowerCase().includes(q) || d.steward.toLowerCase() === q
    );
    if (matchedDistrict) {
        return [
            `[DISTRITO DO PLANO DIRETOR: ${matchedDistrict.label}]`,
            `• Limites: x=${matchedDistrict.minX}..${matchedDistrict.maxX}, z=${matchedDistrict.minZ}..${matchedDistrict.maxZ} | Gabarito max Y=${matchedDistrict.maxHeight}`,
            `• Responsável: ${matchedDistrict.steward} | Hierarquia viária: ${matchedDistrict.roadHierarchy}`,
            `• Paleta permitida: ${matchedDistrict.allowedPalette.join(', ')}`,
            `• Comando oficial: ${matchedDistrict.recommendedCmd}`,
        ].join('\n');
    }

    if (/(?:subsolo|no-dig|mina|minera|vega|raio|3x|270)/i.test(q)) {
        lines.push('[CONTRATO ESPACIAL v96.0 — RAIO 3x, PROTEÇÃO SUBTERRÂNEA, MINA EXTERNA & CASA VEGA]:');
        lines.push(`• Raio Operacional 3x: centro (-5,64,218) | r=${OPERATIONAL_RADIUS_3X.radius}m | x=${OPERATIONAL_RADIUS_3X.minX}..${OPERATIONAL_RADIUS_3X.maxX}, z=${OPERATIONAL_RADIUS_3X.minZ}..${OPERATIONAL_RADIUS_3X.maxZ}`);
        lines.push(`• Subsolo NO-DIG (Sítio): x=${SITIO_GRANDE_UNDERGROUND_NO_DIG.minX}..${SITIO_GRANDE_UNDERGROUND_NO_DIG.maxX}, z=${SITIO_GRANDE_UNDERGROUND_NO_DIG.minZ}..${SITIO_GRANDE_UNDERGROUND_NO_DIG.maxZ}, y<=${SITIO_GRANDE_UNDERGROUND_NO_DIG.maxY}`);
        lines.push(`• Subsolo NO-DIG (Vila Central): x=${CORE_VILLAGE_UNDERGROUND_NO_DIG.minX}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxX}, z=${CORE_VILLAGE_UNDERGROUND_NO_DIG.minZ}..${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxZ}, y<=${CORE_VILLAGE_UNDERGROUND_NO_DIG.maxY}`);
        lines.push(`• Reserva Natural Ravina Norte: x=${NORTH_RAVINE_RESERVE.minX}..${NORTH_RAVINE_RESERVE.maxX}, z=${NORTH_RAVINE_RESERVE.minZ}..${NORTH_RAVINE_RESERVE.maxZ}`);
        lines.push(`• Mina Oficial Externa: (${OFFSITE_MINING_DISTRICT.anchor.x},${OFFSITE_MINING_DISTRICT.anchor.y},${OFFSITE_MINING_DISTRICT.anchor.z}) | x=${OFFSITE_MINING_DISTRICT.minX}..${OFFSITE_MINING_DISTRICT.maxX}, z=${OFFSITE_MINING_DISTRICT.minZ}..${OFFSITE_MINING_DISTRICT.maxZ} (portal -32,64,206 SELADO)`);
        lines.push(`• Casa Vega: (${CASA_VEGA_LOT.anchor.x},${CASA_VEGA_LOT.anchor.y},${CASA_VEGA_LOT.anchor.z}) | x=${CASA_VEGA_LOT.minX}..${CASA_VEGA_LOT.maxX}, z=${CASA_VEGA_LOT.minZ}..${CASA_VEGA_LOT.maxZ}`);
        return lines.join('\n');
    }

    const myDispatch = report.dispatches_by_citizen[requesterName] || report.dispatches_by_citizen.Antigravity;
    lines.push(`[PLANO DIRETOR 3x (Raio 270m) / VISÃO 700m — Prefeito ${MAYOR_AGENT_NAME}] Conformidade=${report.master_plan_score}/10 | ${report.metropolitan_vision.expansion_phase}`);
    lines.push(`• Déficits prioritários: ${report.priority_deficits.slice(0, 4).join(' | ') || 'Todos os distritos em conformidade — avançar Expansão 3x!'}`);
    lines.push(`• Ordem para ${requesterName}: ${myDispatch.mission} -> ${myDispatch.cmd}`);
    lines.push('• Tópicos disponíveis: raio | subsolo | mina | vega | metropole | prefeito | topografia | eixos | distritos | codigo_obras | <distrito/nome>');
    return lines.join('\n');
}
