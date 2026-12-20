import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import * as mc from '../../utils/mcdata.js';
import { isAdaptiveMoveEnabled } from '../adaptive_nav.js';
import { computeOptimalLightSpacing, hasNearbyLightSourceManhattan } from '../civilization_architecture_v25.js';


export function getNearestFreeSpace(bot, size=1, distance=8) {
    /**
     * Get the nearest empty space with solid blocks beneath it of the given size.
     **/
    if (isAdaptiveMoveEnabled() || process.env.MINDCRAFT_MOTOR_FIX === '1') {
        const replaceable = new Set([
            'air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'snow',
        ]);
        const interactive = new Set([
            'crafting_table', 'furnace', 'blast_furnace', 'smoker', 'chest', 'trapped_chest', 'barrel', 'anvil',
        ]);
        const botPos = bot.entity.position;
        const candidates = bot.findBlocks({
            matching: (b) => b && replaceable.has(b.name),
            maxDistance: distance,
            count: 600,
        });
        candidates.sort((a, b) => {
            const dyA = Math.abs(a.y - Math.floor(botPos.y));
            const dyB = Math.abs(b.y - Math.floor(botPos.y));
            if ((dyA <= 1) !== (dyB <= 1)) return dyA <= 1 ? -1 : 1;
            const dA = Math.abs(botPos.distanceTo(a.offset(0.5, 0, 0.5)) - 2.3);
            const dB = Math.abs(botPos.distanceTo(b.offset(0.5, 0, 0.5)) - 2.3);
            return dA - dB;
        });
        for (const p of candidates) {
            // Evita colidir com a hitbox atual do próprio bot
            if (
                botPos.x + 0.35 > p.x && botPos.x - 0.35 < p.x + size &&
                botPos.z + 0.35 > p.z && botPos.z - 0.35 < p.z + size &&
                botPos.y + 1.8 > p.y && botPos.y < p.y + 1
            ) {
                continue;
            }
            let valid = true;
            for (let x = 0; x < size && valid; x++) {
                for (let z = 0; z < size; z++) {
                    const top = bot.blockAt(p.offset(x, 0, z));
                    const bottom = bot.blockAt(p.offset(x, -1, z));
                    if (
                        !top || !replaceable.has(top.name) ||
                        !bottom || bottom.boundingBox !== 'block' ||
                        bottom.name.includes('leaves') || interactive.has(bottom.name)
                    ) {
                        valid = false;
                        break;
                    }
                }
            }
            if (valid) return p;
        }
    }

    let empty_pos = bot.findBlocks({
        matching: (block) => {
            return block && block.name == 'air';
        },
        maxDistance: distance,
        count: 1000
    });
    for (let i = 0; i < empty_pos.length; i++) {
        let empty = true;
        for (let x = 0; x < size; x++) {
            for (let z = 0; z < size; z++) {
                let top = bot.blockAt(empty_pos[i].offset(x, 0, z));
                let bottom = bot.blockAt(empty_pos[i].offset(x, -1, z));
                if (!top || !top.name == 'air' || !bottom || bottom.drops.length == 0 || !bottom.diggable) {
                    empty = false;
                    break;
                }
            }
            if (!empty) break;
        }
        if (empty) {
            return empty_pos[i];
        }
    }
}


export function getBlockAtPosition(bot, x=0, y=0, z=0) {
     /**
     * Get a block from the bot's relative position 
     * @param {Bot} bot - The bot to get the block for.
     * @param {number} x - The relative x offset to serach, default 0.
     * @param {number} y - The relative y offset to serach, default 0.
     * @param {number} y - The relative z offset to serach, default 0. 
     * @returns {Block} - The nearest block.
     * @example
     * let blockBelow = world.getBlockAtPosition(bot, 0, -1, 0);
     * let blockAbove = world.getBlockAtPosition(bot, 0, 2, 0); since minecraft position is at the feet
     **/
    let block = bot.blockAt(bot.entity.position.offset(x, y, z));
    if (!block) block = {name: 'air'};
       
    return block;
}


export function getSurroundingBlocks(bot) {
    /**
     * Get the surrounding blocks from the bot's environment.
     * @param {Bot} bot - The bot to get the block for.
     * @returns {string[]} - A list of block results as strings.
     * @example
     **/
    // Create a list of block position results that can be unpacked.
    let res = [];
    res.push(`Block Below: ${getBlockAtPosition(bot, 0, -1, 0).name}`);
    res.push(`Block at Legs: ${getBlockAtPosition(bot, 0, 0, 0).name}`);
    res.push(`Block at Head: ${getBlockAtPosition(bot, 0, 1, 0).name}`);

    return res;
}


export function getFirstBlockAboveHead(bot, ignore_types=null, distance=32) {
     /**
     * Searches a column from the bot's position for the first solid block above its head
     * @param {Bot} bot - The bot to get the block for.
     * @param {string[]} ignore_types - The names of the blocks to ignore.
     * @param {number} distance - The maximum distance to search, default 32.
     * @returns {string} - The fist block above head.
     * @example
     * let firstBlockAboveHead = world.getFirstBlockAboveHead(bot, null, 32);
     **/
    // if ignore_types is not a list, make it a list.
    let ignore_blocks = []; 
    if (ignore_types === null) ignore_blocks = ['air', 'cave_air'];
    else {
        if (!Array.isArray(ignore_types))
            ignore_types = [ignore_types];
        for(let ignore_type of ignore_types) {
            if (mc.getBlockId(ignore_type)) ignore_blocks.push(ignore_type);
        }
    }
    // The block above, stops when it finds a solid block .
    let block_above = {name: 'air'};
    let height = 0
    for (let i = 0; i < distance; i++) {
        let block = bot.blockAt(bot.entity.position.offset(0, i+2, 0));
        if (!block) block = {name: 'air'};
        // Ignore and continue
        if (ignore_blocks.includes(block.name)) continue;
        // Defaults to any block
        block_above = block;
        height = i;
        break;
    }

    if (ignore_blocks.includes(block_above.name)) return 'none';
    
    return `${block_above.name} (${height} blocks up)`;
}


export function getNearestBlocks(bot, block_types=null, distance=8, count=10000) {
    /**
     * Get a list of the nearest blocks of the given types.
     * @param {Bot} bot - The bot to get the nearest block for.
     * @param {string[]} block_types - The names of the blocks to search for.
     * @param {number} distance - The maximum distance to search, default 16.
     * @param {number} count - The maximum number of blocks to find, default 10000.
     * @returns {Block[]} - The nearest blocks of the given type.
     * @example
     * let woodBlocks = world.getNearestBlocks(bot, ['oak_log', 'birch_log'], 16, 1);
     **/
    // if blocktypes is not a list, make it a list
    let block_ids = [];
    if (block_types === null) {
        block_ids = mc.getAllBlockIds(['air']);
    }
    else {
        if (!Array.isArray(block_types))
            block_types = [block_types];
        for(let block_type of block_types) {
            block_ids.push(mc.getBlockId(block_type));
        }
    }
    return getNearestBlocksWhere(bot, block_ids, distance, count);  
}

export function getNearestBlocksWhere(bot, predicate, distance=8, count=10000) {
    /**
     * Get a list of the nearest blocks that satisfy the given predicate.
     * @param {Bot} bot - The bot to get the nearest blocks for.
     * @param {function} predicate - The predicate to filter the blocks.
     * @param {number} distance - The maximum distance to search, default 16.
     * @param {number} count - The maximum number of blocks to find, default 10000.
     * @returns {Block[]} - The nearest blocks that satisfy the given predicate.
     * @example
     * let waterBlocks = world.getNearestBlocksWhere(bot, block => block.name === 'water', 16, 10);
     **/
    const adaptiveSurface = isAdaptiveMoveEnabled() && bot?.entity?.position && bot.entity.position.y >= 58;
    const fetchCount = adaptiveSurface ? Math.max(count, 48) : count;
    let positions = bot.findBlocks({matching: predicate, maxDistance: distance, count: fetchCount});
    if (adaptiveSurface && positions.length > 1) {
        const botPos = bot.entity.position;
        positions.sort((a, b) => {
            const blkA = bot.blockAt(a);
            const name = blkA?.name || '';
            const isOre = name.includes('_ore') || name === 'ancient_debris';
            const penA = (!isOre && a.y < botPos.y - 12) ? 80 : Math.abs(a.y - botPos.y) * 0.6;
            const penB = (!isOre && b.y < botPos.y - 12) ? 80 : Math.abs(b.y - botPos.y) * 0.6;
            return (botPos.distanceTo(a) + penA) - (botPos.distanceTo(b) + penB);
        });
        positions = positions.slice(0, count);
    }
    let blocks = positions.map(position => bot.blockAt(position));
    return blocks;
}


export function getNearestBlock(bot, block_type, distance=16) {
     /**
     * Get the nearest block of the given type.
     * @param {Bot} bot - The bot to get the nearest block for.
     * @param {string} block_type - The name of the block to search for.
     * @param {number} distance - The maximum distance to search, default 16.
     * @returns {Block} - The nearest block of the given type.
     * @example
     * let coalBlock = world.getNearestBlock(bot, 'coal_ore', 16);
     **/
    let blocks = getNearestBlocks(bot, block_type, distance, 1);
    if (blocks.length > 0) {
        return blocks[0];
    }
    return null;
}


export function getNearbyEntities(bot, maxDistance=16) {
    let entities = [];
    for (const entity of Object.values(bot.entities)) {
        const distance = entity.position.distanceTo(bot.entity.position);
        if (distance > maxDistance) continue;
        entities.push({ entity: entity, distance: distance });
    }
    entities.sort((a, b) => a.distance - b.distance);
    let res = [];
    for (let i = 0; i < entities.length; i++) {
        res.push(entities[i].entity);
    }
    return res;
}

export function getNearestEntityWhere(bot, predicate, maxDistance=16) {
    return bot.nearestEntity(entity => predicate(entity) && bot.entity.position.distanceTo(entity.position) < maxDistance);
}


export function isSpectatorObserverUsername(username, bot = null) {
    if (!username) return false;
    if (/^(Observador_|Spectator_|AntigravityEye)/i.test(String(username))) return true;
    const pl = bot?.players?.[username];
    if (pl && pl.gamemode === 3) return true;
    return false;
}

export function getNearbyPlayers(bot, maxDistance) {
    if (maxDistance == null) maxDistance = 16;
    let players = [];
    for (const entity of Object.values(bot.entities)) {
        const distance = entity.position.distanceTo(bot.entity.position);
        if (distance > maxDistance) continue;
        if (
            entity.type == 'player' &&
            entity.username != bot.username &&
            !isSpectatorObserverUsername(entity.username, bot)
        ) {
            players.push({ entity: entity, distance: distance });
        } 
    }
    players.sort((a, b) => a.distance - b.distance);
    let res = [];
    for (let i = 0; i < players.length; i++) {
        res.push(players[i].entity);
    }
    return res;
}

// Helper function to get villager profession from metadata
export function getVillagerProfession(entity) {
    // Villager profession mapping based on metadata
    const professions = {
        0: 'Unemployed',
        1: 'Armorer',
        2: 'Butcher', 
        3: 'Cartographer',
        4: 'Cleric',
        5: 'Farmer',
        6: 'Fisherman',
        7: 'Fletcher',
        8: 'Leatherworker',
        9: 'Librarian',
        10: 'Mason',
        11: 'Nitwit',
        12: 'Shepherd',
        13: 'Toolsmith',
        14: 'Weaponsmith'
    };
    
    if (entity.metadata && entity.metadata[18]) {
        // Check if metadata[18] is an object with villagerProfession property
        if (typeof entity.metadata[18] === 'object' && entity.metadata[18].villagerProfession !== undefined) {
            const professionId = entity.metadata[18].villagerProfession;
            const level = entity.metadata[18].level || 1;
            const professionName = professions[professionId] || 'Unknown';
            return `${professionName} L${level}`;
        }
        // Fallback for direct profession ID
        else if (typeof entity.metadata[18] === 'number') {
            const professionId = entity.metadata[18];
            return professions[professionId] || 'Unknown';
        }
    }
    
    // If we can't determine profession but it's an adult villager
    if (entity.metadata && entity.metadata[16] !== 1) { // Not a baby
        return 'Adult';
    }
    
    return 'Unknown';
}


export function getInventoryCounts(bot) {
    /**
     * Get an object representing the bot's inventory.
     * @param {Bot} bot - The bot to get the inventory for.
     * @returns {object} - An object with item names as keys and counts as values.
     * @example
     * let inventory = world.getInventoryCounts(bot);
     * let oakLogCount = inventory['oak_log'];
     * let hasWoodenPickaxe = inventory['wooden_pickaxe'] > 0;
     **/
    let inventory = {};
    for (const slot of bot.inventory.slots) {
        if (slot != null && slot.name) {
            if (inventory[slot.name] == null) {
                inventory[slot.name] = 0;
            }
            inventory[slot.name] += slot.count;
        }
    }
    return inventory;
}


export function getCraftableItems(bot) {
    /**
     * Get a list of all items that can be crafted with the bot's current inventory.
     * @param {Bot} bot - The bot to get the craftable items for.
     * @returns {string[]} - A list of all items that can be crafted.
     * @example
     * let craftableItems = world.getCraftableItems(bot);
     **/
    let table = getNearestBlock(bot, 'crafting_table');
    if (!table) {
        for (const item of bot.inventory.items()) {
            if (item != null && item.name === 'crafting_table') {
                table = item;
                break;
            }
        }
    }
    let res = [];
    for (const item of mc.getAllItems()) {
        let recipes = bot.recipesFor(item.id, null, 1, table);
        if (recipes.length > 0)
            res.push(item.name);
    }
    return res;
}


export function getPosition(bot) {
    /**
     * Get your position in the world (Note that y is vertical).
     * @param {Bot} bot - The bot to get the position for.
     * @returns {Vec3} - An object with x, y, and x attributes representing the position of the bot.
     * @example
     * let position = world.getPosition(bot);
     * let x = position.x;
     **/
    return bot.entity.position;
}


export function getNearbyEntityTypes(bot) {
    /**
     * Get a list of all nearby mob types.
     * @param {Bot} bot - The bot to get nearby mobs for.
     * @returns {string[]} - A list of all nearby mobs.
     * @example
     * let mobs = world.getNearbyEntityTypes(bot);
     **/
    let mobs = getNearbyEntities(bot, 16);
    let found = [];
    for (let i = 0; i < mobs.length; i++) {
        if (!found.includes(mobs[i].name)) {
            found.push(mobs[i].name);
        }
    }
    return found;
}

export function isEntityType(name) {
    /**
     * Check if a given name is a valid entity type.
     * @param {string} name - The name of the entity type to check.
     * @returns {boolean} - True if the name is a valid entity type, false otherwise.
     */
    return mc.getEntityId(name) !== null;
}

export function getNearbyPlayerNames(bot) {
    /**
     * Get a list of all nearby player names.
     * @param {Bot} bot - The bot to get nearby players for.
     * @returns {string[]} - A list of all nearby players.
     * @example
     * let players = world.getNearbyPlayerNames(bot);
     **/
    let players = getNearbyPlayers(bot, 64);
    let found = [];
    for (let i = 0; i < players.length; i++) {
        if (!found.includes(players[i].username) && players[i].username != bot.username) {
            found.push(players[i].username);
        }
    }
    return found;
}


export function getNearbyBlockTypes(bot, distance=16) {
    /**
     * Get a list of all nearby block names.
     * @param {Bot} bot - The bot to get nearby blocks for.
     * @param {number} distance - The maximum distance to search, default 16.
     * @returns {string[]} - A list of all nearby blocks.
     * @example
     * let blocks = world.getNearbyBlockTypes(bot);
     **/
    let blocks = getNearestBlocks(bot, null, distance);
    let found = [];
    for (let i = 0; i < blocks.length; i++) {
        if (!found.includes(blocks[i].name)) {
            found.push(blocks[i].name);
        }
    }
    return found;
}

export async function isClearPath(bot, target) {
    /**
     * Check if there is a path to the target that requires no digging or placing blocks.
     * @param {Bot} bot - The bot to get the path for.
     * @param {Entity} target - The target to path to.
     * @returns {boolean} - True if there is a clear path, false otherwise.
     */
    let movements = new pf.Movements(bot)
    movements.canDig = false;
    movements.canPlaceOn = false;
    movements.canOpenDoors = false;
    let goal = new pf.goals.GoalNear(target.position.x, target.position.y, target.position.z, 1);
    let path = await bot.pathfinder.getPathTo(movements, goal, 100);
    return path.status === 'success';
}

export function shouldPlaceTorch(bot) {
    if (!bot.modes.isOn('torch_placing') || bot.interrupt_code) return false;
    const pos = getPosition(bot);
    if (isAdaptiveMoveEnabled()) {
        // V25.0 Física Matemática Manhattan (Block Light >= 1) & Proteção Estética de Pisos Nobres:
        //   - Subsolo (y < 58): espaçamento ótimo Manhattan = 9 blocos (economiza ~45% de tochas sem spawn!);
        //   - Superfície (y >= 58): espaçamento Manhattan = 11 blocos e PROIBIDO cravar tochas soltas sobre
        //     pavimento nobre de estradas, praça ou interior de casas (onde a luz vem de postes/lanternas!).
        const block = bot.blockAt(pos);
        const has_torch = bot.inventory?.findInventoryItem?.('torch');
        if (!has_torch || block?.name !== 'air') return false;
        const ground = bot.blockAt(pos.offset(0, -1, 0));
        if (!ground || ground.boundingBox !== 'block') return false;
        if (pos.y >= 58) {
            const gn = String(ground.name || '');
            const isNoblePavedOrFloor = (
                gn === 'stone_bricks' || gn === 'dirt_path' || gn === 'polished_andesite' ||
                gn === 'gravel' || gn.endsWith('_planks') || gn.endsWith('_stairs') || gn.endsWith('_slab')
            );
            if (isNoblePavedOrFloor) return false;
        }
        const minSpacing = computeOptimalLightSpacing(pos.y < 58 ? 'mine_3x3' : 'perimeter_grid', 'torch');
        if (hasNearbyLightSourceManhattan(bot, pos, minSpacing)) return false;
        return true;
    }
    // TODO: check light level instead of nearby torches, block.light is broken
    let nearest_torch = getNearestBlock(bot, 'torch', 6);
    if (!nearest_torch)
        nearest_torch = getNearestBlock(bot, 'wall_torch', 6);
    if (!nearest_torch) {
        const block = bot.blockAt(pos);
        let has_torch = bot.inventory.findInventoryItem('torch');
        return has_torch && block?.name === 'air';
    }
    return false;
}

export function getBiomeName(bot) {
    /**
     * Get the name of the biome the bot is in.
     * @param {Bot} bot - The bot to get the biome for.
     * @returns {string} - The name of the biome.
     * @example
     * let biome = world.getBiomeName(bot);
     **/
    const biomeId = bot.world.getBiome(bot.entity.position);
    return mc.getAllBiomes()[biomeId].name;
}

// =============================================================================
// CONTRATO ESPACIAL CANÔNICO (Plano Diretor 3x — sincronizado com urban_master_plan.js)
// =============================================================================
export const OPERATIONAL_RADIUS_3X = {
    center: { x: -5, y: 64, z: 218 },
    coreRadius: 90,
    radius: 270,
    minX: -275,
    maxX: 265,
    minZ: -52,
    maxZ: 488,
    minY: -60,
    maxY: 160,
};

export const SITIO_GRANDE_UNDERGROUND_NO_DIG = {
    x1: -24,
    x2: 24,
    z1: 196,
    z2: 250,
    maxY: 63,
};

export const CORE_VILLAGE_UNDERGROUND_NO_DIG = {
    x1: -72,
    x2: 74,
    z1: 190,
    z2: 252,
    maxY: 63,
};

export const NORTH_RAVINE_RESERVE = {
    x1: -14,
    x2: 28,
    z1: 162,
    z2: 194,
    topY: 64,
    bottomY: 7,
    rimGuardZ: 192,
};

export const OFFSITE_MINING_DISTRICT = {
    x: -115,
    y: 64,
    z: 165,
    x1: -145,
    x2: -90,
    z1: 135,
    z2: 190,
    minY: -54,
    maxY: 85,
    steward: 'Atlas',
};

export const CASA_VEGA_LOT = {
    name: 'Casa Vega',
    x1: 100,
    x2: 116,
    z1: 220,
    z2: 236,
    houseX1: 105,
    houseX2: 111,
    houseZ1: 221,
    houseZ2: 227,
    anchor: [108, 64, 228],
    door: [108, 64, 220],
    y: 64,
    owner: 'Vega',
};

export function isProtectedUnderground(x, y, z) {
    const bx = Math.floor(Number(x));
    const by = Math.floor(Number(y));
    const bz = Math.floor(Number(z));
    if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz)) {
        return { protected: false, zone: null, reason: '' };
    }
    if (by > CORE_VILLAGE_UNDERGROUND_NO_DIG.maxY) {
        return { protected: false, zone: null, reason: '' };
    }
    if (
        bx >= SITIO_GRANDE_UNDERGROUND_NO_DIG.x1 && bx <= SITIO_GRANDE_UNDERGROUND_NO_DIG.x2 &&
        bz >= SITIO_GRANDE_UNDERGROUND_NO_DIG.z1 && bz <= SITIO_GRANDE_UNDERGROUND_NO_DIG.z2
    ) {
        return {
            protected: true,
            zone: 'sitio_grande_underground_no_dig',
            reason: `PROIBIDO cavar sob o Sítio Grande/Biblioteca (${bx},${by},${bz})! Use o Distrito Minerador Externo (${OFFSITE_MINING_DISTRICT.x}, ${OFFSITE_MINING_DISTRICT.y}, ${OFFSITE_MINING_DISTRICT.z}).`,
        };
    }
    if (
        bx >= CORE_VILLAGE_UNDERGROUND_NO_DIG.x1 && bx <= CORE_VILLAGE_UNDERGROUND_NO_DIG.x2 &&
        bz >= CORE_VILLAGE_UNDERGROUND_NO_DIG.z1 && bz <= CORE_VILLAGE_UNDERGROUND_NO_DIG.z2
    ) {
        return {
            protected: true,
            zone: 'core_village_underground_no_dig',
            reason: `PROIBIDO cavar sob o núcleo da vila (${bx},${by},${bz})! Portal antigo (-32,64,206) está desativado — minere em (${OFFSITE_MINING_DISTRICT.x}, ${OFFSITE_MINING_DISTRICT.y}, ${OFFSITE_MINING_DISTRICT.z}).`,
        };
    }
    return { protected: false, zone: null, reason: '' };
}

export function isNorthRavineReserve(x, z) {
    const bx = Math.floor(Number(x));
    const bz = Math.floor(Number(z));
    if (!Number.isFinite(bx) || !Number.isFinite(bz)) return false;
    return (
        bx >= NORTH_RAVINE_RESERVE.x1 && bx <= NORTH_RAVINE_RESERVE.x2 &&
        bz >= NORTH_RAVINE_RESERVE.z1 && bz <= NORTH_RAVINE_RESERVE.z2
    );
}

export function isInOffsiteMiningDistrict(x, z, y = null) {
    const bx = Math.floor(Number(x));
    const bz = Math.floor(Number(z));
    if (!Number.isFinite(bx) || !Number.isFinite(bz)) return false;
    const inXZ = (
        bx >= OFFSITE_MINING_DISTRICT.x1 && bx <= OFFSITE_MINING_DISTRICT.x2 &&
        bz >= OFFSITE_MINING_DISTRICT.z1 && bz <= OFFSITE_MINING_DISTRICT.z2
    );
    if (!inXZ) return false;
    if (y === null || y === undefined) return true;
    const by = Math.floor(Number(y));
    return by >= OFFSITE_MINING_DISTRICT.minY && by <= OFFSITE_MINING_DISTRICT.maxY;
}

export function isInsideOperationalRadius(x, z, y = null) {
    const bx = Math.floor(Number(x));
    const bz = Math.floor(Number(z));
    if (!Number.isFinite(bx) || !Number.isFinite(bz)) return false;
    const inXZ = (
        bx >= OPERATIONAL_RADIUS_3X.minX && bx <= OPERATIONAL_RADIUS_3X.maxX &&
        bz >= OPERATIONAL_RADIUS_3X.minZ && bz <= OPERATIONAL_RADIUS_3X.maxZ
    );
    if (!inXZ) return false;
    if (y === null || y === undefined) return true;
    const by = Math.floor(Number(y));
    return by >= OPERATIONAL_RADIUS_3X.minY && by <= OPERATIONAL_RADIUS_3X.maxY;
}

const TERRAIN_SKIP_NAMES = new Set([
    'air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass',
    'fern', 'large_fern', 'dead_bush', 'snow', 'dandelion', 'poppy',
    'cornflower', 'oxeye_daisy', 'azure_bluet', 'torch', 'wall_torch', 'lantern',
    'oak_sapling', 'spruce_sapling', 'birch_sapling', 'acacia_sapling', 'cherry_sapling',
    'vine', 'sweet_berry_bush',
]);

/**
 * Descobre a elevação natural real (topo sólido não-folhagem) de uma coluna (x, z).
 * Evita achatar colinas ou cavar trincheiras ao ignorar o relevo real.
 */
export function getSurfaceElevationAt(bot, x, z, refY = 64, maxDelta = 18) {
    if (!bot?.blockAt) return null;
    const bx = Math.floor(Number(x));
    const bz = Math.floor(Number(z));
    const ry = Math.floor(Number(refY) || 64);
    const hi = Math.min(160, ry + Math.max(4, maxDelta));
    const lo = Math.max(-60, ry - Math.max(4, maxDelta));
    let sawAnyLoaded = false;
    for (let ty = hi; ty >= lo; ty--) {
        const b = bot.blockAt(new Vec3(bx, ty, bz));
        if (!b) continue;
        sawAnyLoaded = true;
        const nm = String(b.name || '');
        if (TERRAIN_SKIP_NAMES.has(nm) || nm.endsWith('_leaves')) continue;
        if (nm === 'water' || nm === 'lava') {
            return { y: ty, block: b, name: nm, isWater: nm === 'water', isLava: nm === 'lava', isAirGap: false };
        }
        if (b.boundingBox === 'block' || nm === 'dirt_path' || nm.endsWith('_slab') || nm.endsWith('_stairs')) {
            return { y: ty, block: b, name: nm, isWater: false, isLava: false, isAirGap: false };
        }
    }
    if (!sawAnyLoaded) return null;
    return { y: lo, block: null, name: 'air', isWater: false, isLava: false, isAirGap: true };
}

/**
 * Analisador compacto de terreno e objetos locais para decisões humanas de engenharia e paisagismo.
 * Mede variância de relevo, direção da encosta, árvores, água, área protegida e ravina antes de cavar/construir.
 */
export function analyzeLocalTerrain(bot, cx, cz, radius = 4, refY = 64) {
    const bx = Math.floor(Number(cx));
    const bz = Math.floor(Number(cz));
    const r = Math.max(2, Math.min(10, Math.floor(Number(radius) || 4)));
    const ry = Math.floor(Number(refY) || 64);

    let minY = Infinity;
    let maxY = -Infinity;
    let samples = 0;
    let sumWest = 0, cntWest = 0;
    let sumEast = 0, cntEast = 0;
    let sumNorth = 0, cntNorth = 0;
    let sumSouth = 0, cntSouth = 0;
    let nearbyWater = 0;
    let nearbyTrees = 0;
    let airGaps = 0;
    const centerInfo = getSurfaceElevationAt(bot, bx, bz, ry, 18);
    const centerY = centerInfo?.y ?? ry;

    for (let dx = -r; dx <= r; dx += (r > 5 ? 2 : 1)) {
        for (let dz = -r; dz <= r; dz += (r > 5 ? 2 : 1)) {
            const info = getSurfaceElevationAt(bot, bx + dx, bz + dz, ry, 18);
            if (!info) continue;
            samples++;
            if (info.isWater) nearbyWater++;
            if (info.isAirGap) {
                airGaps++;
                continue;
            }
            if (info.y < minY) minY = info.y;
            if (info.y > maxY) maxY = info.y;
            if (dx < 0) { sumWest += info.y; cntWest++; }
            if (dx > 0) { sumEast += info.y; cntEast++; }
            if (dz < 0) { sumNorth += info.y; cntNorth++; }
            if (dz > 0) { sumSouth += info.y; cntSouth++; }

            if (bot?.blockAt) {
                for (let ty = info.y; ty <= Math.min(info.y + 3, 140); ty++) {
                    const tb = bot.blockAt(new Vec3(bx + dx, ty, bz + dz));
                    if (tb && String(tb.name || '').endsWith('_log')) {
                        nearbyTrees++;
                        break;
                    }
                }
            }
        }
    }

    if (minY === Infinity) { minY = centerY; maxY = centerY; }
    const variance = Math.max(0, maxY - minY);
    const slopeX = (cntEast && cntWest) ? Number(((sumEast / cntEast) - (sumWest / cntWest)).toFixed(2)) : 0;
    const slopeZ = (cntSouth && cntNorth) ? Number(((sumSouth / cntSouth) - (sumNorth / cntNorth)).toFixed(2)) : 0;
    let slopeDir = 'flat';
    if (Math.abs(slopeX) >= 0.75 && Math.abs(slopeZ) >= 0.75) slopeDir = 'mixed';
    else if (slopeX >= 0.75) slopeDir = 'east';
    else if (slopeX <= -0.75) slopeDir = 'west';
    else if (slopeZ >= 0.75) slopeDir = 'south';
    else if (slopeZ <= -0.75) slopeDir = 'north';

    const protectedZone = isProtectedUnderground(bx, Math.min(ry, 63), bz);
    const inNorthRavine = isNorthRavineReserve(bx, bz);
    const inOffsiteMine = isInOffsiteMiningDistrict(bx, bz, ry);
    const inOperationalRadius = isInsideOperationalRadius(bx, bz, ry);

    const hints = [];
    if (protectedZone.protected) hints.push('PROIBIDO cavar subsolo (Sítio Grande/Vila)');
    if (inNorthRavine) hints.push('Reserva da Ravina Norte (apenas limpeza/mirante/guarda-corpo)');
    if (!inOperationalRadius) hints.push('Fora do raio operacional 3x');
    if (variance >= 6 || airGaps >= 3) hints.push('terreno íngreme/vale: usar ponte rústica com guarda-corpo ou curva de nível');
    else if (variance >= 3) hints.push('encosta suave: seguir relevo com escadas/lajes ±1 sem cortar morro');
    if (nearbyTrees > 0) hints.push(`preservar ${nearbyTrees} árvore(s) próxima(s)`);
    if (nearbyWater > 0) hints.push('água próxima: construir passarela/ponte respeitando a margem');

    const gradingStrategy = variance >= 6 || airGaps >= 3
        ? 'stilted_log_piers'
        : (variance >= 3 ? 'stepped_retaining_wall' : 'sealed_flat_skirt');

    return {
        centerX: bx,
        centerZ: bz,
        centerY,
        minY,
        maxY,
        variance,
        samples,
        slopeX,
        slopeZ,
        slopeDir,
        isHilly: variance >= 3,
        isSteep: variance >= 6 || airGaps >= 3,
        gradingStrategy,
        nearbyTrees,
        nearbyWater,
        airGaps,
        protectedZone,
        inNorthRavine,
        inOffsiteMine,
        inOperationalRadius,
        recommendation: hints.length > 0 ? hints.join('; ') : 'terreno estável: construção harmônica liberada',
    };
}

/**
 * MR-02 (VD-07 / VD-08 / VD-14): Planeja terraplanagem, muro de arrimo e saia de fundação
 * antes de erguer uma casa ou prédio, evitando cantos flutuando em encostas.
 */
export function planLotGradingAndFoundation(bot, x1, z1, x2, z2, targetY = 64) {
    const minX = Math.floor(Math.min(Number(x1), Number(x2)));
    const maxX = Math.floor(Math.max(Number(x1), Number(x2)));
    const minZ = Math.floor(Math.min(Number(z1), Number(z2)));
    const maxZ = Math.floor(Math.max(Number(z1), Number(z2)));
    const ty = Math.floor(Number(targetY) || 64);

    let minY = Infinity;
    let maxY = -Infinity;
    let samples = 0;
    const floatingPerimeterCols = [];
    let cutBlocksNeeded = 0;

    for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
            const info = getSurfaceElevationAt(bot, x, z, ty, 14);
            if (!info) continue;
            samples++;
            if (!info.isAirGap) {
                if (info.y < minY) minY = info.y;
                if (info.y > maxY) maxY = info.y;
            }
            const isPerim = (x === minX || x === maxX || z === minZ || z === maxZ);
            if (isPerim && (info.isAirGap || info.y < ty - 1)) {
                floatingPerimeterCols.push({ x, z, surfaceY: info.isAirGap ? null : info.y, gap: info.isAirGap ? 4 : Math.max(1, (ty - 1) - info.y) });
            }
            if (!info.isAirGap && !info.isWater && info.y >= ty) {
                cutBlocksNeeded += (info.y - (ty - 1));
            }
        }
    }

    if (minY === Infinity) { minY = ty - 1; maxY = ty - 1; }
    const variance = Math.max(0, maxY - minY);
    const strategy = variance >= 6
        ? 'stilted_log_piers'
        : (variance >= 3 ? 'stepped_retaining_wall' : 'sealed_flat_skirt');

    return {
        minX,
        maxX,
        minZ,
        maxZ,
        targetY: ty,
        minY,
        maxY,
        variance,
        samples,
        strategy,
        floatingPerimeterCols,
        cutBlocksNeeded,
        needsFoundationSkirt: floatingPerimeterCols.length > 0,
    };
}

const LIGHT_BLOCK_NAMES = new Set([
    'lantern', 'soul_lantern', 'torch', 'wall_torch', 'soul_torch',
    'glowstone', 'sea_lantern', 'shroomlight', 'campfire', 'soul_campfire', 'jack_o_lantern',
]);

/**
 * MR-02 (VD-11 / VD-22 / VD-36): Avalia a malha matemática Manhattan de iluminação
 * (ideal 8..11m: sem spam de tochas <=5m nem pontos escuros >11m).
 */
export function evaluateTorchGridSpacing(bot, cx, cz, radius = 16, refY = 64) {
    const bx = Math.floor(Number(cx));
    const bz = Math.floor(Number(cz));
    const r = Math.max(4, Math.min(28, Math.floor(Number(radius) || 16)));
    const ry = Math.floor(Number(refY) || 64);

    if (!bot?.blockAt) {
        return { totalLights: 0, lanternCount: 0, spamTorches: [], darkSpots: [], isCleanAndSafe: true };
    }

    const lights = [];
    let lanternCount = 0;
    const probe = new Vec3(0, 0, 0);
    for (let x = bx - r; x <= bx + r; x++) {
        for (let z = bz - r; z <= bz + r; z++) {
            for (let y = ry - 1; y <= ry + 3; y++) {
                probe.set(x, y, z);
                const blk = bot.blockAt(probe);
                if (!blk || !LIGHT_BLOCK_NAMES.has(blk.name)) continue;
                lights.push({ x, y, z, name: blk.name });
                if (blk.name === 'lantern' || blk.name === 'soul_lantern') lanternCount++;
            }
        }
    }

    const spamTorches = [];
    const kept = [];
    // Prioriza lanternas e luzes estruturais antes de tochas comuns
    const ordered = [...lights].sort((a, b) => (a.name.includes('torch') ? 1 : 0) - (b.name.includes('torch') ? 1 : 0));
    for (const l of ordered) {
        if (l.name === 'torch') {
            const tooClose = kept.some((k) => Math.abs(k.x - l.x) + Math.abs(k.z - l.z) <= 5);
            if (tooClose) {
                spamTorches.push(l);
                continue;
            }
        }
        kept.push(l);
    }

    const darkSpots = [];
    for (let x = bx - r + 2; x <= bx + r - 2; x += 4) {
        for (let z = bz - r + 2; z <= bz + r - 2; z += 4) {
            const surf = getSurfaceElevationAt(bot, x, z, ry, 6);
            if (!surf || surf.isWater || surf.isAirGap) continue;
            const nearest = lights.reduce(
                (best, l) => Math.min(best, Math.abs(l.x - x) + Math.abs(l.z - z)),
                Infinity
            );
            if (nearest > 11) darkSpots.push({ x, y: surf.y + 1, z, nearestLightDist: Number.isFinite(nearest) ? nearest : null });
        }
    }

    return {
        totalLights: lights.length,
        lanternCount,
        spamTorches,
        darkSpots,
        isCleanAndSafe: spamTorches.length === 0 && darkSpots.length === 0,
    };
}
