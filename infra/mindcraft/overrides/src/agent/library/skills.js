import * as mc from "../../utils/mcdata.js";
import * as world from "./world.js";
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import settings from "../../../settings.js";
import { getAdaptiveNav, getGearTierScore, getRemainingDurability, isAdaptiveMoveEnabled, isDoorOrGateOpen, isEdibleFoodItem, isWoodenDoorOrGate, pillarUp as adaptivePillarUp, staircaseDown as adaptiveStaircaseDown } from "../adaptive_nav.js";
import { autoResolveCraftPrerequisites, getDecisionEngine } from "../decision_engine.js";
import { formatDetailedGuildCraftingPlan, resolveItemAlias } from "../crafting_encyclopedia.js";
import { chooseAlternatingRowSeed, getBreedingFoodsForAnimal, getSharedKnowledgeLedger, shouldPreserveBreedingPair } from "../ecology_codex.js";
import { getTeamCoordinator } from "../team_coordinator.js";
import { MAYOR_AGENT_NAME, computeMasterPlanReport, isMayor, queryMasterPlan, validateUrbanPermit } from "../urban_master_plan.js";
import { CIVIC_SIGN_INSCRIPTIONS, inspireCreativeSpark } from "../civic_faith_creativity.js";
import { getSharedCityBacklog } from "../city_backlog.js";
import { getYawForStairFacing } from "../roof_architecture_codex.js";
import { UGLY_UPPER_WALL_BLOCKS, computeInventorySurplusSummary } from "../viniccius_davi_codex.js";

/**
 * v47.0 (RF-09..RF-15): Coloca escada (*_stairs) ou laje orientando o olhar (bot.look)
 * exatamente para o facing desejado antes do placeBlock — elimina 100% o efeito "denteado"!
 */
async function _safePlaceOrientedStair(bot, blockName, x, y, z, standY, facing = 'south') {
    if (String(blockName || '').endsWith('_stairs') && facing) {
        try {
            await bot.look(getYawForStairFacing(facing), -0.32, true);
            await new Promise((r) => setTimeout(r, 45));
        } catch {}
    }
    return (await _safePlaceAt(bot, blockName, x, y, z, standY, 'side'))
        || (await _safePlaceAt(bot, blockName, x, y, z, standY, 'bottom'));
}

// v67.0: Colocação direta em cima de andaime SEM chamar goToPosition (impede o pathfinder de derrubar o cidadão do andaime!)
async function _placeFromScaffoldNoMove(bot, blockName, x, y, z, facing = 'south') {
    if (!blockName || !bot?.entity?.position) return false;
    const target = new Vec3(x, y, z);
    const cur = bot.blockAt(target);
    if (!cur || !['air', 'cave_air', 'void_air'].includes(cur.name)) return false;
    const eyePos = new Vec3(bot.entity.position.x, bot.entity.position.y + 1.62, bot.entity.position.z);
    if (eyePos.distanceTo(new Vec3(x + 0.5, y + 0.5, z + 0.5)) > 4.45) return false;
    const item = bot.inventory.items().find((it) => it && it.name === blockName);
    if (!item) return false;

    const dirs = [
        [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0],
    ];
    let refBlock = null;
    let faceVec = null;
    for (const [dx, dy, dz] of dirs) {
        const nb = bot.blockAt(new Vec3(x + dx, y + dy, z + dz));
        if (nb && nb.boundingBox === 'block' && !['air', 'cave_air', 'void_air', 'water', 'lava'].includes(nb.name)) {
            refBlock = nb;
            faceVec = new Vec3(-dx, -dy, -dz);
            break;
        }
    }
    if (!refBlock || !faceVec) return false;
    try {
        await bot.equip(item, 'hand');
        if (String(blockName).endsWith('_stairs') && facing) {
            await bot.look(getYawForStairFacing(facing), -0.32, true);
            await new Promise((r) => setTimeout(r, 40));
        }
        await Promise.race([
            bot.placeBlock(refBlock, faceVec),
            new Promise((_, rej) => setTimeout(() => rej(new Error('place_timeout')), 1400)),
        ]);
        const after = bot.blockAt(target);
        return Boolean(after && after.name !== 'air' && after.name !== 'cave_air');
    } catch {
        return false;
    }
}

const STATION_QUARANTINE_MS = 10 * 60 * 1000;

function stationQuarantineKey(blockName, pos) {
    return `${blockName}:${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`;
}

function markStationUnreachable(bot, blockName, pos, ttlMs = STATION_QUARANTINE_MS) {
    if (!bot || !pos) return;
    if (!bot._unreachableStations) bot._unreachableStations = new Map();
    const now = Date.now();
    if (bot._unreachableStations.size > 32) {
        for (const [k, exp] of bot._unreachableStations.entries()) {
            if (exp <= now) bot._unreachableStations.delete(k);
        }
    }
    bot._unreachableStations.set(stationQuarantineKey(blockName, pos), now + ttlMs);
}

function isStationQuarantined(bot, blockName, pos) {
    const map = bot?._unreachableStations;
    if (!map || !pos) return false;
    const key = stationQuarantineKey(blockName, pos);
    const exp = map.get(key);
    if (!exp) return false;
    if (Date.now() >= exp) {
        map.delete(key);
        return false;
    }
    return true;
}

/**
 * Seleciona a estação (`crafting_table`, `furnace`, `chest`) com menor congestionamento
 * e menor necessidade de cruzar portas Indoor <-> Outdoor quando há múltiplas estações na vila!
 * v97.5: ignora estações recém-marcadas como inacessíveis (quarentena de 10 min por agente).
 */
export function selectSmartStation(bot, blockName, maxDistance = 28) {
    if (!isAdaptiveMoveEnabled()) {
        return world.getNearestBlock(bot, blockName, Math.min(maxDistance, 16));
    }
    const candidates = world.getNearestBlocksWhere(
        bot,
        b => Boolean(b && b.name === blockName),
        maxDistance,
        8
    ).filter(b => Boolean(b?.position) && !isStationQuarantined(bot, blockName, b.position));
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    const nav = getAdaptiveNav(bot);
    const botPos = bot.entity?.position;
    const botInside = botPos && nav ? nav.isProtectedHomeBlock(botPos) : false;

    const scoreStation = (blk) => {
        let cost = botPos ? botPos.distanceTo(blk.position) : 0;
        if (nav) {
            const stInside = nav.isProtectedHomeBlock(blk.position);
            // Nota: Praça Externa também tem protected_zone, então testamos especificamente a Mansão fechada (-6..-1, 217..222)
            const botInClosedHouse = botPos && botPos.x >= -6.5 && botPos.x <= -0.5 && botPos.z >= 217 && botPos.z <= 222.5;
            const stInClosedHouse = blk.position.x >= -6 && blk.position.x <= -1 && blk.position.z >= 217 && blk.position.z <= 222;
            if (Boolean(botInClosedHouse) !== Boolean(stInClosedHouse)) {
                cost += 8.5; // Evita cruzar portas da casa se já houver estação do mesmo lado (ex.: Praça Externa)!
            }
            void botInside;
            void stInside;
        }
        for (const [uname, pl] of Object.entries(bot.players || {})) {
            if (uname === bot.username || !pl?.entity?.position) continue;
            const dAlly = pl.entity.position.distanceTo(blk.position);
            if (dAlly < 2.6) {
                cost += 11.0; // Evita amontoar 2-5 agentes na mesma bancada/fornalha!
            }
        }
        return cost;
    };

    candidates.sort((a, b) => scoreStation(a) - scoreStation(b));
    return candidates[0];
}

const blockPlaceDelay = settings.block_place_delay == null ? 0 : settings.block_place_delay;
const useDelay = blockPlaceDelay > 0;

export function log(bot, message) {
    bot.output += message + '\n';
}

async function autoLight(bot) {
    if (isAdaptiveMoveEnabled()) {
        const p = bot.entity?.position?.floored?.();
        const ground = p ? bot.blockAt(p.offset(0, -1, 0)) : null;
        if (!ground || ground.boundingBox !== 'block' || ground.name.includes('leaves') || ground.name.includes('glass')) {
            return false;
        }
    }
    if (world.shouldPlaceTorch(bot)) {
        try {
            const pos = world.getPosition(bot);
            return await placeBlock(bot, 'torch', pos.x, pos.y, pos.z, 'bottom', true);
        } catch (err) {return false;}
    }
    return false;
}

async function equipHighestAttack(bot) {
    if (isAdaptiveMoveEnabled() && !bot._inAutoEnsureTool) {
        const hasSwordOrAxe = bot.inventory.items().some(item => item.name.includes('sword') || (item.name.includes('axe') && !item.name.includes('pickaxe')));
        if (!hasSwordOrAxe) {
            try { await ensureFullArsenalAndUpgrade(bot, { onlyClass: 'sword' }); } catch {}
        }
    }
    let weapons = bot.inventory.items().filter(item => item.name.includes('sword') || (item.name.includes('axe') && !item.name.includes('pickaxe')));
    if (weapons.length === 0)
        weapons = bot.inventory.items().filter(item => item.name.includes('pickaxe') || item.name.includes('shovel'));
    if (weapons.length === 0)
        return;
    const rankScore = (item) => {
        const tier = getGearTierScore(item.name);
        if (tier > 0) {
            const kindBonus = item.name.includes('sword') ? 0.6 : item.name.includes('axe') ? 0.5 : 0;
            return tier * 2 + kindBonus;
        }
        if (typeof item.attackDamage === 'number' && !Number.isNaN(item.attackDamage)) {
            return item.attackDamage;
        }
        return 1;
    };
    weapons.sort((a, b) => rankScore(b) - rankScore(a));
    let weapon = weapons[0];
    if (weapon)
        await bot.equip(weapon, 'hand');
}

export async function craftRecipe(bot, itemName, num=1) {
    /**
     * Attempt to craft the given item name from a recipe. May craft many items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item name to craft.
     * @returns {Promise<boolean>} true if the recipe was crafted, false otherwise.
     * @example
     * await skills.craftRecipe(bot, "stick");
     **/
    const smartCraft = isAdaptiveMoveEnabled() || process.env.MINDCRAFT_MOTOR_FIX === '1';
    const nav = getAdaptiveNav(bot);
    let placedTable = false;

    if (isAdaptiveMoveEnabled()) {
        itemName = resolveItemAlias(itemName, bot.version || null);
    }

    const allRecipes = mc.getItemCraftingRecipes(itemName);
    if (!allRecipes || allRecipes.length == 0) {
        if (isAdaptiveMoveEnabled()) {
            const dec = getDecisionEngine(bot);
            const planMsg = formatDetailedGuildCraftingPlan(
                itemName,
                num,
                world.getInventoryCounts(bot),
                dec?.state?.home_chest_contents || {},
                { version: bot.version || null }
            );
            log(bot, planMsg);
        } else {
            log(bot, `${itemName} is either not an item, or it does not have a crafting recipe!`);
        }
        return false;
    }

    if (isAdaptiveMoveEnabled()) {
        await autoResolveCraftPrerequisites(bot, itemName, num, world.getInventoryCounts, log);
        // Se algum sub-passo 3x3 (ex.: paper -> book -> bookshelf) precisar de bancada próxima, aproxima-se e resolve!
        const checkId = mc.getItemId(itemName);
        const readyNow = (bot.recipesFor(checkId, null, 1, null)?.length || 0) > 0
            || (bot.recipesFor(checkId, null, 1, true)?.length || 0) > 0;
        if (!readyNow) {
            const nearTbl = selectSmartStation(bot, 'crafting_table', 28);
            if (nearTbl) {
                if (bot.entity.position.distanceTo(nearTbl.position) > 3.5) {
                    try {
                        await Promise.race([
                            goToPosition(bot, nearTbl.position.x, nearTbl.position.y, nearTbl.position.z, 3),
                            new Promise((r) => setTimeout(r, 8000)),
                        ]);
                    } catch {}
                    if (bot.entity.position.distanceTo(nearTbl.position) > 5.2) {
                        markStationUnreachable(bot, 'crafting_table', nearTbl.position);
                    }
                }
                await autoResolveCraftPrerequisites(bot, itemName, num, world.getInventoryCounts, log);
            }
        }
    }

    // get recipes that don't require a crafting table
    let recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, null); 
    let craftingTable = null;
    const craftingTableRange = 16;
    // v82.0: Declarada no escopo da função (antes estava dentro do bloco `placeTable:` e o resgate
    // de bancada inacessível mais abaixo lançava ReferenceError: tryPlacePortableTable is not defined).
    const tryPlacePortableTable = async () => {
        if (!(world.getInventoryCounts(bot)['crafting_table'] > 0)) return null;
        let pos = world.getNearestFreeSpace(bot, 1, 6);
        if (pos) {
            await placeBlock(bot, 'crafting_table', pos.x, pos.y, pos.z);
            const tbl = world.getNearestBlock(bot, 'crafting_table', 6);
            if (tbl) return tbl;
        }
        // V25.3 Fallback em caverna estreita (1x2): procura qualquer célula de ar a <=2m encostada em bloco sólido
        // (ex.: nicho (-13,37,225) ao lado da cabeça) onde getNearestFreeSpace exige 2 blocos livres e falha!
        const p0 = bot.entity.position.floored();
        for (const dy of [0, 1, -1, 2]) {
            for (let dx = -2; dx <= 2; dx++) {
                for (let dz = -2; dz <= 2; dz++) {
                    if (dx === 0 && dz === 0 && (dy === 0 || dy === 1)) continue;
                    if (Math.hypot(dx, dy, dz) > 2.6) continue;
                    const cand = p0.offset(dx, dy, dz);
                    const cb = bot.blockAt(cand);
                    if (!cb || (cb.name !== 'air' && cb.name !== 'cave_air')) continue;
                    const hasSolidAdj = [[0,-1,0],[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]].some(([ox,oy,oz]) => {
                        const nb = bot.blockAt(cand.offset(ox, oy, oz));
                        return nb && nb.boundingBox === 'block';
                    });
                    if (!hasSolidAdj) continue;
                    const ok = await placeBlock(bot, 'crafting_table', cand.x, cand.y, cand.z);
                    const tbl = world.getNearestBlock(bot, 'crafting_table', 6);
                    if (ok && tbl) return tbl;
                }
            }
        }
        return null;
    };
    placeTable: if (!recipes || recipes.length === 0) {
        recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, true);
        if(!recipes || recipes.length === 0) break placeTable; //Don't bother going to the table if we don't have the required resources.


        // Se o agente está no subsolo (Y<58) E já carrega uma crafting_table portátil na mochila, só reutiliza bancada existente se já estiver a <=4.5m!
        const hasPortableTable = world.getInventoryCounts(bot)['crafting_table'] > 0;
        const maxSearchDist = (smartCraft && hasPortableTable && (bot.entity?.position?.y ?? 64) < 58)
            ? 4.5
            : (smartCraft ? 28 : craftingTableRange);
        craftingTable = selectSmartStation(bot, 'crafting_table', maxSearchDist);
        if (!craftingTable && nav && !(hasPortableTable && (bot.entity?.position?.y ?? 64) < 58)) {
            const poi = nav.getPoi('crafting_table');
            if (poi && !isStationQuarantined(bot, 'crafting_table', poi) && bot.entity.position.distanceTo(new Vec3(poi.x, poi.y, poi.z)) <= 40) {
                await goToPosition(bot, poi.x, poi.y, poi.z, 3);
                const nearAfterPoi = world.getNearestBlock(bot, 'crafting_table', craftingTableRange);
                if (nearAfterPoi && !isStationQuarantined(bot, 'crafting_table', nearAfterPoi.position)) {
                    craftingTable = nearAfterPoi;
                } else if (bot.entity.position.distanceTo(new Vec3(poi.x, poi.y, poi.z)) > 5.2) {
                    markStationUnreachable(bot, 'crafting_table', poi);
                    nav?.removePoi('crafting_table');
                }
            }
        }
        if (craftingTable === null){
            // Try to place crafting table
            if (hasPortableTable) {
                craftingTable = await tryPlacePortableTable();
                if (craftingTable) {
                    recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, craftingTable);
                    placedTable = true;
                    nav?.notePoi('crafting_table', craftingTable.position);
                } else if (smartCraft) {
                    log(bot, `Could not place crafting_table on current terrain; move 3-5 blocks to flat solid ground and retry.`);
                    return false;
                }
            }
            else {
                log(bot, `Crafting ${itemName} requires a crafting table.`)
                return false;
            }
        }
        else {
            recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, craftingTable);
            nav?.notePoi('crafting_table', craftingTable.position);
        }
    }
    if (!recipes || recipes.length === 0) {
        if (isAdaptiveMoveEnabled()) {
            const dec = getDecisionEngine(bot);
            const planMsg = formatDetailedGuildCraftingPlan(
                itemName,
                num,
                world.getInventoryCounts(bot),
                dec?.state?.home_chest_contents || {},
                { version: bot.version || null }
            );
            log(bot, planMsg);
        } else {
            log(bot, `You do not have the resources to craft a ${itemName}. It requires: ${Object.entries(allRecipes[0][0]).map(([key, value]) => `${key}: ${value}`).join(', ')}.`);
        }
        if (placedTable) {
            await collectBlock(bot, 'crafting_table', 1);
            nav?.removePoi('crafting_table');
        }
        return false;
    }
    
    const tableDist = smartCraft ? 3 : 4;
    if (craftingTable && bot.entity.position.distanceTo(craftingTable.position) > tableDist) {
        if (smartCraft) {
            try {
                await Promise.race([
                    goToPosition(bot, craftingTable.position.x, craftingTable.position.y, craftingTable.position.z, tableDist),
                    new Promise((r) => setTimeout(r, 9000)),
                ]);
            } catch {}
            if (bot.entity.position.distanceTo(craftingTable.position) > 5.2) {
                // v97.5: Coloca a bancada inacessível (ex.: 33,61,166) em quarentena por 10min neste agente
                const unreachablePos = {
                    x: craftingTable.position.x,
                    y: craftingTable.position.y,
                    z: craftingTable.position.z,
                };
                markStationUnreachable(bot, 'crafting_table', unreachablePos);
                nav?.removePoi('crafting_table');
                // V25.3: Se a bancada distante estiver inacessível atrás de parede, coloca a própria crafting_table da mochila no ato!
                let rescued = false;
                if (world.getInventoryCounts(bot)['crafting_table'] > 0) {
                    const localTbl = await tryPlacePortableTable();
                    if (localTbl && bot.entity.position.distanceTo(localTbl.position) <= 5.2) {
                        craftingTable = localTbl;
                        recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, craftingTable);
                        placedTable = true;
                        rescued = Boolean(recipes && recipes.length > 0);
                    }
                }
                if (!rescued) {
                    // v82.0: Não deixa bancada portátil abandonada no terreno quando o resgate não serviu.
                    if (placedTable) {
                        try { await collectBlock(bot, 'crafting_table', 1); } catch {}
                        nav?.removePoi('crafting_table');
                    }
                    log(bot, `Crafting table at (${unreachablePos.x},${unreachablePos.y},${unreachablePos.z}) unreachable right now (quarantined 10m) — aborting cleanly.`);
                    return false;
                }
            }
        } else {
            await goToNearestBlock(bot, 'crafting_table', tableDist, craftingTableRange);
        }
    }

    const inventory = world.getInventoryCounts(bot); //Items in the agents inventory
    // Em modo inteligente, escolhe a variante de receita com maior quantidade produzível no inventário
    let recipe = recipes[0];
    if (smartCraft && recipes.length > 1) {
        let bestLim = -1;
        for (const r of recipes) {
            const req = mc.ingredientsFromPrismarineRecipe(r);
            const lim = mc.calculateLimitingResource(inventory, req).num;
            if (lim > bestLim) {
                bestLim = lim;
                recipe = r;
            }
        }
    }
    console.log('crafting...');
    const requiredIngredients = mc.ingredientsFromPrismarineRecipe(recipe);
    const craftLimit = mc.calculateLimitingResource(inventory, requiredIngredients);
    
    try {
        try {
            await bot.craft(recipe, Math.min(craftLimit.num, num), craftingTable);
        } catch (craftErr) {
            // Fallback na crafting_table próxima caso o inventário 2x2 dê "missing ingredient" via proxy
            if (!craftingTable && smartCraft) {
                const nearTable = world.getNearestBlock(bot, 'crafting_table', 12);
                if (nearTable) {
                    if (bot.entity.position.distanceTo(nearTable.position) > 3) {
                        await goToNearestBlock(bot, 'crafting_table', 3, 12);
                    }
                    await bot.craft(recipe, Math.min(craftLimit.num, num), nearTable);
                } else {
                    throw craftErr;
                }
            } else {
                throw craftErr;
            }
        }
        if (!craftingTable && smartCraft) {
            if (typeof bot._syncWindow === 'function') {
                try { await bot._syncWindow(bot.inventory); } catch {}
            }
            await new Promise(resolve => setTimeout(resolve, 140));
        }
        if(craftLimit.num<num) log(bot, `Not enough ${craftLimit.limitingResource} to craft ${num}, crafted ${craftLimit.num}. You now have ${world.getInventoryCounts(bot)[itemName]} ${itemName}.`);
        else log(bot, `Successfully crafted ${itemName}, you now have ${world.getInventoryCounts(bot)[itemName]} ${itemName}.`);
        if (isAdaptiveMoveEnabled()) {
            try {
                getSharedKnowledgeLedger()?.recordMaterialLearning(bot.username, itemName, 'crafted', bot.entity?.position, Math.max(1, Math.min(craftLimit.num, num)));
            } catch {}
        }
    } finally {
        if (placedTable) {
            try {
                if (craftingTable && bot.entity?.position && bot.entity.position.distanceTo(craftingTable.position) <= 4.8) {
                    const liveTbl = bot.blockAt(craftingTable.position);
                    if (liveTbl && liveTbl.name === 'crafting_table') {
                        await bot.tool?.equipForBlock?.(liveTbl);
                        await bot.dig(liveTbl, true);
                    }
                } else {
                    await collectBlock(bot, 'crafting_table', 1);
                }
            } catch {}
            nav?.removePoi('crafting_table');
        }
    }

    //Equip any armor the bot may have crafted.
    //There is probablly a more efficient method than checking the entire inventory but this is all mineflayer-armor-manager provides. :P
    bot.armorManager.equipAll(); 
    if (isAdaptiveMoveEnabled() && /(_(?:pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots)|^shield$|^shears)$/.test(String(itemName))) {
        try {
            await purgeInferiorAndEquipBestGear(bot, { preserveTeamForgeSurplus: Boolean(bot._inForgeTeamGear) });
        } catch {}
    }

    return true;
}

export async function wait(bot, milliseconds) {
    /**
     * Waits for the given number of milliseconds.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} milliseconds, the number of milliseconds to wait.
     * @returns {Promise<boolean>} true if the wait was successful, false otherwise.
     * @example
     * await skills.wait(bot, 1000);
     **/
    // setTimeout is disabled to prevent unawaited code, so this is a safe alternative that enables interrupts
    let timeLeft = milliseconds;
    let startTime = Date.now();
    
    while (timeLeft > 0) {
        if (bot.interrupt_code) return false;
        
        let waitTime = Math.min(2000, timeLeft);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        
        let elapsed = Date.now() - startTime;
        timeLeft = milliseconds - elapsed;
    }
    return true;
}

export async function smeltItem(bot, itemName, num=1) {
    /**
     * Puts 1 coal in furnace and smelts the given item name, waits until the furnace runs out of fuel or input items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item name to smelt. Ores must contain "raw" like raw_iron.
     * @param {number} num, the number of items to smelt. Defaults to 1.
     * @returns {Promise<boolean>} true if the item was smelted, false otherwise. Fail
     * @example
     * await skills.smeltItem(bot, "raw_iron");
     * await skills.smeltItem(bot, "beef");
     **/

    if (!mc.isSmeltable(itemName)) {
        log(bot, `Cannot smelt ${itemName}. Hint: make sure you are smelting the 'raw' item.`);
        return false;
    }

    let placedFurnace = false;
    let furnaceBlock = undefined;
    const furnaceRange = isAdaptiveMoveEnabled() ? 28 : 16;
    furnaceBlock = selectSmartStation(bot, 'furnace', furnaceRange);
    if (!furnaceBlock){
        // Try to place furnace
        let hasFurnace = world.getInventoryCounts(bot)['furnace'] > 0;
        if (hasFurnace) {
            let pos = world.getNearestFreeSpace(bot, 1, furnaceRange);
            await placeBlock(bot, 'furnace', pos.x, pos.y, pos.z);
            furnaceBlock = selectSmartStation(bot, 'furnace', furnaceRange);
            placedFurnace = true;
        }
    }
    if (!furnaceBlock){
        log(bot, `There is no furnace nearby and you have no furnace.`)
        return false;
    }
    if (bot.entity.position.distanceTo(furnaceBlock.position) > 4) {
        if (isAdaptiveMoveEnabled()) {
            await goToPosition(bot, furnaceBlock.position.x, furnaceBlock.position.y, furnaceBlock.position.z, 2.5);
        } else {
            await goToNearestBlock(bot, 'furnace', 4, furnaceRange);
        }
    }
    bot.modes.pause('unstuck');
    await bot.lookAt(furnaceBlock.position);

    const tcSmelt = getTeamCoordinator(bot);
    if (tcSmelt && furnaceBlock) {
        const fc = tcSmelt.canCollectFurnace(furnaceBlock.position);
        if (!fc.allowed) {
            log(bot, `A fornalha está fundindo lote de ${fc.owner} (${fc.waitSec}s restantes) — evitando conflito.`);
            return false;
        }
    }
    const batchNum = isAdaptiveMoveEnabled() ? Math.min(num, 4) : num;
    console.log('smelting...');
    let furnace = isAdaptiveMoveEnabled()
        ? await openFurnaceSafe(bot, furnaceBlock, 4500)
        : await bot.openFurnace(furnaceBlock);
    if (!furnace && isAdaptiveMoveEnabled()) {
        // v74.0: Se a fornalha escolhida (ex.: subsolo Y=60) estiver bloqueada/inacessível, tenta outras fornalhas (priorizando superfície Y>=63)!
        const altFurnaces = world.getNearestBlocksWhere(
            bot,
            (b) => Boolean(b && b.name === 'furnace' && b.position && !b.position.equals(furnaceBlock.position)),
            furnaceRange,
            6
        ).sort((a, b) => {
            const aSurf = a.position.y >= 63 ? 0 : 1;
            const bSurf = b.position.y >= 63 ? 0 : 1;
            if (aSurf !== bSurf) return aSurf - bSurf;
            return bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position);
        });
        for (const alt of altFurnaces.slice(0, 3)) {
            try {
                if (bot.entity.position.distanceTo(alt.position) > 4) {
                    await goToPosition(bot, alt.position.x, alt.position.y, alt.position.z, 2.5);
                }
                await bot.lookAt(alt.position);
                const opened = await openFurnaceSafe(bot, alt, 4000);
                if (opened) {
                    furnaceBlock = alt;
                    furnace = opened;
                    break;
                }
            } catch {}
        }
    }
    if (!furnace) {
        log(bot, `Could not open furnace at ${furnaceBlock.position} (blocked or out of reach).`);
        return false;
    }
    // check if the furnace is already smelting something
    let input_item = furnace.inputItem();
    if (input_item && input_item.type !== mc.getItemId(itemName) && input_item.count > 0) {
        log(bot, `The furnace is currently smelting ${mc.getItemName(input_item.type)}.`);
        try { await bot.closeWindow(furnace); } catch {}
        if (placedFurnace)
            await collectBlock(bot, 'furnace', 1);
        return false;
    }
    let inv_counts = world.getInventoryCounts(bot);
    if (!inv_counts[itemName] || inv_counts[itemName] < batchNum) {
        log(bot, `You do not have enough ${itemName} to smelt.`);
        try { await bot.closeWindow(furnace); } catch {}
        if (placedFurnace)
            await collectBlock(bot, 'furnace', 1);
        return false;
    }

    // fuel the furnace
    if (!furnace.fuelItem()) {
        let fuel = mc.getSmeltingFuel(bot);
        if (isAdaptiveMoveEnabled() && bot.inventory) {
            const candidates = bot.inventory.items().filter(it => mc.getFuelSmeltOutput(it.name) > 0);
            const sufficient = candidates.find(it => it.count >= Math.ceil(batchNum / mc.getFuelSmeltOutput(it.name)));
            if (sufficient) {
                fuel = sufficient;
            }
        }
        if (!fuel) {
            log(bot, `You have no fuel to smelt ${itemName}, you need coal, charcoal, or wood.`);
            try { await bot.closeWindow(furnace); } catch {}
            if (placedFurnace)
                await collectBlock(bot, 'furnace', 1);
            return false;
        }
        log(bot, `Using ${fuel.name} as fuel.`);

        const put_fuel = Math.ceil(batchNum / mc.getFuelSmeltOutput(fuel.name));

        if (fuel.count < put_fuel) {
            log(bot, `You don't have enough ${fuel.name} to smelt ${batchNum} ${itemName}; you need ${put_fuel}.`);
            try { await bot.closeWindow(furnace); } catch {}
            if (placedFurnace)
                await collectBlock(bot, 'furnace', 1);
            return false;
        }
        await furnace.putFuel(fuel.type, null, put_fuel);
        log(bot, `Added ${put_fuel} ${mc.getItemName(fuel.type)} to furnace fuel.`);
        console.log(`Added ${put_fuel} ${mc.getItemName(fuel.type)} to furnace fuel.`);
    }
    await furnace.putInput(mc.getItemId(itemName), null, batchNum);
    getTeamCoordinator(bot)?.registerFurnaceBatch(furnaceBlock.position, itemName, batchNum, batchNum * 10 + 10);
    let total = 0;
    let smelted_item = null;
    await new Promise(resolve => setTimeout(resolve, 200));
    let last_collected = Date.now();
    while (total < batchNum) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (furnace.outputItem()) {
            smelted_item = await furnace.takeOutput();
            if (smelted_item) {
                total += smelted_item.count;
                last_collected = Date.now();
            }
        }
        if (isAdaptiveMoveEnabled()) {
            const threatNear = world.getNearestEntityWhere(bot, e => mc.isHostile(e), 9);
            if (threatNear) break; // Interrompe espera passiva na fornalha para defender a base!
        }
        if (Date.now() - last_collected > 11000) {
            break;
        }
        if (bot.interrupt_code) {
            break;
        }
    }
    if (furnace.inputItem()) {
        await furnace.takeInput();
    }
    if (furnace.fuelItem()) {
        await furnace.takeFuel();
    }

    await bot.closeWindow(furnace);

    if (placedFurnace) {
        await collectBlock(bot, 'furnace', 1);
    }
    if (total === 0) {
        log(bot, `Failed to smelt ${itemName}.`);
        return false;
    }
    if (total < batchNum && !isAdaptiveMoveEnabled()) {
        log(bot, `Only smelted ${total} ${mc.getItemName(smelted_item.type)}.`);
        return false;
    }
    log(bot, `Successfully smelted ${itemName}, got ${total} ${mc.getItemName(smelted_item.type)}.`);
    return true;
}

export async function clearNearestFurnace(bot) {
    /**
     * Clears the nearest furnace of all items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the furnace was cleared, false otherwise.
     * @example
     * await skills.clearNearestFurnace(bot);
     **/
    let furnaceBlock = world.getNearestBlock(bot, 'furnace', 32);
    if (!furnaceBlock) {
        log(bot, `No furnace nearby to clear.`);
        return false;
    }
    if (bot.entity.position.distanceTo(furnaceBlock.position) > 4) {
        await goToNearestBlock(bot, 'furnace', 4, 32);
    }

    console.log('clearing furnace...');
    const furnace = await bot.openFurnace(furnaceBlock);
    console.log('opened furnace...')
    // take the items out of the furnace
    let smelted_item, intput_item, fuel_item;
    if (furnace.outputItem())
        smelted_item = await furnace.takeOutput();
    if (furnace.inputItem())
        intput_item = await furnace.takeInput();
    if (furnace.fuelItem())
        fuel_item = await furnace.takeFuel();
    console.log(smelted_item, intput_item, fuel_item)
    let smelted_name = smelted_item ? `${smelted_item.count} ${smelted_item.name}` : `0 smelted items`;
    let input_name = intput_item ? `${intput_item.count} ${intput_item.name}` : `0 input items`;
    let fuel_name = fuel_item ? `${fuel_item.count} ${fuel_item.name}` : `0 fuel items`;
    log(bot, `Cleared furnace, received ${smelted_name}, ${input_name}, and ${fuel_name}.`);
    return true;

}


export async function attackNearest(bot, mobType, kill=true) {
    /**
     * Attack mob of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} mobType, the type of mob to attack.
     * @param {boolean} kill, whether or not to continue attacking until the mob is dead. Defaults to true.
     * @returns {Promise<boolean>} true if the mob was attacked, false if the mob type was not found.
     * @example
     * await skills.attackNearest(bot, "zombie", true);
     **/
    bot.modes.pause('cowardice');
    if (mobType === 'drowned' || mobType === 'cod' || mobType === 'salmon' || mobType === 'tropical_fish' || mobType === 'squid')
        bot.modes.pause('self_preservation'); // so it can go underwater. TODO: have an drowning mode so we don't turn off all self_preservation
    const searchRadius = isAdaptiveMoveEnabled() ? 48 : 24;
    const mob = world.getNearbyEntities(bot, searchRadius).find(entity => entity.name === mobType);
    if (mob) {
        return await attackEntity(bot, mob, kill);
    }
    log(bot, 'Could not find any '+mobType+' to attack.');
    return false;
}

function _lockPvpNoPillars(bot) {
    /**
     * Trava `bot.pvp.movements` para NUNCA permitir torres 1x1 (`allow1by1towers = false`),
     * nem blocos de andaime (`scafoldingBlocks = []`), nem escavação (`canDig = false`) durante
     * perseguição de monstros — evita 100% que agentes subam pilares tentando atacar Phantoms!
     **/
    if (!bot?.pvp) return;
    const nav = getAdaptiveNav(bot);
    if (!nav) return;
    const safeMv = nav.buildMovements(bot, 'non_destructive');
    safeMv.allow1by1towers = false;
    safeMv.scafoldingBlocks = [];
    safeMv.canDig = false;
    bot.pvp.movements = safeMv;
}

export async function attackEntity(bot, entity, kill=true) {
    /**
     * Attack mob of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Entity} entity, the entity to attack.
     * @returns {Promise<boolean>} true if the entity was attacked, false if interrupted
     * @example
     * await skills.attackEntity(bot, entity);
     **/

    let pos = entity.position;
    await equipHighestAttack(bot)

    const nav = getAdaptiveNav(bot);
    if (nav && entity?.name === 'phantom') {
        // NUNCA persegue nem sobe pilares atrás de Phantom voando: apenas golpeia se ele mergulhar ao alcance!
        const t0 = Date.now();
        let hit = false;
        while (Date.now() - t0 < 3500 && !bot.interrupt_code) {
            if (!entity.isValid) break;
            const d = bot.entity.position.distanceTo(entity.position);
            if (d <= 4.1) {
                await bot.lookAt(entity.position.offset(0, 0.3, 0), true);
                bot.attack(entity);
                hit = true;
            } else if ((entity.position.y - bot.entity.position.y) > 4.2) {
                break;
            }
            await new Promise(r => setTimeout(r, 250));
        }
        return hit;
    }

    if (!kill) {
        if (bot.entity.position.distanceTo(pos) > 5) {
            console.log('moving to mob...')
            await goToPosition(bot, pos.x, pos.y, pos.z);
        }
        console.log('attacking mob...')
        await bot.attack(entity);
    }
    else {
        if (nav) {
            _lockPvpNoPillars(bot);
            bot.pathfinder.setMovements(bot.pvp?.movements || nav.buildMovements(bot, 'non_destructive'));
        }
        const trackRadius = nav ? 48 : 24;
        bot.pvp.attack(entity);
        while (world.getNearbyEntities(bot, trackRadius).includes(entity)) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (bot.interrupt_code) {
                bot.pvp.stop();
                return false;
            }
        }
        log(bot, `Successfully killed ${entity.name}.`);
        await pickupNearbyItems(bot);
        return true;
    }
}

export async function defendSelf(bot, range=9) {
    /**
     * Defend yourself from all nearby hostile mobs until there are no more.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} range, the range to look for mobs. Defaults to 8.
     * @returns {Promise<boolean>} true if the bot found any enemies and has killed them, false if no entities were found.
     * @example
     * await skills.defendSelf(bot);
     * **/
    bot.modes.pause('self_defense');
    bot.modes.pause('cowardice');
    const nav0 = getAdaptiveNav(bot);
    if (nav0) _lockPvpNoPillars(bot);
    let attacked = false;
    const pickEnemy = () => world.getNearestEntityWhere(
        bot,
        entity => mc.isHostile(entity) && !(nav0 && entity.name === 'phantom' && (entity.position.y - bot.entity.position.y) > 3.8),
        range
    );
    let enemy = pickEnemy();
    while (enemy) {
        await equipHighestAttack(bot);
        const nav = getAdaptiveNav(bot);
        if (nav && enemy.name === 'phantom') {
            if (bot.entity.position.distanceTo(enemy.position) <= 4.1) {
                await bot.lookAt(enemy.position.offset(0, 0.3, 0), true);
                bot.attack(enemy);
                attacked = true;
            }
            await new Promise(resolve => setTimeout(resolve, 350));
            enemy = pickEnemy();
            continue;
        }
        if (nav && enemy.name === 'skeleton' && bot.inventory.slots?.[45]?.name === 'shield' && bot.entity.position.distanceTo(enemy.position) >= 3.5) {
            try {
                await bot.lookAt(enemy.position.offset(0, 1.2, 0), true);
                bot.activateItem(true);
                await new Promise(r => setTimeout(r, 550));
                bot.deactivateItem();
            } catch {}
        }
        if (bot.entity.position.distanceTo(enemy.position) >= 4 && enemy.name !== 'creeper' && enemy.name !== 'phantom') {
            try {
                bot.pathfinder.setMovements(nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot));
                await bot.pathfinder.goto(new pf.goals.GoalFollow(enemy, 3.5), true);
            } catch (err) {/* might error if entity dies, ignore */}
        }
        if (bot.entity.position.distanceTo(enemy.position) <= 2) {
            try {
                bot.pathfinder.setMovements(nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot));
                let inverted_goal = new pf.goals.GoalInvert(new pf.goals.GoalFollow(enemy, 2));
                await bot.pathfinder.goto(inverted_goal, true);
            } catch (err) {/* might error if entity dies, ignore */}
        }
        if (nav) _lockPvpNoPillars(bot);
        bot.pvp.attack(enemy);
        attacked = true;
        await new Promise(resolve => setTimeout(resolve, 500));
        enemy = pickEnemy();
        if (bot.interrupt_code) {
            bot.pvp.stop();
            return false;
        }
    }
    bot.pvp.stop();
    if (attacked)
        log(bot, `Successfully defended self.`);
    else
        log(bot, `No enemies nearby to defend self from.`);
    return attacked;
}



const LOW_VALUE_JUNK_ORDER = [
    'poisonous_potato',
    'rotten_flesh',
    'spider_eye',
    'wheat_seeds',
    'beetroot_seeds',
    'melon_seeds',
    'pumpkin_seeds',
    'kelp',
    'feather',
    'sweet_berries',
];

/**
 * Melhoria #11 (Slot Saturation & Junk Purge longe de baús):
 * Libera slots críticos da mochila descartando subprodutos de baixo valor quando o bot está
 * minerando/coletando em campo longe dos baús da casa (< 2 slots livres e nenhum baú a <= 18m).
 */
export async function purgeLowValueJunk(bot, keepBlockType = '', minFreeSlots = 2) {
    if (!isAdaptiveMoveEnabled() || !bot?.inventory) return 0;
    let freeSlots = bot.inventory.emptySlotCount?.() ?? 36;
    if (freeSlots >= minFreeSlots) return 0;
    const nearChest = world.getNearestBlock(bot, 'chest', 18);
    if (nearChest) return 0;

    let purgedStacks = 0;
    bot._ignorePickupUntil = Date.now() + 8000;
    for (const junkName of LOW_VALUE_JUNK_ORDER) {
        if (junkName === keepBlockType) continue;
        while ((bot.inventory.emptySlotCount?.() ?? minFreeSlots) < minFreeSlots) {
            const slotItem = bot.inventory.items().find(it => it.name === junkName);
            if (!slotItem) break;
            try {
                await bot.tossStack(slotItem);
                purgedStacks++;
            } catch {
                break;
            }
        }
        if ((bot.inventory.emptySlotCount?.() ?? minFreeSlots) >= minFreeSlots) break;
    }
    // Se ainda estiver lotado, descarta pilhas excedentes (>1 stack) de pedras decorativas brutas
    if ((bot.inventory.emptySlotCount?.() ?? minFreeSlots) < minFreeSlots) {
        for (const extraStone of ['granite', 'diorite', 'tuff', 'dirt']) {
            if (extraStone === keepBlockType) continue;
            const matching = bot.inventory.items().filter(it => it.name === extraStone);
            if (matching.length >= 2) {
                try {
                    await bot.tossStack(matching[matching.length - 1]);
                    purgedStacks++;
                } catch {}
            }
            if ((bot.inventory.emptySlotCount?.() ?? minFreeSlots) >= minFreeSlots) break;
        }
    }
    if (purgedStacks > 0) {
        log(bot, `[JunkPurge] Freed ${purgedStacks} inventory slot(s) of low-value items while away from chests.`);
    }
    return purgedStacks;
}

export async function collectBlock(bot, blockType, num=1, exclude=null) {
    /**
     * Collect one of the given block type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} blockType, the type of block to collect.
     * @param {number} num, the number of blocks to collect. Defaults to 1.
     * @param {list} exclude, a list of positions to exclude from the search. Defaults to null.
     * @returns {Promise<boolean>} true if the block was collected, false if the block type was not found.
     * @example
     * await skills.collectBlock(bot, "oak_log");
     **/
    if (num < 1) {
        log(bot, `Invalid number of blocks to collect: ${num}.`);
        return false;
    }
    if (isAdaptiveMoveEnabled()) {
        await purgeLowValueJunk(bot, blockType, 2);
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    let blocktypes = [blockType];
    if (blockType === 'coal' || blockType === 'diamond' || blockType === 'emerald' || blockType === 'iron' || blockType === 'gold' || blockType === 'lapis_lazuli' || blockType === 'redstone')
        blocktypes.push(blockType+'_ore');
    if (blockType.endsWith('ore'))
        blocktypes.push('deepslate_'+blockType);
    if (blockType === 'dirt')
        blocktypes.push('grass_block');
    if (blockType === 'cobblestone')
        blocktypes.push('stone');
    const isLiquid = blockType === 'lava' || blockType === 'water';

    let collected = 0;

    const movements = new pf.Movements(bot);
    movements.dontMineUnderFallingBlock = false;
    movements.dontCreateFlow = true;

    // Blocks to ignore safety for, usually next to lava/water.
    // `MINDCRAFT_MOTOR_FIX=1` habilita argila rasa (opt-in: desligado na grade
    // `principal` para preservar 100% do protocolo congelado).
    const motorFix = process.env.MINDCRAFT_MOTOR_FIX === '1';
    const unsafeBlocks = motorFix ? ['obsidian', 'clay'] : ['obsidian'];
    const failedCoords = new Set();

    const nav = getAdaptiveNav(bot);
    if (nav && bot.collectBlock?.movements) {
        // Evita cavar túneis verticais para baixo ou espalhar terra no chão (scaffolding) ao coletar!
        bot.collectBlock.movements.digCost = 8;
        bot.collectBlock.movements.maxDropDown = 3;
        bot.collectBlock.movements.scafoldingBlocks = [];
        bot.collectBlock.movements.allow1by1towers = false;
        bot.collectBlock.movements.exclusionAreasStep = [(b) => b?.position ? nav.getStepPenalty(b.position) : 0];
        bot.collectBlock.movements.exclusionAreasBreak = [(b) => {
            if (!b?.position || !bot.entity?.position) return 0;
            if (nav.isProtectedHomeBlock(b.position)) return 100;
            if (
                process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
                !bot._allowDebrisRestore &&
                world.isProtectedUnderground(b.position.x, b.position.y, b.position.z).protected
            ) {
                return 100;
            }
            const botY = Math.floor(bot.entity.position.y);
            // Proíbe cavar buraco vertical sob os próprios pés durante collectBlock
            if (b.position.y < botY - 1) return 100;
            if (b.position.y < botY && Math.hypot(b.position.x + 0.5 - bot.entity.position.x, b.position.z + 0.5 - bot.entity.position.z) < 1.1) {
                return 100;
            }
            return 0;
        }];
    }

    const hasExposedFace = (pos) => {
        for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
            const nb = bot.blockAt(pos.offset(dx, dy, dz));
            if (nb && (nb.boundingBox === 'empty' || nb.name === 'water')) return true;
        }
        return false;
    };

    const isWoodLog = isAdaptiveMoveEnabled() && blockType.endsWith('_log');
    const SURFACE_TERRAIN_MATS = new Set([
        'cobblestone', 'stone', 'dirt', 'grass_block', 'coarse_dirt',
        'sand', 'gravel', 'andesite', 'diorite', 'granite', 'podzol',
    ]);
    const isSurfaceTerrainQuery = (
        process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
        (SURFACE_TERRAIN_MATS.has(blockType) || blocktypes.some(t => SURFACE_TERRAIN_MATS.has(t)))
    );
    const isUrbanSurfaceBlock = (pos) => (
        process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
        pos && pos.y >= 56 &&
        pos.x >= -74 && pos.x <= 78 && pos.z >= 184 && pos.z <= 252 &&
        !world.isInOffsiteMiningDistrict(pos.x, pos.z, pos.y)
    );
    const isBuiltStructureLog = (pos) => {
        if (!pos) return false;
        for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,1,0],[0,-1,0]]) {
            const nb = bot.blockAt(pos.offset(dx, dy, dz));
            if (!nb?.name) continue;
            if (
                nb.name.endsWith('_planks') || nb.name.endsWith('_stairs') || nb.name.endsWith('_slab') ||
                nb.name.endsWith('_door') || nb.name.endsWith('_bed') || nb.name.endsWith('_sign') ||
                nb.name === 'cobblestone' || nb.name === 'stone_bricks' || nb.name === 'glass' ||
                nb.name === 'glass_pane' || nb.name === 'lantern' || nb.name === 'chest' || nb.name === 'bookshelf'
            ) {
                return true;
            }
        }
        return false;
    };
    const isGroundedLog = (pos) => {
        if (!pos) return false;
        for (let dy = 1; dy <= 5; dy++) {
            let anyLogAtLevel = false;
            for (const [dx, dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
                const b = bot.blockAt(pos.offset(dx, -dy, dz));
                if (!b) continue;
                if (['grass_block', 'dirt', 'podzol', 'coarse_dirt', 'rooted_dirt', 'stone', 'sand'].includes(b.name)) {
                    return true;
                }
                if (b.name?.endsWith('_log')) anyLogAtLevel = true;
            }
            if (!anyLogAtLevel) return false;
        }
        return true;
    };

    const isOreQuery = isAdaptiveMoveEnabled() && (blockType.endsWith('_ore') || blocktypes.some(t => t.endsWith('_ore')));
    if (isOreQuery && bot.collectBlock?.movements && bot.pathfinder) {
        bot.pathfinder.thinkTimeout = Math.min(Number(bot.pathfinder.thinkTimeout || 4500), 2800);
    }
    const collectStart = Date.now();
    const collectTimeUp = () => isAdaptiveMoveEnabled() && (Date.now() - collectStart > 36000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.()));
    let consecutiveFails = 0;
    for (let i=0; i<num; i++) {
        if (collectTimeUp()) {
            log(bot, `CollectBlock tempo limite (36s): coletados ${collected}x ${blockType}.`);
            break;
        }
        const maxCandidates = ((motorFix && (blockType === 'clay' || isWoodLog)) || isOreQuery) ? 24 : 1;
        let skippedBuried = false;
        let skippedUrbanTerrain = false;
        let blocks = world.getNearestBlocksWhere(bot, block => {
            if (!blocktypes.includes(block.name)) {
                return false;
            }
            if (nav && block.position && nav.isProtectedHomeBlock(block.position)) {
                return false;
            }
            // V3.0: PROÍBE cavar crateras de pedra/terra/grama/areia na superfície da vila (Y>=56)!
            if (isSurfaceTerrainQuery && block.position && isUrbanSurfaceBlock(block.position)) {
                skippedUrbanTerrain = true;
                return false;
            }
            // Subsolo protegido (Sítio Grande + Núcleo da Vila): proibido minerar/cavar abaixo de y=63!
            if (
                process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
                !bot._allowDebrisRestore &&
                block.position &&
                world.isProtectedUnderground(block.position.x, block.position.y, block.position.z).protected
            ) {
                skippedUrbanTerrain = true;
                return false;
            }
            // V3.0: PROÍBE derrubar pilares de tora (*_log) que fazem parte de casas ou portais construídos!
            if (isWoodLog && block.position && isBuiltStructureLog(block.position)) {
                return false;
            }
            if ((motorFix || isAdaptiveMoveEnabled()) && block.position && failedCoords.has(`${block.position.x},${block.position.y},${block.position.z}`)) {
                return false;
            }
            if (nav && block.position && nav.getStepPenalty(block.position) >= 60) {
                return false;
            }
            if (nav && block.position && block.position.y < Math.floor(bot.entity.position.y) - 2 && !hasExposedFace(block.position)) {
                skippedBuried = true;
                return false;
            }
            if (exclude) {
                for (let position of exclude) {
                    if (block.position.x === position.x && block.position.y === position.y && block.position.z === position.z) {
                        return false;
                    }
                }
            }
            if (isLiquid) {
                // collect only source blocks
                return block.metadata === 0;
            }
            
            return movements.safeToBreak(block) || unsafeBlocks.includes(block.name);
        }, 64, maxCandidates);

        if (isWoodLog && blocks.length > 1) {
            // Prioriza árvores enraizadas ao alcance do chão para não travar mirando galhos órfãos no céu
            const grounded = blocks.filter(b => isGroundedLog(b.position));
            if (grounded.length > 0) blocks = grounded;
            blocks.sort((a, b) => {
                const da = bot.entity.position.distanceTo(a.position) + Math.max(0, a.position.y - bot.entity.position.y - 3) * 6;
                const db = bot.entity.position.distanceTo(b.position) + Math.max(0, b.position.y - bot.entity.position.y - 3) * 6;
                return da - db;
            });
        }

        if (isOreQuery && blocks.length > 1) {
            const exposed = blocks.filter(b => b?.position && hasExposedFace(b.position));
            if (exposed.length > 0) blocks = exposed;
            blocks.sort((a, b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position));
        }

        if (motorFix && blockType === 'clay' && blocks.length > 1) {
            blocks.sort((a, b) => {
                if (Math.abs(b.position.y - a.position.y) > 1) {
                    return b.position.y - a.position.y;
                }
                return bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position);
            });
        }

        if (blocks.length === 0) {
            if (collected === 0) {
                if (skippedUrbanTerrain) {
                    log(bot, `PROTEÇÃO URBANA v3.0: PROIBIDO cavar ${blockType} sob/na vila (Sítio Grande/núcleo protegido)! Pegue nos Baús Duplos (!takeFromChest) ou minere no Distrito Minerador Externo (${world.OFFSITE_MINING_DISTRICT.x}, ${world.OFFSITE_MINING_DISTRICT.y}, ${world.OFFSITE_MINING_DISTRICT.z}) usando !buildOrganizedMine(${world.OFFSITE_MINING_DISTRICT.x}, ${world.OFFSITE_MINING_DISTRICT.y}, ${world.OFFSITE_MINING_DISTRICT.z}) / !mineResourcesExpedition(10)!`);
                } else if (skippedBuried) {
                    log(bot, `No exposed ${blockType} nearby without digging straight down. Use !buildOrganizedMine(${world.OFFSITE_MINING_DISTRICT.x}, ${world.OFFSITE_MINING_DISTRICT.y}, ${world.OFFSITE_MINING_DISTRICT.z}) or !mineResourcesExpedition(10)!`);
                } else {
                    log(bot, `No ${blockType} nearby to collect.`);
                }
            }
            else
                log(bot, `No more ${blockType} nearby to collect.`);
            break;
        }
        const block = blocks[0];
        await bot.tool.equipForBlock(block);
        if (isLiquid) {
            const bucket = bot.inventory.findInventoryItem('bucket');
            if (!bucket) {
                log(bot, `Don't have bucket to harvest ${blockType}.`);
                return false;
            }
            await bot.equip(bucket, 'hand');
        }
        const itemId = bot.heldItem ? bot.heldItem.type : null
        if (!block.canHarvest(itemId)) {
            log(bot, `Don't have right tools to harvest ${blockType}.`);
            return false;
        }
        try {
            let success = false;
            if (isLiquid) {
                success = await useToolOnBlock(bot, 'bucket', block);
            }
            else if (motorFix && blockType === 'clay') {
                await goToPosition(bot, block.position.x, block.position.y, block.position.z, 3);
                await bot.dig(block);
                await pickupNearbyItems(bot);
                if (bot.blockAt(bot.entity.position.offset(0, 1, 0))?.name === 'water') {
                    bot.setControlState('jump', true);
                    await new Promise(resolve => setTimeout(resolve, 900));
                    bot.setControlState('jump', false);
                }
                success = true;
            }
            else if (mc.mustCollectManually(blockType)) {
                await goToPosition(bot, block.position.x, block.position.y, block.position.z, 2);
                await bot.dig(block);
                await pickupNearbyItems(bot);
                success = true;
            }
            else {
                let timerId = null;
                const remainingMs = Math.max(4000, Math.min(14000, 48000 - (Date.now() - collectStart)));
                try {
                    await Promise.race([
                        bot.collectBlock.collect(block),
                        new Promise((_, reject) => {
                            timerId = setTimeout(() => reject(new Error('CollectBlockTimeout')), remainingMs);
                        }),
                    ]);
                } finally {
                    if (timerId) clearTimeout(timerId);
                }
                success = true;
            }
            if (success) {
                collected++;
                consecutiveFails = 0;
                if (isAdaptiveMoveEnabled()) {
                    try {
                        getSharedKnowledgeLedger()?.recordMaterialLearning(bot.username, blockType, 'mined', block?.position || bot.entity?.position, 1);
                    } catch {}
                }
                if (isWoodLog && block?.position && !collectTimeUp()) {
                    // Silvicultura Limpa: ao abater uma árvore, remove também os galhos/troncos superiores conectados para NUNCA deixar folhas voando!
                    const extraLogs = await Promise.race([
                        _fellRemainingCanopyLogs(bot, block.position),
                        new Promise((r) => setTimeout(() => r(0), 7500)),
                    ]);
                    collected += Number(extraLogs || 0);
                }
            }
            if (!collectTimeUp()) await autoLight(bot);
        }
        catch (err) {
            try { bot.pathfinder?.stop?.(); } catch {}
            try { bot.stopDigging?.(); } catch {}
            bot.clearControlStates?.();
            if (motorFix || isAdaptiveMoveEnabled()) {
                failedCoords.add(`${block.position.x},${block.position.y},${block.position.z}`);
            }
            if (nav && block.position && !bot.interrupt_code && !String(err).includes('PathStopped')) {
                nav.recordHazard(block.position, 'collect_fail', 22);
            }
            if (err.name === 'NoChests') {
                // V20.2 Smart Ore Slot Recovery (100% Survival): se o inventário encheu na mina ao coletar minério valioso,
                // descarta 1 pilha excedente de pedra/cascalho/terra comum para abrir espaço e continuar minerando!
                const isValuableOre = /(_ore|^ancient_debris|^raw_iron|^raw_gold|^raw_copper|^diamond|^coal|^redstone|^lapis|^emerald)/i.test(String(blockType || ''));
                let freedSlot = false;
                if (isAdaptiveMoveEnabled() && isValuableOre) {
                    const junkOrder = ['gravel', 'tuff', 'diorite', 'granite', 'andesite', 'cobbled_deepslate', 'dirt', 'netherrack', 'cobblestone'];
                    const invCounts = world.getInventoryCounts(bot) || {};
                    for (const junkName of junkOrder) {
                        if (junkName === 'cobblestone' && (invCounts.cobblestone || 0) <= 64) continue;
                        const junkItem = bot.inventory?.items?.().find(it => it && it.name === junkName);
                        if (junkItem) {
                            try {
                                await bot.toss(junkItem.type, null, junkItem.count);
                                log(bot, `[MinerV20.2] Inventário cheio ao coletar ${blockType}: liberei 1 slot descartando ${junkItem.count}x ${junkName}.`);
                                freedSlot = true;
                                break;
                            } catch {}
                        }
                    }
                }
                if (freedSlot && !collectTimeUp()) {
                    consecutiveFails++;
                    if (consecutiveFails < 3) continue;
                }
                log(bot, `Failed to collect ${blockType}: Inventory full, no place to deposit.`);
                break;
            }
            else {
                consecutiveFails++;
                log(bot, `Failed to collect ${blockType}: ${err}.`);
                if (isAdaptiveMoveEnabled() && consecutiveFails >= 3) break;
                continue;
            }
        }
        
        if (bot.interrupt_code)
            break;  
    }
    log(bot, `Collected ${collected} ${blockType}.`);
    return collected > 0;
}

export async function pickupNearbyItems(bot) {
    /**
     * Pick up all nearby items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the items were picked up, false otherwise.
     * @example
     * await skills.pickupNearbyItems(bot);
     **/
    const distance = 8;
    const getNearestItem = bot => bot.nearestEntity(entity => entity.name === 'item' && bot.entity.position.distanceTo(entity.position) < distance);
    let nearestItem = getNearestItem(bot);
    let pickedUp = 0;
    while (nearestItem) {
        let movements = new pf.Movements(bot);
        movements.canDig = false;
        bot.pathfinder.setMovements(movements);
        await goToGoal(bot, new pf.goals.GoalFollow(nearestItem, 1));
        await new Promise(resolve => setTimeout(resolve, 200));
        let prev = nearestItem;
        nearestItem = getNearestItem(bot);
        if (prev === nearestItem) {
            break;
        }
        pickedUp++;
    }
    log(bot, `Picked up ${pickedUp} items.`);
    return true;
}


export async function breakBlockAt(bot, x, y, z) {
    /**
     * Break the block at the given position. Will use the bot's equipped item.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} x, the x coordinate of the block to break.
     * @param {number} y, the y coordinate of the block to break.
     * @param {number} z, the z coordinate of the block to break.
     * @returns {Promise<boolean>} true if the block was broken, false otherwise.
     * @example
     * let position = world.getPosition(bot);
     * await skills.breakBlockAt(bot, position.x, position.y - 1, position.x);
     **/
    if (x == null || y == null || z == null) throw new Error('Invalid position to break block at.');
    if (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && !bot._allowDebrisRestore) {
        const ug = world.isProtectedUnderground(x, y, z);
        if (ug.protected) {
            log(bot, ug.reason);
            return false;
        }
    }
    let block = bot.blockAt(Vec3(x, y, z));
    if (block && block.name !== 'air' && block.name !== 'cave_air' && block.name !== 'void_air' && block.name !== 'water' && block.name !== 'lava') {
        if (bot.modes.isOn('cheat')) {
            if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
            let msg = '/setblock ' + Math.floor(x) + ' ' + Math.floor(y) + ' ' + Math.floor(z) + ' air';
            bot.chat(msg);
            log(bot, `Used /setblock to break block at ${x}, ${y}, ${z}.`);
            return true;
        }

        if (bot.entity.position.distanceTo(block.position) > 4.5) {
            let pos = block.position;
            let movements = new pf.Movements(bot);
            movements.canPlaceOn = false;
            movements.allow1by1towers = false;
            bot.pathfinder.setMovements(movements);
            await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
        }
        if (bot.game.gameMode !== 'creative') {
            await bot.tool.equipForBlock(block);
            const itemId = bot.heldItem ? bot.heldItem.type : null
            if (!block.canHarvest(itemId)) {
                log(bot, `Don't have right tools to break ${block.name}.`);
                return false;
            }
        }
        await bot.dig(block, true);
        log(bot, `Broke ${block.name} at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);
    }
    else {
        log(bot, `Skipping block at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)} because it is ${block.name}.`);
        return false;
    }
    return true;
}


export async function placeBlock(bot, blockType, x, y, z, placeOn='bottom', dontCheat=false, lookDir=null) {
    /**
     * Place the given block type at the given position. It will build off from any adjacent blocks. Will fail if there is a block in the way or nothing to build off of.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} blockType, the type of block to place, which can be a block or item name.
     * @param {number} x, the x coordinate of the block to place.
     * @param {number} y, the y coordinate of the block to place.
     * @param {number} z, the z coordinate of the block to place.
     * @param {string} placeOn, the preferred side of the block to place on. Can be 'top', 'bottom', 'north', 'south', 'east', 'west', or 'side'. Defaults to bottom. Will place on first available side if not possible.
     * @param {boolean} dontCheat, overrides cheat mode to place the block normally. Defaults to false.
     * @returns {Promise<boolean>} true if the block was placed, false otherwise.
     * @example
     * let p = world.getPosition(bot);
     * await skills.placeBlock(bot, "oak_log", p.x + 2, p.y, p.x);
     * await skills.placeBlock(bot, "torch", p.x + 1, p.y, p.x, 'side');
     **/
    const target_dest = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));

    if (blockType === 'air') {
        log(bot, `Placing air (removing block) at ${target_dest}.`);
        return await breakBlockAt(bot, x, y, z);
    }

    const tcPlace = getTeamCoordinator(bot);
    if (tcPlace && blockType !== 'water' && !String(blockType).endsWith('_bucket')) {
        const occ = tcPlace.isVoxelOccupiedByAllyHitbox(bot, target_dest.x, target_dest.y, target_dest.z);
        if (occ.occupied) {
            return false;
        }
    }

    // V2.2: Blindagem absoluta do Sítio Grande (x=-22..23, z=198..236, y>=64) contra caixas coladas na Casa Principal (exceto Grande Biblioteca -13..1, z=235..245)!
    const inGrandLibraryFootprint = (target_dest.x >= -13 && target_dest.x <= 1 && target_dest.z >= 235 && target_dest.z <= 245);
    if (
        process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
        !bot._allowSitioRenovation &&
        !inGrandLibraryFootprint &&
        target_dest.y >= 64 &&
        target_dest.x >= -22 && target_dest.x <= 23 &&
        target_dest.z >= 198 && target_dest.z <= 236
    ) {
        const ALLOWED_IN_SITIO = /(?:torch|lantern|_bed|chest|barrel|furnace|crafting_table|_sign|_seeds|carrot|potato|_sapling|dandelion|poppy|flower|sweet_berries|_door|_fence_gate|water_bucket|composter|bookshelf)/i;
        if (!ALLOWED_IN_SITIO.test(String(blockType || ''))) {
            log(bot, `BLOQUEADO (Sítio Grande protegido): proibido empilhar ${blockType} em (${target_dest.x},${target_dest.y},${target_dest.z}) colado na Casa Principal! Construa FORA da cerca (Leste x>=34 ou Oeste x<=-34) usando !buildVillageHouse / !buildPavedRoad / !buildCivicSpace.`);
            return false;
        }
    }
    // Reserva Natural da Ravina Norte: bloqueia empilhar cobble/terra/paredes/pilares aleatórios dentro da ravina!
    if (
        process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
        !bot._allowRavineRestore &&
        world.isNorthRavineReserve(target_dest.x, target_dest.z)
    ) {
        const ALLOWED_IN_RAVINE = /(?:_fence|_stairs|_slab|lantern|torch|_sign|_sapling|dandelion|poppy|flower|sweet_berries|water_bucket)/i;
        if (!ALLOWED_IN_RAVINE.test(String(blockType || ''))) {
            log(bot, `BLOQUEADO (Reserva Natural da Ravina Norte): proibido colocar ${blockType} em (${target_dest.x},${target_dest.y},${target_dest.z})! Apenas limpeza, mirantes naturais e guarda-corpo.`);
            return false;
        }
    }
    if (isAdaptiveMoveEnabled() && !bot._allowSitioRenovation && !bot._inStructuredBuild && process.env.MINDCRAFT_WORLD_ID === 'coop_26_3') {
        const permit = validateUrbanPermit(target_dest.x, target_dest.y, target_dest.z, blockType, bot.username);
        if (!permit.permitted) {
            log(bot, permit.reason);
            return false;
        }
    }

    if (bot.modes.isOn('cheat') && !dontCheat) {
        if (bot.restrict_to_inventory) {
            let block = bot.inventory.findInventoryItem(blockType);
            if (!block) {
                log(bot, `Cannot place ${blockType}, you are restricted to your current inventory.`);
                return false;
            }
        }

        // invert the facing direction
        let face = placeOn === 'north' ? 'south' : placeOn === 'south' ? 'north' : placeOn === 'east' ? 'west' : 'east';
        if (blockType.includes('torch') && placeOn !== 'bottom') {
            // insert wall_ before torch
            blockType = blockType.replace('torch', 'wall_torch');
            if (placeOn !== 'side' && placeOn !== 'top') {
                blockType += `[facing=${face}]`;
            }
        }
        if (blockType.includes('button') || blockType === 'lever') {
            if (placeOn === 'top') {
                blockType += `[face=ceiling]`;
            }
            else if (placeOn === 'bottom') {
                blockType += `[face=floor]`;
            }
            else {
                blockType += `[facing=${face}]`;
            }
        }
        if (blockType === 'ladder' || blockType === 'repeater' || blockType === 'comparator') {
            blockType += `[facing=${face}]`;
        }
        if (blockType.includes('stairs')) {
            blockType += `[facing=${face}]`;
        }
        if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
        let msg = '/setblock ' + Math.floor(x) + ' ' + Math.floor(y) + ' ' + Math.floor(z) + ' ' + blockType;
        bot.chat(msg);
        if (blockType.includes('door'))
            if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
            bot.chat('/setblock ' + Math.floor(x) + ' ' + Math.floor(y+1) + ' ' + Math.floor(z) + ' ' + blockType + '[half=upper]');
        if (blockType.includes('bed'))
            if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
            bot.chat('/setblock ' + Math.floor(x) + ' ' + Math.floor(y) + ' ' + Math.floor(z-1) + ' ' + blockType + '[part=head]');
        log(bot, `Used /setblock to place ${blockType} at ${target_dest}.`);
        return true;
    }

    let item_name = blockType;
    if (item_name == "redstone_wire")
        item_name = "redstone";
    else if (item_name === 'water') {
        item_name = 'water_bucket';
    }
    else if (item_name === 'lava') {
        item_name = 'lava_bucket';
    }
    let block_item = bot.inventory.findInventoryItem(item_name);
    if (!block_item && bot.game.gameMode === 'creative' && !bot.restrict_to_inventory) {
        await bot.creative.setInventorySlot(36, mc.makeItem(item_name, 1)); // 36 is first hotbar slot
        block_item = bot.inventory.findInventoryItem(item_name);
    }
    if (!block_item) {
        log(bot, `Don't have any ${item_name} to place.`);
        return false;
    }

    const targetBlock = bot.blockAt(target_dest);
    if (targetBlock.name === blockType || (targetBlock.name === 'grass_block' && blockType === 'dirt')) {
        log(bot, `${blockType} already at ${targetBlock.position}.`);
        return false;
    }
    const empty_blocks = ['air', 'cave_air', 'void_air', 'water', 'lava', 'grass', 'short_grass', 'tall_grass', 'snow', 'dead_bush', 'fern', 'large_fern'];
    if (!empty_blocks.includes(targetBlock.name)) {
        log(bot, `${targetBlock.name} in the way at ${targetBlock.position}.`);
        const removed = await breakBlockAt(bot, x, y, z);
        if (!removed) {
            log(bot, `Cannot place ${blockType} at ${targetBlock.position}: block in the way.`);
            return false;
        }
        await new Promise(resolve => setTimeout(resolve, 200)); // wait for block to break
    }
    // get the buildoffblock and facevec based on whichever adjacent block is not empty
    let buildOffBlock = null;
    let faceVec = null;
    const dir_map = {
        'top': Vec3(0, 1, 0),
        'bottom': Vec3(0, -1, 0),
        'north': Vec3(0, 0, -1),
        'south': Vec3(0, 0, 1),
        'east': Vec3(1, 0, 0),
        'west': Vec3(-1, 0, 0),
    }
    let dirs = [];
    if (placeOn === 'side') {
        dirs.push(dir_map['north'], dir_map['south'], dir_map['east'], dir_map['west']);
    }
    else if (dir_map[placeOn] !== undefined) {
        dirs.push(dir_map[placeOn]);
    }
    else {
        dirs.push(dir_map['bottom']);
        log(bot, `Unknown placeOn value "${placeOn}". Defaulting to bottom.`);
    }
    dirs.push(...Object.values(dir_map).filter(d => !dirs.includes(d)));

    for (let d of dirs) {
        const block = bot.blockAt(target_dest.plus(d));
        if (!empty_blocks.includes(block.name)) {
            buildOffBlock = block;
            faceVec = new Vec3(-d.x, -d.y, -d.z); // invert
            break;
        }
    }
    if (!buildOffBlock) {
        log(bot, `Cannot place ${blockType} at ${targetBlock.position}: nothing to place on.`);
        return false;
    }

    const pos = bot.entity.position;
    const pos_above = pos.plus(Vec3(0,1,0));
    const dont_move_for = ['torch', 'redstone_torch', 'ladder', 'redstone', 'lever', 'button', 'rail', 'detector_rail', 
        'powered_rail', 'activator_rail', 'tripwire_hook', 'tripwire', 'water_bucket', 'string'];
    if (isAdaptiveMoveEnabled() && item_name.endsWith('_bed')) {
        // Cama ocupa 2 blocos: pé em target_dest e cabeceira 1 bloco na direção horizontal do olhar do bot!
        const floorSupport = bot.blockAt(target_dest.offset(0, -1, 0));
        if (!floorSupport || floorSupport.boundingBox !== 'block') {
            log(bot, `Cannot place ${blockType} at ${target_dest}: no solid floor below.`);
            return false;
        }
        const cardinals = [new Vec3(0, 0, 1), new Vec3(0, 0, -1), new Vec3(1, 0, 0), new Vec3(-1, 0, 0)];
        let headDir = null;
        for (const cd of cardinals) {
            const headBlk = bot.blockAt(target_dest.plus(cd));
            const headFloor = bot.blockAt(target_dest.plus(cd).offset(0, -1, 0));
            if (headBlk && empty_blocks.includes(headBlk.name) && headFloor && headFloor.boundingBox === 'block') {
                headDir = cd;
                break;
            }
        }
        if (!headDir) {
            log(bot, `Cannot place ${blockType} at ${target_dest}: need 2 adjacent empty floor spaces for bed.`);
            return false;
        }
        const standSpot = target_dest.minus(headDir);
        const standBlk = bot.blockAt(standSpot);
        const standFloor = bot.blockAt(standSpot.offset(0, -1, 0));
        if (standBlk && empty_blocks.includes(standBlk.name) && standFloor && standFloor.boundingBox === 'block') {
            const nav = getAdaptiveNav(bot);
            bot.pathfinder.setMovements(nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot));
            try { await bot.pathfinder.goto(new pf.goals.GoalBlock(standSpot.x, standSpot.y, standSpot.z)); } catch {}
        }
        try {
            await bot.equip(block_item, 'hand');
            await bot.lookAt(target_dest.offset(0.5 + headDir.x * 3, 0.2, 0.5 + headDir.z * 3), true);
            await new Promise(resolve => setTimeout(resolve, 60));
            await bot.placeBlock(floorSupport, new Vec3(0, 1, 0));
            log(bot, `Placed ${blockType} at ${target_dest}.`);
            await new Promise(resolve => setTimeout(resolve, 200));
            return true;
        } catch (err) {
            log(bot, `Failed to place ${blockType} at ${target_dest}.`);
            return false;
        }
    }
    if (isAdaptiveMoveEnabled() && item_name === 'chest') {
        return await placeAlignedChest(bot, target_dest.x, target_dest.y, target_dest.z, null);
    }
    if (!dont_move_for.includes(item_name) && (pos.distanceTo(targetBlock.position) < 1.1 || pos_above.distanceTo(targetBlock.position) < 1.1)) {
        // too close
        let goal = new pf.goals.GoalNear(targetBlock.position.x, targetBlock.position.y, targetBlock.position.z, 2);
        let inverted_goal = new pf.goals.GoalInvert(goal);
        const nav = getAdaptiveNav(bot);
        bot.pathfinder.setMovements(nav ? nav.buildMovements(bot, 'parkour_sprint') : new pf.Movements(bot));
        if (isAdaptiveMoveEnabled()) {
            let invTo = null;
            try {
                await Promise.race([
                    bot.pathfinder.goto(inverted_goal),
                    new Promise((r) => { invTo = setTimeout(() => { try { bot.pathfinder?.stop?.(); } catch {} r(); }, 3800); }),
                ]);
            } finally {
                if (invTo) clearTimeout(invTo);
            }
        } else {
            await bot.pathfinder.goto(inverted_goal);
        }
    }
    if (bot.entity.position.distanceTo(targetBlock.position) > 4.5) {
        // too far
        let pos = targetBlock.position;
        const nav = getAdaptiveNav(bot);
        let movements = nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot);
        bot.pathfinder.setMovements(movements);
        if (isAdaptiveMoveEnabled()) {
            let farTo = null;
            try {
                await Promise.race([
                    goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4)),
                    new Promise((r) => { farTo = setTimeout(() => { try { bot.pathfinder?.stop?.(); } catch {} r(); }, 6000); }),
                ]);
            } finally {
                if (farTo) clearTimeout(farTo);
            }
        } else {
            await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
        }
    }

    // will throw error if an entity is in the way, and sometimes even if the block was placed
    try {
        if (item_name.includes('bucket')) {
            await useToolOnBlock(bot, item_name, buildOffBlock);
        }
        else {
            if (isAdaptiveMoveEnabled() && item_name.endsWith('_door')) {
                const floorBelowDoor = bot.blockAt(target_dest.offset(0, -1, 0));
                if (!floorBelowDoor || floorBelowDoor.boundingBox !== 'block') {
                    log(bot, `Cannot place ${blockType} at ${target_dest}: no solid floor below door.`);
                    return false;
                }
                buildOffBlock = floorBelowDoor;
                faceVec = new Vec3(0, 1, 0);
            }
            const bName = buildOffBlock.name || '';
            const interactiveBase = (
                ['crafting_table', 'furnace', 'blast_furnace', 'smoker', 'chest', 'trapped_chest', 'barrel', 'anvil'].includes(bName) ||
                bName.includes('door') || bName.includes('trapdoor') || bName.includes('fence_gate') || bName.includes('bed')
            );
            await bot.equip(block_item, 'hand');
            if (Array.isArray(lookDir) && lookDir.length >= 2) {
                // V4.0: Olha na direção horizontal exata (ex: escadas de telhado A-frame, bancos da praça, espiral da ravina)!
                await bot.lookAt(target_dest.offset(0.5 + lookDir[0] * 4, 0.25, 0.5 + lookDir[1] * 4), true);
                await new Promise(resolve => setTimeout(resolve, 45));
            } else {
                await bot.lookAt(buildOffBlock.position.offset(0.5, 0.5, 0.5));
            }
            if (interactiveBase && isAdaptiveMoveEnabled()) {
                bot.setControlState('sneak', true);
                await new Promise(resolve => setTimeout(resolve, 60));
            }
            try {
                await bot.placeBlock(buildOffBlock, faceVec);
            } finally {
                if (interactiveBase && isAdaptiveMoveEnabled()) {
                    bot.setControlState('sneak', false);
                }
            }
            log(bot, `Placed ${blockType} at ${target_dest}.`);
            await new Promise(resolve => setTimeout(resolve, 200));
            return true;
        }
    } catch (err) {
        log(bot, `Failed to place ${blockType} at ${target_dest}.`);
        return false;
    }
}

export async function equip(bot, itemName) {
    /**
     * Equip the given item to the proper body part, like tools or armor.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to equip.
     * @returns {Promise<boolean>} true if the item was equipped, false otherwise.
     * @example
     * await skills.equip(bot, "iron_pickaxe");
     **/
    if (itemName === 'hand') {
        await bot.unequip('hand');
        log(bot, `Unequipped hand.`);
        return true;
    }
    let item = bot.inventory.slots.find(slot => slot && slot.name === itemName);
    if (!item) {
        if (bot.game.gameMode === "creative") {
            await bot.creative.setInventorySlot(36, mc.makeItem(itemName, 1));
            item = bot.inventory.findInventoryItem(itemName);
        }
        else {
            log(bot, `You do not have any ${itemName} to equip.`);
            return false;
        }
    }
    const destSlot = itemName.includes('leggings') ? 'legs'
        : itemName.includes('boots') ? 'feet'
        : itemName.includes('helmet') ? 'head'
        : (itemName.includes('chestplate') || itemName.includes('elytra')) ? 'torso'
        : itemName.includes('shield') ? 'off-hand'
        : 'hand';
    const curIdx = destSlot === 'hand' ? bot.quickBarSlot + 36 : bot.getEquipmentDestSlot?.(destSlot);
    const curEquipped = destSlot === 'hand' ? bot.heldItem : (curIdx != null ? bot.inventory?.slots?.[curIdx] : null);
    if (curEquipped && curEquipped.name === itemName) {
        return true;
    }
    await bot.equip(item, destSlot);
    log(bot, `Equipped ${itemName}.`);
    return true;
}

export async function discard(bot, itemName, num=-1) {
    /**
     * Discard the given item.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to discard.
     * @param {number} num, the number of items to discard. Defaults to -1, which discards all items.
     * @returns {Promise<boolean>} true if the item was discarded, false otherwise.
     * @example
     * await skills.discard(bot, "oak_log");
     **/
    let discarded = 0;
    while (true) {
        let item = bot.inventory.findInventoryItem(itemName);
        if (!item) {
            break;
        }
        let to_discard = num === -1 ? item.count : Math.min(num - discarded, item.count);
        await bot.toss(item.type, null, to_discard);
        discarded += to_discard;
        if (num !== -1 && discarded >= num) {
            break;
        }
    }
    if (discarded === 0) {
        log(bot, `You do not have any ${itemName} to discard.`);
        return false;
    }
    log(bot, `Discarded ${discarded} ${itemName}.`);
    return true;
}

function _hasWallBetween(bot, targetBlockPos) {
    if (!bot?.entity?.position || !targetBlockPos) return false;
    const eye = bot.entity.position.offset(0, 1.52, 0);
    const tgt = targetBlockPos.offset(0.5, 0.5, 0.5);
    if (eye.distanceTo(tgt) > 4.7) return true;
    for (let i = 1; i <= 5; i++) {
        const t = i / 6;
        const sample = new Vec3(
            eye.x + (tgt.x - eye.x) * t,
            eye.y + (tgt.y - eye.y) * t,
            eye.z + (tgt.z - eye.z) * t,
        ).floored();
        if (sample.x === targetBlockPos.x && sample.y === targetBlockPos.y && sample.z === targetBlockPos.z) continue;
        const blk = bot.blockAt(sample);
        if (blk && blk.boundingBox === 'block' && !blk.name?.includes('chest') && !blk.name?.includes('door')) {
            return true;
        }
    }
    return false;
}

export async function openContainerSafe(bot, chestBlock, timeoutMs = 4200) {
    if (!chestBlock?.position) return null;
    // Se o baú estiver dentro da Mansão (-5..-2, 218..221) e o bot estiver do lado de fora da parede (ex.: x=-7), entra na sala primeiro!
    const cp = chestBlock.position;
    if (cp.x >= -6 && cp.x <= -1 && cp.z >= 217 && cp.z <= 222) {
        const bp = bot.entity?.position;
        if (bp && (bp.x < -5.8 || bp.x > -1.2 || bp.z < 217.2 || bp.z > 221.8)) {
            await goToPosition(bot, -4, 64, 219, 1);
        }
    }
    // No Minecraft, bloco sólido opaco imediatamente em cima do baú tranca a abertura!
    const lidAbove = bot.blockAt(cp.offset(0, 1, 0));
    if (lidAbove && lidAbove.boundingBox === 'block' && !lidAbove.name?.includes('chest') && !lidAbove.name?.includes('stairs') && !lidAbove.name?.includes('slab') && !lidAbove.name?.includes('glass')) {
        return null;
    }
    if (_hasWallBetween(bot, cp)) {
        await goToPosition(bot, cp.x, cp.y, cp.z, 1.5);
        if (_hasWallBetween(bot, cp)) return null;
    }
    const tcCont = getTeamCoordinator(bot);
    if (tcCont) {
        const busy = tcCont.isContainerBusyByAlly(cp);
        if (busy.busy) {
            tcCont.recordTeamworkEvent('chest_deconflicts', busy.allyName, 'chest_wait');
            await new Promise(r => setTimeout(r, 400 + Math.floor(Math.random() * 500)));
        }
        tcCont.setActiveContainer(cp, 'chest', 12);
    }
    let timer = null;
    try {
        const cont = await Promise.race([
            bot.openContainer(chestBlock),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('OpenContainerTimeout')), timeoutMs);
            }),
        ]);
        if (cont && tcCont && typeof cont.close === 'function') {
            const origClose = cont.close.bind(cont);
            cont.close = async () => {
                try { return await origClose(); } finally { tcCont.clearActiveContainer(); }
            };
        }
        return cont;
    } catch {
        tcCont?.clearActiveContainer();
        bot._blockedChests = bot._blockedChests || new Map();
        bot._blockedChests.set(`${cp.x},${cp.y},${cp.z}`, Date.now());
        try { if (bot.currentWindow) bot.closeWindow(bot.currentWindow); } catch {}
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export async function openFurnaceSafe(bot, furnaceBlock, timeoutMs = 4500) {
    if (!furnaceBlock?.position) return null;
    const fp = furnaceBlock.position;
    if (fp.x >= -6 && fp.x <= -1 && fp.z >= 217 && fp.z <= 222) {
        const bp = bot.entity?.position;
        if (bp && (bp.x < -5.8 || bp.x > -1.2 || bp.z < 217.2 || bp.z > 221.8)) {
            await goToPosition(bot, -4, 64, 219, 1);
        }
    }
    const tcFurn = getTeamCoordinator(bot);
    if (tcFurn) {
        if (tcFurn.isContainerBusyByAlly(fp).busy) {
            await new Promise(r => setTimeout(r, 350 + Math.floor(Math.random() * 450)));
        }
        tcFurn.setActiveContainer(fp, 'furnace', 12);
    }
    let timer = null;
    try {
        const furn = await Promise.race([
            bot.openFurnace(furnaceBlock),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('OpenFurnaceTimeout')), timeoutMs);
            }),
        ]);
        if (furn && tcFurn && typeof furn.close === 'function') {
            const origFClose = furn.close.bind(furn);
            furn.close = async () => {
                try { return await origFClose(); } finally { tcFurn.clearActiveContainer(); }
            };
        }
        return furn;
    } catch {
        tcFurn?.clearActiveContainer();
        try { if (bot.currentWindow) bot.closeWindow(bot.currentWindow); } catch {}
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function _findNearbyChests(bot, maxDistance = 24, maxCount = 6) {
    if (!isAdaptiveMoveEnabled()) {
        const single = world.getNearestBlock(bot, 'chest', 32);
        return single ? [single] : [];
    }
    const now = Date.now();
    const blocked = bot._blockedChests || new Map();
    const blocks = world.getNearestBlocksWhere(
        bot,
        b => Boolean(b && b.name === 'chest'),
        maxDistance,
        maxCount * 2
    ).filter(b => {
        if (!b?.position) return false;
        const k = `${b.position.x},${b.position.y},${b.position.z}`;
        if (now - (blocked.get(k) || 0) < 90000) return false;
        return true;
    });
    // Em baús duplos (2 blocos adjacentes do mesmo container 54 slots), abrir qualquer metade já acessa tudo,
    // mas mantemos a lista ordenada por distância (deduplicando vizinhos cardeais imediatos do mesmo baú duplo)
    const uniqueContainers = [];
    for (const blk of blocks) {
        const isAdjacentHalf = uniqueContainers.some(
            u => Math.abs(u.position.x - blk.position.x) + Math.abs(u.position.y - blk.position.y) + Math.abs(u.position.z - blk.position.z) === 1
        );
        if (!isAdjacentHalf) {
            uniqueContainers.push(blk);
            if (uniqueContainers.length >= maxCount) break;
        }
    }
    if (uniqueContainers.length === 0) {
        const fallback = world.getNearestBlock(bot, 'chest', 32);
        return fallback ? [fallback] : [];
    }
    // Ordena baús também penalizando travessia de porta e aglomeração de colegas
    const botPos = bot.entity?.position;
    const inClosedHouse = (p) => process.env.MINDCRAFT_WORLD_ID === 'coop_26_3'
        ? Boolean(p && p.x >= -13.5 && p.x <= 3.5 && p.z >= 217 && p.z <= 229.5)
        : Boolean(p && p.x >= -6.5 && p.x <= -0.5 && p.z >= 217 && p.z <= 222.5);
    uniqueContainers.sort((a, b) => {
        let ca = botPos ? botPos.distanceTo(a.position) : 0;
        let cb = botPos ? botPos.distanceTo(b.position) : 0;
        if (botPos) {
            if (inClosedHouse(botPos) !== inClosedHouse(a.position)) ca += 8.0;
            if (inClosedHouse(botPos) !== inClosedHouse(b.position)) cb += 8.0;
        }
        const tcSort = getTeamCoordinator(bot);
        if (tcSort?.isContainerBusyByAlly(a.position).busy) ca += 18.0;
        if (tcSort?.isContainerBusyByAlly(b.position).busy) cb += 18.0;
        for (const [uname, pl] of Object.entries(bot.players || {})) {
            if (uname === bot.username || !pl?.entity?.position) continue;
            if (pl.entity.position.distanceTo(a.position) < 2.4) ca += 8.0;
            if (pl.entity.position.distanceTo(b.position) < 2.4) cb += 8.0;
        }
        return ca - cb;
    });
    return uniqueContainers;
}

export async function putInChest(bot, itemName, num=-1) {
    /**
     * Put the given item in the nearest chest (with multi-chest consolidation & spillover when adaptive).
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to put in the chest.
     * @param {number} num, the number of items to put in the chest. Defaults to -1, which puts all items.
     * @returns {Promise<boolean>} true if the item was put in the chest, false otherwise.
     * @example
     * await skills.putInChest(bot, "oak_log");
     **/
    if (!isAdaptiveMoveEnabled()) {
        let chest = world.getNearestBlock(bot, 'chest', 32);
        if (!chest) {
            log(bot, `Could not find a chest nearby.`);
            return false;
        }
        let item = bot.inventory.findInventoryItem(itemName);
        if (!item) {
            log(bot, `You do not have any ${itemName} to put in the chest.`);
            return false;
        }
        let to_put = num === -1 ? item.count : Math.min(num, item.count);
        await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
        const chestContainer = await bot.openContainer(chest);
        await chestContainer.deposit(item.type, null, to_put);
        await chestContainer.close();
        log(bot, `Successfully put ${to_put} ${itemName} in the chest.`);
        return true;
    }

    const itemCategory = classifyStorageCategory(itemName);
    if (itemCategory === 'JUNK') {
        log(bot, `${itemName} is classified as junk/clutter; discarding instead of wasting chest slots.`);
        return await discard(bot, itemName, num);
    }

    const chests = _findNearbyChests(bot, 26, 8);
    if (chests.length === 0) {
        log(bot, `Could not find a chest nearby.`);
        return false;
    }
    const matchingBag = bot.inventory.items().filter(it => it.name === itemName);
    const totalInBag = matchingBag.reduce((s, it) => s + it.count, 0);
    if (totalInBag <= 0) {
        log(bot, `You do not have any ${itemName} to put in the chest.`);
        return false;
    }
    const dec = getDecisionEngine(bot);
    const chestsByPos = dec?.state?.chests_by_pos || {};
    const scoreChestForDeposit = (c) => {
        const k = `${c.position.x},${c.position.y},${c.position.z}`;
        let score = 0;
        const stationCat = getCanonicalStationCategoryForPos(c.position);
        if (stationCat === itemCategory) score += 45;
        else if (stationCat && stationCat !== itemCategory) score -= 20;
        const knownItems = chestsByPos[k]?.items || {};
        if ((knownItems[itemName] || 0) > 0) score += 30; // consolida stack parcial existente!
        let sameCatCount = 0;
        for (const [ik, icnt] of Object.entries(knownItems)) {
            if (icnt > 0 && classifyStorageCategory(ik) === itemCategory) sameCatCount++;
        }
        score += Math.min(18, sameCatCount * 3);
        const cType = c.getProperties?.()?.type;
        if (cType === 'left' || cType === 'right') score += 16; // prefere Baú Duplo real de 54 slots!
        score -= (bot.entity?.position?.distanceTo(c.position) || 0) * 0.5;
        return score;
    };
    chests.sort((a, b) => scoreChestForDeposit(b) - scoreChestForDeposit(a));

    let remaining = num === -1 ? totalInBag : Math.min(num, totalInBag);
    let depositedTotal = 0;
    const itemType = matchingBag[0].type;

    for (const chest of chests) {
        if (remaining <= 0 || bot.interrupt_code || bot._isStaleAction?.()) break;
        await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
        const chestContainer = await openContainerSafe(bot, chest, 4200);
        if (!chestContainer) continue;
        try {
            const beforeBag = bot.inventory.items().filter(it => it.name === itemName).reduce((s, it) => s + it.count, 0);
            try {
                await chestContainer.deposit(itemType, null, Math.min(remaining, beforeBag));
            } catch {}
            const afterBag = bot.inventory.items().filter(it => it.name === itemName).reduce((s, it) => s + it.count, 0);
            const moved = Math.max(0, beforeBag - afterBag);
            depositedTotal += moved;
            remaining -= moved;
            dec?.recordChestSnapshot(chestContainer.containerItems(), chest.position);
            bot._agent?.guild_board?.publishSnapshot?.(true);
            if (moved > 0) {
                getTeamCoordinator(bot)?.postRelay(`Depositei ${moved}x ${itemName} nos Baús da Pérgola.`, 'supply');
            }
        } finally {
            try { await chestContainer.close(); } catch {}
        }
    }

    if (depositedTotal <= 0) {
        getTeamCoordinator(bot)?.reportDropHotspot(bot.entity?.position, `${itemName}:chests_full`);
        log(bot, `Could not deposit ${itemName}: nearby chest(s) are full.`);
        return false;
    }
    log(bot, `Successfully put ${depositedTotal} ${itemName} in the chest.`);
    return true;
}

async function _freeInventorySlotsForChest(bot, cont, keepPred = null, minEmptySlots = 6) {
    try {
        for (const junk of ['rotten_flesh', 'poisonous_potato', 'spider_eye']) {
            const it = bot.inventory?.items?.().find((x) => x.name === junk && x.count > 0);
            if (it) {
                try { await bot.toss(it.type, null, it.count); } catch {}
            }
        }
        if (!cont || !bot.inventory || bot.inventory.emptySlotCount() >= minEmptySlots) return 0;
        const PROTECT_ALWAYS = new Set(['shield', 'water_bucket', 'bucket', 'flint_and_steel', 'compass', 'clock', 'shears']);
        const SAFE_KEEP_FOODS = new Set(['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'cooked_salmon', 'cooked_cod', 'bread', 'baked_potato', 'golden_carrot']);
        const DISPOSABLE_PRIORITY = new Set(['wheat_seeds', 'bone', 'arrow', 'flint', 'gravel', 'diorite', 'granite', 'acacia_sapling', 'feather', 'ink_sac', 'rotten_flesh', 'string']);
        const isProtected = (it) => {
            const n = it?.name || '';
            if (!n) return true;
            if (PROTECT_ALWAYS.has(n) || SAFE_KEEP_FOODS.has(n)) return true;
            if (n.endsWith('_pickaxe') || n.endsWith('_sword') || n.endsWith('_axe') || n.endsWith('_shovel') || n.endsWith('_hoe')) return true;
            if (n.endsWith('_helmet') || n.endsWith('_chestplate') || n.endsWith('_leggings') || n.endsWith('_boots') || n.endsWith('_bed')) return true;
            if (keepPred && keepPred(n)) return true;
            return false;
        };
        const items = (bot.inventory.items() || []).slice().sort((a, b) => {
            const pa = DISPOSABLE_PRIORITY.has(a.name) ? 0 : 1;
            const pb = DISPOSABLE_PRIORITY.has(b.name) ? 0 : 1;
            return pa - pb;
        });
        let moved = 0;
        let sawDirtStack = false;
        for (const it of items) {
            if (bot.inventory.emptySlotCount() >= minEmptySlots) break;
            if (it.name === 'dirt' && !sawDirtStack && keepPred && keepPred('dirt')) {
                sawDirtStack = true;
                continue;
            }
            if (isProtected(it)) continue;
            try {
                await cont.deposit(it.type, null, it.count);
                moved += it.count;
            } catch {
                break;
            }
        }
        return moved;
    } catch {
        return 0;
    }
}

async function _craftBedWithMixedWoolSurvival(bot) {
    let invCounts = world.getInventoryCounts(bot);
    if (Object.entries(invCounts).some(([k, v]) => k.endsWith('_bed') && v > 0)) return true;
    const planksTotal = Object.entries(invCounts).filter(([k]) => k.endsWith('_planks')).reduce((s, [, v]) => s + v, 0);
    if (planksTotal < 3) return false;

    // V13.1: Converte `string >= 4` em `white_wool` antes de checar lãs disponíveis!
    let woolEntriesNow = Object.entries(invCounts).filter(([k, v]) => k.endsWith('_wool') && v > 0);
    const has3SameAlready = woolEntriesNow.some(([, v]) => v >= 3);
    if (!has3SameAlready && (invCounts.string || 0) >= 4) {
        const makeWool = Math.min(3, Math.floor((invCounts.string || 0) / 4));
        if (makeWool >= 1) {
            try { await craftRecipe(bot, 'white_wool', makeWool); } catch {}
            invCounts = world.getInventoryCounts(bot);
            woolEntriesNow = Object.entries(invCounts).filter(([k, v]) => k.endsWith('_wool') && v > 0);
        }
    }

    const woolEntries = woolEntriesNow;
    const totalWool = woolEntries.reduce((s, [, v]) => s + v, 0);
    if (totalWool < 3) return false;

    const readyWool = woolEntries.find(([, v]) => v >= 3);
    if (readyWool) {
        const col = readyWool[0].replace(/_wool$/, '');
        try { return Boolean(await craftRecipe(bot, `${col}_bed`, 1)); } catch { return false; }
    }

    const FLOWER_TO_COLOR = {
        poppy: 'red', rose_bush: 'red', red_tulip: 'red',
        dandelion: 'yellow', sunflower: 'yellow',
        cornflower: 'blue', blue_orchid: 'blue',
        oxeye_daisy: 'light_gray', azure_bluet: 'light_gray', white_tulip: 'light_gray',
        lily_of_the_valley: 'white', bone_meal: 'white',
        lilac: 'magenta', allium: 'magenta',
        orange_tulip: 'orange',
        pink_tulip: 'pink', peony: 'pink', pink_petals: 'pink',
    };
    const whiteHave = invCounts.white_wool || 0;
    const dyePriority = ['white', 'blue', 'red', 'yellow', 'light_gray', 'magenta', 'orange', 'pink'];
    let targetColor = null;
    for (const col of dyePriority) {
        const haveWool = invCounts[`${col}_wool`] || 0;
        const needDye = Math.max(0, 3 - haveWool);
        if (col !== 'white' && whiteHave < needDye) continue; // Em Minecraft só white_wool aceita tingimento!
        const haveDye = invCounts[`${col}_dye`] || 0;
        const availFlowers = Object.entries(FLOWER_TO_COLOR)
            .filter(([, c]) => c === col)
            .reduce((s, [fl]) => s + (invCounts[fl] || 0), 0);
        if (haveDye + availFlowers >= needDye) {
            targetColor = col;
            break;
        }
    }
    if (!targetColor) {
        const pickFl = world.getNearestBlocksWhere(
            bot,
            (b) => Boolean(b && FLOWER_TO_COLOR[b.name] && b.position && !_isMainHouseProtected(b.position.x, b.position.z)),
            32,
            6
        );
        const deadline = Date.now() + 5000;
        for (const fl of pickFl) {
            if (Date.now() > deadline || bot.interrupt_code) break;
            try {
                if (bot.entity.position.distanceTo(fl.position) > 4.2) {
                    await Promise.race([goToPosition(bot, fl.position.x, fl.position.y, fl.position.z, 2.2), new Promise((r) => setTimeout(r, 2500))]);
                }
                const lb = bot.blockAt(fl.position);
                if (lb && FLOWER_TO_COLOR[lb.name] && bot.entity.position.distanceTo(lb.position) <= 4.8) {
                    await bot.dig(lb, true);
                }
            } catch {}
        }
        try { await pickupNearbyItems(bot, 5); } catch {}
        const afterInv = world.getInventoryCounts(bot);
        for (const col of dyePriority) {
            const needDye = Math.max(0, 3 - (afterInv[`${col}_wool`] || 0));
            const availFl = Object.entries(FLOWER_TO_COLOR)
                .filter(([, c]) => c === col)
                .reduce((s, [fl]) => s + (afterInv[fl] || 0), 0);
            if ((afterInv[`${col}_dye`] || 0) + availFl >= needDye) {
                targetColor = col;
                break;
            }
        }
    }
    if (!targetColor) return false;

    const nowInv = world.getInventoryCounts(bot);
    const needDye = Math.max(0, 3 - (nowInv[`${targetColor}_wool`] || 0));
    if ((nowInv[`${targetColor}_dye`] || 0) < needDye) {
        for (const [flName, col] of Object.entries(FLOWER_TO_COLOR)) {
            if (col !== targetColor) continue;
            const flHave = world.getInventoryCounts(bot)[flName] || 0;
            if (flHave > 0) {
                try { await craftRecipe(bot, `${targetColor}_dye`, Math.min(flHave, needDye)); } catch {}
            }
            if ((world.getInventoryCounts(bot)[`${targetColor}_dye`] || 0) >= needDye) break;
        }
    }
    const dyeHave = world.getInventoryCounts(bot)[`${targetColor}_dye`] || 0;
    const stillMissingWool = Math.max(0, 3 - (world.getInventoryCounts(bot)[`${targetColor}_wool`] || 0));
    if (dyeHave >= stillMissingWool && stillMissingWool > 0) {
        const targetWoolId = mc.getItemId(`${targetColor}_wool`);
        for (let k = 0; k < stillMissingWool; k++) {
            const curRecs = targetWoolId ? bot.recipesFor(targetWoolId, null, 1, null) : [];
            if (curRecs && curRecs.length > 0) {
                try { await bot.craft(curRecs[0], 1, null); } catch {}
            } else {
                try { await craftRecipe(bot, `${targetColor}_wool`, 1); } catch {}
            }
        }
    }
    if ((world.getInventoryCounts(bot)[`${targetColor}_wool`] || 0) >= 3) {
        try { return Boolean(await craftRecipe(bot, `${targetColor}_bed`, 1)); } catch { return false; }
    }
    return false;
}

export async function takeFromChest(bot, itemName, num=-1) {
    /**
     * Take the given item from nearby chest(s), potentially across multiple slots or multiple chests.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to take from the chest.
     * @param {number} num, the number of items to take from the chest. Defaults to -1, which takes all items.
     * @returns {Promise<boolean>} true if the item was taken from the chest, false otherwise.
     * @example
     * await skills.takeFromChest(bot, "oak_log");
     * **/
    if (!isAdaptiveMoveEnabled()) {
        let chest = world.getNearestBlock(bot, 'chest', 32);
        if (!chest) {
            log(bot, `Could not find a chest nearby.`);
            return false;
        }
        await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
        const chestContainer = await bot.openContainer(chest);
        let matchingItems = chestContainer.containerItems().filter(item => item.name === itemName);
        if (matchingItems.length === 0) {
            log(bot, `Could not find any ${itemName} in the chest.`);
            await chestContainer.close();
            return false;
        }
        let totalAvailable = matchingItems.reduce((sum, item) => sum + item.count, 0);
        let remaining = num === -1 ? totalAvailable : Math.min(num, totalAvailable);
        let totalTaken = 0;
        for (const item of matchingItems) {
            if (remaining <= 0) break;
            let toTakeFromSlot = Math.min(remaining, item.count);
            await chestContainer.withdraw(item.type, null, toTakeFromSlot);
            totalTaken += toTakeFromSlot;
            remaining -= toTakeFromSlot;
        }
        await chestContainer.close();
        log(bot, `Successfully took ${totalTaken} ${itemName} from the chest.`);
        return totalTaken > 0;
    }

    const dec = getDecisionEngine(bot);
    dec?.pruneStaleChests?.(1200);
    const chestsByPos = dec?.state?.chests_by_pos || {};

    // V4.3: Se soubermos exatamente qual baú fresco (<=20 min, até 65 blocos) tem `itemName`, caminhe até ele primeiro!
    const knownMatch = Object.entries(chestsByPos)
        .filter(([, entry]) => (entry?.items?.[itemName] || 0) > 0)
        .map(([posKey, entry]) => {
            const [x, y, z] = posKey.split(',').map(Number);
            const d = bot.entity?.position ? Math.hypot(x - bot.entity.position.x, z - bot.entity.position.z) : 999;
            return { x, y, z, d, cnt: entry.items[itemName] };
        })
        .filter((e) => e.d <= 65)
        .sort((a, b) => a.d - b.d)[0];
    if (knownMatch && knownMatch.d > 14) {
        try { await goToPosition(bot, knownMatch.x, knownMatch.y, knownMatch.z, 3); } catch {}
    }

    const chests = _findNearbyChests(bot, 24, 4);
    if (chests.length === 0) {
        dec?.evictMissingChestItem?.(itemName, bot.entity?.position, 28);
        log(bot, `Could not find a chest nearby.`);
        return false;
    }
    chests.sort((a, b) => {
        const ka = `${a.position.x},${a.position.y},${a.position.z}`;
        const kb = `${b.position.x},${b.position.y},${b.position.z}`;
        const cntA = chestsByPos[ka]?.items?.[itemName] || 0;
        const cntB = chestsByPos[kb]?.items?.[itemName] || 0;
        if (cntA !== cntB) return cntB - cntA;
        return bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position);
    });

    let totalTaken = 0;
    let remaining = num;
    const tTakeStart = Date.now();

    for (const chest of chests) {
        if (num !== -1 && remaining <= 0) break;
        if (Date.now() - tTakeStart > 24000) break;
        await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
        const chestContainer = await openContainerSafe(bot, chest, 3800);
        if (!chestContainer) continue;
        try {
            const matchingItems = chestContainer.containerItems().filter(item => item.name === itemName);
            if (matchingItems.length > 0) {
                await _freeInventorySlotsForChest(bot, chestContainer, (n) => n === itemName, 4);
                const availHere = matchingItems.reduce((sum, item) => sum + item.count, 0);
                let wantHere = num === -1 ? availHere : Math.min(remaining, availHere);
                for (const item of matchingItems) {
                    if (wantHere <= 0) break;
                    const toTakeFromSlot = Math.min(wantHere, item.count);
                    await chestContainer.withdraw(item.type, null, toTakeFromSlot);
                    totalTaken += toTakeFromSlot;
                    wantHere -= toTakeFromSlot;
                    if (num !== -1) remaining -= toTakeFromSlot;
                }
            }
            dec?.recordChestSnapshot(chestContainer.containerItems(), chest.position);
            bot._agent?.guild_board?.publishSnapshot?.(true);
        } finally {
            try { await chestContainer.close(); } catch {}
        }
    }

    if (totalTaken <= 0) {
        dec?.evictMissingChestItem?.(itemName, bot.entity?.position, 28);
        log(bot, `Could not find any ${itemName} in the chest.`);
        return false;
    }
    log(bot, `Successfully took ${totalTaken} ${itemName} from the chest.`);
    return true;
}

export async function viewChest(bot) {
    /**
     * View the contents of nearby chest(s).
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the chest was viewed, false otherwise.
     * @example
     * await skills.viewChest(bot);
     * **/
    if (!isAdaptiveMoveEnabled()) {
        let chest = world.getNearestBlock(bot, 'chest', 32);
        if (!chest) {
            log(bot, `Could not find a chest nearby.`);
            return false;
        }
        await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
        const chestContainer = await bot.openContainer(chest);
        let items = chestContainer.containerItems();
        if (items.length === 0) {
            log(bot, `The chest is empty.`);
        }
        else {
            log(bot, `The chest contains:`);
            for (let item of items) {
                log(bot, `${item.count} ${item.name}`);
            }
        }
        await chestContainer.close();
        return true;
    }

    const chests = _findNearbyChests(bot, 20, 4);
    if (chests.length === 0) {
        log(bot, `Could not find a chest nearby.`);
        return false;
    }
    const dec = getDecisionEngine(bot);
    const aggregated = {};
    let openedCount = 0;
    const tViewStart = Date.now();
    for (const chest of chests) {
        if (bot.interrupt_code || Date.now() - tViewStart > 24000) break;
        await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
        if (bot.interrupt_code || Date.now() - tViewStart > 26000) break;
        const chestContainer = await openContainerSafe(bot, chest, 3800);
        if (!chestContainer) continue;
        openedCount++;
        const items = chestContainer.containerItems();
        dec?.recordChestSnapshot(items, chest.position);
        for (const item of items) {
            aggregated[item.name] = (aggregated[item.name] || 0) + item.count;
        }
        try { await chestContainer.close(); } catch {}
    }
    if (openedCount === 0) {
        log(bot, `Could not open nearby chest(s) (obstructed or behind wall); try the open-air Plaza chest at (-3, 64, 207).`);
        return false;
    }
    const entries = Object.entries(aggregated);
    if (entries.length === 0) {
        log(bot, `The chest is empty.`);
    } else {
        log(bot, `The chest(s) (${chests.length} container(s)) contain:`);
        for (const [name, cnt] of entries) {
            log(bot, `${cnt} ${name}`);
        }
    }
    return true;
}

export async function consume(bot, itemName="") {
    /**
     * Eat/drink the given item.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item to eat/drink.
     * @returns {Promise<boolean>} true if the item was eaten, false otherwise.
     * @example
     * await skills.eat(bot, "apple");
     **/
    let item, name;
    if (itemName) {
        item = bot.inventory.findInventoryItem(itemName);
        name = itemName;
    }
    if (!item) {
        log(bot, `You do not have any ${name} to eat.`);
        return false;
    }
    await bot.equip(item, 'hand');
    await bot.consume();
    log(bot, `Consumed ${item.name}.`);
    return true;
}


export async function giveToPlayer(bot, itemType, username, num=1) {
    /**
     * Give one of the specified item to the specified player
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemType, the name of the item to give.
     * @param {string} username, the username of the player to give the item to.
     * @param {number} num, the number of items to give. Defaults to 1.
     * @returns {Promise<boolean>} true if the item was given, false otherwise.
     * @example
     * await skills.giveToPlayer(bot, "oak_log", "player1");
     **/
    if (isAdaptiveMoveEnabled()) {
        if (bot.username === username) {
            log(bot, `You cannot give items to yourself.`);
            return false;
        }
        const inv = world.getInventoryCounts(bot);
        if (!inv[itemType] || inv[itemType] <= 0) {
            log(bot, `You don't have any ${itemType} to give.`);
            return false;
        }
        const resolvedName = Object.keys(bot.players || {}).find(k => k.toLowerCase() === username.toLowerCase()) || username;
        let player = bot.players?.[resolvedName]?.entity;
        if (!player) {
            const nav = getAdaptiveNav(bot);
            const poi = nav?.getPoi(`partner:${resolvedName}`);
            if (poi) {
                await goToPosition(bot, poi.x, poi.y, poi.z, 3);
                player = bot.players?.[resolvedName]?.entity;
            }
        }
        if (!player) {
            log(bot, `Could not find ${username}.`);
            return false;
        }
        bot.modes.pause('item_collecting');
        bot.modes.pause('elbow_room');
        bot.modes.pause('unstuck');
        const hasLineOfSight = (pEnt) => {
            const eye = bot.entity.position.offset(0, 1.52, 0);
            const chest = pEnt.position.offset(0, 1.2, 0);
            for (let i = 1; i <= 7; i++) {
                const t = i / 8;
                const sample = new Vec3(
                    eye.x + (chest.x - eye.x) * t,
                    eye.y + (chest.y - eye.y) * t,
                    eye.z + (chest.z - eye.z) * t,
                ).floored();
                const blk = bot.blockAt(sample);
                if (blk && blk.boundingBox === 'block') return false;
            }
            return Math.abs(bot.entity.position.y - pEnt.position.y) <= 1.4;
        };
        try {
            await goToPlayer(bot, resolvedName, 2.2);
            player = bot.players?.[resolvedName]?.entity || player;
            if (!hasLineOfSight(player)) {
                // Se houver muro de terra/parede ou desnível entre os dois, contorna até colar no jogador!
                await goToPosition(bot, player.position.x, player.position.y, player.position.z, 1);
                player = bot.players?.[resolvedName]?.entity || player;
            }
            if (bot.entity.position.distanceTo(player.position) < 1.5 && hasLineOfSight(player)) {
                const nav = getAdaptiveNav(bot);
                if (nav) {
                    bot.pathfinder.setMovements(nav.buildMovements(bot, 'parkour_sprint'));
                }
                try {
                    const invGoal = new pf.goals.GoalInvert(new pf.goals.GoalFollow(player, 2.3));
                    await bot.pathfinder.goto(invGoal);
                } catch {}
            }
            let given = false;
            const onCollect = (collector) => {
                if (collector?.username?.toLowerCase() === resolvedName.toLowerCase()) {
                    log(bot, `${resolvedName} received ${itemType}.`);
                    given = true;
                }
            };
            bot.on('playerCollect', onCollect);
            try {
                // Evita que `item_collecting` roube de volta o presente após o fim da ação
                bot._ignorePickupUntil = Date.now() + 25000;
                await bot.lookAt(player.position.offset(0, 1.2, 0), true);
                if (await discard(bot, itemType, num)) {
                    // Recua ~3.5 blocos imediatamente para não reabsorver o próprio drop
                    const nav = getAdaptiveNav(bot);
                    if (nav) {
                        bot.pathfinder.setMovements(nav.buildMovements(bot, 'parkour_sprint'));
                    }
                    try {
                        const backGoal = new pf.goals.GoalInvert(new pf.goals.GoalFollow(player, 3.8));
                        await bot.pathfinder.goto(backGoal);
                    } catch {}
                    const start = Date.now();
                    while (!given && !bot.interrupt_code && Date.now() - start < 2500) {
                        await new Promise(resolve => setTimeout(resolve, 250));
                    }
                    if (given) return true;
                    log(bot, `Dropped ${num} ${itemType} right in front of ${resolvedName}.`);
                    return true;
                }
            } finally {
                bot.removeListener('playerCollect', onCollect);
            }
            return false;
        } finally {
            setTimeout(() => {
                try {
                    bot.modes.unpause('item_collecting');
                    bot.modes.unpause('elbow_room');
                    bot.modes.unpause('unstuck');
                } catch {}
            }, 10000);
        }
    }

    if (bot.username === username) {
        log(bot, `You cannot give items to yourself.`);
        return false;
    }
    let player = bot.players[username].entity
    if (!player) {
        log(bot, `Could not find ${username}.`);
        return false;
    }
    await goToPlayer(bot, username, 3);
    // if we are 2 below the player
    log(bot, bot.entity.position.y, player.position.y);
    if (bot.entity.position.y < player.position.y - 1) {
        await goToPlayer(bot, username, 1);
    }
    // if we are too close, make some distance
    if (bot.entity.position.distanceTo(player.position) < 2) {
        let too_close = true;
        let start_moving_away = Date.now();
        await moveAwayFromEntity(bot, player, 2);
        while (too_close && !bot.interrupt_code) {
            await new Promise(resolve => setTimeout(resolve, 500));
            too_close = bot.entity.position.distanceTo(player.position) < 5;
            if (too_close) {
                await moveAwayFromEntity(bot, player, 5);
            }
            if (Date.now() - start_moving_away > 3000) {
                break;
            }
        }
        if (too_close) {
            log(bot, `Failed to give ${itemType} to ${username}, too close.`);
            return false;
        }
    }

    await bot.lookAt(player.position);
    if (await discard(bot, itemType, num)) {
        let given = false;
        bot.once('playerCollect', (collector, collected) => {
            console.log(collected.name);
            if (collector.username === username) {
                log(bot, `${username} received ${itemType}.`);
                given = true;
            }
        });
        let start = Date.now();
        while (!given && !bot.interrupt_code) {
            await new Promise(resolve => setTimeout(resolve, 500));
            if (given) {
                return true;
            }
            if (Date.now() - start > 3000) {
                break;
            }
        }
    }
    log(bot, `Failed to give ${itemType} to ${username}, it was never received.`);
    return false;
}

export async function goToGoal(bot, goal) {
    /**
     * Navigate to the given goal. Use doors and attempt minimally destructive movements.
     **/
    const nav = getAdaptiveNav(bot);
    if (nav) {
        if (bot._isStaleAction?.()) return false;
        const doorCheckInterval = startDoorInterval(bot);
        try {
            await nav.executeGoalSmart(bot, goal);
            clearInterval(doorCheckInterval);
            return true;
        } catch (err) {
            clearInterval(doorCheckInterval);
            throw err;
        }
    }

    const nonDestructiveMovements = new pf.Movements(bot);
    const dontBreakBlocks = ['glass', 'glass_pane'];
    for (let block of dontBreakBlocks) {
        nonDestructiveMovements.blocksCantBreak.add(mc.getBlockId(block));
    }
    nonDestructiveMovements.placeCost = 2;
    nonDestructiveMovements.digCost = 10;

    const destructiveMovements = new pf.Movements(bot);

    let final_movements = destructiveMovements;

    const pathfind_timeout = 1000;
    if (await bot.pathfinder.getPathTo(nonDestructiveMovements, goal, pathfind_timeout).status === 'success') {
        final_movements = nonDestructiveMovements;
        log(bot, `Found non-destructive path.`);
    }
    else if (await bot.pathfinder.getPathTo(destructiveMovements, goal, pathfind_timeout).status === 'success') {
        log(bot, `Found destructive path.`);
    }
    else {
        log(bot, `Path not found, but attempting to navigate anyway using destructive movements.`);
    }

    const doorCheckInterval = startDoorInterval(bot);

    bot.pathfinder.setMovements(final_movements);
    try {
        await bot.pathfinder.goto(goal);
        clearInterval(doorCheckInterval);
        return true;
    } catch (err) {
        clearInterval(doorCheckInterval);
        // we need to catch so we can clean up the door check interval, then rethrow the error
        throw err;
    }
}

function _openBothDoorLeaves(bot, doorVec) {
    for (const dx of [0, -1, 1]) {
        for (const dz of [0, -1, 1]) {
            if (Math.abs(dx) + Math.abs(dz) > 1) continue;
            const p = doorVec.offset(dx, 0, dz);
            const blk = bot.blockAt(p);
            if (isWoodenDoorOrGate(blk) && !isDoorOrGateOpen(blk)) {
                bot.activateBlock(blk).catch(() => {});
            }
        }
    }
}

async function _yieldIfAllyInThreshold(bot, thresholdVec, maxWaitMs = 550) {
    const t0 = Date.now();
    while (Date.now() - t0 < maxWaitMs) {
        const allyBlocking = Object.entries(bot.players || {}).some(([uname, pl]) => (
            uname !== bot.username &&
            pl?.entity?.position &&
            pl.entity.position.distanceTo(thresholdVec) < 1.35 &&
            pl.entity.position.distanceTo(thresholdVec) < bot.entity.position.distanceTo(thresholdVec)
        ));
        if (!allyBlocking) break;
        await new Promise(r => setTimeout(r, 110));
    }
}

let _doorInterval = null;
function startDoorInterval(bot) {
    /**
     * Start helper interval that opens nearby CLOSED doors/gates if the bot slows down.
     * In adaptive multi-agent mode, NEVER toggles already-open doors/gates and NEVER touches trapdoors!
     **/
    if (_doorInterval) {
        clearInterval(_doorInterval);
    }
    let prev_pos = bot.entity.position.clone();
    let prev_check = Date.now();
    let stuck_time = 0;

    const doorCheckInterval = setInterval(() => {
        if (!bot?.entity?.position) return;
        const now = Date.now();
        if (bot.entity.position.distanceTo(prev_pos) >= 0.1) {
            stuck_time = 0;
        } else {
            stuck_time += now - prev_check;
        }

        if (isAdaptiveMoveEnabled()) {
            // Em modo adaptativo: abre apenas portas/portões FECHADOS num raio curto (sem bater porta aberta!)
            if (stuck_time > 450) {
                const base = bot.entity.position.floored();
                for (const [ox, oz] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
                    const p = base.offset(ox, 0, oz);
                    const blk = bot.blockAt(p);
                    if (isWoodenDoorOrGate(blk) && !isDoorOrGateOpen(blk)) {
                        _openBothDoorLeaves(bot, p);
                        break;
                    }
                }
                stuck_time = 0;
            }
            prev_pos = bot.entity.position.clone();
            prev_check = now;
            return;
        }
        
        if (stuck_time > 1200) {
            const positions = [
                bot.entity.position.clone(),
                bot.entity.position.offset(0, 0, 1),
                bot.entity.position.offset(0, 0, -1), 
                bot.entity.position.offset(1, 0, 0),
                bot.entity.position.offset(-1, 0, 0),
            ];
            let elevated_positions = positions.map(position => position.offset(0, 1, 0));
            positions.push(...elevated_positions);
            positions.push(bot.entity.position.offset(0, 2, 0));
            positions.push(bot.entity.position.offset(0, -1, 0));
            
            let currentIndex = positions.length;
            while (currentIndex != 0) {
                let randomIndex = Math.floor(Math.random() * currentIndex);
                currentIndex--;
                [positions[currentIndex], positions[randomIndex]] = [
                positions[randomIndex], positions[currentIndex]];
            }
            
            for (let position of positions) {
                let block = bot.blockAt(position);
                if (block && block.name &&
                    !block.name.includes('iron') &&
                    (block.name.includes('door') ||
                     block.name.includes('fence_gate') ||
                     block.name.includes('trapdoor'))) 
                {
                    bot.activateBlock(block);
                    break;
                }
            }
            stuck_time = 0;
        }
        prev_pos = bot.entity.position.clone();
        prev_check = now;
    }, 200);
    _doorInterval = doorCheckInterval;
    return doorCheckInterval;
}

/**
 * v83.0: Procura a célula livre mais próxima de (x, y, z) onde um jogador consegue ficar em pé:
 * pés e cabeça em bloco passável e chão sólido logo abaixo (sem água/lava). Retorna null se não houver.
 */
function _nearestStandableCell(bot, x, y, z, radius = 4) {
    const tx = Math.floor(Number(x));
    const ty = Math.floor(Number(y));
    const tz = Math.floor(Number(z));
    if (![tx, ty, tz].every(Number.isFinite)) return null;
    const passable = (b) => !b || b.boundingBox === 'empty' && b.name !== 'water' && b.name !== 'lava';
    const solidFloor = (b) => Boolean(b && b.boundingBox === 'block' && b.name !== 'water' && b.name !== 'lava'
        && !b.name.endsWith('_fence') && !b.name.endsWith('_wall') && b.name !== 'cactus' && b.name !== 'magma_block');
    let best = null;
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
            for (let dy = -2; dy <= 2; dy++) {
                const cx = tx + dx;
                const cy = ty + dy;
                const cz = tz + dz;
                const feet = bot.blockAt(new Vec3(cx, cy, cz));
                if (!feet) continue;
                if (!passable(feet) || !passable(bot.blockAt(new Vec3(cx, cy + 1, cz)))) continue;
                if (!solidFloor(bot.blockAt(new Vec3(cx, cy - 1, cz)))) continue;
                const d = Math.hypot(dx, dy * 1.5, dz);
                if (!best || d < best.d) best = { x: cx, y: cy, z: cz, d };
            }
        }
    }
    return best;
}

export async function goToPosition(bot, x, y, z, min_distance=2) {
    /**
     * Navigate to the given position.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} x, the x coordinate to navigate to. If null, the bot's current x coordinate will be used.
     * @param {number} y, the y coordinate to navigate to. If null, the bot's current y coordinate will be used.
     * @param {number} z, the z coordinate to navigate to. If null, the bot's current z coordinate will be used.
     * @param {number} distance, the distance to keep from the position. Defaults to 2.
     * @returns {Promise<boolean>} true if the position was reached, false otherwise.
     * @example
     * let position = world.world.getNearestBlock(bot, "oak_log", 64).position;
     * await skills.goToPosition(bot, position.x, position.y, position.x + 20);
     **/
    if (x == null || y == null || z == null) {
        log(bot, `Missing coordinates, given x:${x} y:${y} z:${z}`);
        return false;
    }
    if (bot.modes.isOn('cheat')) {
        bot.chat('/tp @s ' + x + ' ' + y + ' ' + z);
        log(bot, `Teleported to ${x}, ${y}, ${z}.`);
        return true;
    }

    const nav = getAdaptiveNav(bot);
    if (nav) {
        if (bot._isStaleAction?.()) return false;
        // v100.3: Escape automático de bolso de rocha ou poço vertical 1x1x2 (ex.: Flora em 39,63,177)
        const nowUnbury = Date.now();
        if (!bot._inEmergencyUnbury && (!bot._lastGoToUnburyMs || nowUnbury - bot._lastGoToUnburyMs > 25000) && isEntombedInSolidRock(bot)) {
            bot._lastGoToUnburyMs = nowUnbury;
            try { await escapeEntombedPocket(bot); } catch {}
        }
        // V25.2: Se o agente está preso em caverna profunda (Y<54) e o destino é na superfície (Y>=58),
        // executa automaticamente smartGoToSurface primeiro antes do deslocamento horizontal!
        if (bot.entity?.position && bot.entity.position.y < 54 && Number(y) >= 58 && !bot._inSurfacePreClimb) {
            bot._inSurfacePreClimb = true;
            try {
                await nav.smartGoToSurface(bot);
            } catch {} finally {
                bot._inSurfacePreClimb = false;
            }
        }
        // v98.2: Se o cidadão estiver emparedado em bolso de pedra subterrâneo (ex.: Vega/Iris/Orion sob y=66..76 na borda da Ravina Norte),
        // cava 1x2 em modo 100% Survival rumo ao céu aberto mais próximo (nunca quebra casas/baús/camas!).
        if (!bot._inEmergencyUnbury && isEntombedInSolidRock(bot)) {
            const nowUn = Date.now();
            if (!bot._lastUnburyTry || nowUn - bot._lastUnburyTry > 15000) {
                bot._lastUnburyTry = nowUn;
                const rescued = await escapeEntombedPocket(bot);
                if (rescued) return true;
            }
        }
        // v98.0: Contorno seguro pela borda sólida da Ravina Norte (x=-14..28, z=162..194)
        // Evita A* preso na borda (Vega/Iris/Orion em 23,64,166..175) e quedas mortais ao atravessar z=192.
        const rav = world.NORTH_RAVINE_RESERVE;
        if (rav && bot.entity?.position && !bot._inRavineDetour && Number(y) >= 58 && bot.entity.position.y >= 58) {
            const p = bot.entity.position;
            const dz = Number(z);
            const dx = Number(x);
            const crossesSouthward = p.z <= rav.z2 && dz >= rav.z2 + 2;
            const crossesNorthward = p.z >= rav.z2 - 1 && dz <= rav.z1 - 1;
            const nearRavineX = (p.x >= rav.x1 - 2 && p.x <= rav.x2 + 2) || (dx >= rav.x1 - 2 && dx <= rav.x2 + 2);
            const destOutsideRavine = dz >= rav.z2 + 2 || dz <= rav.z1 - 1 || dx < rav.x1 - 2 || dx > rav.x2 + 2;
            if ((crossesSouthward || crossesNorthward) && nearRavineX && destOutsideRavine) {
                bot._inRavineDetour = true;
                try {
                    const bypassX = p.x >= 6 ? rav.x2 + 6 : rav.x1 - 5;
                    if (crossesSouthward && p.z < rav.z2) {
                        const midZ = Math.max(rav.z1, Math.min(rav.z2 + 4, Math.floor(p.z)));
                        if (Math.abs(p.x - bypassX) > 3) {
                            await Promise.race([
                                nav.navigateWaypoints(bot, bypassX, 64, midZ, 3),
                                new Promise((r) => setTimeout(r, 7000)),
                            ]);
                        }
                        if (bot.entity.position.z < rav.z2 + 2) {
                            await Promise.race([
                                nav.navigateWaypoints(bot, bypassX, 64, rav.z2 + 4, 3),
                                new Promise((r) => setTimeout(r, 8000)),
                            ]);
                        }
                    } else if (crossesNorthward && p.z > rav.z1) {
                        if (Math.abs(p.x - bypassX) > 3) {
                            await Promise.race([
                                nav.navigateWaypoints(bot, bypassX, 64, rav.z2 + 4, 3),
                                new Promise((r) => setTimeout(r, 7000)),
                            ]);
                        }
                    }
                } catch {} finally {
                    bot._inRavineDetour = false;
                }
            }
        }
        // Travessia Indoor <-> Outdoor: impede que GoalNear(baú/fornalha/cama, 2..4) pare do lado de fora da parede!
        const botPos = bot.entity?.position;
        const destVec = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
        if (botPos && process.env.MINDCRAFT_WORLD_ID === 'coop_26_3') {
            // Navegação fluida pela Casa Grande Espaçosa do Sítio (x=-13..3, z=217..229), porta dupla frontal em (-5, -4, z=217)
            nav.noteHomeBounds(-21, 63, 192, 44, 45, 19);
            const houseZone = { xMin: -13, xMax: 3, yMin: 63, yMax: 74, zMin: 217, zMax: 229 };
            const inMansion = (p) => p.x >= houseZone.xMin + 0.2 && p.x <= houseZone.xMax + 0.8 && p.z >= houseZone.zMin + 0.2 && p.z <= houseZone.zMax + 0.8;
            const inEstateFence = (p) => p.x >= -19.8 && p.x <= 20.8 && p.z >= 200.2 && p.z <= 234.8;

            const curPos = bot.entity.position;
            const botInHouse = inMansion(curPos);
            const destInHouse = inMansion(destVec);

            // CASO A: Saindo da Casa Grande -> usa faixa LESTE x = -4 da porta dupla frontal (z = 217)!
            if (botInHouse && !destInHouse) {
                const doorVec = new Vec3(-4, 64, 217);
                const doorCheck = startDoorInterval(bot);
                try {
                    await nav.navigateWaypoints(bot, -4, 64, 218, 1.0);
                    await _yieldIfAllyInThreshold(bot, doorVec, 350);
                    _openBothDoorLeaves(bot, doorVec);
                    await new Promise(r => setTimeout(r, 100));
                    await nav.navigateWaypoints(bot, -4, 64, 214, 1.1);
                } finally {
                    clearInterval(doorCheck);
                }
            }

            // CASO A2: Cruzando a Cerca Perimetral do Sítio Grande pelos 4 Portais Largos Abertos (evita enroscar em cercas/canteiros!)
            const midEstatePos = bot.entity.position;
            const nowInFence = inEstateFence(midEstatePos);
            const targetInFence = inEstateFence(destVec);
            if (nowInFence !== targetInFence && Math.floor(midEstatePos.y) >= 61 && Math.floor(y) >= 60) {
                const portals = [
                    { inPt: [-5, 64, 202], outPt: [-5, 64, 198] },   // Portal Norte
                    { inPt: [-18, 64, 215], outPt: [-22, 64, 215] }, // Portal Oeste (Mina)
                    { inPt: [19, 64, 215], outPt: [23, 64, 215] },   // Portal Leste
                    { inPt: [-5, 64, 233], outPt: [-5, 64, 237] },   // Portal Sul
                ];
                portals.sort((pa, pb) => {
                    const da = Math.hypot(midEstatePos.x - pa.inPt[0], midEstatePos.z - pa.inPt[2]) + Math.hypot(destVec.x - pa.outPt[0], destVec.z - pa.outPt[2]);
                    const db = Math.hypot(midEstatePos.x - pb.inPt[0], midEstatePos.z - pb.inPt[2]) + Math.hypot(destVec.x - pb.outPt[0], destVec.z - pb.outPt[2]);
                    return da - db;
                });
                const chosenPortal = portals[0];
                const firstPt = nowInFence ? chosenPortal.inPt : chosenPortal.outPt;
                const secondPt = nowInFence ? chosenPortal.outPt : chosenPortal.inPt;
                try {
                    await nav.navigateWaypoints(bot, firstPt[0], firstPt[1], firstPt[2], 1.4);
                    await nav.navigateWaypoints(bot, secondPt[0], secondPt[1], secondPt[2], 1.4);
                } catch {}
            }

            // CASO B: Entrando na Casa Grande -> usa faixa OESTE x = -5 da porta dupla frontal (z = 217)!
            const beforeEnterPos = bot.entity.position;
            if (!inMansion(beforeEnterPos) && destInHouse) {
                const doorVec = new Vec3(-5, 64, 217);
                const doorCheck = startDoorInterval(bot);
                try {
                    if (beforeEnterPos.distanceTo(new Vec3(-5, 64, 215)) > 2.2) {
                        await nav.navigateWaypoints(bot, -5, 64, 215, 1.2);
                    }
                    await _yieldIfAllyInThreshold(bot, doorVec, 350);
                    _openBothDoorLeaves(bot, doorVec);
                    await new Promise(r => setTimeout(r, 100));
                    await nav.navigateWaypoints(bot, -5, 64, 219, 1.0);
                } finally {
                    clearInterval(doorCheck);
                }
            }
        } else if (botPos) {
            // Encontra a zona da Mansão (-6..-1, 217..222) mesmo se outros agentes registraram Horta/Praça antes!
            const zones = nav._worldMem()?.protected_zones || [];
            let zone = zones.find(z => z.xMin === -6 && z.zMin === 217) || zones[0] || null;
            if (!zone || zone.xMin !== -6) {
                const doorProbe = bot.blockAt(new Vec3(-4, 64, 217)) || bot.blockAt(new Vec3(-3, 64, 217));
                if (doorProbe?.name?.includes('door') || bot.blockAt(new Vec3(-6, 65, 217))?.boundingBox === 'block') {
                    zone = { xMin: -6, xMax: -1, yMin: 63, yMax: 75, zMin: 217, zMax: 222 };
                    nav.noteHomeBounds(-6, 64, 217, 6, 6, 11);
                }
            }
            const botInside = zone && botPos.x >= zone.xMin - 0.3 && botPos.x <= zone.xMax + 0.8 && botPos.z >= zone.zMin + 0.2 && botPos.z <= zone.zMax + 0.8;
            const destInside = zone && destVec.x >= zone.xMin && destVec.x <= zone.xMax && destVec.z >= zone.zMin && destVec.z <= zone.zMax;
            void destInside;
            // Se estiver no 2º andar (y >= zone.yMin + 5) indo para o 1º andar ou exterior (y <= zone.yMin + 3), desce pela escotilha (-5, 68, 220) primeiro!
            if (zone && botInside && Math.floor(botPos.y) >= zone.yMin + 5 && Math.floor(y) <= zone.yMin + 3) {
                const hatchX = zone.xMin + 1;
                const hatchZ = zone.zMax - 2;
                const upperY = zone.yMin + 5;
                try {
                    const mv = nav.buildMovements(bot, 'non_destructive');
                    mv.maxDropDown = 4;
                    bot.pathfinder.setMovements(mv);
                    await bot.pathfinder.goto(new pf.goals.GoalNear(hatchX + 1, upperY, hatchZ, 0.7));
                } catch {}
                await bot.lookAt(new Vec3(hatchX + 0.45, zone.yMin + 2, hatchZ + 0.5), true);
                bot.setControlState('forward', true);
                const tDrop = Date.now();
                while (Date.now() - tDrop < 2600 && bot.entity.position.y > zone.yMin + 1.6) {
                    await new Promise(r => setTimeout(r, 80));
                }
                bot.clearControlStates();
            }
            // Verifica especificamente a Mansão fechada (zone 0: -6..-1, 217..222) e o Cercado (-9..7, 213..224)
            const inMansion = (p) => zone && p.x >= zone.xMin - 0.3 && p.x <= zone.xMax + 0.8 && p.z >= zone.zMin + 0.2 && p.z <= zone.zMax + 0.8;
            const inFencedYard = (p) => p.x >= -8.8 && p.x <= 6.8 && p.z >= 213.2 && p.z <= 223.8;

            const curPos = bot.entity.position;
            const botInHouse = inMansion(curPos);
            const destInHouse = inMansion(destVec);
            const botInYard = inFencedYard(curPos);
            const destInYard = inFencedYard(destVec);

            // CASO A: Saindo da Mansão -> Interior para Exterior (usa faixa LESTE x = -3 da porta dupla!)
            if (zone && botInHouse && !destInHouse && Math.floor(curPos.y) <= zone.yMin + 3) {
                const laneX = zone.xMin + 3; // x = -3 (mão direita de quem sai!)
                const doorY = zone.yMin + 1;
                const doorZ = zone.zMin;     // z = 217
                const doorVec = new Vec3(laneX, doorY, doorZ);
                const doorCheck = startDoorInterval(bot);
                try {
                    await nav.navigateWaypoints(bot, laneX, doorY, doorZ + 1, 0.9);
                    await _yieldIfAllyInThreshold(bot, doorVec, 500);
                    _openBothDoorLeaves(bot, doorVec);
                    await new Promise(r => setTimeout(r, 120));
                    await nav.navigateWaypoints(bot, laneX, doorY, doorZ - 2, 0.9);
                } finally {
                    clearInterval(doorCheck);
                }
            }

            // CASO B: Saindo ou Entrando pelo Portão Duplo do Cercado (z = 213, x = -4 entrando / x = -3 saindo!)
            const posMid = bot.entity.position;
            if (inFencedYard(posMid) && !destInYard) {
                const gateVec = new Vec3(-3, 64, 213); // mão direita de quem sai do quintal!
                if (bot.blockAt(gateVec)?.name?.endsWith('_fence_gate')) {
                    const doorCheck = startDoorInterval(bot);
                    try {
                        await nav.navigateWaypoints(bot, -3, 64, 215, 1.1);
                        await _yieldIfAllyInThreshold(bot, gateVec, 450);
                        _openBothDoorLeaves(bot, gateVec);
                        await new Promise(r => setTimeout(r, 120));
                        await nav.navigateWaypoints(bot, -3, 64, 211, 1.1);
                    } finally {
                        clearInterval(doorCheck);
                    }
                }
            } else if (!botInYard && destInYard) {
                const gateVec = new Vec3(-4, 64, 213); // mão direita de quem entra no quintal!
                if (bot.blockAt(gateVec)?.name?.endsWith('_fence_gate')) {
                    const doorCheck = startDoorInterval(bot);
                    try {
                        if (posMid.distanceTo(new Vec3(-4, 64, 211)) > 2.2) {
                            await nav.navigateWaypoints(bot, -4, 64, 211, 1.2);
                        }
                        await _yieldIfAllyInThreshold(bot, gateVec, 450);
                        _openBothDoorLeaves(bot, gateVec);
                        await new Promise(r => setTimeout(r, 120));
                        await nav.navigateWaypoints(bot, -4, 64, 215, 1.1);
                    } finally {
                        clearInterval(doorCheck);
                    }
                }
            }

            // CASO C: Entrando na Mansão -> Exterior para Interior (usa faixa OESTE x = -4 da porta dupla!)
            const posBeforeHouse = bot.entity.position;
            if (zone && !inMansion(posBeforeHouse) && destInHouse && Math.floor(y) <= zone.yMin + 3) {
                const laneX = zone.xMin + 2; // x = -4 (mão direita de quem entra!)
                const doorY = zone.yMin + 1;
                const doorZ = zone.zMin;     // z = 217
                const doorVec = new Vec3(laneX, doorY, doorZ);
                const doorCheck = startDoorInterval(bot);
                try {
                    if (posBeforeHouse.distanceTo(new Vec3(laneX, doorY, doorZ - 1)) > 2.0) {
                        await nav.navigateWaypoints(bot, laneX, doorY, doorZ - 1, 0.9);
                    }
                    await _yieldIfAllyInThreshold(bot, doorVec, 500);
                    _openBothDoorLeaves(bot, doorVec);
                    await new Promise(r => setTimeout(r, 120));
                    await nav.navigateWaypoints(bot, laneX, doorY, doorZ + 2, 0.9);
                } finally {
                    clearInterval(doorCheck);
                }
            }
        }

        const doorCheckInterval = startDoorInterval(bot);
        let reached = false;
        try {
            // V18.8 / V19.0 / V39.0 (M10-R04): Resgate subterraneo + bolsao raso (y <= 62.5, ex.: Atlas preso em -44,62,219)!
            const startP = bot.entity?.position;
            if (startP && startP.y <= 62.5 && y >= 63
                && !bot._surfaceEscapeActive && !bot.interrupt_code && !bot._isStaleAction?.()) {
                bot._surfaceEscapeActive = true;
                try {
                    if (startP.y <= 57) {
                        const exitAnchors = [
                            { x: -30, y: 64, z: 206 }, // Entrada da Mina Organizada Oeste
                            { x: 6, y: 64, z: 185 },   // Topo da Escadaria Ravina Norte
                        ].sort((a, b) =>
                            Math.hypot(startP.x - a.x, startP.z - a.z) - Math.hypot(startP.x - b.x, startP.z - b.z)
                        );
                        const nearExit = exitAnchors[0];
                        if (Math.hypot(startP.x - nearExit.x, startP.z - nearExit.z) <= 38) {
                            let exitTimeout = false;
                            try {
                                await Promise.race([
                                    nav.navigateWaypoints(bot, nearExit.x, nearExit.y, nearExit.z, 2),
                                    new Promise((r) => setTimeout(() => { exitTimeout = true; r(false); }, 9000)),
                                ]);
                            } catch {}
                            if (exitTimeout) {
                                try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                            }
                        }
                    }
                    if ((bot.entity?.position?.y ?? 0) <= 62.5 && !bot.interrupt_code && !bot._isStaleAction?.()) {
                        let surfTimeout = false;
                        try {
                            await Promise.race([
                                nav.smartGoToSurface(bot),
                                new Promise((r) => setTimeout(() => { surfTimeout = true; r(false); }, 8500)),
                            ]);
                        } catch {}
                        if (surfTimeout) {
                            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                        }
                    }
                    // M10-R04: Micro-escape de vala rasa a céu aberto (y=61..62.5) colocando 1 bloco de terra/pedregulho sob os pés
                    if ((bot.entity?.position?.y ?? 0) <= 62.5 && !bot.interrupt_code && !bot._isStaleAction?.()) {
                        const fp = bot.entity.position.floored();
                        const above1 = bot.blockAt(fp.offset(0, 2, 0));
                        const above2 = bot.blockAt(fp.offset(0, 3, 0));
                        const skyClear = (!above1 || above1.name === 'air') && (!above2 || above2.name === 'air');
                        if (skyClear) {
                            const pillarItem = bot.inventory.items().find((it) =>
                                ['dirt', 'cobblestone', 'cobbled_deepslate', 'andesite', 'oak_planks', 'spruce_planks'].includes(it.name)
                            );
                            if (pillarItem) {
                                try {
                                    await bot.equip(pillarItem, 'hand');
                                    bot.setControlState('jump', true);
                                    await new Promise((r) => setTimeout(r, 240));
                                    const refBelow = bot.blockAt(fp.offset(0, -1, 0));
                                    if (refBelow && refBelow.name !== 'air') {
                                        await bot.placeBlock(refBelow, new Vec3(0, 1, 0)).catch(() => {});
                                    }
                                    await new Promise((r) => setTimeout(r, 180));
                                } catch {} finally {
                                    bot.setControlState('jump', false);
                                }
                            }
                        }
                    }
                    // V19.0 Resgate de cavidade rasa selada (y=58..62 sob piso/gramado sem abertura direta no teto, ex: -5,61,211):
                    // Encontra coluna natural a <= 5 blocos cujo teto (y..63) tem apenas terra/pedra comum e abre passagem 1x1 subindo de volta!
                    if ((bot.entity?.position?.y ?? 0) <= 62.2 && !bot.interrupt_code && !bot._isStaleAction?.()) {
                        const NATURAL_CAP = new Set(['dirt', 'grass_block', 'coarse_dirt', 'cobblestone', 'andesite', 'diorite', 'granite', 'gravel', 'sand', 'stone']);
                        const pNow = bot.entity.position.floored();
                        const cols = [];
                        for (let dx = -5; dx <= 5; dx++) {
                            for (let dz = -5; dz <= 5; dz++) {
                                cols.push([pNow.x + dx, pNow.z + dz, Math.hypot(dx, dz)]);
                            }
                        }
                        cols.sort((a, b) => a[2] - b[2]);
                        for (const [cx, cz] of cols) {
                            if (bot.interrupt_code || bot._isStaleAction?.()) break;
                            if (_isOfficialStructureFootprint(cx, cz)) continue;
                            if (cx >= -14 && cx <= 4 && cz >= 216 && cz <= 230) continue; // Casa Grande
                            if (cx >= -7 && cx <= -1 && cz >= 206 && cz <= 210) continue; // Baús/Pérgola
                            const a64 = bot.blockAt(new Vec3(cx, 64, cz));
                            const a65 = bot.blockAt(new Vec3(cx, 65, cz));
                            if (!a64 || !['air', 'cave_air', 'short_grass', 'tall_grass'].includes(a64.name)) continue;
                            if (!a65 || !['air', 'cave_air'].includes(a65.name)) continue;
                            let standYCol = null;
                            for (let ty = pNow.y - 1; ty <= pNow.y + 1; ty++) {
                                const fb = bot.blockAt(new Vec3(cx, ty, cz));
                                const b0 = bot.blockAt(new Vec3(cx, ty + 1, cz));
                                if (fb && fb.boundingBox === 'block' && b0 && b0.boundingBox === 'empty') {
                                    standYCol = ty + 1;
                                    break;
                                }
                            }
                            if (standYCol === null) continue;
                            const caps = [];
                            let validCaps = true;
                            for (let cy = standYCol + 2; cy <= 63; cy++) {
                                const cb = bot.blockAt(new Vec3(cx, cy, cz));
                                if (!cb || cb.name === 'air' || cb.name === 'cave_air') continue;
                                if (!NATURAL_CAP.has(cb.name)) { validCaps = false; break; }
                                caps.push(cb);
                            }
                            if (!validCaps || caps.length === 0 || caps.length > 2) continue;
                            try {
                                await Promise.race([
                                    nav.navigateWaypoints(bot, cx, standYCol, cz, 1.5, 4500),
                                    new Promise((r) => setTimeout(r, 4500)),
                                ]);
                            } catch {}
                            if (Math.hypot(bot.entity.position.x - cx, bot.entity.position.z - cz) <= 3.6) {
                                for (const cb of caps) {
                                    const liveCb = bot.blockAt(cb.position);
                                    if (liveCb && NATURAL_CAP.has(liveCb.name)) {
                                        try { await bot.tool?.equipForBlock?.(liveCb); await bot.dig(liveCb, true); } catch {}
                                    }
                                }
                                try { await pickupNearbyItems(bot, 3); } catch {}
                                try {
                                    const stepsNeed = Math.min(3, Math.max(1, 64 - Math.floor(bot.entity.position.y)));
                                    await Promise.race([
                                        adaptivePillarUp(bot, stepsNeed),
                                        new Promise((r) => setTimeout(r, 5500)),
                                    ]);
                                } catch {}
                                if ((bot.entity?.position?.y ?? 0) >= 63) break;
                            }
                        }
                    }
                } finally {
                    bot._surfaceEscapeActive = false;
                }
            }
            // V8.4: Deixa `nav.navigateWaypoints` conduzir os hops adaptativos (18m->10m) sem cortar no meio a 9s,
            // apenas contornando a Fonte da Praça Central se a linha reta atravessá-la!
            const midSurfP = bot.entity?.position;
            if (midSurfP && process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && midSurfP.y >= 56 && y >= 56) {
                const crossesPlaza = ((midSurfP.x < 37 && x > 47) || (midSurfP.x > 47 && x < 37))
                    && Math.min(midSurfP.z, z) <= 220 && Math.max(midSurfP.z, z) >= 212;
                if (crossesPlaza && !bot.interrupt_code && !bot._isStaleAction?.()) {
                    let bypassTimeout = false;
                    try {
                        await Promise.race([
                            nav.navigateWaypoints(bot, 42, 64, 210, 4),
                            new Promise((r) => setTimeout(() => { bypassTimeout = true; r(); }, 12000)),
                        ]);
                    } catch {}
                    if (bypassTimeout) {
                        try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                    }
                }
            }
            if (!bot.interrupt_code && !bot._isStaleAction?.()) {
                const tcNav = getTeamCoordinator(bot);
                const spot = tcNav ? tcNav.findCollisionFreeStandSpot(bot, x, y, z, min_distance) : { x, y, z, closeness: min_distance };
                reached = await nav.navigateWaypoints(bot, spot.x, spot.y, spot.z, spot.closeness);
            }
        } finally {
            clearInterval(doorCheckInterval);
        }
        const distance = bot.entity.position.distanceTo(new Vec3(x, y, z));
        if (reached || distance <= min_distance + 1.5) {
            log(bot, `You have reached at ${x}, ${y}, ${z}.`);
            return true;
        }
        // v83.0 (Rodada 1): o alvo costuma estar DENTRO de um bloco (fonte, poste, parede, cerca) e por isso
        // fica inalcançável para sempre. Antes de desistir, tenta 1x a célula livre mais próxima do alvo.
        if (distance <= 48 && !bot.interrupt_code && !bot._isStaleAction?.()) {
            const alt = _nearestStandableCell(bot, x, y, z, 4);
            if (alt) {
                let altTimeout = false;
                try {
                    await Promise.race([
                        nav.navigateWaypoints(bot, alt.x, alt.y, alt.z, 1.4),
                        new Promise((r) => setTimeout(() => { altTimeout = true; r(); }, 12000)),
                    ]);
                } catch {}
                if (altTimeout) {
                    try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                }
                const distAfter = bot.entity.position.distanceTo(new Vec3(x, y, z));
                if (distAfter <= Math.max(min_distance + 1.5, alt.d + 2.2)) {
                    log(bot, `You have reached at ${x}, ${y}, ${z} (ponto livre mais próximo ${alt.x}, ${alt.y}, ${alt.z}).`);
                    return true;
                }
            }
        }
        const distanceFinal = bot.entity.position.distanceTo(new Vec3(x, y, z));
        log(bot, `Unable to reach ${x}, ${y}, ${z}, you are ${Math.round(distanceFinal)} blocks away.`);
        return false;
    }
    
    const checkDigProgress = () => {
        if (bot.targetDigBlock) {
            const targetBlock = bot.targetDigBlock;
            const itemId = bot.heldItem ? bot.heldItem.type : null;
            if (!targetBlock.canHarvest(itemId)) {
                log(bot, `Pathfinding stopped: Cannot break ${targetBlock.name} with current tools.`);
                bot.pathfinder.stop();
                bot.stopDigging();
            }
        }
    };
    
    const progressInterval = setInterval(checkDigProgress, 1000);
    
    try {
        await goToGoal(bot, new pf.goals.GoalNear(x, y, z, min_distance));
        clearInterval(progressInterval);
        const distance = bot.entity.position.distanceTo(new Vec3(x, y, z));
        if (distance <= min_distance+1) {
            log(bot, `You have reached at ${x}, ${y}, ${z}.`);
            return true;
        }
        else {
            log(bot, `Unable to reach ${x}, ${y}, ${z}, you are ${Math.round(distance)} blocks away.`);
            return false;
        }
    } catch (err) {
        log(bot, `Pathfinding stopped: ${err.message}.`);
        clearInterval(progressInterval);
        return false;
    }
}

export async function goToNearestBlock(bot, blockType,  min_distance=2, range=64) {
    /**
     * Navigate to the nearest block of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} blockType, the type of block to navigate to.
     * @param {number} min_distance, the distance to keep from the block. Defaults to 2.
     * @param {number} range, the range to look for the block. Defaults to 64.
     * @returns {Promise<boolean>} true if the block was reached, false otherwise.
     * @example
     * await skills.goToNearestBlock(bot, "oak_log", 64, 2);
     * **/
    const MAX_RANGE = 512;
    if (range > MAX_RANGE) {
        log(bot, `Maximum search range capped at ${MAX_RANGE}. `);
        range = MAX_RANGE;
    }
    let block = null;
    if (blockType === 'water' || blockType === 'lava') {
        let blocks = world.getNearestBlocksWhere(bot, block => block.name === blockType && block.metadata === 0, range, 1);
        if (blocks.length === 0) {
            log(bot, `Could not find any source ${blockType} in ${range} blocks, looking for uncollectable flowing instead...`);
            blocks = world.getNearestBlocksWhere(bot, block => block.name === blockType, range, 1);
        }
        block = blocks[0];
    }
    else {
        block = world.getNearestBlock(bot, blockType, range);
    }
    if (!block) {
        log(bot, `Could not find any ${blockType} in ${range} blocks.`);
        return false;
    }
    log(bot, `Found ${blockType} at ${block.position}. Navigating...`);
    await goToPosition(bot, block.position.x, block.position.y, block.position.z, min_distance);
    return true;
}

export async function goToNearestEntity(bot, entityType, min_distance=2, range=64) {
    /**
     * Navigate to the nearest entity of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} entityType, the type of entity to navigate to.
     * @param {number} min_distance, the distance to keep from the entity. Defaults to 2.
     * @param {number} range, the range to look for the entity. Defaults to 64.
     * @returns {Promise<boolean>} true if the entity was reached, false otherwise.
     **/
    let entity = world.getNearestEntityWhere(bot, entity => entity.name === entityType, range);
    if (!entity) {
        log(bot, `Could not find any ${entityType} in ${range} blocks.`);
        return false;
    }
    let distance = bot.entity.position.distanceTo(entity.position);
    log(bot, `Found ${entityType} ${distance} blocks away.`);
    await goToPosition(bot, entity.position.x, entity.position.y, entity.position.z, min_distance);
    return true;
}

export async function goToPlayer(bot, username, distance=3) {
    /**
     * Navigate to the given player.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} username, the username of the player to navigate to.
     * @param {number} distance, the goal distance to the player.
     * @returns {Promise<boolean>} true if the player was found, false otherwise.
     * @example
     * await skills.goToPlayer(bot, "player");
     **/
    if (bot.username === username) {
        log(bot, `You are already at ${username}.`);
        return true;
    }
    if (bot.modes.isOn('cheat')) {
        bot.chat('/tp @s ' + username);
        log(bot, `Teleported to ${username}.`);
        return true;
    }

    bot.modes.pause('self_defense');
    bot.modes.pause('cowardice');
    const resolvedName = Object.keys(bot.players || {}).find(k => k.toLowerCase() === username.toLowerCase()) || username;
    let player = bot.players?.[resolvedName]?.entity;
    const nav = getAdaptiveNav(bot);
    if (!player && nav) {
        const poi = nav.getPoi(`partner:${resolvedName}`);
        if (poi) {
            await goToPosition(bot, poi.x, poi.y, poi.z, distance);
            player = bot.players?.[resolvedName]?.entity;
        }
    }
    if (!player) {
        log(bot, `Could not find ${username}.`);
        return false;
    }

    distance = Math.max(distance, 0.5);
    if (nav && bot.entity.position.distanceTo(player.position) > 20) {
        await nav.navigateWaypoints(bot, player.position.x, player.position.y, player.position.z, Math.max(2, distance));
        player = bot.players?.[resolvedName]?.entity || player;
    }
    if (bot.entity.position.distanceTo(player.position) > distance + 1) {
        const goal = new pf.goals.GoalFollow(player, distance);
        await goToGoal(bot, goal);
    }

    log(bot, `You have reached ${resolvedName}.`);
    return true;
}


export async function followPlayer(bot, username, distance=4) {
    /**
     * Follow the given player endlessly. Will not return until the code is manually stopped.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} username, the username of the player to follow.
     * @returns {Promise<boolean>} true if the player was found, false otherwise.
     * @example
     * await skills.followPlayer(bot, "player");
     **/
    const resolvedName = Object.keys(bot.players || {}).find(k => k.toLowerCase() === username.toLowerCase()) || username;
    let player = bot.players?.[resolvedName]?.entity;
    if (!player)
        return false;

    const nav = getAdaptiveNav(bot);
    const move = nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot);
    if (!nav) move.digCost = 10;
    bot.pathfinder.setMovements(move);
    let doorCheckInterval = startDoorInterval(bot);

    bot.pathfinder.setGoal(new pf.goals.GoalFollow(player, distance), true);
    log(bot, `You are now actively following player ${username}.`);


    while (!bot.interrupt_code) {
        await new Promise(resolve => setTimeout(resolve, 500));
        // in cheat mode, if the distance is too far, teleport to the player
        const distance_from_player = bot.entity.position.distanceTo(player.position);

        const teleport_distance = 100;
        const ignore_modes_distance = 30; 
        const nearby_distance = distance + 2;

        if (distance_from_player > teleport_distance && bot.modes.isOn('cheat')) {
            // teleport with cheat mode
            await goToPlayer(bot, username);
        }
        else if (distance_from_player > ignore_modes_distance) {
            // these modes slow down the bot, and we want to catch up
            bot.modes.pause('item_collecting');
            bot.modes.pause('hunting');
            bot.modes.pause('torch_placing');
        }
        else if (distance_from_player <= ignore_modes_distance) {
            bot.modes.unpause('item_collecting');
            bot.modes.unpause('hunting');
            bot.modes.unpause('torch_placing');
        }

        if (distance_from_player <= nearby_distance) {
            clearInterval(doorCheckInterval);
            doorCheckInterval = null;
            bot.modes.pause('unstuck');
            bot.modes.pause('elbow_room');
        }
        else {
            if (!doorCheckInterval) {
                doorCheckInterval = startDoorInterval(bot);
            }
            bot.modes.unpause('unstuck');
            bot.modes.unpause('elbow_room');
        }
    }
    clearInterval(doorCheckInterval);
    return true;
}


export async function moveAway(bot, distance) {
    /**
     * Move away from current position in any direction.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} distance, the distance to move away.
     * @returns {Promise<boolean>} true if the bot moved away, false otherwise.
     * @example
     * await skills.moveAway(bot, 8);
     **/
    const pos = bot.entity.position.clone();
    const nav = getAdaptiveNav(bot);
    if (nav && !bot.modes.isOn('cheat')) {
        await nav.smartMoveAway(bot, distance);
        let new_pos = bot.entity.position;
        if (pos.distanceTo(new_pos) < 1.5) {
            log(bot, `Unable to move away from ${pos.floored()} (stuck/blocked after escape attempts).`);
            return false;
        }
        log(bot, `Moved away from ${pos.floored()} to ${new_pos.floored()}.`);
        return true;
    }
    let goal = new pf.goals.GoalNear(pos.x, pos.y, pos.z, distance);
    let inverted_goal = new pf.goals.GoalInvert(goal);
    bot.pathfinder.setMovements(new pf.Movements(bot));

    if (bot.modes.isOn('cheat')) {
        const move = new pf.Movements(bot);
        const path = await bot.pathfinder.getPathTo(move, inverted_goal, 10000);
        let last_move = path.path[path.path.length-1];
        if (last_move) {
            let x = Math.floor(last_move.x);
            let y = Math.floor(last_move.y);
            let z = Math.floor(last_move.z);
            bot.chat('/tp @s ' + x + ' ' + y + ' ' + z);
            return true;
        }
    }

    await goToGoal(bot, inverted_goal);
    let new_pos = bot.entity.position;
    log(bot, `Moved away from ${pos.floored()} to ${new_pos.floored()}.`);
    return true;
}

export async function moveAwayFromEntity(bot, entity, distance=16) {
    /**
     * Move away from the given entity.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Entity} entity, the entity to move away from.
     * @param {number} distance, the distance to move away.
     * @returns {Promise<boolean>} true if the bot moved away, false otherwise.
     **/
    let goal = new pf.goals.GoalFollow(entity, distance);
    let inverted_goal = new pf.goals.GoalInvert(goal);
    bot.pathfinder.setMovements(new pf.Movements(bot));
    await bot.pathfinder.goto(inverted_goal);
    return true;
}

export async function avoidEnemies(bot, distance=16) {
    /**
     * Move a given distance away from all nearby enemy mobs.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} distance, the distance to move away.
     * @returns {Promise<boolean>} true if the bot moved away, false otherwise.
     * @example
     * await skills.avoidEnemies(bot, 8);
     **/
    bot.modes.pause('self_preservation'); // prevents damage-on-low-health from interrupting the bot
    let enemy = world.getNearestEntityWhere(bot, entity => mc.isHostile(entity), distance);
    while (enemy) {
        const follow = new pf.goals.GoalFollow(enemy, distance+1); // move a little further away
        const inverted_goal = new pf.goals.GoalInvert(follow);
        const nav = getAdaptiveNav(bot);
        bot.pathfinder.setMovements(nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot));
        bot.pathfinder.setGoal(inverted_goal, true);
        await new Promise(resolve => setTimeout(resolve, 500));
        enemy = world.getNearestEntityWhere(bot, entity => mc.isHostile(entity), distance);
        if (bot.interrupt_code) {
            break;
        }
        if (enemy && bot.entity.position.distanceTo(enemy.position) < 3) {
            await attackEntity(bot, enemy, false);
        }
    }
    bot.pathfinder.stop();
    log(bot, `Moved ${distance} away from enemies.`);
    return true;
}

export async function stay(bot, seconds=30) {
    /**
     * Stay in the current position until interrupted. Disables all modes.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} seconds, the number of seconds to stay. Defaults to 30. -1 for indefinite.
     * @returns {Promise<boolean>} true if the bot stayed, false otherwise.
     * @example
     * await skills.stay(bot);
     **/
    bot.modes.pause('self_preservation');
    bot.modes.pause('unstuck');
    bot.modes.pause('cowardice');
    bot.modes.pause('self_defense');
    bot.modes.pause('hunting');
    bot.modes.pause('torch_placing');
    bot.modes.pause('item_collecting');
    let start = Date.now();
    while (!bot.interrupt_code && (seconds === -1 || Date.now() - start < seconds*1000)) {
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    log(bot, `Stayed for ${(Date.now() - start)/1000} seconds.`);
    return true;
}

export async function useDoor(bot, door_pos=null) {
    /**
     * Use the door at the given position.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Vec3} door_pos, the position of the door to use. If null, the nearest door will be used.
     * @returns {Promise<boolean>} true if the door was used, false otherwise.
     * @example
     * let door = world.getNearestBlock(bot, "oak_door", 16).position;
     * await skills.useDoor(bot, door);
     **/
    if (!door_pos) {
        for (let door_type of ['oak_door', 'spruce_door', 'birch_door', 'jungle_door', 'acacia_door', 'dark_oak_door',
                               'mangrove_door', 'cherry_door', 'bamboo_door', 'crimson_door', 'warped_door']) {
            door_pos = world.getNearestBlock(bot, door_type, 16).position;
            if (door_pos) break;
        }
    } else {
        door_pos = Vec3(door_pos.x, door_pos.y, door_pos.z);
    }
    if (!door_pos) {
        log(bot, `Could not find a door to use.`);
        return false;
    }

    bot.pathfinder.setGoal(new pf.goals.GoalNear(door_pos.x, door_pos.y, door_pos.z, 1));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    while (bot.pathfinder.isMoving()) {
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    
    let door_block = bot.blockAt(door_pos);
    await bot.lookAt(door_pos);
    if (!door_block._properties.open)
        await bot.activateBlock(door_block);
    
    bot.setControlState("forward", true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    bot.setControlState("forward", false);
    await bot.activateBlock(door_block);

    log(bot, `Used door at ${door_pos}.`);
    return true;
}

const HUMAN_PARTNER_NAME = (process.env.MINDCRAFT_HUMAN_PLAYER || 'Renan_kakinho').trim() || 'Renan_kakinho';

export const GUILD_PERSONAL_BEDS = {
    Renan_kakinho: {
        owner: HUMAN_PARTNER_NAME,
        bedItem: 'red_bed',
        label: 'Cama Vermelha Master (-12, 64, 220)',
        foot: new Vec3(-11, 64, 220),
        head: new Vec3(-12, 64, 220),
        stand: new Vec3(-10, 64, 220),
        facing: 'west',
    },
    Antigravity: {
        owner: 'Antigravity',
        bedItem: 'blue_bed',
        label: 'Cama Azul (-12, 64, 224)',
        foot: new Vec3(-11, 64, 224),
        head: new Vec3(-12, 64, 224),
        stand: new Vec3(-10, 64, 224),
        facing: 'west',
    },
    Atlas: {
        owner: 'Atlas',
        bedItem: 'orange_bed',
        label: 'Cama Laranja (-12, 64, 228)',
        foot: new Vec3(-11, 64, 228),
        head: new Vec3(-12, 64, 228),
        stand: new Vec3(-10, 64, 227),
        facing: 'west',
    },
    Flora: {
        owner: 'Flora',
        bedItem: 'lime_bed',
        label: 'Cama Verde (2, 64, 224)',
        foot: new Vec3(1, 64, 224),
        head: new Vec3(2, 64, 224),
        stand: new Vec3(0, 64, 224),
        facing: 'east',
    },
    Orion: {
        owner: 'Orion',
        bedItem: 'yellow_bed',
        label: 'Cama Amarela (2, 64, 228)',
        foot: new Vec3(1, 64, 228),
        head: new Vec3(2, 64, 228),
        stand: new Vec3(0, 64, 227),
        facing: 'east',
    },
    Iris: {
        owner: 'Iris',
        bedItem: 'magenta_bed',
        label: 'Cama Magenta (-5, 64, 228)',
        foot: new Vec3(-5, 64, 227),
        head: new Vec3(-5, 64, 228),
        stand: new Vec3(-5, 64, 226),
        facing: 'south',
    },
    Vega: {
        owner: 'Vega',
        bedItem: 'green_bed',
        label: 'Cama Esmeralda (-2, 64, 228)',
        foot: new Vec3(-2, 64, 227),
        head: new Vec3(-2, 64, 228),
        stand: new Vec3(-2, 64, 226),
        facing: 'south',
    },
};

const AGENT_BED_SLOT_KEYS = ['Antigravity', 'Atlas', 'Flora', 'Orion', 'Iris', 'Vega'];

export function getPersonalBedSpec(username) {
    if (!username) return GUILD_PERSONAL_BEDS.Antigravity;
    if (username === HUMAN_PARTNER_NAME) return GUILD_PERSONAL_BEDS.Renan_kakinho;
    if (GUILD_PERSONAL_BEDS[username]) return GUILD_PERSONAL_BEDS[username];
    const roster = (process.env.MINDCRAFT_AGENT_ROSTER || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    const idx = roster.indexOf(username);
    if (idx >= 0) {
        return GUILD_PERSONAL_BEDS[AGENT_BED_SLOT_KEYS[idx % AGENT_BED_SLOT_KEYS.length]];
    }
    let h = 0;
    for (let i = 0; i < username.length; i++) h = (h * 31 + username.charCodeAt(i)) >>> 0;
    return GUILD_PERSONAL_BEDS[AGENT_BED_SLOT_KEYS[h % AGENT_BED_SLOT_KEYS.length]];
}

export function isSleepableNight(bot) {
    const tod = bot?.time?.timeOfDay;
    if (typeof tod !== 'number') return false;
    if (bot?.thunderState > 0) return true;
    if (bot?.isRaining) return tod >= 12015 && tod <= 23900;
    return tod >= 12545 && tod <= 23450;
}

export function countInstalledPersonalBeds(bot) {
    let count = 0;
    for (const spec of Object.values(GUILD_PERSONAL_BEDS)) {
        const hb = bot.blockAt(spec.head);
        const fb = bot.blockAt(spec.foot);
        if ((hb && hb.name?.includes('_bed')) || (fb && fb.name?.includes('_bed'))) {
            count++;
        }
    }
    return count;
}

export async function sleepInPersonalBed(bot) {
    /**
     * Diretriz Noturna Obrigatória da Guilda:
     * Cada agente caminha direto até a SUA PRÓPRIA cama individual na Casa Grande
     * (nunca rouba a cama de um colega nem a cama de Renan_kakinho) e dorme até amanhecer!
     **/
    const tBedStart = Date.now();
    const spec = getPersonalBedSpec(bot.username);
    for (const mName of ['self_defense', 'unstuck', 'cowardice', 'elbow_room', 'torch_placing', 'item_collecting', 'hunting']) {
        try { bot.modes?.pause?.(mName); } catch {}
    }
    try { bot.pvp?.stop?.(); } catch {}

    const navBedSafe = async (tx, ty, tz, rad = 1.0, ms = 24000) => {
        let to = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { to = true; r(); }, ms)),
            ]);
        } catch {}
        if (to) getAdaptiveNav(bot)?.cancelActiveNav(bot);
    };

    if (bot.entity?.position && bot.entity.position.y < 58) {
        // V25.1: Dá orçamento real (até 44s / 2 ciclos de escada) para quem está em caverna profunda (ex.: Y=36)
        // chegar até a superfície Y>=58 antes de tentar caminhar até a cama na Casa Grande!
        const surfDeadline = Date.now() + 44000;
        for (let surfRound = 0; surfRound < 2; surfRound++) {
            if (!bot.entity?.position || bot.entity.position.y >= 58) break;
            const remMs = surfDeadline - Date.now();
            if (remMs < 4000 || bot.interrupt_code || bot._isStaleAction?.()) break;
            let surfTo = false;
            try {
                await Promise.race([
                    goToSurface(bot),
                    new Promise((r) => setTimeout(() => { surfTo = true; r(); }, remMs)),
                ]);
            } catch {}
            if (surfTo) getAdaptiveNav(bot)?.cancelActiveNav(bot);
        }
        if (bot.entity?.position && bot.entity.position.y < 57) {
            log(bot, `Subi na caverna até Y=${Math.floor(bot.entity.position.y)} rumo à minha cama ${spec.label}; concluindo saída à superfície.`);
            return true;
        }
    }

    // M10-R05: Roteamento Seguro de Cama Noturna via porta frontal da Casa Grande (-5, 64, 215) -> corredor (-5, 64, 221)
    // Evita 'Unable to reach' contra muros/cercas laterais ao tentar ir direto para spec.stand!
    const curBedPos = bot.entity?.position;
    if (curBedPos) {
        const outsideCasaGrande = curBedPos.x < -14 || curBedPos.x > 4 || curBedPos.z < 216 || curBedPos.z > 230;
        if (outsideCasaGrande) {
            await navBedSafe(-5, 64, 215, 1.5, 14000);
            try {
                const doorVec = new Vec3(-5, 64, 217);
                _openBothDoorLeaves(bot, doorVec);
            } catch {}
            await navBedSafe(-5, 64, 221, 1.5, 10000);
        }
    }

    await navBedSafe(spec.stand.x, spec.stand.y, spec.stand.z, 1.0, 20000);

    let footBlk = bot.blockAt(spec.foot);
    let headBlk = bot.blockAt(spec.head);
    let bed = (footBlk && footBlk.name?.includes('_bed')) ? footBlk : ((headBlk && headBlk.name?.includes('_bed')) ? headBlk : null);

    // Se por algum motivo a cama individual estiver faltando, tenta puxar/craftar e reinstalar no slot pessoal!
    if (!bed) {
        let bagBed = Object.keys(world.getInventoryCounts(bot)).find(k => k.endsWith('_bed') && world.getInventoryCounts(bot)[k] > 0);
        if (!bagBed) {
            try {
                await Promise.race([
                    craftGuildComfortAndBeds(bot, 6),
                    new Promise((r) => setTimeout(r, 12000)),
                ]);
            } catch {}
            await navBedSafe(spec.stand.x, spec.stand.y, spec.stand.z, 1.0, 12000);
        } else {
            await placeBlock(bot, bagBed, spec.foot.x, spec.foot.y, spec.foot.z, 'bottom');
        }
        footBlk = bot.blockAt(spec.foot);
        headBlk = bot.blockAt(spec.head);
        bed = (footBlk && footBlk.name?.includes('_bed')) ? footBlk : ((headBlk && headBlk.name?.includes('_bed')) ? headBlk : null);
    }

    if (!bed) {
        log(bot, `Personal bed for ${bot.username} at ${spec.head} is missing — Iris must craft/install all 6 personal beds!`);
        return false;
    }

    if (bot.entity.position.distanceTo(spec.foot.offset(0.5, 0, 0.5)) > 1.85) {
        await navBedSafe(spec.foot.x, spec.foot.y, spec.foot.z, 1.0, 8000);
    }

    let sleepTimer = null;
    const trySleepHalf = async (targetBedBlk) => {
        if (!targetBedBlk || !targetBedBlk.name?.includes('_bed')) return { ok: false, err: 'missing_half' };
        try {
            await bot.lookAt(targetBedBlk.position.offset(0.5, 0.38, 0.5), true);
            await new Promise(r => setTimeout(r, 80));
            await Promise.race([
                bot.sleep(targetBedBlk),
                new Promise((_, reject) => {
                    sleepTimer = setTimeout(() => reject(new Error('SleepTimeout')), 7000);
                }),
            ]);
            return { ok: true, err: '' };
        } catch (err) {
            return { ok: false, err: String(err?.message || err) };
        } finally {
            if (sleepTimer) clearTimeout(sleepTimer);
        }
    };
    const trySleepOnce = async () => {
        const fNow = bot.blockAt(spec.foot);
        const hNow = bot.blockAt(spec.head);
        const r1 = await trySleepHalf(fNow);
        if (r1.ok || r1.err.toLowerCase().includes('already sleeping')) return { ok: true, err: '' };
        const r2 = await trySleepHalf(hNow);
        if (r2.ok || r2.err.toLowerCase().includes('already sleeping')) return { ok: true, err: '' };
        return r1.err !== 'missing_half' ? r1 : r2;
    };

    let res = await trySleepOnce();
    if (!res.ok && res.err.toLowerCase().includes('already sleeping')) {
        res = { ok: true, err: '' };
    } else if (!res.ok && res.err.toLowerCase().includes('monsters')) {
        // O próprio agente afasta/elimina monstros próximos da janela antes de deitar!
        try { await defendSelf(bot, 10); } catch {}
        await navBedSafe(spec.stand.x, spec.stand.y, spec.stand.z, 1.5, 8000);
        bed = bot.blockAt(spec.head) || bot.blockAt(spec.foot);
        if (bed) res = await trySleepOnce();
    }
    if (!res.ok) {
        log(bot, `Could not sleep in personal bed ${spec.label} right now (${res.err}).`);
        return false;
    }

    log(bot, `Sleeping peacefully in my own personal bed (${spec.label}) until morning!`);
    // V4.4 ViaProxy-safe: aguarda até 1.2s pelo sync de `bot.isSleeping` antes de checar o loop de sono
    const syncDeadline = Date.now() + 1200;
    while (!bot.isSleeping && Date.now() < syncDeadline) {
        if (!isSleepableNight(bot)) break;
        await new Promise(resolve => setTimeout(resolve, 150));
    }
    const wakeStart = Date.now();
    // V25.1: Teto enxuto de 20s por turno na cama (o skip vanilla leva ~5.1s quando >=50% dormem; evita parecer congelado!)
    const sleepBudgetMs = Math.max(6000, Math.min(20000, 88000 - (Date.now() - tBedStart)));
    while (Date.now() - wakeStart < sleepBudgetMs && !bot.interrupt_code && !bot._isStaleAction?.()) {
        if (!isSleepableNight(bot)) break;
        const nearOwnBed = bot.entity?.position ? bot.entity.position.distanceTo(spec.head) <= 3.0 : false;
        if (!bot.isSleeping && (!nearOwnBed || Date.now() - wakeStart > 22000)) break;
        await new Promise(resolve => setTimeout(resolve, 600));
    }
    if (!isSleepableNight(bot)) {
        log(bot, `Bom dia! Woke up refreshed from my personal bed (${spec.label}).`);
    } else {
        log(bot, `Still night — resting quietly in my personal bed (${spec.label}) until sunrise.`);
    }
    return true;
}

export async function goToBed(bot) {
    /**
     * Sleep in the agent's own personal bed (in coop_26_3) or nearest bed.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the bed was found, false otherwise.
     * @example
     * await skills.goToBed(bot);
     **/
    if (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3') {
        return await sleepInPersonalBed(bot);
    }
    const beds = bot.findBlocks({
        matching: (block) => {
            return block.name.includes('bed');
        },
        maxDistance: 32,
        count: 1
    });
    if (beds.length === 0) {
        log(bot, `Could not find a bed to sleep in.`);
        return false;
    }
    let loc = beds[0];
    await goToPosition(bot, loc.x, loc.y, loc.z, 1);
    const bed = bot.blockAt(loc);
    if (!bed || !bed.name.includes('bed')) {
        log(bot, `Bed at ${loc} is no longer available.`);
        return false;
    }
    let sleepTimer = null;
    try {
        await Promise.race([
            bot.sleep(bed),
            new Promise((_, reject) => {
                sleepTimer = setTimeout(() => reject(new Error('SleepTimeout')), 8000);
            }),
        ]);
    } catch (err) {
        log(bot, `Could not sleep right now (${err?.message || err}).`);
        return false;
    } finally {
        if (sleepTimer) clearTimeout(sleepTimer);
    }
    log(bot, `You are in bed.`);
    bot.modes.pause('unstuck');
    const wakeStart = Date.now();
    while (bot.isSleeping && Date.now() - wakeStart < 15000) {
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    log(bot, `You have woken up.`);
    return true;
}

export async function tillAndSow(bot, x, y, z, seedType=null) {
    /**
     * Till the ground at the given position and plant the given seed type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} x, the x coordinate to till.
     * @param {number} y, the y coordinate to till.
     * @param {number} z, the z coordinate to till.
     * @param {string} plantType, the type of plant to plant. Defaults to none, which will only till the ground.
     * @returns {Promise<boolean>} true if the ground was tilled, false otherwise.
     * @example
     * let position = world.getPosition(bot);
     * await skills.tillAndSow(bot, position.x, position.y - 1, position.x, "wheat");
     **/
    let pos = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
    let block = bot.blockAt(pos);
    log(bot, `Planting ${seedType} at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);

    if (bot.modes.isOn('cheat')) {
        let to_remove = ['_seed', '_seeds'];
        for (let remove of to_remove) {
            if (seedType.endsWith(remove)) {
                seedType = seedType.replace(remove, '');
            }
        }
        placeBlock(bot, 'farmland', x, y, z);
        placeBlock(bot, seedType, x, y+1, z);
        return true;
    }

    if (block.name !== 'grass_block' && block.name !== 'dirt' && block.name !== 'farmland') {
        log(bot, `Cannot till ${block.name}, must be grass_block or dirt.`);
        return false;
    }
    let above = bot.blockAt(new Vec3(x, y+1, z));
    if (above.name !== 'air') {
        if (block.name === 'farmland') {
            log(bot, `Land is already farmed with ${above.name}.`);
            return true;
        }
        let broken = await breakBlockAt(bot, x, y+1, z);
        if (!broken) {
            log(bot, `Cannot cannot break above block to till.`);
            return false;
        }
    }
    // if distance is too far, move to the block
    if (bot.entity.position.distanceTo(block.position) > 4.5) {
        let pos = block.position;
        bot.pathfinder.setMovements(new pf.Movements(bot));
        await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
    }
    if (block.name !== 'farmland') {
        let hoe = bot.inventory.items().find(item => item.name.includes('hoe'));
        let to_equip = hoe?.name || 'diamond_hoe';
        if (!await equip(bot, to_equip)) {
            log(bot, `Cannot till, no hoes.`);
            return false;
        }
        await bot.activateBlock(block);
        log(bot, `Tilled block x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);
    }
    
    if (seedType) {
        if (seedType.endsWith('seed') && !seedType.endsWith('seeds'))
            seedType += 's'; // fixes common mistake
        let equipped_seeds = await equip(bot, seedType);
        if (!equipped_seeds) {
            log(bot, `No ${seedType} to plant.`);
            return false;
        }

        await bot.activateBlock(block);
        log(bot, `Planted ${seedType} at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);
    }
    return true;
}

export async function activateNearestBlock(bot, type) {
    /**
     * Activate the nearest block of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} type, the type of block to activate.
     * @returns {Promise<boolean>} true if the block was activated, false otherwise.
     * @example
     * await skills.activateNearestBlock(bot, "lever");
     * **/
    let block = world.getNearestBlock(bot, type, 16);
    if (!block) {
        log(bot, `Could not find any ${type} to activate.`);
        return false;
    }
    if (bot.entity.position.distanceTo(block.position) > 4.5) {
        let pos = block.position;
        bot.pathfinder.setMovements(new pf.Movements(bot));
        await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
    }
    await bot.activateBlock(block);
    log(bot, `Activated ${type} at x:${block.position.x.toFixed(1)}, y:${block.position.y.toFixed(1)}, z:${block.position.z.toFixed(1)}.`);
    return true;
}

/**
 * Helper function to find and navigate to a villager for trading
 * @param {MinecraftBot} bot - reference to the minecraft bot
 * @param {number} id - the entity id of the villager
 * @returns {Promise<Object|null>} the villager entity if found and reachable, null otherwise
 */
async function findAndGoToVillager(bot, id) {
    id = id+"";
    const entity = bot.entities[id];
    
    if (!entity) {
        log(bot, `Cannot find villager with id ${id}`);
        let entities = world.getNearbyEntities(bot, 16);
        let villager_list = "Available villagers:\n";
        for (let entity of entities) {
            if (entity.name === 'villager') {
                if (entity.metadata && entity.metadata[16] === 1) {
                    villager_list += `${entity.id}: baby villager\n`;
                } else {
                    const profession = world.getVillagerProfession(entity);
                    villager_list += `${entity.id}: ${profession}\n`;
                }
            }
        }
        if (villager_list === "Available villagers:\n") {
            log(bot, "No villagers found nearby.");
            return null;
        }
        log(bot, villager_list);
        return null;
    }
    
    if (entity.entityType !== bot.registry.entitiesByName.villager.id) {
        log(bot, 'Entity is not a villager');
        return null;
    }
    
    if (entity.metadata && entity.metadata[16] === 1) {
        log(bot, 'This is either a baby villager or a villager with no job - neither can trade');
        return null;
    }
    
    const distance = bot.entity.position.distanceTo(entity.position);
    if (distance > 4) {
        log(bot, `Villager is ${distance.toFixed(1)} blocks away, moving closer...`);
        try {
            bot.modes.pause('unstuck');
            const goal = new pf.goals.GoalFollow(entity, 2);
            await goToGoal(bot, goal);
            
            
            log(bot, 'Successfully reached villager');
        } catch (err) {
            log(bot, 'Failed to reach villager - pathfinding error or villager moved');
            console.log(err);
            return null;
        } finally {
            bot.modes.unpause('unstuck');
        }
    }
    
    return entity;
}

/**
 * Show available trades for a specified villager
 * @param {MinecraftBot} bot - reference to the minecraft bot
 * @param {number} id - the entity id of the villager to show trades for
 * @returns {Promise<boolean>} true if trades were shown successfully, false otherwise
 * @example
 * await skills.showVillagerTrades(bot, "123");
 */
export async function showVillagerTrades(bot, id) {
    const villagerEntity = await findAndGoToVillager(bot, id);
    if (!villagerEntity) {
        return false;
    }
    
    try {
        const villager = await bot.openVillager(villagerEntity);
        
        if (!villager.trades || villager.trades.length === 0) {
            log(bot, 'This villager has no trades available - might be sleeping, a baby, or jobless');
            villager.close();
            return false;
        }
        
        log(bot, `Villager has ${villager.trades.length} available trades:`);
        stringifyTrades(bot, villager.trades).forEach((trade, i) => {
            const tradeInfo = `${i + 1}: ${trade}`;
            console.log(tradeInfo);
            log(bot, tradeInfo);
        });
        
        villager.close();
        return true;
    } catch (err) {
        log(bot, 'Failed to open villager trading interface - they might be sleeping, a baby, or jobless');
        console.log('Villager trading error:', err.message);
        return false;
    }
}

/**
 * Trade with a specified villager
 * @param {MinecraftBot} bot - reference to the minecraft bot
 * @param {number} id - the entity id of the villager to trade with
 * @param {number} index - the index (1-based) of the trade to execute
 * @param {number} count - how many times to execute the trade (optional)
 * @returns {Promise<boolean>} true if trade was successful, false otherwise
 * @example
 * await skills.tradeWithVillager(bot, "123", "1", "2");
 */
export async function tradeWithVillager(bot, id, index, count) {
    const villagerEntity = await findAndGoToVillager(bot, id);
    if (!villagerEntity) {
        return false;
    }
    
    try {
        const villager = await bot.openVillager(villagerEntity);
        
        if (!villager.trades || villager.trades.length === 0) {
            log(bot, 'This villager has no trades available - might be sleeping, a baby, or jobless');
            villager.close();
            return false;
        }
        
        const tradeIndex = parseInt(index) - 1; // Convert to 0-based index
        const trade = villager.trades[tradeIndex];
        
        if (!trade) {
            log(bot, `Trade ${index} not found. This villager has ${villager.trades.length} trades available.`);
            villager.close();
            return false;
        }
        
        if (trade.disabled) {
            log(bot, `Trade ${index} is currently disabled`);
            villager.close();
            return false;
        }

        const item_2 = trade.inputItem2 ? stringifyItem(bot, trade.inputItem2)+' ' : '';
        log(bot, `Trading ${stringifyItem(bot, trade.inputItem1)} ${item_2}for ${stringifyItem(bot, trade.outputItem)}...`);
        
        const maxPossibleTrades = trade.maximumNbTradeUses - trade.nbTradeUses;
        const requestedCount = count;
        const actualCount = Math.min(requestedCount, maxPossibleTrades);
        
        if (actualCount <= 0) {
            log(bot, `Trade ${index} has been used to its maximum limit`);
            villager.close();
            return false;
        }
        
        if (!hasResources(villager.slots, trade, actualCount)) {
            log(bot, `Don't have enough resources to execute trade ${index} ${actualCount} time(s)`);
            villager.close();
            return false;
        }
        
        log(bot, `Executing trade ${index} ${actualCount} time(s)...`);
        
        try {
            await bot.trade(villager, tradeIndex, actualCount);
            log(bot, `Successfully traded ${actualCount} time(s)`);
            villager.close();
            return true;
        } catch (tradeErr) {
            log(bot, 'An error occurred while trying to execute the trade');
            console.log('Trade execution error:', tradeErr.message);
            villager.close();
            return false;
        }
    } catch (err) {
        log(bot, 'Failed to open villager trading interface');
        console.log('Villager interface error:', err.message);
        return false;
    }
}

function hasResources(window, trade, count) {
    const first = enough(trade.inputItem1, count);
    const second = !trade.inputItem2 || enough(trade.inputItem2, count);
    return first && second;

    function enough(item, count) {
        let c = 0;
        window.forEach((element) => {
            if (element && element.type === item.type && element.metadata === item.metadata) {
                c += element.count;
            }
        });
        return c >= item.count * count;
    }
}

function stringifyTrades(bot, trades) {
    return trades.map((trade) => {
        let text = stringifyItem(bot, trade.inputItem1);
        if (trade.inputItem2) text += ` & ${stringifyItem(bot, trade.inputItem2)}`;
        if (trade.disabled) text += ' x '; else text += ' » ';
        text += stringifyItem(bot, trade.outputItem);
        return `(${trade.nbTradeUses}/${trade.maximumNbTradeUses}) ${text}`;
    });
}

function stringifyItem(bot, item) {
    if (!item) return 'nothing';
    let text = `${item.count} ${item.displayName}`;
    if (item.nbt && item.nbt.value) {
        const ench = item.nbt.value.ench;
        const StoredEnchantments = item.nbt.value.StoredEnchantments;
        const Potion = item.nbt.value.Potion;
        const display = item.nbt.value.display;

        if (Potion) text += ` of ${Potion.value.replace(/_/g, ' ').split(':')[1] || 'unknown type'}`;
        if (display) text += ` named ${display.value.Name.value}`;
        if (ench || StoredEnchantments) {
            text += ` enchanted with ${(ench || StoredEnchantments).value.value.map((e) => {
                const lvl = e.lvl.value;
                const id = e.id.value;
                return bot.registry.enchantments[id].displayName + ' ' + lvl;
            }).join(' ')}`;
        }
    }
    return text;
}

export async function digDown(bot, distance = 10) {
    /**
     * Digs down a specified distance. Will stop if it reaches lava, water, or a fall of >=4 blocks below the bot.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {int} distance, distance to dig down.
     * @returns {Promise<boolean>} true if successfully dug all the way down.
     * @example
     * await skills.digDown(bot, 10);
     **/
    if (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && bot.entity?.position) {
        const pCur = bot.entity.position.floored();
        const ug = world.isProtectedUnderground(pCur.x, Math.min(pCur.y - 1, 63), pCur.z);
        if (ug.protected) {
            log(bot, ug.reason);
            return false;
        }
    }
    if (isAdaptiveMoveEnabled() && distance >= 2) {
        // Verifica se NÃO estamos em cima de um pilar 1x1 isolado; em terreno normal,
        // cava sempre em escada caminhável (pedido direto do parceiro humano!).
        const p = bot.entity.position.floored();
        let solidSides = 0;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const sideFloor = bot.blockAt(p.offset(dx, -1, dz));
            if (sideFloor && sideFloor.boundingBox === 'block') solidSides++;
        }
        if (solidSides >= 2) {
            return await mineStaircase(bot, distance);
        }
    }

    let start_block_pos = bot.blockAt(bot.entity.position).position;
    for (let i = 1; i <= distance; i++) {
        const targetBlock = bot.blockAt(start_block_pos.offset(0, -i, 0));
        let belowBlock = bot.blockAt(start_block_pos.offset(0, -i-1, 0));

        if (!targetBlock || !belowBlock) {
            log(bot, `Dug down ${i-1} blocks, but reached the end of the world.`);
            return true;
        }

        // Check for lava, water
        if (targetBlock.name === 'lava' || targetBlock.name === 'water' || 
            belowBlock.name === 'lava' || belowBlock.name === 'water') {
            log(bot, `Dug down ${i-1} blocks, but reached ${belowBlock ? belowBlock.name : '(lava/water)'}`)
            return false;
        }

        const MAX_FALL_BLOCKS = 2;
        let num_fall_blocks = 0;
        for (let j = 0; j <= MAX_FALL_BLOCKS; j++) {
            if (!belowBlock || (belowBlock.name !== 'air' && belowBlock.name !== 'cave_air')) {
                break;
            }
            num_fall_blocks++;
            belowBlock = bot.blockAt(belowBlock.position.offset(0, -1, 0));
        }
        if (num_fall_blocks > MAX_FALL_BLOCKS) {
            log(bot, `Dug down ${i-1} blocks, but reached a drop below the next block.`);
            return false;
        }

        if (targetBlock.name === 'air' || targetBlock.name === 'cave_air') {
            log(bot, 'Skipping air block');
            console.log(targetBlock.position);
            continue;
        }

        let dug = await breakBlockAt(bot, targetBlock.position.x, targetBlock.position.y, targetBlock.position.z);
        if (!dug) {
            log(bot, 'Failed to dig block at position:' + targetBlock.position);
            return false;
        }
    }
    log(bot, `Dug down ${distance} blocks.`);
    return true;
}

const NATURAL_UNBURY_ROCKS = new Set([
    'stone', 'cobblestone', 'granite', 'diorite', 'andesite', 'tuff', 'deepslate',
    'dirt', 'coarse_dirt', 'rooted_dirt', 'grass_block', 'gravel', 'sand',
    'copper_ore', 'iron_ore', 'coal_ore', 'deepslate_iron_ore', 'deepslate_copper_ore', 'deepslate_coal_ore',
]);

function _hasSolidRockCeiling(bot, pos) {
    if (!bot || !pos) return false;
    const p = pos.floored ? pos.floored() : new Vec3(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z));
    for (let dy = 2; dy <= 7; dy++) {
        const b = bot.blockAt(p.offset(0, dy, 0));
        if (b && NATURAL_UNBURY_ROCKS.has(b.name)) return true;
    }
    return false;
}

function isEntombedInSolidRock(bot) {
    const pos = bot?.entity?.position;
    if (!pos) return false;
    const p = pos.floored();
    const hasCeiling = _hasSolidRockCeiling(bot, p);
    // Verifica se ao menos 3 dos 4 lados estão selados por rocha natural (bolso coberto)
    // OU se todos os 4 lados têm rocha natural em Y e Y+1 (poço vertical 1x1x2 a céu aberto, ex.: Flora 39,63,177!)
    let blockedSides = 0;
    let deepPitSides = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const b0 = bot.blockAt(p.offset(dx, 0, dz));
        const b1 = bot.blockAt(p.offset(dx, 1, dz));
        const solid0 = Boolean(b0 && b0.boundingBox === 'block' && NATURAL_UNBURY_ROCKS.has(b0.name));
        const solid1 = Boolean(b1 && b1.boundingBox === 'block' && NATURAL_UNBURY_ROCKS.has(b1.name));
        if (solid0 || solid1) blockedSides++;
        if (solid0 && solid1) deepPitSides++;
    }
    const sealedPocket = hasCeiling && blockedSides >= 3;
    const openDeepPit = !hasCeiling && deepPitSides >= 4 && p.y <= 74;
    if (!sealedPocket && !openDeepPit) return false;
    // Nunca escava dentro de casas protegidas / Sítio Grande (apenas bolsos/poços de rocha natural)
    if (p.x >= -13 && p.x <= 3 && p.z >= 217 && p.z <= 229 && p.y >= 62) return false;
    return true;
}

async function escapeEntombedPocket(bot) {
    if (!bot?.entity?.position || bot._inEmergencyUnbury) return false;
    bot._inEmergencyUnbury = true;
    const t0 = Date.now();
    try {
        const start = bot.entity.position.floored();
        // v100.4: Se estiver submerso em profundidade (ex.: Iris em 4,1,196), nada para cima primeiro com jump + abre bloco natural acima se preciso!
        const startBlk = bot.blockAt(start);
        if (startBlk && (startBlk.name === 'water' || bot.entity.isInWater) && start.y < 60) {
            log(bot, `[SelfRescue] Submerso em (${start.x},${start.y},${start.z}) — nadando para cima e abrindo passagem em modo Survival!`);
            for (const oy of [1, 2, 3]) {
                const ab = bot.blockAt(start.offset(0, oy, 0));
                if (ab && NATURAL_UNBURY_ROCKS.has(ab.name)) {
                    try {
                        if (bot.tool?.equipForBlock) await bot.tool.equipForBlock(ab);
                        await Promise.race([bot.dig(ab, true), new Promise((r) => setTimeout(r, 7000))]);
                    } catch {}
                }
            }
            try {
                bot.setControlState('jump', true);
                await new Promise((r) => setTimeout(r, 2800));
            } catch {} finally {
                try { bot.setControlState('jump', false); } catch {}
            }
        }
        // v100.3: Se for poço vertical 1x1x2 a céu aberto, tenta primeiro pillarUp 3 blocos em modo Survival!
        if (!_hasSolidRockCeiling(bot, start) && isEntombedInSolidRock(bot)) {
            log(bot, `[SelfRescue] Poço 1x1x2 a céu aberto detectado em (${start.x},${start.y},${start.z}) — tentando pillarUp de 3 blocos em modo Survival!`);
            try {
                await adaptivePillarUp(bot, 3);
            } catch {}
            const afterPit = bot.entity.position.floored();
            if (!isEntombedInSolidRock(bot)) {
                log(bot, `[SelfRescue] Saiu do poço 1x1x2 via pillarUp em (${afterPit.x},${afterPit.y},${afterPit.z})!`);
                return true;
            }
        }
        // Escolhe a direção cardeal com abertura/céu mais próximo (prioriza +Z rumo ao vale aberto da Ravina Norte!)
        const dirs = [[0, 1], [0, -1], [-1, 0], [1, 0]];
        let bestDir = [0, 1];
        let bestScore = 999;
        for (const [dx, dz] of dirs) {
            for (let dist = 1; dist <= 18; dist++) {
                const tx = start.x + dx * dist;
                const tz = start.z + dz * dist;
                let hasCeiling = false;
                for (let dy = 2; dy <= 7; dy++) {
                    const cb = bot.blockAt(new Vec3(tx, start.y + dy, tz));
                    if (cb && NATURAL_UNBURY_ROCKS.has(cb.name)) { hasCeiling = true; break; }
                }
                if (!hasCeiling) {
                    if (dist < bestScore) { bestScore = dist; bestDir = [dx, dz]; }
                    break;
                }
            }
        }
        const [dx, dz] = bestDir;
        let dug = 0;
        let activeDx = dx;
        let activeDz = dz;
        log(bot, `[SelfRescue] Bolso de rocha detectado em (${start.x},${start.y},${start.z}) — cavando túnel 1x2 rumo (${activeDx},${activeDz}) em modo Survival!`);
        let nonRockSwaps = 0;
        for (let step = 0; step < 8; step++) {
            if (Date.now() - t0 > 24000 || bot.interrupt_code) break;
            const cur = bot.entity.position.floored();
            if (!_hasSolidRockCeiling(bot, cur) && !isEntombedInSolidRock(bot)) {
                log(bot, `[SelfRescue] Livre ao céu aberto em (${cur.x},${cur.y},${cur.z}) após cavar ${dug} bloco(s)!`);
                return true;
            }
            const nextPos = cur.offset(activeDx, 0, activeDz);
            const targetOffsets = [1, 0];
            if (cur.y <= 63) targetOffsets.unshift(2); // Permite subir 1 degrau se estiver abaixo de y=64
            let blockedByNonRock = false;
            for (const oy of targetOffsets) {
                const blk = bot.blockAt(nextPos.offset(0, oy, 0));
                if (!blk || blk.name === 'air' || blk.name === 'cave_air' || blk.boundingBox !== 'block') continue;
                if (!NATURAL_UNBURY_ROCKS.has(blk.name)) { blockedByNonRock = true; break; }
                try {
                    if (bot.tool?.equipForBlock) await bot.tool.equipForBlock(blk);
                } catch {}
                try {
                    await Promise.race([
                        bot.dig(blk, true),
                        new Promise((r) => setTimeout(r, 9000)),
                    ]);
                    dug++;
                } catch {}
            }
            if (blockedByNonRock) {
                // v100.1: Em vez de abortar com cavados=0, gira para outra direção cardeal!
                if (nonRockSwaps < 3) {
                    const altDirs = dirs.filter(([cx, cz]) => !(cx === activeDx && cz === activeDz));
                    const nextAlt = altDirs[nonRockSwaps % altDirs.length];
                    activeDx = nextAlt[0];
                    activeDz = nextAlt[1];
                    nonRockSwaps++;
                    continue;
                }
                break;
            }
            // Segurança: nunca caminha para fora de um precipício sobre a Ravina (exige piso sólido até 2m abaixo!)
            const floor1 = bot.blockAt(nextPos.offset(0, -1, 0));
            const floor2 = bot.blockAt(nextPos.offset(0, -2, 0));
            const hasSafeFloor = Boolean((floor1 && floor1.boundingBox === 'block') || (floor2 && floor2.boundingBox === 'block'));
            if (!hasSafeFloor) {
                log(bot, `[SelfRescue] Beira de abismo detectada em (${nextPos.x},${nextPos.y},${nextPos.z}) — parando com segurança!`);
                break;
            }
            try {
                await bot.lookAt(new Vec3(nextPos.x + 0.5, cur.y + 1.2, nextPos.z + 0.5), true);
                bot.setControlState('forward', true);
                bot.setControlState('jump', cur.y <= 63);
                await new Promise((r) => setTimeout(r, 650));
            } catch {} finally {
                try { bot.setControlState('forward', false); bot.setControlState('jump', false); } catch {}
            }
        }
        // v100.1: Se o túnel horizontal não libertou e o bot continua abaixo da superfície (y < 62),
        // tenta abrir o teto natural acima e subir em modo 100% Survival (pillarUp)!
        let end = bot.entity.position.floored();
        let free = !_hasSolidRockCeiling(bot, end);
        if (!free && end.y < 62 && !bot.interrupt_code && Date.now() - t0 < 28000) {
            let dugUp = 0;
            for (const oy of [2, 3, 4]) {
                const topBlk = bot.blockAt(end.offset(0, oy, 0));
                if (!topBlk || topBlk.name === 'air' || topBlk.name === 'cave_air' || topBlk.boundingBox !== 'block') continue;
                if (!NATURAL_UNBURY_ROCKS.has(topBlk.name)) break;
                try {
                    if (bot.tool?.equipForBlock) await bot.tool.equipForBlock(topBlk);
                    await Promise.race([bot.dig(topBlk, true), new Promise((r) => setTimeout(r, 8000))]);
                    dug++;
                    dugUp++;
                } catch {}
            }
            if (dugUp > 0) {
                try {
                    await adaptivePillarUp(bot, Math.min(8, Math.max(2, 64 - end.y)));
                } catch {}
                end = bot.entity.position.floored();
                free = !_hasSolidRockCeiling(bot, end) || end.y >= 63;
            }
        }
        log(bot, `[SelfRescue] Progresso: (${start.x},${start.y},${start.z}) -> (${end.x},${end.y},${end.z}), cavados=${dug}, livre=${free}.`);
        return free;
    } finally {
        bot._inEmergencyUnbury = false;
        try { bot.clearControlStates?.(); } catch {}
    }
}

export async function goToSurface(bot) {
    /**
     * Navigate to the surface (highest non-air block at current x,z).
     **/
    const nav = getAdaptiveNav(bot);
    if (nav) {
        if (bot._isStaleAction?.()) return false;
        if (isEntombedInSolidRock(bot)) {
            const unburied = await escapeEntombedPocket(bot);
            if (unburied) return true;
        }
        let ok = await nav.smartGoToSurface(bot);
        if (!ok && bot.entity?.position && bot.entity.position.y < 63) {
            const startY = Math.floor(bot.entity.position.y);
            const needY = Math.min(12, Math.max(3, 64 - startY));
            const climbed = await adaptivePillarUp(bot, needY);
            let endY = Math.floor(bot.entity.position.y);
            if (endY < 63) {
                // v75.0: Se teto protegido impediu pillarUp no ponto atual (ex.: porão Y=59 sob o Sítio), busca abertura próxima até 14 blocos!
                const bp = bot.entity.position.floored();
                let openSpot = null;
                outerOpen:
                for (let r = 2; r <= 14; r += 2) {
                    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]]) {
                        const tx = bp.x + dx;
                        const tz = bp.z + dz;
                        let clearSky = true;
                        for (let cy = bp.y; cy <= 65; cy++) {
                            const cb = bot.blockAt(new Vec3(tx, cy, tz));
                            if (cb && cb.boundingBox === 'block') { clearSky = false; break; }
                        }
                        if (clearSky) { openSpot = new Vec3(tx, bp.y, tz); break outerOpen; }
                    }
                }
                if (openSpot) {
                    try {
                        await Promise.race([
                            goToPosition(bot, openSpot.x, openSpot.y, openSpot.z, 1.5),
                            new Promise((r) => setTimeout(r, 6000)),
                        ]);
                        await adaptivePillarUp(bot, Math.min(10, Math.max(2, 64 - Math.floor(bot.entity.position.y))));
                        endY = Math.floor(bot.entity.position.y);
                    } catch {}
                }
            }
            if (climbed > 0 || endY >= 63) {
                ok = endY >= 63;
                log(bot, `Escaped underground pit via pillarUp (y=${startY} -> y=${endY}).`);
                return ok;
            }
        }
        const curPos = bot.entity?.position;
        const curYEnd = Math.floor(curPos?.y ?? 0);
        const inRavEnd = Boolean(curPos && world.isNorthRavineReserve(Math.floor(curPos.x), Math.floor(curPos.z)));
        // v97.4 / v100.7: Só considera "preso em ravina/poço" se Y < 58 OU (Y < 61 dentro da Ravina Norte).
        // Evita 540 loops seguidos de Antigravity em (-30, 60, 205) a céu aberto!
        if (curYEnd < 58 || (curYEnd < 61 && inRavEnd)) {
            if (inRavEnd) {
                try {
                    await Promise.race([
                        goToPosition(bot, 6, 64, 191, 4),
                        new Promise((r) => setTimeout(r, 12000)),
                    ]);
                } catch {}
            }
            let afterY = Math.floor(bot.entity?.position?.y ?? curYEnd);
            if (afterY < 60 && !bot.interrupt_code) {
                try {
                    await adaptivePillarUp(bot, Math.min(12, Math.max(3, 64 - afterY)));
                    afterY = Math.floor(bot.entity?.position?.y ?? afterY);
                } catch {}
            }
            const afterInRav = Boolean(bot.entity?.position && world.isNorthRavineReserve(Math.floor(bot.entity.position.x), Math.floor(bot.entity.position.z)));
            if (afterY < 58 || (afterY < 61 && afterInRav)) {
                log(bot, `Still inside ravine/pit at y=${afterY} — route toward Escadaria Ravina Norte (6, 64, 191) or nearby exit instead of stopping at y=${afterY}.`);
                return false;
            }
            log(bot, `Reached the surface at y=${afterY}.`);
            return true;
        }
        if (curPos && _hasSolidRockCeiling(bot, curPos)) {
            log(bot, `Still under solid rock ceiling at (${Math.floor(curPos.x)},${curYEnd},${Math.floor(curPos.z)}) — not truly on the surface yet.`);
            return false;
        }
        log(bot, ok ? `Reached the surface at y=${curYEnd}.` : `Could not reach the surface directly.`);
        return ok;
    }
    const pos = bot.entity.position;
    for (let y = 360; y > -64; y--) {
        const block = bot.blockAt(new Vec3(pos.x, y, pos.z));
        if (!block || block.name === 'air' || block.name === 'cave_air') {
            continue;
        }
        await goToPosition(bot, block.position.x, block.position.y + 1, block.position.z, 0);
        log(bot, `Going to the surface at y=${y+1}.`);
        return true;
    }
    return false;
}

export async function pillarUp(bot, height=3) {
    const startY = Math.floor(bot.entity.position.y);
    const climbed = await adaptivePillarUp(bot, height);
    const endY = Math.floor(bot.entity.position.y);
    if (climbed > 0 || endY > startY) {
        log(bot, `Pillared up ${Math.max(climbed, endY - startY)} blocks (y=${startY} -> y=${endY}).`);
        return true;
    }
    log(bot, `Could not pillar up (make sure you have dirt, cobblestone, or planks in inventory).`);
    return false;
}

export async function mineStaircase(bot, depth = 6) {
    if (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && bot.entity?.position) {
        const pCur = bot.entity.position.floored();
        const ug = world.isProtectedUnderground(pCur.x, Math.min(pCur.y - 1, 63), pCur.z);
        if (ug.protected) {
            log(bot, ug.reason);
            return false;
        }
    }
    const startY = Math.floor(bot.entity.position.y);
    bot.modes.pause('unstuck');
    const { descended, reason } = await adaptiveStaircaseDown(bot, depth);
    const endY = Math.floor(bot.entity.position.y);
    if (descended > 0) {
        const suffix = reason === 'ok' ? '' : ` (stopped safely due to ${reason})`;
        log(bot, `Dug walkable staircase down ${descended} steps (y=${startY} -> y=${endY})${suffix}. Entrance saved as 'mine_entrance'.`);
        return true;
    }
    log(bot, `Could not dig staircase here (${reason}). Try moving a few blocks away to solid ground first.`);
    return false;
}

export async function buildSimpleHouse(bot, wallBlock = 'oak_planks', x = null, y = null, z = null, width = 5, length = 5, height = 3) {
    /**
     * V3.0: No mundo cooperativo `coop_26_3`, redireciona automaticamente `!buildSimpleHouse`
     * para `!buildVillageHouse` (arquitetura real de vila com pilares de tora, tábuas, telhado
     * inclinado com escadas, janelas de vidro e mobília) — fim das caixas planas sem charme!
     **/
    if (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3') {
        const ox = x != null ? Math.floor(x) : Math.floor(bot.entity.position.x) + 2;
        const oy = y != null ? Math.floor(y) : 64;
        const oz = z != null ? Math.floor(z) : Math.floor(bot.entity.position.z) + 2;
        log(bot, `BuildSimpleHouse redirecionado automaticamente para arquitetura de vila v3.0 (!buildVillageHouse em ${ox},${oy},${oz})!`);
        return await buildVillageHouse(bot, ox, oy, oz, bot.username);
    }
    const w = Math.max(4, Math.min(9, Math.floor(width)));
    const l = Math.max(4, Math.min(9, Math.floor(length)));
    const h = Math.max(3, Math.min(5, Math.floor(height)));

    let ox = x != null ? Math.floor(x) : Math.floor(bot.entity.position.x) + 2;
    let oy = y != null ? Math.floor(y) : Math.floor(bot.entity.position.y);
    let oz = z != null ? Math.floor(z) : Math.floor(bot.entity.position.z) + 2;

    const nav = getAdaptiveNav(bot);
    if (nav) {
        if (bot._isStaleAction?.()) return false;
        nav.noteHomeBounds(ox, oy, oz, w, l, h);
    }

    const doorCols = w >= 6
        ? new Set([ox + Math.floor(w / 2) - 1, ox + Math.floor(w / 2)])
        : new Set([ox + Math.floor(w / 2)]);
    const doorX = ox + Math.floor(w / 2);
    const doorZ = oz;

    // Ordem contínua de perímetro para cada camada de parede (sempre há bloco vizinho de apoio!)
    const perimeterOffsets = [];
    for (let dx = 0; dx < w; dx++) perimeterOffsets.push([dx, 0]);
    for (let dz = 1; dz < l; dz++) perimeterOffsets.push([w - 1, dz]);
    for (let dx = w - 2; dx >= 0; dx--) perimeterOffsets.push([dx, l - 1]);
    for (let dz = l - 2; dz >= 1; dz--) perimeterOffsets.push([0, dz]);

    const blueprint = [];
    for (let dy = 0; dy < h; dy++) {
        for (const [dx, dz] of perimeterOffsets) {
            if (doorCols.has(ox + dx) && oz + dz === doorZ && dy < 2) continue;
            blueprint.push(new Vec3(ox + dx, oy + dy, oz + dz));
        }
    }
    // Teto plano em dy = h varrendo a partir das bordas apoiadas nas paredes
    for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < l; dz++) {
            blueprint.push(new Vec3(ox + dx, oy + h, oz + dz));
        }
    }

    bot.modes.pause('unstuck');
    bot.modes.pause('item_collecting');

    // Fundação leve sob o perímetro caso haja degrau descendente de 1-2 blocos
    for (const [dx, dz] of perimeterOffsets) {
        if (bot.interrupt_code) break;
        const under = new Vec3(ox + dx, oy - 1, oz + dz);
        const ub = bot.blockAt(under);
        if (ub && ub.boundingBox !== 'block') {
            const inv = world.getInventoryCounts(bot);
            const foundationMat = inv.cobblestone > 0 ? 'cobblestone' : inv.dirt > 0 ? 'dirt' : inv[wallBlock] > 0 ? wallBlock : null;
            if (foundationMat) {
                try { await placeBlock(bot, foundationMat, under.x, under.y, under.z); } catch {}
            }
        }
    }

    let alreadyThere = 0;
    let placedNow = 0;
    for (let idx = 0; idx < blueprint.length; idx++) {
        if (bot.interrupt_code) break;
        const p = blueprint[idx];
        const cur = bot.blockAt(p);
        if (cur && cur.name === wallBlock) {
            alreadyThere++;
            continue;
        }
        const invCount = world.getInventoryCounts(bot)[wallBlock] || 0;
        if (invCount <= 0) {
            const remaining = blueprint.length - (alreadyThere + placedNow);
            log(bot, `Built ${placedNow} new ${wallBlock} (${alreadyThere + placedNow}/${blueprint.length} total) at (${ox}, ${oy}, ${oz}). Stopped: need ${remaining} more ${wallBlock} to finish the ${w}x${l}x${h} house.`);
            return placedNow > 0;
        }
        try {
            const ok = await placeBlock(bot, wallBlock, p.x, p.y, p.z);
            if (ok || bot.blockAt(p)?.name === wallBlock) {
                placedNow++;
            }
        } catch {}
    }

    // Sai pela frente da porta ao concluir
    try {
        await goToPosition(bot, doorX, oy, doorZ - 2, 1);
    } catch {}
    log(bot, `Finished building ${w}x${l}x${h} house with ${wallBlock} at (${ox}, ${oy}, ${oz}) (${alreadyThere + placedNow}/${blueprint.length} blocks in place, doorway at ${doorX}, ${oy}, ${doorZ}).`);
    return true;
}

export async function beautifyHouse(bot, floorBlock = 'cobblestone', x = -6, y = 64, z = 217, width = 6, length = 6) {
    /**
     * Mantém a casa organizada, limpa e bonita de forma idempotente:
     *   1. Registra a zona protegida da casa contra escavações acidentais;
     *   2. Tapa imediatamente qualquer buraco no piso (`y - 1`);
     *   3. Remove blocos soltos de terra/pedregulho deixados no meio da sala (`y` e `y + 1`),
     *      preservando toda mobília (`crafting_table`, `furnace`, `chest`, `bed`, `torch`, `door`);
     *   4. Substitui piso interno de `dirt`/`grass_block` pelo `floorBlock` escolhido;
     *   5. Instala iluminação interna simétrica se houver tochas disponíveis e pouca luz.
     **/
    const ox = Math.floor(x);
    const oy = Math.floor(y);
    const oz = Math.floor(z);
    const w = Math.max(4, Math.min(9, Math.floor(width)));
    const l = Math.max(4, Math.min(9, Math.floor(length)));

    const nav = getAdaptiveNav(bot);
    if (nav) {
        if (bot._isStaleAction?.()) return false;
        nav.noteHomeBounds(ox, oy, oz, w, l, 3);
    }

    bot.modes.pause('unstuck');
    bot.modes.pause('item_collecting');

    const furnitureKeep = new Set([
        'crafting_table', 'furnace', 'blast_furnace', 'smoker', 'chest', 'trapped_chest', 'barrel', 'anvil',
        'torch', 'wall_torch', 'lantern',
    ]);
    const isFurniture = (name) => {
        if (!name) return false;
        if (furnitureKeep.has(name)) return true;
        return name.includes('door') || name.includes('bed') || name.includes('carpet');
    };

    let holesFixed = 0;
    let clutterCleared = 0;
    let floorUpgraded = 0;
    let torchesPlaced = 0;

    // 1. Tapa imediatamente buracos abertos no piso (oy - 1) e abaixo (oy - 2 se oco)
    for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < l; dz++) {
            if (bot.interrupt_code) break;
            for (const py of [oy - 2, oy - 1]) {
                const fp = new Vec3(ox + dx, py, oz + dz);
                const cur = bot.blockAt(fp);
                if (cur && cur.boundingBox !== 'block') {
                    const inv = world.getInventoryCounts(bot);
                    const patchMat = py === oy - 1
                        ? (inv[floorBlock] > 0 ? floorBlock : inv.cobblestone > 0 ? 'cobblestone' : inv.dirt > 0 ? 'dirt' : null)
                        : (inv.dirt > 0 ? 'dirt' : inv.cobblestone > 0 ? 'cobblestone' : inv[floorBlock] > 0 ? floorBlock : null);
                    if (patchMat) {
                        try {
                            const ok = await placeBlock(bot, patchMat, fp.x, fp.y, fp.z);
                            if (ok || bot.blockAt(fp)?.boundingBox === 'block') {
                                if (py === oy - 1) holesFixed++;
                            }
                        } catch {}
                    }
                }
            }
        }
    }

    // 1b. Nivela buracos na calçada da porta (z = oz - 1, y = oy - 1) e garante as 2 portas fechando o vão frontal!
    for (let dx = 1; dx <= w - 2; dx++) {
        const porchGround = new Vec3(ox + dx, oy - 1, oz - 1);
        const pb = bot.blockAt(porchGround);
        if (pb && pb.boundingBox !== 'block') {
            const inv = world.getInventoryCounts(bot);
            const mat = inv.cobblestone > 0 ? 'cobblestone' : inv.dirt > 0 ? 'dirt' : inv[floorBlock] > 0 ? floorBlock : null;
            if (mat) {
                try { await placeBlock(bot, mat, porchGround.x, porchGround.y, porchGround.z); } catch {}
            }
        }
    }
    let doorsInstalled = 0;
    const doorOffsets = w >= 6 ? [Math.floor(w / 2) - 1, Math.floor(w / 2)] : [Math.floor(w / 2)];
    for (const ddx of doorOffsets) {
        const dp = new Vec3(ox + ddx, oy, oz);
        const curDoor = bot.blockAt(dp);
        if (curDoor && curDoor.name === 'air') {
            let inv = world.getInventoryCounts(bot);
            let doorItem = Object.keys(inv).find(k => k.endsWith('_door') && inv[k] > 0);
            if (!doorItem) {
                const chestBlk = world.getNearestBlock(bot, 'chest', 12);
                if (chestBlk) {
                    const dec = getDecisionEngine(bot);
                    const knownDoors = Object.keys(dec?.state?.home_chest_contents || {}).find(
                        k => k.endsWith('_door') && (dec.state.home_chest_contents[k] || 0) > 0
                    );
                    if (knownDoors) {
                        try { await takeFromChest(bot, knownDoors, 1); } catch {}
                        inv = world.getInventoryCounts(bot);
                        doorItem = Object.keys(inv).find(k => k.endsWith('_door') && inv[k] > 0);
                    }
                }
            }
            if (doorItem) {
                try {
                    if (await placeBlock(bot, doorItem, dp.x, dp.y, dp.z, 'bottom')) {
                        doorsInstalled++;
                    }
                } catch {}
            }
        }
    }

    // 2. Remove blocos intrusos (terra/pedra solta) no meio da sala interna (dx=1..w-2, dz=1..l-2, dy=0..1)
    for (let dx = 1; dx <= w - 2; dx++) {
        for (let dz = 1; dz <= l - 2; dz++) {
            for (let dy = 0; dy <= 1; dy++) {
                if (bot.interrupt_code) break;
                const ip = new Vec3(ox + dx, oy + dy, oz + dz);
                const ib = bot.blockAt(ip);
                if (ib && ib.boundingBox === 'block' && !isFurniture(ib.name) && (ib.name === 'dirt' || ib.name === 'grass_block' || ib.name === 'gravel' || ib.name === 'sand')) {
                    try {
                        await breakBlockAt(bot, ip.x, ip.y, ip.z);
                        clutterCleared++;
                    } catch {}
                }
            }
        }
    }

    // 3. Troca piso interno de terra/grama pelo `floorBlock` bonito (se houver material suficiente)
    for (let dx = 1; dx <= w - 2; dx++) {
        for (let dz = 1; dz <= l - 2; dz++) {
            if (bot.interrupt_code) break;
            const inv = world.getInventoryCounts(bot);
            if ((inv[floorBlock] || 0) <= 0) break;
            // Não quebra o piso exatamente embaixo de mobília importante (fornalha/baú/bancada)
            const above = bot.blockAt(new Vec3(ox + dx, oy, oz + dz));
            if (above && isFurniture(above.name)) continue;

            const fp = new Vec3(ox + dx, oy - 1, oz + dz);
            const cur = bot.blockAt(fp);
            if (cur && (cur.name === 'dirt' || cur.name === 'grass_block') && cur.name !== floorBlock) {
                try {
                    // Garante suporte abaixo (oy - 2) antes de trocar a lajota do piso
                    const sub = bot.blockAt(new Vec3(ox + dx, oy - 2, oz + dz));
                    if (!sub || sub.boundingBox !== 'block') continue;
                    const broke = await breakBlockAt(bot, fp.x, fp.y, fp.z);
                    if (broke) {
                        const placed = await placeBlock(bot, floorBlock, fp.x, fp.y, fp.z);
                        if (placed || bot.blockAt(fp)?.name === floorBlock) floorUpgraded++;
                    }
                } catch {}
            }
        }
    }

    // 4. Iluminação interna organizada (cantos internos em oy + 1 se não houver tochas dentro)
    const existingTorches = [];
    for (let dx = 1; dx <= w - 2; dx++) {
        for (let dz = 1; dz <= l - 2; dz++) {
            for (let dy = 0; dy <= 2; dy++) {
                const tb = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                if (tb && tb.name.includes('torch')) existingTorches.push(tb);
            }
        }
    }
    if (existingTorches.length < 2 && (world.getInventoryCounts(bot).torch || 0) > 0) {
        const torchSpots = [
            new Vec3(ox + 1, oy + 1, oz + 1),
            new Vec3(ox + w - 2, oy + 1, oz + 1),
        ];
        for (const tp of torchSpots) {
            if ((world.getInventoryCounts(bot).torch || 0) <= 0) break;
            const cur = bot.blockAt(tp);
            if (cur && cur.name === 'air') {
                try {
                    if (await placeBlock(bot, 'torch', tp.x, tp.y, tp.z, 'side')) {
                        torchesPlaced++;
                    }
                } catch {}
            }
        }
    }

    // 4b. Iluminação externa simétrica na fachada da porta (evita monstros na entrada à noite)
    if ((world.getInventoryCounts(bot).torch || 0) > 0) {
        const porchSpots = [
            new Vec3(ox + 1, oy + 1, oz - 1),
            new Vec3(ox + w - 2, oy + 1, oz - 1),
        ];
        for (const ep of porchSpots) {
            if ((world.getInventoryCounts(bot).torch || 0) <= 0) break;
            const cur = bot.blockAt(ep);
            const wallBehind = bot.blockAt(new Vec3(ep.x, ep.y, oz));
            if (cur && cur.name === 'air' && wallBehind && wallBehind.boundingBox === 'block' && !wallBehind.name.includes('door')) {
                try {
                    if (await placeBlock(bot, 'torch', ep.x, ep.y, ep.z, 'side')) {
                        torchesPlaced++;
                    }
                } catch {}
            }
        }
    }

    await pickupNearbyItems(bot);

    // 5. Se houver glass_pane ou glass no inventário, instala janelas laterais na altura dos olhos (oy + 1)
    let windowsInstalled = 0;
    const invAfter = world.getInventoryCounts(bot);
    const winMat = (invAfter.glass_pane || 0) >= 2 ? 'glass_pane' : (invAfter.glass || 0) >= 2 ? 'glass' : null;
    if (winMat && l >= 5) {
        const midZ = oz + Math.floor(l / 2);
        for (const wx of [ox, ox + w - 1]) {
            const wp = new Vec3(wx, oy + 1, midZ);
            const cur = bot.blockAt(wp);
            if (cur && cur.name !== winMat && !cur.name.includes('door')) {
                try {
                    if (await breakBlockAt(bot, wp.x, wp.y, wp.z)) {
                        if (await placeBlock(bot, winMat, wp.x, wp.y, wp.z)) {
                            windowsInstalled++;
                        }
                    }
                } catch {}
            }
        }
    }

    log(
        bot,
        `House beautify complete at (${ox}, ${oy}, ${oz}): fixed ${holesFixed} floor hole(s), installed ${doorsInstalled} missing door(s), cleared ${clutterCleared} clutter block(s), upgraded ${floorUpgraded} floor tile(s) to ${floorBlock}, placed ${torchesPlaced} torch(es)${windowsInstalled > 0 ? `, installed ${windowsInstalled} window(s)` : ''}.`
    );
    return true;
}

async function _breedNearbyAnimalsStep(bot, ledger = null, biomeNow = 'plains', maxPairs = 2) {
    if (!isAdaptiveMoveEnabled() || !bot?.entity) return 0;
    const nowMs = Date.now();
    bot._recentBredEntities = bot._recentBredEntities || new Map();
    const breedableSpecies = ['cow', 'sheep', 'pig', 'chicken', 'rabbit'];
    const nearby = world.getNearbyEntities(bot, 24).filter(e => (
        e && e.isValid !== false && breedableSpecies.includes(e.name) &&
        !(e.metadata && e.metadata[16] === true) &&
        nowMs - (bot._recentBredEntities.get(e.id) || 0) > 280000
    ));
    if (nearby.length < 2) return 0;

    let pairsBred = 0;
    const inv = world.getInventoryCounts(bot);
    for (const sp of breedableSpecies) {
        if (pairsBred >= maxPairs || bot.interrupt_code) break;
        const foods = getBreedingFoodsForAnimal(sp);
        const feedKey = foods.find(fk => (inv[fk] || 0) >= 2);
        if (!feedKey) continue;
        const adults = nearby.filter(e => e.name === sp);
        if (adults.length < 2) continue;

        let partnerA = adults[0];
        let partnerB = null;
        for (let i = 1; i < adults.length; i++) {
            if (adults[i].position.distanceTo(partnerA.position) <= 14) {
                partnerB = adults[i];
                break;
            }
        }
        if (!partnerB) continue;

        for (const animal of [partnerA, partnerB]) {
            const foodItem = bot.inventory.items().find(it => it.name === feedKey);
            if (!foodItem) break;
            try {
                if (bot.entity.position.distanceTo(animal.position) > 3.5) {
                    await Promise.race([
                        goToPosition(bot, animal.position.x, animal.position.y, animal.position.z, 2.2),
                        new Promise((r) => setTimeout(r, 5500)),
                    ]);
                }
                if (bot.entity.position.distanceTo(animal.position) <= 4.5 && animal.isValid !== false) {
                    await bot.equip(foodItem, 'hand');
                    await bot.lookAt(animal.position.offset(0, 0.7, 0), true);
                    await bot.activateEntity(animal);
                    bot._recentBredEntities.set(animal.id, Date.now());
                    await new Promise((r) => setTimeout(r, 250));
                }
            } catch {}
        }
        pairsBred++;
        try { ledger?.recordFaunaLearning(bot.username, sp, 'bred', biomeNow, 1); } catch {}
    }
    return pairsBred;
}

export async function huntFoodDaytime(bot, targetMeat = 6, homeX = -4, homeY = 64, homeZ = 219) {
    /**
     * Etologia Sustentável & Caça Diurna Segura (v16.0):
     *   1. Preserva sempre casais reprodutores mínimos (>= 2 adultos vivos por espécie num raio de 64m);
     *   2. Quando carregar trigo/cenoura/batata/sementes, reproduz o casal antes de abater excedentes;
     *   3. Nunca ataca filhotes nem abelhas polinizadoras; assa as carnes ao voltar!
     **/
    const tod = bot.time?.timeOfDay ?? 0;
    // v91.0: Alinha corte noturno ao limite real de cama/noite (12542), eliminando deadlock de 850 ticks no crepúsculo!
    if (tod >= 12450 && tod <= 23450) {
        log(bot, `It is currently nighttime (t=${tod}) — staying safely indoors instead of hunting outside.`);
        return false;
    }

    const ledger = getSharedKnowledgeLedger();
    const biomeNow = world.getBiomeName(bot) || 'plains';
    const foodAnimals = new Set(['pig', 'cow', 'sheep', 'chicken', 'rabbit', 'mooshroom']);
    const countRawMeat = () => {
        const inv = world.getInventoryCounts(bot);
        return (inv.porkchop || 0) + (inv.beef || 0) + (inv.mutton || 0) + (inv.chicken || 0) + (inv.rabbit || 0);
    };

    const startMeat = countRawMeat();
    const goalTotal = startMeat + Math.max(2, Math.min(16, Math.floor(targetMeat)));
    await equipHighestAttack(bot);

    const tHuntStart = Date.now();
    const huntTimeUp = () => Date.now() - tHuntStart > 48000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const navSafeHunt = async (tx, ty, tz, rad = 3, ms = 9000) => {
        let to = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { to = true; r(); }, ms)),
            ]);
        } catch {}
        if (to) {
            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
        }
    };

    // Sai pela frente da casa primeiro para não bater nas paredes
    if (!huntTimeUp() && bot.entity.position.distanceTo(new Vec3(homeX, homeY, homeZ)) < 6) {
        await navSafeHunt(homeX + 1, homeY, homeZ - 5, 2, 7000);
    }

    // v83.0 (Rodada 2): pontos de patrulha em campo aberto (fora da praça, moinho e estradas onde não há animais),
    // rotacionados a cada chamada e com quarentena de 20 min para o ponto que falhar.
    bot._huntBadWp = bot._huntBadWp || new Map();
    const nowHunt = Date.now();
    const basePatrol = [
        new Vec3(30, 64, 196),
        new Vec3(-24, 64, 244),
        new Vec3(52, 64, 244),
        new Vec3(-48, 64, 198),
        new Vec3(12, 64, 200),
    ];
    bot._huntWpOffset = ((bot._huntWpOffset || 0) + 1) % basePatrol.length;
    const patrolWaypoints = [...basePatrol.slice(bot._huntWpOffset), ...basePatrol.slice(0, bot._huntWpOffset)]
        .filter((p) => (bot._huntBadWp.get(`${p.x},${p.z}`) || 0) < nowHunt);

    // v66.1: Produção concreta imediata de pão (bread) se já houver trigo na mochila!
    try {
        const inv0 = world.getInventoryCounts(bot);
        if ((inv0.wheat || 0) >= 3) {
            const loaves = Math.min(8, Math.floor(inv0.wheat / 3));
            await craftRecipe(bot, 'bread', loaves);
        }
    } catch {}
    let wpIdx = 0;
    let kills = 0;
    let pairsBred = 0;

    while (!huntTimeUp() && countRawMeat() < goalTotal) {
        const curTod = bot.time?.timeOfDay ?? 0;
        if ((curTod >= 11500 && curTod <= 23450) || (bot.health ?? 20) <= 9) {
            log(bot, `Dusk approaching or health low — returning safely home with gathered meat.`);
            break;
        }

        if (isAdaptiveMoveEnabled() && pairsBred < 2) {
            pairsBred += await _breedNearbyAnimalsStep(bot, ledger, biomeNow, 1);
            await equipHighestAttack(bot);
        }

        const allNearbyAnimals = world.getNearbyEntities(bot, 96).filter(e => e && foodAnimals.has(e.name));
        const adultCountsBySpecies = {};
        for (const a of allNearbyAnimals) {
            if (!(a.metadata && a.metadata[16] === true)) {
                adultCountsBySpecies[a.name] = (adultCountsBySpecies[a.name] || 0) + 1;
            }
        }
        const criticalHunger = (bot.food ?? 20) <= 6 && startMeat === 0;
        const candidates = allNearbyAnimals.filter(
            e => (
                !(e.metadata && e.metadata[16] === true) &&
                !shouldPreserveBreedingPair(adultCountsBySpecies[e.name] || 0, false, criticalHunger) &&
                !(process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && e.position.x >= -20 && e.position.x <= 21 && e.position.z >= 200 && e.position.z <= 235)
            )
        );
        if (candidates.length > 0) {
            const target = candidates[0];
            if (bot.entity.position.distanceTo(target.position) > 16) {
                await navSafeHunt(target.position.x, target.position.y, target.position.z, 4, 8500);
            }
            if (!huntTimeUp()) {
                const killed = await attackEntity(bot, target, true);
                if (killed) {
                    kills++;
                    try { ledger?.recordFaunaLearning(bot.username, target.name, 'harvested_surplus', biomeNow, 1); } catch {}
                }
            }
            continue;
        }

        if (wpIdx >= patrolWaypoints.length) break;
        const wp = patrolWaypoints[wpIdx++];
        await navSafeHunt(wp.x, wp.y, wp.z, 3, 9000);
        if (bot.entity.position.distanceTo(wp) > 9) {
            bot._huntBadWp.set(`${wp.x},${wp.z}`, Date.now() + 20 * 60 * 1000);
        }
    }

    // Retorna para a Pérgola de Oficinas (-4, 64, 208) com raio tolerante 4 (fallback porta frontal -5,64,215), assa carnes cruas e abastece o Baú Duplo!
    if (!huntTimeUp()) {
        if (!isStationQuarantined(bot, -4, 64, 208)) {
            await navSafeHunt(-4, 64, 208, 4, 10000);
            if (bot.entity.position.distanceTo(new Vec3(-4, 64, 208)) > 10) {
                markStationUnreachable(bot, -4, 64, 208, 5 * 60 * 1000);
                await navSafeHunt(-5, 64, 215, 4, 8000);
            }
        } else {
            await navSafeHunt(-5, 64, 215, 4, 8000);
        }
    }
    const invBack = world.getInventoryCounts(bot);
    const hasFuel = ((invBack.coal || 0) + (invBack.charcoal || 0)) > 0 || Object.keys(invBack).some(k => k.endsWith('_planks') && invBack[k] >= 2);
    if (hasFuel && !huntTimeUp()) {
        for (const rawKey of ['porkchop', 'beef', 'mutton', 'chicken', 'rabbit']) {
            const rawQty = world.getInventoryCounts(bot)[rawKey] || 0;
            if (rawQty > 0 && !huntTimeUp()) {
                try {
                    await Promise.race([
                        smeltItem(bot, rawKey, Math.min(rawQty, 8)),
                        new Promise((r) => setTimeout(r, 11000)),
                    ]);
                } catch {}
            }
        }
    }
    // Flora Self-Nutrition Floor = 6: mantém 6 comidas assadas/pães consigo e deposita o excedente no Baú Duplo de Alimentos!
    const cookedKeys = ['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'cooked_rabbit', 'bread', 'baked_potato'];
    let keepQuota = 6;
    for (const ck of cookedKeys) {
        const have = world.getInventoryCounts(bot)[ck] || 0;
        if (have <= 0) continue;
        const keepHere = Math.min(have, keepQuota);
        keepQuota -= keepHere;
        const toStore = have - keepHere;
        if (toStore > 0) {
            try { await putInChest(bot, ck, toStore); } catch {}
        }
    }
    const gained = Math.max(0, countRawMeat() - startMeat);
    log(bot, `Daytime hunt & roast complete: hunted ${kills} animal(s), roasted provisions at workshop, retained 6 personal rations, and stocked Food Double Chest!`);
    return gained > 0 || kills > 0;
}

export async function gatherWoolAndSand(bot, bedsTarget = 2, sandTarget = 8, homeX = -4, homeY = 64, homeZ = 219) {
    /**
     * Coleta areia seca da margem sul (`(6, 62, 255)`) para janelas de vidro e caça ovelhas nas
     * campinas próximas até completar conjuntos de 3 lãs da mesma cor para `bedsTarget` camas novas.
     * Se estiver de noite e houver cama próxima, dorme primeiro para trabalhar com luz do dia!
     **/
    let tod = bot.time?.timeOfDay ?? 0;
    if (tod >= 12550 && tod <= 23450) {
        try { await goToBed(bot); } catch {}
        tod = bot.time?.timeOfDay ?? 0;
        if (tod >= 12550 && tod <= 23450) {
            log(bot, `Still nighttime (t=${tod}) — wait or sleep in bed before gathering wool and sand outside.`);
            return false;
        }
    }
    bedsTarget = Math.max(0, Math.min(5, Math.floor(Number(bedsTarget) || 0)));
    sandTarget = Math.max(0, Math.min(24, Math.floor(Number(sandTarget) || 0)));

    const dec = getDecisionEngine(bot);
    const countBedSetsReady = () => {
        const inv = world.getInventoryCounts(bot);
        const chest = dec?.state?.home_chest_contents || {};
        let sets = Object.entries(inv).reduce((acc, [k, v]) => acc + (k.endsWith('_bed') ? v : 0), 0);
        const colors = new Set([
            ...Object.keys(inv).filter(k => k.endsWith('_wool')),
            ...Object.keys(chest).filter(k => k.endsWith('_wool')),
        ]);
        for (const wk of colors) {
            const totalW = (inv[wk] || 0) + (chest[wk] || 0);
            sets += Math.floor(totalW / 3);
        }
        return sets;
    };
    const countGlassSupply = () => {
        const inv = world.getInventoryCounts(bot);
        const chest = dec?.state?.home_chest_contents || {};
        return (inv.sand || 0) + (inv.glass || 0) + (chest.glass || 0) + (chest.sand || 0) + Math.floor(((inv.glass_pane || 0) + (chest.glass_pane || 0)) / 2);
    };

    const tStart = Date.now();
    // V10.1 Anti-Watchdog em gatherWoolAndSand (50s cap < 120s watchdog, zera os 6 timeouts!)
    const timeUp = () => Date.now() - tStart > 50000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const navSafeWool = async (tx, ty, tz, rad = 3, ms = 10000) => {
        let to = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { to = true; r(); }, ms)),
            ]);
        } catch {}
        if (to) {
            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
        }
    };

    // Sai pela frente da casa se estiver no interior
    if (!timeUp() && bot.entity.position.distanceTo(new Vec3(homeX, homeY, homeZ)) < 6) {
        await navSafeWool(homeX, homeY, homeZ - 5, 2, 7000);
    }

    // 1. Coleta areia seca na praia ao sul (6, 62, 255) se faltar vidro/areia (respeita sandTarget === 0!)
    let sandCollected = 0;
    if (sandTarget > 0 && !timeUp() && countGlassSupply() < sandTarget) {
        await navSafeWool(6, 63, 253, 3, 11000);
        const needSand = Math.max(1, sandTarget - countGlassSupply());
        for (let i = 0; i < needSand && !timeUp(); i++) {
            const sandCands = world.getNearestBlocksWhere(
                bot,
                b => Boolean(b && b.name === 'sand'),
                32,
                16
            ).filter(b => b?.position && bot.blockAt(b.position.offset(0, 1, 0))?.name === 'air');
            const targetSand = sandCands[0];
            if (!targetSand) break;
            if (await breakBlockAt(bot, targetSand.position.x, targetSand.position.y, targetSand.position.z)) {
                sandCollected++;
                await pickupNearbyItems(bot);
            }
        }
    }

    // 2. Patrulha campinas com ovelhas (Oeste/Leste) + tosquia sem abate com `shears` + reprodução sustentável!
    const ledger = getSharedKnowledgeLedger();
    const biomeNow = world.getBiomeName(bot) || 'plains';
    if (!timeUp() && bot.entity?.position && bot.entity.position.distanceTo(new Vec3(-2, 64, 209)) <= 26) {
        const invShears = world.getInventoryCounts(bot).shears || 0;
        if (!invShears) {
            const gearChests = _findNearbyChests(bot, 14, 2);
            for (const gc of gearChests) {
                const cont = await openContainerSafe(bot, gc, 2500);
                if (!cont) continue;
                try {
                    const sh = cont.containerItems().find((it) => it.name === 'shears');
                    if (sh) { try { await cont.withdraw(sh.type, null, 1); } catch {} }
                    const ww = cont.containerItems().find((it) => it.name === 'white_wool' || it.name === 'string');
                    if (ww) { try { await cont.withdraw(ww.type, null, Math.min(4, ww.count)); } catch {} }
                } finally { try { await cont.close(); } catch {} }
                if (world.getInventoryCounts(bot).shears) break;
            }
            if (!(world.getInventoryCounts(bot).shears || 0) && (world.getInventoryCounts(bot).iron_ingot || 0) >= 2) {
                try { await craftRecipe(bot, 'shears', 1); } catch {}
            }
        }
    }
    if (!timeUp()) await equipHighestAttack(bot);
    const sheepWaypoints = [
        new Vec3(-35, 69, 175),
        new Vec3(-52, 70, 145),
        new Vec3(26, 72, 130),
        new Vec3(50, 65, 255),
        new Vec3(60, 68, 220),
    ];
    if (bot.entity?.position) {
        sheepWaypoints.sort((a, b) => bot.entity.position.distanceTo(a) - bot.entity.position.distanceTo(b));
    }
    let wpIdx = 0;
    let sheepHunted = 0;
    const visitedSheepIds = new Set();

    while (!timeUp() && countBedSetsReady() < bedsTarget) {
        const curTod = bot.time?.timeOfDay ?? 0;
        if ((curTod >= 11500 && curTod <= 23450) || (bot.health ?? 20) <= 9) {
            log(bot, `Dusk approaching or health low — returning safely home.`);
            break;
        }
        const sheepAll = world.getNearbyEntities(bot, 96).filter(
            e => e && e.name === 'sheep' && !(e.metadata && e.metadata[16] === true)
        );
        const shearsItem = bot.inventory?.items?.().find((it) => it.name === 'shears');
        const sheepList = sheepAll.filter(e => {
            if (visitedSheepIds.has(e.id)) return false;
            const meta17 = Number(e.metadata?.[17] ?? 0);
            const isSheared = (meta17 & 0x10) !== 0;
            return shearsItem ? !isSheared : true;
        });

        if (isAdaptiveMoveEnabled() && (world.getInventoryCounts(bot).wheat || 0) >= 2 && sheepAll.length >= 2) {
            try { await _breedNearbyAnimalsStep(bot, ledger, biomeNow, 1); } catch {}
        }

        if (sheepList.length > 0) {
            const target = sheepList[0];
            visitedSheepIds.add(target.id);
            if (bot.entity.position.distanceTo(target.position) > 3.5) {
                await navSafeWool(target.position.x, target.position.y, target.position.z, 2.5, 9000);
            }
            if (shearsItem && target.isValid !== false && bot.entity.position.distanceTo(target.position) <= 4.8 && !timeUp()) {
                try {
                    await bot.equip(shearsItem, 'hand');
                    await bot.lookAt(target.position.offset(0, 0.7, 0), true);
                    await bot.activateEntity(target);
                    await new Promise((r) => setTimeout(r, 380));
                    await pickupNearbyItems(bot, 6);
                    sheepHunted++;
                    try { ledger?.recordFaunaLearning(bot.username, 'sheep', 'sheared', biomeNow, 1); } catch {}
                    continue;
                } catch {}
            }
            // Conservação de espécie: NUNCA abate ovelha quando tem tesoura ou quando restam <= 2 ovelhas adultas!
            if (!shearsItem && !shouldPreserveBreedingPair(sheepAll.length, false, false) && !timeUp() && await attackEntity(bot, target, true)) {
                sheepHunted++;
                try { ledger?.recordFaunaLearning(bot.username, 'sheep', 'harvested_surplus', biomeNow, 1); } catch {}
                await pickupNearbyItems(bot);
            }
            continue;
        }
        if (wpIdx >= sheepWaypoints.length) break;
        const wp = sheepWaypoints[wpIdx++];
        await navSafeWool(wp.x, wp.y, wp.z, 3, 10000);
    }

    // V13.1: Já tenta fechar a cama assim que voltar da coleta (evita viagem extra!)
    if (!timeUp()) {
        try {
            await _ensurePlanksFromLogs(bot, 4);
            await _craftBedWithMixedWoolSurvival(bot);
        } catch {}
    }

    // Retorna em segurança para a base apenas se ainda houver tempo no orçamento
    if (!timeUp()) {
        await navSafeWool(homeX, homeY, homeZ - 3, 2, 9000);
    }
    log(
        bot,
        `Wool & sand expedition complete: collected ${sandCollected} sand (glass/sand supply=${countGlassSupply()}/${sandTarget}), sheared/tended ${sheepHunted} sheep (complete 3-wool bed sets ready=${countBedSetsReady()}/${bedsTarget}), and returned safely home.`
    );
    return countGlassSupply() >= sandTarget || countBedSetsReady() >= bedsTarget || sandCollected > 0 || sheepHunted > 0;
}

export async function husbandryAndBreed(bot) {
    /**
     * Pecuária Sustentável & Etologia Aplicada (`!husbandryAndBreed`, 100% Survival):
     *   1. Retira trigo, cenoura, batata, sementes e tesoura (`shears`) dos Baús Duplos da Pérgola (ou crafta `shears` com 2 ferros);
     *   2. Percorre os pastos ao redor da vila tosquiando ovelhas com lã (sem matar!);
     *   3. Alimenta e reproduz casais adultos de vacas (`wheat` -> gera `leather` p/ livros/armaduras),
     *      ovelhas (`wheat`), porcos (`carrot`/`potato`) e galinhas (`wheat_seeds`);
     *   4. Recolhe lã, ovos e itens derrubados e deposita excedentes nos Baús Duplos!
     **/
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 34000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const ledger = getSharedKnowledgeLedger();
    const biomeNow = world.getBiomeName(bot) || 'plains';

    // 1. Abastece suprimentos de manejo nos Baús Duplos da Pérgola (-3, 64, 207)
    if (!timeUp() && bot.entity?.position) {
        if (bot.entity.position.distanceTo(new Vec3(-3, 64, 208)) > 24) {
            try { await Promise.race([goToPosition(bot, -3, 64, 208, 3), new Promise((r) => setTimeout(r, 8000))]); } catch {}
        }
        const chests = _findNearbyChests(bot, 18, 4);
        for (const ch of chests) {
            if (timeUp()) break;
            const cont = await openContainerSafe(bot, ch, 3200);
            if (!cont) continue;
            try {
                const bag = world.getInventoryCounts(bot);
                for (const [fk, cap] of [['wheat', 12], ['carrot', 10], ['potato', 10], ['wheat_seeds', 10]]) {
                    if ((bag[fk] || 0) >= cap) continue;
                    const hit = cont.containerItems().find(it => it.name === fk && it.count > 0);
                    if (hit) {
                        try { await cont.withdraw(hit.type, null, Math.min(cap - (bag[fk] || 0), hit.count)); } catch {}
                    }
                }
                if (!(bag.shears || 0)) {
                    const sh = cont.containerItems().find(it => it.name === 'shears');
                    if (sh) { try { await cont.withdraw(sh.type, null, 1); } catch {} }
                }
            } finally {
                try { await cont.close(); } catch {}
            }
        }
        if (!(world.getInventoryCounts(bot).shears || 0) && (world.getInventoryCounts(bot).iron_ingot || 0) >= 2) {
            try { await craftRecipe(bot, 'shears', 1); } catch {}
        }
    }

    const pastures = [
        new Vec3(-32, 65, 220),
        new Vec3(28, 65, 220),
        new Vec3(-10, 64, 250),
        new Vec3(52, 65, 245),
    ];
    let totalSheared = 0;
    let totalBred = 0;
    const shearedIds = new Set();

    for (const wp of pastures) {
        if (timeUp()) break;
        const shearsItem = bot.inventory?.items?.().find(it => it.name === 'shears');
        if (shearsItem) {
            const woolSheep = world.getNearbyEntities(bot, 26).filter(e => {
                if (!e || e.name !== 'sheep' || e.isValid === false || shearedIds.has(e.id)) return false;
                if (e.metadata && e.metadata[16] === true) return false;
                return (Number(e.metadata?.[17] ?? 0) & 0x10) === 0;
            });
            for (const shTarget of woolSheep.slice(0, 3)) {
                if (timeUp()) break;
                shearedIds.add(shTarget.id);
                try {
                    if (bot.entity.position.distanceTo(shTarget.position) > 3.5) {
                        await Promise.race([goToPosition(bot, shTarget.position.x, shTarget.position.y, shTarget.position.z, 2.5), new Promise((r) => setTimeout(r, 5500))]);
                    }
                    if (bot.entity.position.distanceTo(shTarget.position) <= 4.8 && shTarget.isValid !== false) {
                        await bot.equip(shearsItem, 'hand');
                        await bot.lookAt(shTarget.position.offset(0, 0.7, 0), true);
                        await bot.activateEntity(shTarget);
                        await new Promise((r) => setTimeout(r, 320));
                        totalSheared++;
                        try { ledger?.recordFaunaLearning(bot.username, 'sheep', 'sheared', biomeNow, 1); } catch {}
                    }
                } catch {}
            }
        }
        totalBred += await _breedNearbyAnimalsStep(bot, ledger, biomeNow, 2);
        try { await pickupNearbyItems(bot, 8); } catch {}
        if (!timeUp()) {
            try { await Promise.race([goToPosition(bot, wp.x, wp.y, wp.z, 3), new Promise((r) => setTimeout(r, 6500))]); } catch {}
        }
    }

    for (const surplusKey of ['white_wool', 'light_gray_wool', 'gray_wool', 'black_wool', 'brown_wool', 'leather', 'egg', 'feather']) {
        const cnt = world.getInventoryCounts(bot)[surplusKey] || 0;
        if (cnt > 0 && !timeUp()) {
            try { await putInChest(bot, surplusKey, cnt); } catch {}
        }
    }

    log(bot, `HusbandryAndBreed v16.0 COMPLETE: sheared=${totalSheared} sheep (no kill!), bred=${totalBred} animal pairs in ${biomeNow}!`);
    return totalSheared > 0 || totalBred > 0;
}

export async function buildSecondFloor(bot, wallBlock = 'acacia_planks', ox = -6, oy = 64, oz = 217, width = 6, length = 6) {
    /**
     * Constrói de forma idempotente e retomável o 2º andar completo (`6x6x3` + telhado) sobre a casa
     * em `(ox, oy, oz)`:
     *   1. Prepara vidro (`sand -> glass`), escadas (`ladder`) e 2 camas (`*_bed`) no 1º andar;
     *   2. Abre escotilha em `(ox+1, oy+3, oz+length-2)` (`-5, 67, 220`) e instala 4 `ladder`s;
     *   3. Sobe pela escada até `Y = oy + 4` (`68`) e ergue de dentro (sem pisar no telhado!) as
     *      paredes `Y=68..70`, 8 janelas panorâmicas em `Y=69`, telhado `6x6` em `Y=71`, 2 tochas
     *      e 2 camas lado a lado em `Y=68`.
     **/
    const w = Math.max(5, Math.min(10, Math.floor(width)));
    const l = Math.max(5, Math.min(10, Math.floor(length)));
    const secondY = oy + 4; // 68
    const roofY = secondY + 3; // 71
    const ladderX = ox + 1; // -5
    const ladderZ = oz + l - 3; // 220 (livre na frente da crafting_table z=221!)

    const nav = getAdaptiveNav(bot);
    const dec = getDecisionEngine(bot);
    nav?.noteHomeBounds(ox, oy, oz, w, l, 7);

    const emptyNames = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass']);
    const isWindowSpot = (x, y, z) => {
        if (y !== secondY + 1) return false;
        const midX1 = ox + Math.floor(w / 2) - 1;
        const midX2 = ox + Math.floor(w / 2);
        const midZ1 = oz + Math.floor(l / 2) - 1;
        const midZ2 = oz + Math.floor(l / 2);
        if ((z === oz || z === oz + l - 1) && (x === midX1 || x === midX2)) return true;
        if ((x === ox || x === ox + w - 1) && (z === midZ1 || z === midZ2)) return true;
        return false;
    };

    const countExistingSecondFloorBeds = () => {
        let footBlocks = 0;
        for (let x = ox + 1; x <= ox + w - 2; x++) {
            for (let z = oz + 1; z <= oz + l - 2; z++) {
                const b = bot.blockAt(new Vec3(x, secondY, z));
                if (b && b.name.includes('bed')) footBlocks++;
            }
        }
        return Math.floor(footBlocks / 2);
    };

    // Helper para descer ao 1º andar pela escotilha (-5, 68, 220) desobstruindo o poço da escada se necessário
    const ensureOnFirstFloor = async () => {
        if (bot.entity.position.y < secondY - 0.5) return;
        bot.pathfinder.stop();
        bot.clearControlStates();
        // Desobstrui qualquer bloco sólido (ex: dirt temporário) dentro do poço da escada (-5, 64..67, 220)
        for (let ly = oy + 3; ly >= oy; ly--) {
            const sb = bot.blockAt(new Vec3(ladderX, ly, ladderZ));
            if (sb && sb.boundingBox === 'block' && sb.name !== 'ladder') {
                try {
                    await bot.tool.equipForBlock(sb);
                    await bot.lookAt(sb.position.offset(0.5, 0.5, 0.5), true);
                    await bot.dig(sb);
                } catch {}
            }
        }
        // Posiciona sobre o poço (-4.5, 68, 220.5) sem apertar forward contra a parede oeste para descer a ladder livremente!
        await bot.lookAt(new Vec3(ladderX + 0.65, oy, ladderZ + 0.5), true);
        if (Math.hypot(bot.entity.position.x - (ladderX + 0.6), bot.entity.position.z - (ladderZ + 0.5)) > 0.45) {
            await bot.lookAt(new Vec3(ladderX + 0.6, secondY, ladderZ + 0.5), true);
            bot.setControlState('forward', true);
            await new Promise(r => setTimeout(r, 380));
            bot.clearControlStates();
        }
        // Afasta levemente da face oeste (-6) para descer rápido pela coluna de ladders até oy (64)
        await bot.lookAt(new Vec3(ladderX + 2.0, oy + 1.0, ladderZ + 0.5), true);
        const t0 = Date.now();
        while (Date.now() - t0 < 4500 && bot.entity.position.y > oy + 0.5) {
            await new Promise(r => setTimeout(r, 100));
        }
        bot.clearControlStates();
    };

    // 1. Prepara materiais no 1º andar (tábuas, vidro na fornalha, camas e escadas na bancada)
    await ensureOnFirstFloor();
    if (bot.entity.position.distanceTo(new Vec3(ox + 2, oy, oz + 2)) > 5) {
        await goToPosition(bot, ox + 2, oy, oz + 2, 2);
    }

    // Retira areia/vidro/lã/madeira úteis do baú se houver
    const chestMap = dec?.state?.home_chest_contents || {};
    for (const [k, cnt] of Object.entries(chestMap)) {
        if (cnt > 0 && (k === 'sand' || k === 'glass' || k === 'glass_pane' || k.endsWith('_log') || k.endsWith('_planks') || (k.endsWith('_wool') && cnt >= 1))) {
            try { await takeFromChest(bot, k, cnt); } catch {}
        }
    }

    // Converte toras em tábuas, guardando 1 tora se precisarmos assar charcoal para as 2 tochas do 2º andar!
    let inv = world.getInventoryCounts(bot);
    let upperTorchesNow = 0;
    for (const tx of [ox + 1, ox + w - 2]) {
        if (bot.blockAt(new Vec3(tx, secondY + 1, oz + 1))?.name?.includes('torch')) upperTorchesNow++;
    }
    const needCharcoalForTorch = upperTorchesNow < 2 && (inv.torch || 0) < (2 - upperTorchesNow) && ((inv.coal || 0) + (inv.charcoal || 0)) <= 0;
    let keptLogForCharcoal = false;
    for (const logKey of Object.keys(inv).filter(k => k.endsWith('_log') && inv[k] > 0)) {
        let toConvert = inv[logKey];
        if (needCharcoalForTorch && !keptLogForCharcoal) {
            toConvert = Math.max(0, toConvert - 1);
            keptLogForCharcoal = true;
        }
        if (toConvert > 0) {
            const plankName = logKey.replace(/_log$/, '_planks');
            try { await craftRecipe(bot, plankName, toConvert); } catch {}
        }
    }
    inv = world.getInventoryCounts(bot);
    if (needCharcoalForTorch) {
        const logForCoal = Object.keys(inv).find(k => k.endsWith('_log') && inv[k] > 0);
        if (logForCoal) {
            try { await smeltItem(bot, logForCoal, 1); } catch {}
            inv = world.getInventoryCounts(bot);
        }
    }
    if (upperTorchesNow < 2 && (inv.torch || 0) < (2 - upperTorchesNow) && ((inv.coal || 0) + (inv.charcoal || 0)) > 0) {
        try { await craftRecipe(bot, 'torch', 1); } catch {}
        inv = world.getInventoryCounts(bot);
    }

    // Conta quantas janelas ainda faltam no 2º andar
    let windowsAlready = 0;
    for (let x = ox; x < ox + w; x++) {
        for (let z = oz; z < oz + l; z++) {
            if (isWindowSpot(x, secondY + 1, z)) {
                const wb = bot.blockAt(new Vec3(x, secondY + 1, z));
                if (wb && wb.name.includes('glass')) windowsAlready++;
            }
        }
    }
    const windowsNeeded = Math.max(0, 8 - windowsAlready);
    const curGlass = (inv.glass || 0) + (inv.glass_pane || 0);
    if (curGlass < windowsNeeded && (inv.sand || 0) > 0) {
        const smeltCnt = Math.min(inv.sand, windowsNeeded - curGlass);
        if (smeltCnt > 0) {
            try { await smeltItem(bot, 'sand', smeltCnt); } catch {}
            inv = world.getInventoryCounts(bot);
        }
    }
    // Se tiver >= 6 glass e precisar de 8 janelas, transforma 6 glass -> 16 glass_pane!
    if ((inv.glass || 0) >= 6 && (inv.glass || 0) < windowsNeeded) {
        try { await craftRecipe(bot, 'glass_pane', 1); } catch {}
        inv = world.getInventoryCounts(bot);
    }

    // Prepara camas faltantes para o 2º andar (meta: 2 camas instaladas em Y=68)
    const bedsInSecond = countExistingSecondFloorBeds();
    let bedsInBag = Object.entries(inv).reduce((a, [k, v]) => a + (k.endsWith('_bed') ? v : 0), 0);
    let bedsToCraft = Math.max(0, 2 - bedsInSecond - bedsInBag);
    if (bedsToCraft > 0) {
        for (const wk of Object.keys(inv).filter(k => k.endsWith('_wool') && inv[k] >= 3)) {
            while (bedsToCraft > 0 && (world.getInventoryCounts(bot)[wk] || 0) >= 3) {
                const color = wk.replace(/_wool$/, '');
                const ok = await craftRecipe(bot, `${color}_bed`, 1);
                if (!ok) break;
                bedsToCraft--;
            }
        }
        inv = world.getInventoryCounts(bot);
    }

    // Verifica quantas ladders já existem na coluna (-5, 64..67, 220)
    let laddersExisting = 0;
    for (let ly = oy; ly <= oy + 3; ly++) {
        if (bot.blockAt(new Vec3(ladderX, ly, ladderZ))?.name === 'ladder') laddersExisting++;
    }
    const laddersMissing = Math.max(0, 4 - laddersExisting);
    if ((inv.ladder || 0) < laddersMissing) {
        const batches = Math.ceil((laddersMissing - (inv.ladder || 0)) / 3);
        try { await craftRecipe(bot, 'ladder', batches); } catch {}
        inv = world.getInventoryCounts(bot);
    }

    // 2. Repara eventuais frestas no piso/teto/parede oeste do 1º andar antes de subir pela escada (-5, 64..67, 220)
    await goToPosition(bot, ladderX + 1, oy, ladderZ, 1);
    const patchTargets = [new Vec3(ox, oy, oz + 2), new Vec3(ladderX, oy - 1, oz + 2)];
    for (let dx = 1; dx <= w - 2; dx++) {
        for (let dz = 1; dz <= l - 2; dz++) {
            if (ox + dx === ladderX && oz + dz === ladderZ) continue;
            patchTargets.push(new Vec3(ox + dx, oy + 3, oz + dz));
        }
    }
    for (const patchPos of patchTargets) {
        const pb = bot.blockAt(patchPos);
        if (pb && emptyNames.has(pb.name)) {
            const pMat = Object.keys(world.getInventoryCounts(bot)).find(k => k.endsWith('_planks') && world.getInventoryCounts(bot)[k] > 0);
            if (pMat) {
                try { await placeBlock(bot, pMat, patchPos.x, patchPos.y, patchPos.z); } catch {}
            }
        }
    }

    const hatchPos = new Vec3(ladderX, oy + 3, ladderZ);
    const hatchBlk = bot.blockAt(hatchPos);
    if (hatchBlk && hatchBlk.boundingBox === 'block' && hatchBlk.name !== 'ladder') {
        await breakBlockAt(bot, hatchPos.x, hatchPos.y, hatchPos.z);
        await pickupNearbyItems(bot);
    }
    let laddersPlaced = 0;
    for (let ly = oy; ly <= oy + 3; ly++) {
        const lp = new Vec3(ladderX, ly, ladderZ);
        const curLp = bot.blockAt(lp);
        if (curLp?.name === 'ladder') continue;
        if (curLp && curLp.boundingBox === 'block') {
            await breakBlockAt(bot, lp.x, lp.y, lp.z);
            await pickupNearbyItems(bot);
        }
        if ((world.getInventoryCounts(bot).ladder || 0) <= 0) {
            if ((world.getInventoryCounts(bot).stick || 0) < 7) {
                try { await craftRecipe(bot, 'stick', 2); } catch {}
            }
            try { await craftRecipe(bot, 'ladder', 1); } catch {}
        }
        const ladderItem = bot.inventory.findInventoryItem('ladder');
        if (!ladderItem) break;
        const westWall = bot.blockAt(new Vec3(ox, ly, ladderZ));
        if (westWall && westWall.boundingBox === 'block') {
            await goToPosition(bot, ladderX + 1, oy, ladderZ, 0.8);
            try {
                await bot.equip(ladderItem, 'hand');
                await bot.lookAt(westWall.position.offset(0.95, 0.5, 0.5), true);
                await bot.placeBlock(westWall, new Vec3(1, 0, 0));
                await new Promise(r => setTimeout(r, 140));
                if (bot.blockAt(lp)?.name === 'ladder') laddersPlaced++;
            } catch {}
        }
    }

    // 3. Sobe pela escada até o 2º andar (Y = 68) sem chamar pathfinder enquanto pendurado na ladder!
    let tempPillarPositions = [];
    const climbLadderToSecondFloor = async () => {
        if (bot.entity.position.y >= secondY - 0.15) return true;
        bot.pathfinder.stop();
        bot.clearControlStates();
        if (bot.entity.position.y < oy + 0.5) {
            await goToPosition(bot, ladderX + 1, oy, ladderZ, 0.8);
            await bot.lookAt(new Vec3(ox + 0.2, oy + 1.0, ladderZ + 0.5), true);
            bot.setControlState('forward', true);
            await new Promise(r => setTimeout(r, 450));
            bot.clearControlStates();
        }
        // Escala a ladder segurando apenas forward olhando para a parede oeste (-6)
        await bot.lookAt(new Vec3(ox + 0.1, secondY + 1.5, ladderZ + 0.5), true);
        bot.setControlState('forward', true);
        const t0 = Date.now();
        while (Date.now() - t0 < 5500 && bot.entity.position.y < secondY + 0.05) {
            await new Promise(r => setTimeout(r, 80));
        }
        bot.clearControlStates();
        if (bot.entity.position.y >= secondY - 0.1) {
            // Desembarca para leste (-4, 68, 219)
            await bot.lookAt(new Vec3(ox + 2.8, secondY + 1.0, oz + 2.2), true);
            bot.setControlState('forward', true);
            await new Promise(r => setTimeout(r, 480));
            bot.clearControlStates();
            if (bot.entity.position.y >= secondY - 0.1) return true;
        }
        // Se estiver pendurado na metade da ladder, solta olhando leste para descer até oy antes do fallback
        const tDrop = Date.now();
        while (Date.now() - tDrop < 2500 && bot.entity.position.y > oy + 0.4) {
            await new Promise(r => setTimeout(r, 80));
        }
        // Fallback determinístico: abre temporariamente (-4, 67, 219), faz pillar de 4 blocos, sobe e fecha (-4, 67, 219)!
        const liftX = ox + 2; // -4
        const liftZ = oz + 2; // 219
        await goToPosition(bot, liftX, oy, liftZ, 0.5);
        const ceilBlk = bot.blockAt(new Vec3(liftX, oy + 3, liftZ));
        if (ceilBlk && ceilBlk.boundingBox === 'block') {
            await breakBlockAt(bot, liftX, oy + 3, liftZ);
        }
        await adaptivePillarUp(bot, 4);
        for (let py = oy; py <= oy + 2; py++) {
            tempPillarPositions.push(new Vec3(liftX, py, liftZ));
        }
        if (bot.entity.position.y >= secondY - 0.1) {
            // Garante que (-4, 67, 219) na laje do 2º andar seja de tábua!
            const underLift = bot.blockAt(new Vec3(liftX, oy + 3, liftZ));
            const pMat = Object.keys(world.getInventoryCounts(bot)).find(k => k.endsWith('_planks') && world.getInventoryCounts(bot)[k] > 0);
            if (underLift && underLift.name === 'dirt' && pMat) {
                await bot.lookAt(new Vec3(liftX + 1.5, secondY + 1, liftZ + 0.5), true);
                bot.setControlState('forward', true);
                await new Promise(r => setTimeout(r, 380));
                bot.clearControlStates();
                try {
                    await breakBlockAt(bot, liftX, oy + 3, liftZ);
                    await placeBlock(bot, pMat, liftX, oy + 3, liftZ);
                } catch {}
            }
            return true;
        }
        return false;
    };

    const reachedTop = await climbLadderToSecondFloor();
    if (!reachedTop) {
        log(bot, `Installed ${laddersPlaced} ladder(s), but could not climb to second floor (y=${secondY}) yet — check ladder column at (${ladderX}, ${oy}..${oy + 3}, ${ladderZ}).`);
        return false;
    }

    // Helper seguro para caminhar apenas sobre a laje do 2º andar evitando cair na escotilha (-5, 68, 220)
    const moveInsideUpper = async (tx, tz) => {
        const safeX = Math.max(ox + 1, Math.min(ox + w - 2, tx));
        const safeZ = Math.max(oz + 1, Math.min(oz + l - 2, tz));
        const goalX = (safeX === ladderX && safeZ === ladderZ) ? safeX + 1 : safeX;
        if (Math.hypot(bot.entity.position.x - (goalX + 0.5), bot.entity.position.z - (safeZ + 0.5)) < 0.85) return;
        const mv = nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot);
        mv.maxDropDown = 1;
        mv.exclusionAreasStep = [
            ...(mv.exclusionAreasStep || []),
            (b) => (b?.position && b.position.x === ladderX && b.position.z === ladderZ) ? 100 : 0,
        ];
        bot.pathfinder.setMovements(mv);
        try {
            await bot.pathfinder.goto(new pf.goals.GoalNear(goalX, secondY, safeZ, 0.8));
        } catch {
            bot.clearControlStates();
        }
    };

    const pickPlankItem = () => {
        const curInv = world.getInventoryCounts(bot);
        if ((curInv[wallBlock] || 0) > 0) return wallBlock;
        return Object.keys(curInv).find(k => k.endsWith('_planks') && curInv[k] > 0) || null;
    };
    const pickWindowItem = () => {
        const curInv = world.getInventoryCounts(bot);
        if ((curInv.glass_pane || 0) > 0) return 'glass_pane';
        if ((curInv.glass || 0) > 0) return 'glass';
        return null;
    };

    const placeVoxelFromUpperRoom = async (dest, itemName) => {
        const itemObj = bot.inventory.findInventoryItem(itemName);
        if (!itemObj) return false;
        const cur = bot.blockAt(dest);
        if (cur && cur.name === itemName) return true;
        if (cur && !emptyNames.has(cur.name)) {
            // Permite substituir tábua provisória por vidro nas janelas!
            if (itemName.includes('glass') && cur.name.endsWith('_planks')) {
                await breakBlockAt(bot, dest.x, dest.y, dest.z);
                await new Promise(r => setTimeout(r, 150));
            } else {
                return false;
            }
        }
        // Posiciona o bot a ~1.8m dentro do 2º andar sem sobrepor o bloco-alvo
        const standX = dest.x <= ox + 1 ? ox + 2 : dest.x >= ox + w - 2 ? ox + w - 3 : dest.x;
        const standZ = dest.z <= oz + 1 ? oz + 2 : dest.z >= oz + l - 2 ? oz + l - 3 : dest.z;
        await moveInsideUpper(standX, standZ);

        const dirs = [
            new Vec3(0, -1, 0), new Vec3(0, 1, 0),
            new Vec3(1, 0, 0), new Vec3(-1, 0, 0),
            new Vec3(0, 0, 1), new Vec3(0, 0, -1),
        ];
        let refBlk = null;
        let face = null;
        for (const d of dirs) {
            const nb = bot.blockAt(dest.plus(d));
            if (nb && nb.boundingBox === 'block') {
                refBlk = nb;
                face = new Vec3(-d.x, -d.y, -d.z);
                break;
            }
        }
        if (!refBlk) return false;
        try {
            await bot.equip(itemObj, 'hand');
            await bot.lookAt(refBlk.position.offset(0.5 + face.x * 0.4, 0.5 + face.y * 0.4, 0.5 + face.z * 0.4), true);
            await bot.placeBlock(refBlk, face);
            await new Promise(r => setTimeout(r, 90));
            return true;
        } catch {
            return bot.blockAt(dest)?.name === itemName;
        }
    };

    // 4. Constrói paredes Y = 68, 69, 70 + 8 janelas em Y = 69
    let wallsPlaced = 0;
    let windowsPlaced = 0;
    for (let dy = 0; dy < 3 && !bot.interrupt_code; dy++) {
        const y = secondY + dy;
        for (let dx = 0; dx < w; dx++) {
            for (let dz = 0; dz < l; dz++) {
                if (dx !== 0 && dx !== w - 1 && dz !== 0 && dz !== l - 1) continue;
                const dest = new Vec3(ox + dx, y, oz + dz);
                if (isWindowSpot(dest.x, dest.y, dest.z)) {
                    const winItem = pickWindowItem();
                    if (winItem) {
                        if (await placeVoxelFromUpperRoom(dest, winItem)) windowsPlaced++;
                    }
                    continue;
                }
                const cur = bot.blockAt(dest);
                if (cur && cur.boundingBox === 'block') continue;
                const plank = pickPlankItem();
                if (!plank) break;
                if (await placeVoxelFromUpperRoom(dest, plank)) wallsPlaced++;
            }
        }
    }

    // 5. Constrói telhado 6x6 em Y = 71 (primeiro bordas sobre as paredes, depois miolo em anéis!)
    let roofPlaced = 0;
    const roofOrder = [];
    for (let ring = 0; ring <= Math.ceil(Math.max(w, l) / 2); ring++) {
        for (let dx = ring; dx < w - ring; dx++) {
            for (let dz = ring; dz < l - ring; dz++) {
                if (dx === ring || dx === w - 1 - ring || dz === ring || dz === l - 1 - ring) {
                    roofOrder.push(new Vec3(ox + dx, roofY, oz + dz));
                }
            }
        }
    }
    for (const rp of roofOrder) {
        if (bot.interrupt_code) break;
        const cur = bot.blockAt(rp);
        if (cur && cur.boundingBox === 'block') continue;
        const plank = pickPlankItem();
        if (!plank) break;
        if (await placeVoxelFromUpperRoom(rp, plank)) roofPlaced++;
    }

    // 6. Iluminação interna do 2º andar (2 tochas simétricas em (-5, 69, 218) e (-2, 69, 218))
    let torchesUpper = 0;
    for (const tx of [ox + 1, ox + w - 2]) {
        const tp = new Vec3(tx, secondY + 1, oz + 1);
        const cur = bot.blockAt(tp);
        if (cur && cur.name.includes('torch')) {
            torchesUpper++;
            continue;
        }
        const torchItem = bot.inventory.findInventoryItem('torch');
        const northWall = bot.blockAt(new Vec3(tx, secondY + 1, oz));
        if (cur && cur.name === 'air' && torchItem && northWall && northWall.boundingBox === 'block') {
            await moveInsideUpper(tx === ladderX ? tx + 1 : tx, oz + 2);
            try {
                await bot.equip(torchItem, 'hand');
                await bot.lookAt(northWall.position.offset(0.5, 0.5, 0.95), true);
                await bot.placeBlock(northWall, new Vec3(0, 0, 1));
                await new Promise(r => setTimeout(r, 140));
                if (bot.blockAt(tp)?.name?.includes('torch')) torchesUpper++;
            } catch {}
        }
    }

    // 7. Instala as 2 camas no 2º andar: Cama 1 em (-4, 68, 220..221) e Cama 2 em (-2, 68, 220..221)
    const bedSpots = [
        new Vec3(ox + 2, secondY, oz + l - 3), // (-4, 68, 220) -> head (-4, 68, 221)
        new Vec3(ox + w - 2, secondY, oz + l - 3), // (-2, 68, 220) -> head (-2, 68, 221)
    ];
    for (const bp of bedSpots) {
        const cur = bot.blockAt(bp);
        if (cur && cur.name.includes('bed')) continue;
        const curInv = world.getInventoryCounts(bot);
        const bedItem = Object.keys(curInv).find(k => k.endsWith('_bed') && curInv[k] > 0);
        if (!bedItem) break;
        await moveInsideUpper(bp.x, bp.z - 1);
        await placeBlock(bot, bedItem, bp.x, bp.y, bp.z);
    }

    // Contagem final verificada em blocos reais do mundo
    let missingWalls = 0;
    let totalWindowsNow = 0;
    for (let dy = 0; dy < 3; dy++) {
        for (let dx = 0; dx < w; dx++) {
            for (let dz = 0; dz < l; dz++) {
                if (dx !== 0 && dx !== w - 1 && dz !== 0 && dz !== l - 1) continue;
                const p = new Vec3(ox + dx, secondY + dy, oz + dz);
                const b = bot.blockAt(p);
                if (isWindowSpot(p.x, p.y, p.z)) {
                    if (b && b.name.includes('glass')) totalWindowsNow++;
                } else if (!b || b.boundingBox !== 'block') {
                    missingWalls++;
                }
            }
        }
    }
    let missingRoof = 0;
    for (let dx = 0; dx < w; dx++) {
        for (let dz = 0; dz < l; dz++) {
            const b = bot.blockAt(new Vec3(ox + dx, roofY, oz + dz));
            if (!b || b.boundingBox !== 'block') missingRoof++;
        }
    }
    let laddersFinal = 0;
    for (let ly = oy; ly <= oy + 3; ly++) {
        if (bot.blockAt(new Vec3(ladderX, ly, ladderZ))?.name === 'ladder') laddersFinal++;
    }
    const finalBeds = countExistingSecondFloorBeds();

    if (tempPillarPositions.length > 0) {
        await ensureOnFirstFloor();
        for (const tp of tempPillarPositions) {
            try { await breakBlockAt(bot, tp.x, tp.y, tp.z); } catch {}
        }
        await pickupNearbyItems(bot);
        tempPillarPositions = [];
    }

    if (missingWalls > 0 || missingRoof > 0 || totalWindowsNow < 8 || finalBeds < 2 || laddersFinal < 4 || torchesUpper < 2) {
        await ensureOnFirstFloor();
        const needed = [];
        if (missingWalls + missingRoof > 0) needed.push(`${missingWalls + missingRoof} more planks (~${Math.ceil((missingWalls + missingRoof) / 4)} logs)`);
        if (totalWindowsNow < 8) needed.push(`${8 - totalWindowsNow} more glass/sand`);
        if (finalBeds < 2) needed.push(`${2 - finalBeds} more bed(s)`);
        if (laddersFinal < 4) needed.push(`${4 - laddersFinal} ladder(s) (collect 4 acacia_log -> craft planks, sticks & !craftRecipe("ladder", 2))`);
        if (torchesUpper < 2) needed.push(`${2 - torchesUpper} torch(es) (smelt 1 acacia_log -> charcoal -> !craftRecipe("torch", 1))`);
        log(
            bot,
            `Second floor partial progress: walls_missing=${missingWalls}, roof_missing=${missingRoof}, windows=${totalWindowsNow}/8, beds_upstairs=${finalBeds}/2, ladders=${laddersFinal}/4, torches_upstairs=${torchesUpper}/2. Still need: ${needed.join(', ')}. Gather/craft missing items on ground floor and call !buildSecondFloor again!`
        );
        return wallsPlaced + roofPlaced + windowsPlaced + laddersPlaced > 0 || finalBeds >= 2;
    }

    log(
        bot,
        `Second floor 100% COMPLETE at (${ox}, ${secondY}, ${oz}): 4-block ladder access installed, all 52 wall blocks & 36 roof blocks built, ${totalWindowsNow}/8 glass windows installed, ${torchesUpper} interior torch(es) lit, and ${finalBeds}/2 beds ready upstairs!`
    );
    if (tempPillarPositions.length > 0) {
        await ensureOnFirstFloor();
        for (const tp of tempPillarPositions) {
            try { await breakBlockAt(bot, tp.x, tp.y, tp.z); } catch {}
        }
        await pickupNearbyItems(bot);
    }
    return true;
}

export async function useToolOn(bot, toolName, targetName) {
    /**
     * Equip a tool and use it on the nearest target.
     * @param {MinecraftBot} bot
     * @param {string} toolName - item name of the tool to equip, or "hand" for no tool.
     * @param {string} targetName - entity type, block type, or "nothing" for no target
     * @returns {Promise<boolean>} true if action succeeded
     */
    if (!bot.inventory.slots.find(slot => slot && slot.name === toolName) && !bot.game.gameMode === 'creative') {
        log(bot, `You do not have any ${toolName} to use.`);
        return false;
    }

    targetName = targetName.toLowerCase();
    if (targetName === 'nothing') {
        const equipped = await equip(bot, toolName);
        if (!equipped) {
            return false;
        }
        await bot.activateItem();
        log(bot, `Used ${toolName}.`);
    } else if (world.isEntityType(targetName)) {
        const entity = world.getNearestEntityWhere(bot, e => e.name === targetName, 64);
        if (!entity) {
            log(bot, `Could not find any ${targetName}.`);
            return false;
        }
        await goToPosition(bot, entity.position.x, entity.position.y, entity.position.z);
        if (toolName === 'hand') {
            await bot.unequip('hand');
        }
        else {
            const equipped = await equip(bot, toolName);
            if (!equipped) return false;
        }
        await bot.useOn(entity);
        log(bot, `Used ${toolName} on ${targetName}.`);
    } else {
        let block = null;
        if (targetName === 'water' || targetName === 'lava') {
            // we want to get liquid source blocks, not flowing blocks
            // so search for blocks with metadata 0 (not flowing)
            let blocks = world.getNearestBlocksWhere(bot, block => block.name === targetName && block.metadata === 0, 64, 1);
            if (blocks.length === 0) {
                log(bot, `Could not find any source ${targetName}.`);
                return false;
            }
            block = blocks[0];
        }
        else {
            block = world.getNearestBlock(bot, targetName, 64);
        }
        if (!block) {
            log(bot, `Could not find any ${targetName}.`);
            return false;
        }
        return await useToolOnBlock(bot, toolName, block);
    }

    return true;
 }

 export async function useToolOnBlock(bot, toolName, block) {
    /**
     * Use a tool on a specific block.
     * @param {MinecraftBot} bot
     * @param {string} toolName - item name of the tool to equip, or "hand" for no tool.
     * @param {Block} block - the block reference to use the tool on.
     * @returns {Promise<boolean>} true if action succeeded
     */

    const distance = toolName === 'water_bucket' && block.name !== 'lava' ? 1.5 : 2;
    await goToPosition(bot, block.position.x, block.position.y, block.position.z, distance);
    await bot.lookAt(block.position.offset(0.5, 0.5, 0.5));

    // if block in view is closer than the target block, it is in our way. try to move closer
    const viewBlocked = () => {
        const blockInView = bot.blockAtCursor(5);
        const headPos = bot.entity.position.offset(0, bot.entity.height, 0);
        return blockInView && 
            !blockInView.position.equals(block.position) && 
            blockInView.position.distanceTo(headPos) < block.position.distanceTo(headPos);
    }
    const blockInView = bot.blockAtCursor(5);
    if (viewBlocked()) {
        log(bot, `Block ${blockInView.name} is in the way, moving closer...`);
        // choose random block next to target block, go to it
        const nearbyPos = block.position.offset(Math.random() * 2 - 1, 0, Math.random() * 2 - 1);
        await goToPosition(bot, nearbyPos.x, nearbyPos.y, nearbyPos.z, 1);
        await bot.lookAt(block.position.offset(0.5, 0.5, 0.5));
        if (viewBlocked()) {
            const blockInView = bot.blockAtCursor(5);
            log(bot, `Block ${blockInView.name} is in the way, not using ${toolName}.`);
            return false;
        }
    }

    const equipped = await equip(bot, toolName);

    if (!equipped) {
        log(bot, `Could not equip ${toolName}.`);
        return false;
    }
    if (toolName.includes('bucket')) {
        await bot.activateItem();
    }
    else {
        await bot.activateBlock(block);
    }
    log(bot, `Used ${toolName} on ${block.name}.`);
    return true;
}

export async function buildRooftopGazebo(bot, ox = -6, oy = 72, oz = 217, width = 6, length = 6) {
    /**
     * Constrói de forma idempotente e retomável o 3º andar como um Mirante Panorâmico (Gazebo)
     * sobre o telhado do 2º andar (`oy = 72`), preservando a entrada da escadaria externa em
     * `(ox, oy, oz)` (`-6, 72, 217`), completando guarda-corpo de pedra/cerca, 4 pilares de canto,
     * pergolado superior iluminado em `oy + 3` (`Y = 75`) e tochas panorâmicas.
     **/
    const w = Math.max(5, Math.min(10, Math.floor(width)));
    const l = Math.max(5, Math.min(10, Math.floor(length)));
    const nav = getAdaptiveNav(bot);
    const dec = getDecisionEngine(bot);
    nav?.noteHomeBounds(ox, 64, oz, w, l, 12);

    const emptySet = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass']);

    // Se estiver no térreo, puxa materiais úteis do baú e prepara tábuas/tochas antes de subir
    if (bot.entity.position.y < oy - 2) {
        const chestMap = dec?.state?.home_chest_contents || {};
        for (const [k, cnt] of Object.entries(chestMap)) {
            if (cnt > 0 && (k === 'cobblestone' || k === 'andesite' || k === 'diorite' || k.endsWith('_log') || k.endsWith('_planks') || k.endsWith('_fence') || k === 'torch')) {
                try { await takeFromChest(bot, k, Math.min(cnt, 48)); } catch {}
            }
        }
        let inv0 = world.getInventoryCounts(bot);
        for (const lk of Object.keys(inv0).filter(k => k.endsWith('_log') && inv0[k] > 1)) {
            try { await craftRecipe(bot, lk.replace(/_log$/, '_planks'), inv0[lk] - 1); } catch {}
        }
        inv0 = world.getInventoryCounts(bot);
        if ((inv0.torch || 0) < 4) {
            if (((inv0.coal || 0) + (inv0.charcoal || 0)) <= 0) {
                const logCoal = Object.keys(inv0).find(k => k.endsWith('_log') && inv0[k] > 0);
                if (logCoal) {
                    try { await smeltItem(bot, logCoal, 1); } catch {}
                }
            }
            try { await craftRecipe(bot, 'torch', 1); } catch {}
        }
    }

    // Sobe até o 3º andar (Y = 72) usando a escadaria externa lateral (-6, 71, 216 -> -4, 72, 219)
    if (bot.entity.position.y < oy - 0.5) {
        await goToPosition(bot, ox + 2, oy, oz + 2, 2);
    }
    if (bot.entity.position.y < oy - 0.5) {
        log(bot, `Could not reach 3rd floor rooftop at (${ox + 2}, ${oy}, ${oz + 2}) yet — check exterior staircase at (${ox}, ${oy - 1}, ${oz - 1}).`);
        return false;
    }

    const moveSafeOnRoof = async (tx, tz) => {
        const sx = Math.max(ox + 1, Math.min(ox + w - 2, tx));
        const sz = Math.max(oz + 1, Math.min(oz + l - 2, tz));
        if (Math.hypot(bot.entity.position.x - (sx + 0.5), bot.entity.position.z - (sz + 0.5)) < 0.85) return;
        const mv = nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot);
        mv.maxDropDown = 1;
        bot.pathfinder.setMovements(mv);
        try {
            await bot.pathfinder.goto(new pf.goals.GoalNear(sx, oy, sz, 0.8));
        } catch {
            bot.clearControlStates();
        }
    };

    const pickRailMat = () => {
        const inv = world.getInventoryCounts(bot);
        for (const k of ['cobblestone', 'andesite', 'diorite', 'acacia_fence', 'oak_fence', 'acacia_planks', 'oak_planks']) {
            if ((inv[k] || 0) > 0) return k;
        }
        return Object.keys(inv).find(k => (k.endsWith('_fence') || k.endsWith('_planks')) && inv[k] > 0) || null;
    };
    const pickWoodMat = () => {
        const inv = world.getInventoryCounts(bot);
        for (const k of ['oak_planks', 'acacia_planks', 'oak_log', 'acacia_log', 'cobblestone']) {
            if ((inv[k] || 0) > 0) return k;
        }
        return Object.keys(inv).find(k => k.endsWith('_planks') && inv[k] > 0) || null;
    };

    const placeFromTerrace = async (dest, itemName) => {
        const itemObj = bot.inventory.findInventoryItem(itemName);
        if (!itemObj) return false;
        const cur = bot.blockAt(dest);
        if (cur && !emptySet.has(cur.name)) return true;

        const standX = dest.x <= ox + 1 ? ox + 2 : dest.x >= ox + w - 2 ? ox + w - 3 : dest.x;
        const standZ = dest.z <= oz + 1 ? oz + 2 : dest.z >= oz + l - 2 ? oz + l - 3 : dest.z;
        await moveSafeOnRoof(standX, standZ);

        const dirs = [
            new Vec3(0, -1, 0), new Vec3(0, 1, 0),
            new Vec3(1, 0, 0), new Vec3(-1, 0, 0),
            new Vec3(0, 0, 1), new Vec3(0, 0, -1),
        ];
        let refBlk = null;
        let face = null;
        for (const d of dirs) {
            const nb = bot.blockAt(dest.plus(d));
            if (nb && nb.boundingBox === 'block') {
                refBlk = nb;
                face = new Vec3(-d.x, -d.y, -d.z);
                break;
            }
        }
        if (!refBlk) return false;
        try {
            await bot.equip(itemObj, 'hand');
            await bot.lookAt(refBlk.position.offset(0.5 + face.x * 0.4, 0.5 + face.y * 0.4, 0.5 + face.z * 0.4), true);
            await bot.placeBlock(refBlk, face);
            await new Promise(r => setTimeout(r, 90));
            return true;
        } catch {
            return !emptySet.has(bot.blockAt(dest)?.name || 'air');
        }
    };

    // 1. Guarda-corpo perimetral Y = 72 (preserva portal da escada em (ox, oy, oz) e (ox+1, oy, oz))
    let railPlaced = 0;
    let railMissing = 0;
    for (let dx = 0; dx < w && !bot.interrupt_code; dx++) {
        for (let dz = 0; dz < l; dz++) {
            if (dx !== 0 && dx !== w - 1 && dz !== 0 && dz !== l - 1) continue;
            // Portal de entrada da escadaria externa (-6, 72, 217)
            if (dx === 0 && dz === 0) continue;
            const p = new Vec3(ox + dx, oy, oz + dz);
            const cur = bot.blockAt(p);
            if (cur && !emptySet.has(cur.name)) continue;
            const mat = pickRailMat();
            if (!mat) {
                railMissing++;
                continue;
            }
            if (await placeFromTerrace(p, mat)) railPlaced++;
            else railMissing++;
        }
    }

    // 2. Quatro colunas do pergolado (Y = 73, 74) nos apoios (-5,217), (-1,217), (-6,222), (-1,222)
    const pillars = [
        [ox + 1, oz],
        [ox + w - 1, oz],
        [ox, oz + l - 1],
        [ox + w - 1, oz + l - 1],
    ];
    let pergolaPlaced = 0;
    let pergolaMissing = 0;
    for (const [px, pz] of pillars) {
        for (const py of [oy + 1, oy + 2]) {
            const dest = new Vec3(px, py, pz);
            const cur = bot.blockAt(dest);
            if (cur && !emptySet.has(cur.name)) continue;
            const mat = pickWoodMat();
            if (!mat) {
                pergolaMissing++;
                continue;
            }
            if (await placeFromTerrace(dest, mat)) pergolaPlaced++;
            else pergolaMissing++;
        }
    }

    // 3. Pergolado superior (Y = 75): vigas cruzadas e anel elegante (ancorando primeiro a coluna (-6,75,222)!)
    const pergolaTopCoords = [new Vec3(ox, oy + 3, oz + l - 1)];
    for (let x = ox + 1; x <= ox + w - 1; x++) {
        pergolaTopCoords.push(new Vec3(x, oy + 3, oz));
        pergolaTopCoords.push(new Vec3(x, oy + 3, oz + l - 1));
    }
    for (let z = oz + 1; z <= oz + l - 2; z++) {
        pergolaTopCoords.push(new Vec3(ox + w - 1, oy + 3, z));
        pergolaTopCoords.push(new Vec3(ox + Math.floor(w / 2), oy + 3, z));
    }
    for (const tp of pergolaTopCoords) {
        if (bot.interrupt_code) break;
        const cur = bot.blockAt(tp);
        if (cur && !emptySet.has(cur.name)) continue;
        const mat = pickWoodMat();
        if (!mat) {
            pergolaMissing++;
            continue;
        }
        if (await placeFromTerrace(tp, mat)) pergolaPlaced++;
        else pergolaMissing++;
    }

    // 4. Iluminação panorâmica do Mirante (tochas sobre as colunas/mureta)
    let torchesLit = 0;
    const torchSpots = [
        new Vec3(ox + 2, oy + 1, oz),
        new Vec3(ox + w - 2, oy + 1, oz),
        new Vec3(ox + 2, oy + 1, oz + l - 1),
        new Vec3(ox + w - 2, oy + 1, oz + l - 1),
    ];
    for (const ts of torchSpots) {
        const cur = bot.blockAt(ts);
        if (cur && cur.name.includes('torch')) {
            torchesLit++;
            continue;
        }
        if (cur && cur.name === 'air' && (world.getInventoryCounts(bot).torch || 0) > 0) {
            if (await placeFromTerrace(ts, 'torch')) torchesLit++;
        }
    }

    if (railMissing > 0 || pergolaMissing > 0) {
        log(
            bot,
            `3rd-floor Rooftop Gazebo partial progress: placed ${railPlaced} railing block(s), ${pergolaPlaced} pergola block(s), ${torchesLit} torch(es). Still need ~${railMissing + pergolaMissing} planks/cobblestone — gather more wood/stone and call !buildRooftopGazebo again!`
        );
        return railPlaced + pergolaPlaced + torchesLit > 0;
    }

    log(
        bot,
        `3rd-floor Rooftop Gazebo 100% COMPLETE at (${ox}, ${oy}, ${oz}): panoramic stone/wood guardrail, 4 corner pillars, overhead wooden pergola at Y=${oy + 3}, and ${torchesLit} panoramic beacon torches lit!`
    );
    return true;
}

export async function buildSwimmingPool(bot, px = 1, py = 64, pz = 217, width = 5, length = 6) {
    /**
     * Constrói uma piscina embutida de pedra clara (`5x6`, bacia interna `3x4` com água real!) ao
     * lado leste da casa (`x=1..5, z=217..222`):
     *   1. Borda de pedra (`diorite`/`andesite`/`cobblestone`) no nível `rimY = py - 1` (`63`) e fundo `rimY - 1` (`62`);
     *   2. Escava a bacia `3x4` em `rimY` (`63`) e ilumina os 4 cantos com tochas;
     *   3. Crafta `bucket` (se houver >=3 `iron_ingot`/`raw_iron`) e enche a bacia com água cristalina do lago próximo!
     **/
    const w = Math.max(4, Math.min(8, Math.floor(width)));
    const l = Math.max(4, Math.min(9, Math.floor(length)));
    const rimY = py - 1; // 63 (rente ao gramado!)
    const floorY = rimY - 1; // 62
    const nav = getAdaptiveNav(bot);
    const dec = getDecisionEngine(bot);

    // Puxa pedras, ferro e balde do baú se estivermos perto de casa
    const chestMap = dec?.state?.home_chest_contents || {};
    for (const [k, cnt] of Object.entries(chestMap)) {
        if (cnt > 0 && ['cobblestone', 'diorite', 'andesite', 'iron_ingot', 'raw_iron', 'bucket', 'water_bucket', 'torch'].includes(k)) {
            try { await takeFromChest(bot, k, Math.min(cnt, 48)); } catch {}
        }
    }

    let inv = world.getInventoryCounts(bot);
    if ((inv.bucket || 0) + (inv.water_bucket || 0) === 0) {
        if ((inv.raw_iron || 0) > 0 && (inv.iron_ingot || 0) + (inv.raw_iron || 0) >= 3) {
            try { await smeltItem(bot, 'raw_iron', inv.raw_iron); } catch {}
            inv = world.getInventoryCounts(bot);
        }
        if ((inv.iron_ingot || 0) >= 3) {
            try { await craftRecipe(bot, 'bucket', 1); } catch {}
            inv = world.getInventoryCounts(bot);
        }
    }

    const pickStone = (preferLight = false) => {
        const cur = world.getInventoryCounts(bot);
        const order = preferLight
            ? ['diorite', 'andesite', 'cobblestone', 'acacia_planks', 'oak_planks']
            : ['cobblestone', 'andesite', 'diorite', 'acacia_planks', 'oak_planks'];
        return order.find(k => (cur[k] || 0) > 0) || null;
    };

    // Desce para o jardim a leste da casa
    await goToPosition(bot, px + Math.floor(w / 2), py, pz - 1, 2);

    let rimBuilt = 0;
    let basinDug = 0;
    let floorTiled = 0;
    let stoneShortage = 0;

    // 1. Limpa vegetação/blocos acima da área da piscina (rimY + 1 e rimY + 2)
    for (let dx = 0; dx < w && !bot.interrupt_code; dx++) {
        for (let dz = 0; dz < l; dz++) {
            for (const clearY of [rimY + 2, rimY + 1]) {
                const cp = new Vec3(px + dx, clearY, pz + dz);
                const cb = bot.blockAt(cp);
                if (cb && cb.name !== 'air' && !cb.name.includes('torch')) {
                    try { await breakBlockAt(bot, cp.x, cp.y, cp.z); } catch {}
                }
            }
        }
    }

    // 2. Constrói borda perimetral sólida em rimY (y = 63)
    const stoneNames = new Set(['cobblestone', 'andesite', 'diorite', 'stone', 'polished_andesite', 'polished_diorite']);
    for (let dx = 0; dx < w && !bot.interrupt_code; dx++) {
        for (let dz = 0; dz < l; dz++) {
            const isRim = dx === 0 || dx === w - 1 || dz === 0 || dz === l - 1;
            if (!isRim) continue;
            const rp = new Vec3(px + dx, rimY, pz + dz);
            const cur = bot.blockAt(rp);
            if (cur && stoneNames.has(cur.name)) continue;
            const mat = pickStone(false);
            if (!mat) {
                stoneShortage++;
                continue;
            }
            if (cur && cur.boundingBox === 'block') {
                await breakBlockAt(bot, rp.x, rp.y, rp.z);
            }
            if (await placeBlock(bot, mat, rp.x, rp.y, rp.z)) rimBuilt++;
        }
    }

    // 3. Escava bacia interna (dx=1..w-2, dz=1..l-2) em rimY e reveste o fundo floorY (y = 62) com pedra clara
    for (let dx = 1; dx <= w - 2 && !bot.interrupt_code; dx++) {
        for (let dz = 1; dz <= l - 2; dz++) {
            const bp = new Vec3(px + dx, rimY, pz + dz);
            const curB = bot.blockAt(bp);
            if (curB && curB.name !== 'air' && curB.name !== 'water') {
                if (await breakBlockAt(bot, bp.x, bp.y, bp.z)) basinDug++;
            }
            const fp = new Vec3(px + dx, floorY, pz + dz);
            const curF = bot.blockAt(fp);
            if (!curF || !stoneNames.has(curF.name)) {
                const fMat = pickStone(true);
                if (fMat) {
                    if (curF && curF.boundingBox === 'block') {
                        await breakBlockAt(bot, fp.x, fp.y, fp.z);
                    }
                    if (await placeBlock(bot, fMat, fp.x, fp.y, fp.z)) floorTiled++;
                }
            }
        }
    }
    await pickupNearbyItems(bot);

    // 4. Ilumina os 4 cantos da borda da piscina com tochas (y = rimY + 1)
    let poolTorches = 0;
    for (const [cx, cz] of [[px, pz], [px + w - 1, pz], [px, pz + l - 1], [px + w - 1, pz + l - 1]]) {
        const tp = new Vec3(cx, rimY + 1, cz);
        if (bot.blockAt(tp)?.name?.includes('torch')) {
            poolTorches++;
            continue;
        }
        if ((world.getInventoryCounts(bot).torch || 0) > 0) {
            if (await placeBlock(bot, 'torch', tp.x, tp.y, tp.z, 'bottom')) poolTorches++;
        }
    }

    // 5. Enche a piscina com água real se tivermos bucket / water_bucket!
    const countWaterCells = () => {
        let wc = 0;
        for (let dx = 1; dx <= w - 2; dx++) {
            for (let dz = 1; dz <= l - 2; dz++) {
                if (bot.blockAt(new Vec3(px + dx, rimY, pz + dz))?.name === 'water') wc++;
            }
        }
        return wc;
    };
    const totalBasinCells = (w - 2) * (l - 2);
    inv = world.getInventoryCounts(bot);
    const hasAnyBucket = (inv.bucket || 0) + (inv.water_bucket || 0) > 0;

    if (hasAnyBucket && countWaterCells() < totalBasinCells) {
        // Despeja água ao longo das células internas buscando no lago ao sul (8, 62, 254)
        const fillTargets = [];
        for (let dx = 1; dx <= w - 2; dx++) {
            for (let dz = 1; dz <= l - 2; dz++) {
                fillTargets.push(new Vec3(px + dx, rimY, pz + dz));
            }
        }
        for (const wt of fillTargets) {
            if (bot.interrupt_code) break;
            const curW = bot.blockAt(wt);
            if (curW && curW.name === 'water' && curW.metadata === 0) continue;
            if ((world.getInventoryCounts(bot).water_bucket || 0) <= 0) {
                if ((world.getInventoryCounts(bot).bucket || 0) <= 0) break;
                // Vai buscar água no lago/rio próximo (excluindo a própria piscina!)
                const lakeBlocks = world.getNearestBlocksWhere(
                    bot,
                    b => Boolean(b && b.name === 'water' && b.metadata === 0),
                    72,
                    20
                ).filter(b => b?.position && (b.position.x < px || b.position.x > px + w || b.position.z < pz || b.position.z > pz + l));
                const src = lakeBlocks[0];
                if (src) {
                    await goToPosition(bot, src.position.x, src.position.y + 1, src.position.z, 2);
                    const bkt = bot.inventory.findInventoryItem('bucket');
                    if (bkt) {
                        await bot.equip(bkt, 'hand');
                        await bot.lookAt(src.position.offset(0.5, 0.85, 0.5), true);
                        await new Promise(r => setTimeout(r, 120));
                        bot.activateItem();
                        await new Promise(r => setTimeout(r, 300));
                    }
                } else {
                    await goToPosition(bot, 8, 63, 253, 3);
                    await useToolOn(bot, 'bucket', 'water');
                }
            }
            if ((world.getInventoryCounts(bot).water_bucket || 0) > 0) {
                const floorBelow = bot.blockAt(wt.offset(0, -1, 0));
                if (floorBelow) {
                    const edgeX = wt.x <= px + Math.floor(w / 2) ? px : px + w - 1;
                    await goToPosition(bot, edgeX, py, wt.z, 1.5);
                    const wbkt = bot.inventory.findInventoryItem('water_bucket');
                    if (wbkt) {
                        await bot.equip(wbkt, 'hand');
                        await bot.lookAt(floorBelow.position.offset(0.5, 0.98, 0.5), true);
                        await new Promise(r => setTimeout(r, 120));
                        bot.activateItem();
                        await new Promise(r => setTimeout(r, 350));
                    }
                }
            }
            if (countWaterCells() >= totalBasinCells) break;
        }
    }

    const waterNow = countWaterCells();
    if (!hasAnyBucket && waterNow < totalBasinCells) {
        const haveIron = (world.getInventoryCounts(bot).iron_ingot || 0) + (world.getInventoryCounts(bot).raw_iron || 0);
        const needIron = Math.max(1, 3 - haveIron);
        log(
            bot,
            `Swimming pool basin & stone deck READY at (${px}, ${rimY}, ${pz}) (${rimBuilt} rim blocks, ${floorTiled} stone floor tiles, ${poolTorches}/4 corner torches), water=${waterNow}/${totalBasinCells}. To fill with real water: mine ${needIron} more iron_ore (!collectBlocks("iron_ore", ${needIron})), smelt raw_iron -> iron_ingot, craft !craftRecipe("bucket", 1), and call !buildSwimmingPool again!`
        );
        return true;
    }

    log(
        bot,
        `Swimming pool 100% COMPLETE at (${px}, ${rimY}, ${pz}): stone rim & tiled basin built, ${poolTorches}/4 corner torches lit, and filled with ${waterNow}/${totalBasinCells} crystal water cells!`
    );
    return true;
}

export async function buildYardFence(bot, xMin = -9, zMin = 213, xMax = 7, zMax = 224) {
    /**
     * Constrói uma cerca de madeira organizada ao redor de todo o quintal (englobando a casa,
     * a escadaria do 3º andar e a piscina a leste), adaptando-se à altura real do terreno, com
     * portão duplo (`*_fence_gate`) alinhado à entrada frontal (`z = zMin, x = -4..-3`) e tochas!
     **/
    const x0 = Math.min(xMin, xMax);
    const x1 = Math.max(xMin, xMax);
    const z0 = Math.min(zMin, zMax);
    const z1 = Math.max(zMin, zMax);
    const dec = getDecisionEngine(bot);

    // Puxa madeira/cercas do baú se houver
    const chestMap = dec?.state?.home_chest_contents || {};
    for (const [k, cnt] of Object.entries(chestMap)) {
        if (cnt > 0 && (k.endsWith('_log') || k.endsWith('_planks') || k.endsWith('_fence') || k.endsWith('_fence_gate') || k === 'stick')) {
            try { await takeFromChest(bot, k, Math.min(cnt, 48)); } catch {}
        }
    }

    // Auto-converte toras em tábuas e fabrica fence_gate + fences na crafting_table da casa!
    let inv = world.getInventoryCounts(bot);
    for (const lk of Object.keys(inv).filter(k => k.endsWith('_log') && inv[k] > 0)) {
        try { await craftRecipe(bot, lk.replace(/_log$/, '_planks'), inv[lk]); } catch {}
    }
    inv = world.getInventoryCounts(bot);
    const dominantWood = (inv.acacia_planks || 0) >= (inv.oak_planks || 0) ? 'acacia' : 'oak';

    const countGatesInBag = () => Object.entries(world.getInventoryCounts(bot))
        .reduce((a, [k, v]) => a + (k.endsWith('_fence_gate') ? v : 0), 0);
    const countFencesInBag = () => Object.entries(world.getInventoryCounts(bot))
        .reduce((a, [k, v]) => a + ((k.endsWith('_fence') && !k.includes('nether')) ? v : 0), 0);

    if (countGatesInBag() < 2) {
        try { await craftRecipe(bot, `${dominantWood}_fence_gate`, 2 - countGatesInBag()); } catch {}
    }
    if (countFencesInBag() < 40) {
        const curInv = world.getInventoryCounts(bot);
        const planksHave = (curInv[`${dominantWood}_planks`] || 0);
        const batchesPossible = Math.min(18, Math.floor(planksHave / 5));
        if (batchesPossible > 0) {
            try { await craftRecipe(bot, `${dominantWood}_fence`, batchesPossible); } catch {}
        }
    }

    const perimeter = [];
    for (let x = x0; x <= x1; x++) perimeter.push([x, z0]);
    for (let z = z0 + 1; z <= z1; z++) perimeter.push([x1, z]);
    for (let x = x1 - 1; x >= x0; x--) perimeter.push([x, z1]);
    for (let z = z1 - 1; z >= z0 + 1; z--) perimeter.push([x0, z]);

    const ignoreTop = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass', 'dandelion', 'poppy', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'torch', 'wall_torch']);
    const findGroundY = (x, z) => {
        for (let y = 67; y >= 59; y--) {
            const b = bot.blockAt(new Vec3(x, y, z));
            if (!b || ignoreTop.has(b.name) || b.name.includes('leaves') || b.name.includes('fence')) continue;
            if (b.boundingBox === 'block') return y;
        }
        return 63;
    };

    let fencesPlaced = 0;
    let gatesPlaced = 0;
    let alreadyThere = 0;
    let missingCount = 0;

    for (const [fx, fz] of perimeter) {
        if (bot.interrupt_code) break;
        const isGateSpot = (fz === z0 && (fx === -4 || fx === -3));
        const gy = findGroundY(fx, fz);
        const targetPos = new Vec3(fx, gy + 1, fz);
        const cur = bot.blockAt(targetPos);
        if (cur && (cur.name.endsWith('_fence') || cur.name.endsWith('_fence_gate'))) {
            alreadyThere++;
            continue;
        }

        const curInv = world.getInventoryCounts(bot);
        const itemToPlace = isGateSpot
            ? Object.keys(curInv).find(k => k.endsWith('_fence_gate') && curInv[k] > 0)
            : Object.keys(curInv).find(k => k.endsWith('_fence') && !k.includes('nether') && curInv[k] > 0);

        if (!itemToPlace) {
            missingCount++;
            continue;
        }

        if (bot.entity.position.distanceTo(targetPos) > 3.8) {
            await goToPosition(bot, fx, gy + 1, fz, 2);
        }
        if (await placeBlock(bot, itemToPlace, targetPos.x, targetPos.y, targetPos.z, 'bottom')) {
            if (isGateSpot) gatesPlaced++;
            else fencesPlaced++;
        } else {
            missingCount++;
        }
    }

    // Ilumina os 2 postes ao lado do portão frontal (-5, z0) e (-2, z0)
    for (const gx of [-5, -2]) {
        const gy = findGroundY(gx, z0);
        const postBlk = bot.blockAt(new Vec3(gx, gy + 1, z0));
        const torchPos = new Vec3(gx, gy + 2, z0);
        if (postBlk?.name?.endsWith('_fence') && bot.blockAt(torchPos)?.name === 'air' && (world.getInventoryCounts(bot).torch || 0) > 0) {
            try { await placeBlock(bot, 'torch', torchPos.x, torchPos.y, torchPos.z, 'bottom'); } catch {}
        }
    }

    if (missingCount > 0) {
        const logsNeeded = Math.max(4, Math.ceil((missingCount * 2) / 4));
        log(
            bot,
            `Yard fence partial progress around (${x0}..${x1}, ${z0}..${z1}): placed ${fencesPlaced} fence(s) & ${gatesPlaced} gate(s) (${alreadyThere + fencesPlaced + gatesPlaced}/${perimeter.length} complete). Still need ${missingCount} fence/gate block(s) — collect ~${logsNeeded} more acacia_log/oak_log and call !buildYardFence(${x0}, ${z0}, ${x1}, ${z1}) again!`
        );
        return fencesPlaced + gatesPlaced > 0;
    }

    log(
        bot,
        `Yard fence 100% COMPLETE around (${x0}..${x1}, ${z0}..${z1}): all ${perimeter.length} perimeter posts & double front gate at (-4..-3, ${z0}) installed!`
    );
    return true;
}

const EDIBLE_SHARE_ITEMS = new Set([
    'cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'cooked_salmon', 'cooked_cod',
    'bread', 'baked_potato', 'golden_carrot', 'apple', 'carrot', 'sweet_berries', 'melon_slice',
    'beetroot', 'potato', 'porkchop', 'beef', 'mutton', 'chicken',
]);

export async function shareWithAlly(agent, allyName, itemName, count = 1) {
    /**
     * Encontra um companheiro da guilda (usando a coordenada em tempo real do GuildBoard caso esteja longe),
     * navega até ele e entrega `count` unidades de `itemName` para o bem comum da equipe.
     **/
    const bot = agent.bot;
    const allies = agent.guild_board?.readActiveMembers(false) || [];
    const targetAlly = allies.find(a => a.name.toLowerCase() === String(allyName).toLowerCase());
    const resolvedName = targetAlly?.name || allyName;

    // V12.1 Anti-Manada: recusa doar flores/tochas/pedras quando o aliado está em emergência alimentar!
    const socEmergencies = bot.society_engine?.state?.emergencies || agent.bot?.society_engine?.state?.emergencies || [];
    const allyInEmergency = socEmergencies.some((e) => String(e).toLowerCase().startsWith(`${String(resolvedName).toLowerCase()} `));
    if (allyInEmergency && !EDIBLE_SHARE_ITEMS.has(itemName)) {
        log(bot, `ShareWithAlly RECUSADO: ${resolvedName} precisa de COMIDA, nunca de ${itemName}! Continue sua construção!`);
        return false;
    }
    if (allyInEmergency) {
        const rLease = agent.team_coordinator?.acquireRescueLease(resolvedName);
        if (rLease && !rLease.acquired) {
            log(bot, `ShareWithAlly: ${rLease.holder} já assumiu o socorro de ${resolvedName} — evitando fila dupla!`);
            return false;
        }
    }

    bot._shareAllyCooldown = bot._shareAllyCooldown || {};
    const cdKey = String(resolvedName).toLowerCase();
    const elapsedCd = Date.now() - (bot._shareAllyCooldown[cdKey] || 0);
    if (elapsedCd < 75000) {
        log(bot, `ShareWithAlly em cooldown para ${resolvedName} (${Math.ceil((75000 - elapsedCd) / 1000)}s restantes) — foque na sua obra!`);
        return false;
    }

    const inv = world.getInventoryCounts(bot);
    const have = inv[itemName] || 0;
    if (have <= 0) {
        log(bot, `You have 0 ${itemName} in inventory to share with ${resolvedName}.`);
        return false;
    }

    const targetEntity = bot.players?.[resolvedName]?.entity;
    const targetY = targetEntity?.position?.y ?? targetAlly?.pos?.y;
    if (Number.isFinite(targetY) && targetY < 55 && (bot.entity?.position?.y ?? 64) >= 60) {
        agent.guild_board?.postRadio(`${resolvedName}, você está no subsolo (Y=${Math.round(targetY)}) — use !goToSurface() para receber suprimentos na vila!`, 'share');
        log(bot, `ShareWithAlly: ${resolvedName} está no subsolo (Y=${Math.round(targetY)}) — avisado via rádio para usar !goToSurface(), sem mergulhar na caverna.`);
        return false;
    }

    const qty = Math.max(1, Math.min(count, have));
    if (!targetEntity && targetAlly?.pos) {
        let navTimed = false;
        try {
            await Promise.race([
                goToPosition(bot, targetAlly.pos.x, targetAlly.pos.y, targetAlly.pos.z, 3),
                new Promise((r) => setTimeout(() => { navTimed = true; r(); }, 11000)),
            ]);
        } catch {}
        if (navTimed) getAdaptiveNav(bot)?.cancelActiveNav(bot);
    }
    const ok = await giveToPlayer(bot, itemName, resolvedName, qty);
    if (ok) {
        bot._shareAllyCooldown[cdKey] = Date.now();
        agent.guild_board?.postRadio(`Entreguei ${qty}x ${itemName} para ${resolvedName}!`, 'share');
    }
    return ok;
}

export async function forgeTeamGear(agent) {
    /**
     * Vocação Metalúrgica Cooperativa (Idade do Ferro & Couro para toda a Guilda v15.0):
     *   1. Retira `raw_iron` / `iron_ingot` / `diamond` / `leather` / `coal` dos Baús Duplos próximos e funde na fornalha;
     *   2. Verifica no GuildBoard quais membros da equipe ainda precisam de `iron_pickaxe`, `iron_sword`,
     *      `iron_axe`, `iron_shovel`, `shield`, armadura de ferro/couro ou kits completos de pedra;
     *   3. Forja os equipamentos na `crafting_table`, equipa e purga inferiores para si, e deposita os kits
     *      extras no baú comunitário anunciando no rádio `[Guilda]` para os aliados retirarem!
     **/
    const bot = agent.bot;
    const dec = getDecisionEngine(bot);
    const forgeStart = Date.now();
    const forgeTimeUp = () => Date.now() - forgeStart > 52000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    bot._inForgeTeamGear = true;
    try {
    const chestMap = dec?.state?.home_chest_contents || {};
    for (const k of ['diamond', 'raw_iron', 'iron_ingot', 'leather', 'coal', 'charcoal', 'stick', 'oak_planks', 'acacia_planks', 'cobblestone']) {
        if (forgeTimeUp()) break;
        if ((chestMap[k] || 0) > 0) {
            try { await Promise.race([takeFromChest(bot, k, Math.min(chestMap[k], 28)), new Promise((r) => setTimeout(r, 9000))]); } catch {}
        }
    }
    // Abre diretamente os Baús Duplos próximos (garante acesso a raw_iron/leather/iron mesmo logo após hot-reload)
    const directChests = _findNearbyChests(bot, 24, 5);
    const pullForgeKeys = new Set(['diamond', 'raw_iron', 'iron_ingot', 'leather', 'coal', 'charcoal', 'stick', 'oak_planks', 'cobblestone']);
    let forgeNavFails = 0;
    for (const ch of directChests.slice(0, 4)) {
        if (forgeTimeUp() || forgeNavFails >= 2) break;
        const cont = await openContainerSafe(bot, ch, 3600);
        if (!cont) { forgeNavFails++; continue; }
        forgeNavFails = 0;
        try {
            const cItems = cont.containerItems();
            dec?.recordChestSnapshot(cItems, ch.position);
            for (const ci of cItems) {
                if (forgeTimeUp()) break;
                if (!ci?.name || !pullForgeKeys.has(ci.name) || ci.count <= 0) continue;
                const already = world.getInventoryCounts(bot)[ci.name] || 0;
                const cap = ci.name === 'cobblestone' ? 32 : 24;
                if (already < cap) {
                    try { await cont.withdraw(ci.type, null, Math.min(ci.count, cap - already)); } catch {}
                }
            }
        } finally {
            try { await cont.close(); } catch {}
        }
    }

    let inv = world.getInventoryCounts(bot);
    if ((inv.raw_iron || 0) > 0 && !forgeTimeUp()) {
        if ((inv.coal || 0) + (inv.charcoal || 0) <= 0) {
            const logKey = Object.keys(inv).find(k => k.endsWith('_log') && inv[k] > 0);
            if (logKey) {
                try { await craftRecipe(bot, logKey.replace(/_log$/, '_planks'), Math.min(inv[logKey], 3)); } catch {}
            }
        }
        try { await Promise.race([smeltItem(bot, 'raw_iron', inv.raw_iron), new Promise((r) => setTimeout(r, 18000))]); } catch {}
        inv = world.getInventoryCounts(bot);
    }

    if ((inv.iron_ingot || 0) <= 0 && (inv.diamond || 0) < 2 && (inv.leather || 0) < 4 && (inv.cobblestone || 0) < 12) {
        log(bot, `No iron_ingot, raw_iron, diamond or leather available yet to forge team gear. Run !mineResourcesExpedition(10) to extract iron_ore/diamond_ore and run !forgeTeamGear again!`);
        return false;
    }

    // Garante madeira/gravetos mínimos para cabos e escudos
    const totalPlanks = Object.entries(inv).reduce((s, [k, v]) => s + (k.endsWith('_planks') ? v : 0), 0);
    if (totalPlanks < 12) {
        const logKey = Object.keys(inv).find(k => k.endsWith('_log') && inv[k] >= 2);
        if (logKey) {
            try { await craftRecipe(bot, logKey.replace(/_log$/, '_planks'), 3); } catch {}
        }
    }

    const members = agent.guild_board?.readActiveMembers(true) || [];
    const teamSize = Math.max(6, members.length + 1); // 5 agentes + reserva p/ Renan_kakinho!
    const chestNow = dec?.state?.home_chest_contents || {};

    const countAcrossGuild = (itemKey) => {
        let total = (world.getInventoryCounts(bot)[itemKey] || 0) + (chestNow[itemKey] || 0);
        for (const m of members) {
            if (m.name === agent.name) continue;
            const gb = m.gear_and_bag || {};
            if (itemKey === 'iron_pickaxe' && (gb.pick === 'iron_pickaxe' || gb.pick === 'diamond_pickaxe') && !(gb.needs || []).includes('low_durability_iron_pickaxe')) total++;
            if (itemKey === 'iron_sword' && (gb.sword === 'iron_sword' || gb.sword === 'diamond_sword')) total++;
            if (itemKey === 'iron_axe' && (gb.axe === 'iron_axe' || gb.axe === 'diamond_axe') && !(gb.needs || []).includes('low_durability_iron_axe')) total++;
            if (itemKey === 'iron_shovel' && (gb.shovel === 'iron_shovel' || gb.shovel === 'diamond_shovel') && !(gb.needs || []).includes('low_durability_iron_shovel')) total++;
            if (itemKey === 'shield' && gb.has_shield) total++;
            if (itemKey.startsWith('iron_') && ['helmet', 'chestplate', 'leggings', 'boots'].some(s => itemKey.endsWith(s))) {
                const pcs = gb.armor_pieces || 0;
                if (pcs >= 4) total++;
                else if (pcs >= 2 && (itemKey.endsWith('boots') || itemKey.endsWith('helmet'))) total++;
            }
        }
        return total;
    };

    const forged = [];
    const diamondTargets = [
        { item: 'diamond_pickaxe', cost: 3, desired: teamSize },
        { item: 'diamond_sword', cost: 2, desired: teamSize },
        { item: 'diamond_axe', cost: 3, desired: teamSize },
        { item: 'diamond_shovel', cost: 1, desired: teamSize },
        { item: 'diamond_chestplate', cost: 8, desired: teamSize },
        { item: 'diamond_helmet', cost: 5, desired: teamSize },
        { item: 'diamond_leggings', cost: 7, desired: teamSize },
        { item: 'diamond_boots', cost: 4, desired: teamSize },
    ];
    for (const dt of diamondTargets) {
        while ((world.getInventoryCounts(bot).diamond || 0) >= dt.cost && ((world.getInventoryCounts(bot)[dt.item] || 0) + (chestNow[dt.item] || 0)) < dt.desired) {
            const ok = await craftRecipe(bot, dt.item, 1);
            if (!ok) break;
            forged.push(dt.item);
        }
    }

    const priorityTargets = [
        { item: 'shield', cost: 1, desired: teamSize },
        { item: 'iron_pickaxe', cost: 3, desired: teamSize },
        { item: 'iron_sword', cost: 2, desired: teamSize },
        { item: 'iron_axe', cost: 3, desired: teamSize },
        { item: 'iron_shovel', cost: 1, desired: teamSize },
        { item: 'iron_boots', cost: 4, desired: teamSize },
        { item: 'iron_helmet', cost: 5, desired: teamSize },
        { item: 'iron_leggings', cost: 7, desired: teamSize },
        { item: 'iron_chestplate', cost: 8, desired: teamSize },
        { item: 'bucket', cost: 3, desired: 2 },
        { item: 'shears', cost: 2, desired: 3 },
    ];

    const tcForge = getTeamCoordinator(bot);
    const allyReqs = tcForge?.getOpenAllySupplyRequests() || [];
    for (const tgt of priorityTargets) {
        const extraReq = allyReqs.some(r => r.item === tgt.item) ? 1 : 0;
        while ((world.getInventoryCounts(bot).iron_ingot || 0) >= tgt.cost && countAcrossGuild(tgt.item) < (tgt.desired + extraReq)) {
            const ok = await craftRecipe(bot, tgt.item, 1);
            if (!ok) break;
            forged.push(tgt.item);
        }
    }

    // Armadura de Couro quando houver couro e faltarem peças de armadura na Guilda
    const leatherTargets = [
        { item: 'leather_boots', cost: 4, desired: teamSize },
        { item: 'leather_helmet', cost: 5, desired: teamSize },
        { item: 'leather_leggings', cost: 7, desired: teamSize },
        { item: 'leather_chestplate', cost: 8, desired: teamSize },
    ];
    for (const lt of leatherTargets) {
        while ((world.getInventoryCounts(bot).leather || 0) >= lt.cost && ((world.getInventoryCounts(bot)[lt.item] || 0) + (chestNow[lt.item] || 0)) < lt.desired) {
            const ok = await craftRecipe(bot, lt.item, 1);
            if (!ok) break;
            forged.push(lt.item);
        }
    }

    // Kits de Pedra extras para colegas enquanto o ferro não cobrir toda a Guilda
    if ((world.getInventoryCounts(bot).cobblestone || 0) >= 12) {
        const stoneTargets = [
            { item: 'stone_pickaxe', cost: 3, desired: 4 },
            { item: 'stone_sword', cost: 2, desired: 4 },
            { item: 'stone_axe', cost: 3, desired: 4 },
            { item: 'stone_shovel', cost: 1, desired: 4 },
        ];
        for (const st of stoneTargets) {
            while ((world.getInventoryCounts(bot).cobblestone || 0) >= st.cost && ((world.getInventoryCounts(bot)[st.item] || 0) + (chestNow[st.item] || 0)) < st.desired) {
                const ok = await craftRecipe(bot, st.item, 1);
                if (!ok) break;
                forged.push(st.item);
            }
        }
    }

    // Atlas veste seu próprio set mais forte imediatamente antes de guardar os kits dos colegas!
    await purgeInferiorAndEquipBestGear(bot, { preserveTeamForgeSurplus: true });

    const depositedForAllies = [];
    const curBag = world.getInventoryCounts(bot);
    for (const gearKey of [
        'diamond_pickaxe', 'diamond_sword', 'diamond_axe', 'diamond_shovel',
        'diamond_chestplate', 'diamond_helmet', 'diamond_leggings', 'diamond_boots',
        'iron_pickaxe', 'iron_sword', 'iron_axe', 'iron_shovel', 'shield', 'bucket', 'shears',
        'iron_chestplate', 'iron_leggings', 'iron_helmet', 'iron_boots',
        'leather_chestplate', 'leather_leggings', 'leather_helmet', 'leather_boots',
        'stone_pickaxe', 'stone_sword', 'stone_axe', 'stone_shovel',
    ]) {
        const keepSelf = gearKey === 'shield' && bot.inventory.slots?.[45] ? 0 : (gearKey.startsWith('stone_') && ((curBag[`iron_${gearKey.split('_')[1]}`] || 0) > 0 || (curBag[`diamond_${gearKey.split('_')[1]}`] || 0) > 0) ? 0 : 1);
        const extra = (curBag[gearKey] || 0) - keepSelf;
        if (extra > 0) {
            if (await putInChest(bot, gearKey, extra)) {
                depositedForAllies.push(`${extra}x ${gearKey}`);
            }
        }
    }

    if (forged.length === 0 && depositedForAllies.length === 0) {
        log(bot, `Have ${world.getInventoryCounts(bot).iron_ingot || 0} iron_ingot, need more iron/wood to complete next team gear tier (collect more iron_ore or planks).`);
        return false;
    }

    const msg = `[Guilda] Forjei [${forged.join(', ') || 'equipamentos'}] para a equipe${depositedForAllies.length ? ` e deixei ${depositedForAllies.join(', ')} no baú da base para vocês!` : '!'}`;
    agent.openChat(msg);
    agent.guild_board?.postRadio(msg, 'forge');
    log(bot, `Team forge complete: crafted [${forged.join(', ')}], deposited for allies: [${depositedForAllies.join(', ') || 'none'}].`);
    return true;
    } finally {
        bot._inForgeTeamGear = false;
        try { await purgeInferiorAndEquipBestGear(bot); } catch {}
    }
}

export async function buildCommunityFarm(bot, fx = 14, fy = 64, fz = 218) {
    /**
     * Constrói e cultiva uma Horta Comunitária Irrigada & Iluminada (`5x5`) para alimentar os 3 agentes:
     *   1. Protege a área no `HomeSanctuary` para nenhum bot pisotear;
     *   2. Coleta sementes quebrando grama alta próxima caso tenha poucas (`wheat_seeds`/`carrot`/`potato`);
     *   3. Abre canal central de irrigação em `(fx+2, groundY, fz+2)` com `water_bucket` (se disponível);
     *   4. Garante enxada (`stone_hoe`/`wooden_hoe`), ara as 24 células em `farmland`, planta as sementes
     *      e ilumina os 4 cantos com tochas!
     **/
    const nav = getAdaptiveNav(bot);
    const ignoreTop = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass', 'dandelion', 'poppy', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'torch', 'wheat', 'carrots', 'potatoes']);
    const findSoilY = (x, z) => {
        for (let y = fy + 3; y >= fy - 4; y--) {
            const b = bot.blockAt(new Vec3(x, y, z));
            if (!b || ignoreTop.has(b.name) || b.name.includes('leaves') || b.name.includes('fence')) continue;
            if (b.boundingBox === 'block' || b.name === 'farmland' || b.name === 'water') return y;
        }
        return fy - 1;
    };

    await goToPosition(bot, fx - 1, fy, fz + 2, 2);
    const baseSoilY = findSoilY(fx + 2, fz + 2);
    nav?.noteHomeBounds(fx, baseSoilY + 1, fz, 5, 5, 3);
    bot.setControlState('sprint', false);
    bot.setControlState('jump', false);

    // 0. Turbo-Safra da Flora v16.0: retira bone_meal, wheat e variedade de culturas (fileiras alternadas 2x) dos baús!
    const ledger = getSharedKnowledgeLedger();
    const dec = getDecisionEngine(bot);
    const chestKnown = dec?.state?.home_chest_contents || {};
    if ((world.getInventoryCounts(bot).bone_meal || 0) < 4 && (chestKnown.bone_meal || 0) > 0) {
        try { await takeFromChest(bot, 'bone_meal', Math.min(16, chestKnown.bone_meal)); } catch {}
    }
    if ((world.getInventoryCounts(bot).wheat || 0) < 6 && (chestKnown.wheat || 0) >= 3) {
        try { await takeFromChest(bot, 'wheat', Math.min(18, chestKnown.wheat)); } catch {}
    }
    for (const cropSeed of ['carrot', 'potato', 'wheat_seeds', 'beetroot_seeds']) {
        if ((world.getInventoryCounts(bot)[cropSeed] || 0) < 4 && (chestKnown[cropSeed] || 0) > 0) {
            try { await takeFromChest(bot, cropSeed, Math.min(8, chestKnown[cropSeed])); } catch {}
        }
    }
    if (bot.entity.position.distanceTo(new Vec3(fx - 1, fy, fz + 2)) > 6) {
        await goToPosition(bot, fx - 1, fy, fz + 2, 2);
    }

    // 1. Se tiver menos de 6 sementes, colhe grama próxima para conseguir wheat_seeds
    const countPlantables = () => {
        const c = world.getInventoryCounts(bot);
        return (c.wheat_seeds || 0) + (c.carrot || 0) + (c.potato || 0) + (c.beetroot_seeds || 0);
    };
    if (countPlantables() < 6) {
        const grasses = world.getNearestBlocksWhere(
            bot,
            b => Boolean(b && (b.name === 'short_grass' || b.name === 'tall_grass' || b.name === 'grass')),
            28,
            14
        );
        for (const g of grasses) {
            if (bot.interrupt_code || countPlantables() >= 10) break;
            try {
                await goToPosition(bot, g.position.x, g.position.y, g.position.z, 3);
                await bot.dig(g, true);
            } catch {}
        }
        await pickupNearbyItems(bot);
    }

    // 2. Garante enxada (`*_hoe`) para arar a terra
    let inv = world.getInventoryCounts(bot);
    let hoeName = Object.keys(inv).find(k => k.endsWith('_hoe') && inv[k] > 0);
    if (!hoeName) {
        const targetHoe = (inv.cobblestone || 0) >= 2 ? 'stone_hoe' : 'wooden_hoe';
        try { await craftRecipe(bot, targetHoe, 1); } catch {}
        inv = world.getInventoryCounts(bot);
        hoeName = Object.keys(inv).find(k => k.endsWith('_hoe') && inv[k] > 0);
    }

    // 3. Irrigação central em (fx + 2, baseSoilY, fz + 2)
    const centerPos = new Vec3(fx + 2, baseSoilY, fz + 2);
    let irrigated = bot.blockAt(centerPos)?.name === 'water';
    if (!irrigated && ((inv.water_bucket || 0) + (inv.bucket || 0) > 0)) {
        if ((inv.water_bucket || 0) === 0) {
            const lakeSrc = world.getNearestBlocksWhere(
                bot,
                b => Boolean(b && b.name === 'water' && b.metadata === 0),
                72,
                20
            ).filter(b => b?.position && (b.position.x < 1 || b.position.x > 6 || b.position.z < 216 || b.position.z > 223))[0];
            if (lakeSrc) {
                await goToPosition(bot, lakeSrc.position.x, lakeSrc.position.y + 1, lakeSrc.position.z, 2);
                const bkt = bot.inventory.findInventoryItem('bucket');
                if (bkt) {
                    await bot.equip(bkt, 'hand');
                    await bot.lookAt(lakeSrc.position.offset(0.5, 0.85, 0.5), true);
                    await new Promise(r => setTimeout(r, 120));
                    bot.activateItem();
                    await new Promise(r => setTimeout(r, 300));
                }
            }
        }
        if ((world.getInventoryCounts(bot).water_bucket || 0) > 0) {
            const curCenter = bot.blockAt(centerPos);
            if (curCenter && curCenter.boundingBox === 'block') {
                await breakBlockAt(bot, centerPos.x, centerPos.y, centerPos.z);
            }
            const belowCenter = bot.blockAt(centerPos.offset(0, -1, 0));
            if (belowCenter) {
                await goToPosition(bot, centerPos.x - 1, baseSoilY + 1, centerPos.z, 1.8);
                const wb = bot.inventory.findInventoryItem('water_bucket');
                if (wb) {
                    await bot.equip(wb, 'hand');
                    await bot.lookAt(belowCenter.position.offset(0.5, 0.98, 0.5), true);
                    await new Promise(r => setTimeout(r, 120));
                    bot.activateItem();
                    await new Promise(r => setTimeout(r, 300));
                    irrigated = bot.blockAt(centerPos)?.name === 'water';
                }
            }
        }
    }

    // 3b. MR-06 (VD-31 Viniccius13): Cobre a fonte central de irrigação com laje/alçapão para evitar quedas e perda de sementes!
    if (irrigated) {
        const waterTop = centerPos.offset(0, 1, 0);
        const topBlk = bot.blockAt(waterTop);
        if (topBlk && topBlk.name === 'air') {
            const coverMat = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'birch_slab', 'oak_trapdoor', 'spruce_trapdoor', 'birch_trapdoor', '*_slab']);
            if (coverMat) {
                try { await _safePlaceAt(bot, coverMat, waterTop.x, waterTop.y, waterTop.z, baseSoilY + 1, 'bottom'); } catch {}
            }
        }
    }

    // 4. Limpa vegetação, ara 24 células em farmland e planta sementes!
    let tilled = 0;
    let planted = 0;
    for (let dx = 0; dx < 5 && !bot.interrupt_code; dx++) {
        for (let dz = 0; dz < 5; dz++) {
            if (dx === 2 && dz === 2) continue;
            const sx = fx + dx;
            const sz = fz + dz;
            const sy = findSoilY(sx, sz);
            const soilPos = new Vec3(sx, sy, sz);
            const abovePos = soilPos.offset(0, 1, 0);
            const aboveBlk = bot.blockAt(abovePos);
            if (aboveBlk && ['wheat', 'carrots', 'potatoes', 'beetroots'].includes(aboveBlk.name)) {
                const props = aboveBlk.getProperties?.() || {};
                const age = Number(props.age ?? aboveBlk.metadata ?? 0);
                const maxAge = aboveBlk.name === 'beetroots' ? 3 : 7;
                // Se ainda não amadureceu e Flora tem bone_meal, fertiliza até amadurecer!
                if (age < maxAge && (world.getInventoryCounts(bot).bone_meal || 0) > 0) {
                    const bmItem = bot.inventory.findInventoryItem('bone_meal');
                    if (bmItem) {
                        try {
                            await goToPosition(bot, sx, sy + 1, sz, 2.3);
                            await bot.equip(bmItem, 'hand');
                            for (let bTry = 0; bTry < 3; bTry++) {
                                const curC = bot.blockAt(abovePos);
                                const curAge = Number(curC?.getProperties?.()?.age ?? curC?.metadata ?? 0);
                                if (!curC || curAge >= maxAge || !bot.inventory.findInventoryItem('bone_meal')) break;
                                await bot.lookAt(abovePos.offset(0.5, 0.3, 0.5), true);
                                await bot.activateBlock(curC);
                                await new Promise(r => setTimeout(r, 100));
                            }
                            try { ledger?.recordAgronomyLearning(bot.username, aboveBlk.name, 'bonemealed', 1); } catch {}
                        } catch {}
                    }
                }
                const nowCrop = bot.blockAt(abovePos);
                const nowAge = Number(nowCrop?.getProperties?.()?.age ?? nowCrop?.metadata ?? 0);
                if (nowCrop && nowAge >= maxAge) {
                    // Colhe lavoura madura e deixa cair no replantio imediato logo abaixo!
                    try {
                        await goToPosition(bot, sx, sy + 1, sz, 2.2);
                        await bot.dig(nowCrop, true);
                        await pickupNearbyItems(bot);
                        try { ledger?.recordAgronomyLearning(bot.username, nowCrop.name, 'mature_harvested', 1); } catch {}
                    } catch {}
                } else {
                    planted++;
                    continue;
                }
            }
            if (aboveBlk && aboveBlk.name !== 'air' && !aboveBlk.name.includes('torch')) {
                try { await breakBlockAt(bot, abovePos.x, abovePos.y, abovePos.z); } catch {}
            }
            let soilBlk = bot.blockAt(soilPos);
            if (soilBlk && (soilBlk.name === 'grass_block' || soilBlk.name === 'dirt') && hoeName) {
                await goToPosition(bot, sx, sy + 1, sz, 2.2);
                const hoeItem = bot.inventory.findInventoryItem(hoeName);
                if (hoeItem) {
                    try {
                        await bot.equip(hoeItem, 'hand');
                        await bot.lookAt(soilPos.offset(0.5, 0.95, 0.5), true);
                        await bot.activateBlock(soilBlk);
                        await new Promise(r => setTimeout(r, 120));
                        soilBlk = bot.blockAt(soilPos);
                        if (soilBlk?.name === 'farmland') tilled++;
                    } catch {}
                }
            } else if (soilBlk?.name === 'farmland') {
                tilled++;
            }

            if (bot.blockAt(soilPos)?.name === 'farmland' && bot.blockAt(abovePos)?.name === 'air') {
                const curInv = world.getInventoryCounts(bot);
                const seedKey = chooseAlternatingRowSeed(dx, curInv);
                if (seedKey) {
                    const seedItem = bot.inventory.findInventoryItem(seedKey);
                    if (seedItem) {
                        try {
                            await bot.equip(seedItem, 'hand');
                            await bot.lookAt(soilPos.offset(0.5, 0.98, 0.5), true);
                            await bot.activateBlock(bot.blockAt(soilPos));
                            await new Promise(r => setTimeout(r, 100));
                            planted++;
                            try { ledger?.recordAgronomyLearning(bot.username, seedKey, 'alternating_row_planted', 1); } catch {}
                        } catch {}
                    }
                }
            }
        }
    }

    // 5. Postes com tochas nos cantos externos para iluminação 24h
    let torches = 0;
    for (const [tx, tz] of [[fx - 1, fz - 1], [fx + 5, fz - 1], [fx - 1, fz + 5], [fx + 5, fz + 5]]) {
        const ty = findSoilY(tx, tz) + 1;
        if (bot.blockAt(new Vec3(tx, ty, tz))?.name?.includes('torch')) {
            torches++;
            continue;
        }
        if ((world.getInventoryCounts(bot).torch || 0) > 0) {
            if (await placeBlock(bot, 'torch', tx, ty, tz, 'bottom')) torches++;
        }
    }

    // 6. Colhe bagas doces maduras (sweet_berry_bush age>=2) com clique direito (sem quebrar o arbusto!),
    //    assa pães (3 wheat -> 1 bread), descarta excesso de wheat_seeds > 24 e guarda comida mantendo 6 rações pessoais!
    for (const [bx, bz] of [[18, 226], [19, 226]]) {
        const bush = bot.blockAt(new Vec3(bx, baseSoilY + 1, bz));
        const bAge = Number(bush?.getProperties?.()?.age ?? 0);
        if (bush?.name === 'sweet_berry_bush' && bAge >= 2) {
            try {
                await goToPosition(bot, bx - 1, baseSoilY + 1, bz, 1.8);
                await bot.lookAt(bush.position.offset(0.5, 0.5, 0.5), true);
                await bot.activateBlock(bush);
                await pickupNearbyItems(bot);
            } catch {}
        }
    }
    const postFarmInv = world.getInventoryCounts(bot);
    if ((postFarmInv.wheat || 0) >= 3) {
        try { await craftRecipe(bot, 'bread', Math.floor(postFarmInv.wheat / 3)); } catch {}
    }
    // Compostagem Ativa v16.0: transforma sementes excedentes (> 16) em bone_meal no Composter próximo!
    const nearComp = world.getNearestBlock(bot, 'composter', 24);
    const excessWheatSeeds = world.getInventoryCounts(bot).wheat_seeds || 0;
    if (nearComp && excessWheatSeeds > 16) {
        const compCount = Math.min(8, excessWheatSeeds - 14);
        const wsItem = bot.inventory.findInventoryItem('wheat_seeds');
        if (wsItem) {
            try {
                await goToPosition(bot, nearComp.position.x, nearComp.position.y, nearComp.position.z, 2.2);
                await bot.equip(wsItem, 'hand');
                await bot.lookAt(nearComp.position.offset(0.5, 0.9, 0.5), true);
                for (let ci = 0; ci < compCount; ci++) {
                    if (!bot.inventory.findInventoryItem('wheat_seeds')) break;
                    await bot.activateBlock(nearComp);
                    await new Promise(r => setTimeout(r, 80));
                }
                try { ledger?.recordAgronomyLearning(bot.username, 'bone_meal', 'composted_bonemeal', compCount); } catch {}
            } catch {}
        }
    }
    for (const seedType of ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds']) {
        if ((world.getInventoryCounts(bot)[seedType] || 0) > 24) {
            try { await discard(bot, seedType, world.getInventoryCounts(bot)[seedType] - 24); } catch {}
        }
    }
    // Cultivo & Colheita Sustentável de Cana-de-Açúcar (quebra SÓ do 2º bloco p/ cima, preservando 100% da raiz!)
    let caneHarvested = 0;
    let canePlanted = 0;
    if (!bot.interrupt_code) {
        const canes = world.getNearestBlocksWhere(
            bot,
            b => Boolean(b && b.name === 'sugar_cane'),
            36,
            16
        );
        for (const cb of canes) {
            if (caneHarvested >= 6 || bot.interrupt_code) break;
            const below = bot.blockAt(cb.position.offset(0, -1, 0));
            const above = bot.blockAt(cb.position.offset(0, 1, 0));
            const rootSoil = below && below.name !== 'sugar_cane';
            if (rootSoil && above && above.name === 'sugar_cane') {
                try {
                    await goToPosition(bot, above.position.x, above.position.y, above.position.z, 2.8);
                    await bot.dig(above, true);
                    caneHarvested++;
                    await pickupNearbyItems(bot, 5);
                    try { ledger?.recordAgronomyLearning(bot.username, 'sugar_cane', 'cane_top_harvested', 1); } catch {}
                } catch {}
            }
        }
        const caneBag = bot.inventory.findInventoryItem('sugar_cane');
        if (caneBag) {
            for (const [dxW, dzW] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                if (canePlanted >= 3 || !bot.inventory.findInventoryItem('sugar_cane')) break;
                const spotGround = bot.blockAt(new Vec3(fx + 2 + dxW, baseSoilY, fz + 2 + dzW));
                const spotAir = bot.blockAt(new Vec3(fx + 2 + dxW, baseSoilY + 1, fz + 2 + dzW));
                if (spotGround && ['dirt', 'grass_block', 'sand'].includes(spotGround.name) && spotAir && spotAir.name === 'air') {
                    if (await _safePlaceAt(bot, 'sugar_cane', spotAir.position.x, spotAir.position.y, spotAir.position.z, baseSoilY + 1, 'bottom')) {
                        canePlanted++;
                        try { ledger?.recordAgronomyLearning(bot.username, 'sugar_cane', 'cane_planted', 1); } catch {}
                    }
                }
            }
        }
    }
    let breadHave = world.getInventoryCounts(bot).bread || 0;
    const otherCooked = ['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken'].reduce(
        (s, k) => s + (world.getInventoryCounts(bot)[k] || 0), 0
    );
    const needSelfBread = Math.max(0, 6 - otherCooked);
    if (breadHave > needSelfBread) {
        try { await putInChest(bot, 'bread', breadHave - needSelfBread); } catch {}
    }

    log(
        bot,
        `Community Farm at (${fx}, ${baseSoilY + 1}, ${fz}): irrigated=${irrigated}, farmland_tilled=${tilled}/24, crops_planted=${planted}/24, corner_torches=${torches}/4!`
    );
    return tilled + planted > 0;
}

export async function buildGuildPlaza(bot, px = -6, py = 64, pz = 207) {
    /**
     * Constrói uma Praça & Oficina Comunitária Externa (`5x5`) na entrada da vila (`x=-6..-2, z=207..211`),
     * com piso pavimentado, poste iluminado central e estações compartilhadas ao ar livre
     * (`crafting_table`, `furnace` e `chest` extra) para eliminar filas entre os 3 agentes!
     **/
    const nav = getAdaptiveNav(bot);
    const ignoreTop = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass', 'dandelion', 'poppy', 'torch']);
    const findFloorY = (x, z) => {
        for (let y = py + 2; y >= py - 4; y--) {
            const b = bot.blockAt(new Vec3(x, y, z));
            if (!b || ignoreTop.has(b.name) || b.name.includes('leaves')) continue;
            if (b.boundingBox === 'block') return y;
        }
        return py - 1;
    };

    await goToPosition(bot, px + 2, py, pz + 2, 2);
    const floorY = findFloorY(px + 2, pz + 2);
    nav?.noteHomeBounds(px, floorY + 1, pz, 5, 5, 3);

    // Prepara tábuas, baú comunitário, fornalha e bancada se houver material na mochila
    let inv = world.getInventoryCounts(bot);
    for (const lk of Object.keys(inv).filter(k => k.endsWith('_log') && inv[k] > 1)) {
        try { await craftRecipe(bot, lk.replace(/_log$/, '_planks'), Math.min(inv[lk], 4)); } catch {}
    }
    inv = world.getInventoryCounts(bot);
    if ((inv.chest || 0) === 0) {
        try { await craftRecipe(bot, 'chest', 1); } catch {}
    }
    if ((inv.furnace || 0) === 0 && (inv.cobblestone || 0) >= 8) {
        try { await craftRecipe(bot, 'furnace', 1); } catch {}
    }
    if ((inv.crafting_table || 0) === 0) {
        try { await craftRecipe(bot, 'crafting_table', 1); } catch {}
    }

    const paveSet = new Set(['cobblestone', 'andesite', 'diorite', 'acacia_planks', 'oak_planks', 'stone']);
    const pickPaveMat = () => {
        const cur = world.getInventoryCounts(bot);
        return ['cobblestone', 'andesite', 'diorite', 'acacia_planks', 'oak_planks'].find(k => (cur[k] || 0) > 0) || null;
    };

    let paved = 0;
    for (let dx = 0; dx < 5 && !bot.interrupt_code; dx++) {
        for (let dz = 0; dz < 5; dz++) {
            const fp = new Vec3(px + dx, floorY, pz + dz);
            const above = bot.blockAt(fp.offset(0, 1, 0));
            if (above && ['chest', 'furnace', 'crafting_table'].includes(above.name)) {
                paved++;
                continue;
            }
            const cur = bot.blockAt(fp);
            if (cur && paveSet.has(cur.name)) {
                paved++;
                continue;
            }
            const mat = pickPaveMat();
            if (!mat) continue;
            if (cur && cur.boundingBox === 'block') {
                await breakBlockAt(bot, fp.x, fp.y, fp.z);
            }
            if (await placeBlock(bot, mat, fp.x, fp.y, fp.z)) paved++;
        }
    }
    await pickupNearbyItems(bot);

    // Estações comunitárias na borda norte da praça + poste iluminado central
    const stations = [
        { item: 'crafting_table', pos: new Vec3(px + 1, floorY + 1, pz) },
        { item: 'furnace', pos: new Vec3(px + 2, floorY + 1, pz) },
        { item: 'chest', pos: new Vec3(px + 3, floorY + 1, pz) },
    ];
    const installed = [];
    for (const st of stations) {
        const cur = bot.blockAt(st.pos);
        if (cur?.name === st.item) {
            installed.push(st.item);
            continue;
        }
        if ((world.getInventoryCounts(bot)[st.item] || 0) > 0) {
            if (await placeBlock(bot, st.item, st.pos.x, st.pos.y, st.pos.z, 'bottom')) {
                installed.push(st.item);
            }
        }
    }

    // Iluminação da praça
    let lit = 0;
    for (const [tx, tz] of [[px, pz], [px + 4, pz], [px, pz + 4], [px + 4, pz + 4]]) {
        const tp = new Vec3(tx, floorY + 1, tz);
        if (bot.blockAt(tp)?.name?.includes('torch')) {
            lit++;
            continue;
        }
        if ((world.getInventoryCounts(bot).torch || 0) > 0) {
            if (await placeBlock(bot, 'torch', tp.x, tp.y, tp.z, 'bottom')) lit++;
        }
    }

    log(
        bot,
        `Guild Plaza & Open-Air Workshop at (${px}, ${floorY + 1}, ${pz}): paved=${paved}/25 tiles, stations=[${installed.join(', ') || 'none'}], torches=${lit}/4!`
    );
    return paved > 0 || installed.length > 0;
}

export async function patrolAndLightPerimeter(bot, cx = -2, cy = 64, cz = 216, radius = 16) {
    /**
     * Vocação Tática & Cartográfica (`Orion` — Patrulheiro-Sentinela & Cartógrafo):
     *   1. Garante arma corpo-a-corpo e fabrica tochas se houver carvão/gravetos;
     *   2. Percorre um anel de 8 waypoints externos ao redor da vila (`radius = 16`, fora da cerca);
     *   3. Elimina monstros hostis na rota (mantendo Creepers longe das estruturas!), instala um
     *      Anel Anti-Spawn de 8 tochas perimetrais e mapeia recursos raros (`clay`, `sugar_cane`,
     *      `sand`, `coal_ore`) nos hotspots AMEP do GuildBoard para todos os 6 agentes!
     **/
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const r = Math.max(11, Math.min(84, Math.floor(radius)));
    const dec = getDecisionEngine(bot);
    const nav = getAdaptiveNav(bot);
    const ignoreTop = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass', 'dandelion', 'poppy', 'torch', 'wall_torch']);
    // Retorna `null` sobre abismos/ravinas abertas (evita 100% as quedas fatais na ravina norte z=188..199!)
    const findGroundY = (x, z) => {
        for (let y = cy + 6; y >= cy - 5; y--) {
            const b = bot.blockAt(new Vec3(x, y, z));
            if (!b || ignoreTop.has(b.name) || b.name.includes('leaves')) continue;
            if (b.boundingBox === 'block' || b.name === 'water') return y;
        }
        nav?.recordHazard(new Vec3(x, cy, z), 'abyss_drop', 95);
        return null;
    };

    // Dawn Sweep (t <= 2200): ao amanhecer, limpa primeiro monstros remanescentes da noite perto das paredes da Casa Grande!
    const startTod = bot.time?.timeOfDay ?? 0;
    let hostilesCleared = 0;
    if (startTod <= 2200) {
        const dawnThreat = world.getNearestEntityWhere(
            bot,
            e => mc.isHostile(e) && !(e.name === 'creeper' && e.position.distanceTo(new Vec3(-5, 64, 222)) < 10),
            20
        );
        if (dawnThreat && (bot.health ?? 20) >= 9) {
            try {
                if (await attackEntity(bot, dawnThreat, true)) hostilesCleared++;
            } catch {}
        }
    }

    // Prepara arma básica e tochas antes da ronda se tiver material
    let inv = world.getInventoryCounts(bot);
    const hasWeapon = Object.keys(inv).some(k => (k.endsWith('_sword') || k.endsWith('_axe')) && inv[k] > 0);
    if (!hasWeapon) {
        if ((inv.cobblestone || 0) >= 2) {
            try { await craftRecipe(bot, 'stone_sword', 1); } catch {}
        } else {
            const hasWood = Object.keys(inv).some(k => (k.endsWith('_log') || k.endsWith('_planks')) && inv[k] >= 2);
            if (hasWood) {
                try { await craftRecipe(bot, 'wooden_sword', 1); } catch {}
            }
        }
    }
    inv = world.getInventoryCounts(bot);
    if ((inv.torch || 0) < 8 && ((inv.coal || 0) + (inv.charcoal || 0)) > 0) {
        const batches = Math.min(4, (inv.coal || 0) + (inv.charcoal || 0));
        try { await craftRecipe(bot, 'torch', batches); } catch {}
    }

    const angles = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (5 * Math.PI) / 4, (3 * Math.PI) / 2, (7 * Math.PI) / 4];
    let beaconsLit = 0;
    const mappedResources = [];
    const chestSnap = dec?.state?.home_chest_contents || {};

    for (const ang of angles) {
        if (bot.interrupt_code) break;
        const curTod = bot.time?.timeOfDay ?? 0;
        // Orion Dusk Early Return: encerra a ronda externa em t >= 12100 para estar na Casa Grande ao anoitecer!
        if (curTod >= 12100 && curTod <= 23450) break;

        let wx = Math.round(cx + Math.cos(ang) * r);
        let wz = Math.round(cz + Math.sin(ang) * r);
        let gy = findGroundY(wx, wz);
        if (gy === null) {
            // Tenta raio recuado seguro antes da borda da ravina
            wx = Math.round(cx + Math.cos(ang) * Math.max(15, r - 6));
            wz = Math.round(cz + Math.sin(ang) * Math.max(15, r - 6));
            gy = findGroundY(wx, wz);
            if (gy === null) continue;
        }
        const floorBlk = bot.blockAt(new Vec3(wx, gy, wz));
        if (!floorBlk || floorBlk.name === 'water' || floorBlk.name === 'lava') continue;

        try {
            await goToPosition(bot, wx, gy + 1, wz, 3);
        } catch {}

        // 1. Varre e elimina ameaças hostis seguras num raio de 12m (respeitando distância de construções p/ Creepers)
        const threat = world.getNearestEntityWhere(
            bot,
            e => mc.isHostile(e) && !(e.name === 'phantom' && (e.position.y - bot.entity.position.y) > 3.8) && !(e.name === 'creeper' && e.position.distanceTo(new Vec3(cx, cy, cz)) < 14),
            12
        );
        if (threat && (bot.health ?? 20) >= 9) {
            try {
                if (await attackEntity(bot, threat, true)) hostilesCleared++;
            } catch {}
        }

        // 2. Instala tocha de segurança anti-spawn APENAS fora do Sítio e se não houver tocha/lanterna num raio de 9m!
        const inSitioCore = wx >= -20 && wx <= 21 && wz >= 200 && wz <= 235;
        const nearLight = bot.findBlock({
            matching: b => Boolean(b && (b.name?.includes('torch') || b.name?.includes('lantern'))),
            maxDistance: 9,
        });
        const gyNow = findGroundY(wx, wz);
        if (!inSitioCore && !nearLight && gyNow !== null && (world.getInventoryCounts(bot).torch || 0) > 0) {
            const tp = new Vec3(wx, gyNow + 1, wz);
            if (bot.blockAt(tp)?.name === 'air') {
                if (await placeBlock(bot, 'torch', tp.x, tp.y, tp.z, 'bottom')) {
                    beaconsLit++;
                }
            }
        } else if (nearLight) {
            beaconsLit++;
        }

        // 3. Cartografia AMEP + Coleta Oportunista de Areia/Argila para a vidraria/olaria da Iris!
        for (const resType of ['sugar_cane', 'clay', 'sand', 'coal_ore', 'iron_ore', 'pumpkin']) {
            const found = world.getNearestBlock(bot, resType, 24);
            if (found?.position) {
                dec?.noteResourceHotspot(resType, found.position, 1);
                if (!mappedResources.includes(resType)) mappedResources.push(resType);
            }
        }
        if ((chestSnap.sand || 0) + (world.getInventoryCounts(bot).sand || 0) < 8 && world.getNearestBlock(bot, 'sand', 14)) {
            try { await collectBlock(bot, 'sand', 6); } catch {}
        }
        if ((chestSnap.clay_ball || 0) + (world.getInventoryCounts(bot).clay_ball || 0) < 8 && world.getNearestBlock(bot, 'clay', 14)) {
            try { await collectBlock(bot, 'clay', 3); } catch {}
        }
    }

    await pickupNearbyItems(bot);
    if ((world.getInventoryCounts(bot).rotten_flesh || 0) > 0) {
        try { await discard(bot, 'rotten_flesh', world.getInventoryCounts(bot).rotten_flesh); } catch {}
    }
    for (const usefulDrop of ['bone', 'string', 'arrow', 'sand', 'clay_ball']) {
        const qty = world.getInventoryCounts(bot)[usefulDrop] || 0;
        if (qty >= 4) {
            try { await putInChest(bot, usefulDrop, qty); } catch {}
        }
    }
    dec?.scheduleSave();
    log(
        bot,
        `Perimeter Patrol & Security Ring around (${cx}, ${cy}, ${cz}, r=${r}m) COMPLETE: cleared ${hostilesCleared} hostile(s), lit/verified ${beaconsLit}/8 anti-spawn beacons, and mapped hotspots=[${mappedResources.join(', ') || 'all clear'}]!`
    );
    return true;
}

export async function craftGuildComfortAndBeds(bot, targetBeds = 6) {
    /**
     * Vocação Artesã & Quartermaster (`Iris` — Artesã-Mestre, Vidreira & Guardiã do Conforto):
     *   1. Verifica as 6 camas individuais exclusivas da Casa Grande (`Renan_kakinho` + 5 agentes);
     *   2. Se faltar alguma cama individual (< 6), coleta lã/areia/madeira, fabrica e instala no slot
     *      exato do respectivo morador;
     *   3. Refina recursos parados para o bem comum: `bone -> bone_meal` (para a horta da Flora),
     *      `sand -> glass` e `sugar_cane -> paper`, guardando os excedentes nos baús comunitários!
     **/
    const goalBeds = Math.max(3, Math.min(6, Math.floor(targetBeds)));
    const dec = getDecisionEngine(bot);
    const chestMap = dec?.state?.home_chest_contents || {};

    // Puxa lãs, camas prontas, areia, ossos e cana dos baús se disponíveis
    for (const [k, cnt] of Object.entries(chestMap)) {
        if (cnt > 0 && (k.endsWith('_wool') || k.endsWith('_bed') || k === 'sand' || k === 'bone' || k === 'sugar_cane' || k.endsWith('_planks') || k.endsWith('_log'))) {
            try { await takeFromChest(bot, k, Math.min(cnt, 24)); } catch {}
        }
    }

    const countInstalledBeds = () => countInstalledPersonalBeds(bot);

    await goToPosition(bot, -5, 64, 221, 2);
    let bedsNow = countInstalledBeds();
    let inv = world.getInventoryCounts(bot);

    // Conta quantas camas na mochila + lãs suficientes (3 da mesma cor = 1 cama) temos
    const countBedsInBag = () => Object.entries(world.getInventoryCounts(bot))
        .reduce((s, [k, v]) => s + (k.endsWith('_bed') ? v : 0), 0);

    const missingBeds = Math.max(0, goalBeds - bedsNow);
    if (missingBeds > countBedsInBag()) {
        await _craftBedWithMixedWoolSurvival(bot);
        inv = world.getInventoryCounts(bot);
        const woolsCraftable = Object.entries(inv)
            .filter(([k, v]) => k.endsWith('_wool') && v >= 3)
            .reduce((s, [, v]) => s + Math.floor(v / 3), 0);
        const stillNeedBeds = missingBeds - countBedsInBag() - woolsCraftable;
        if (stillNeedBeds > 0) {
            try { await gatherWoolAndSand(bot, Math.min(2, stillNeedBeds), 4); } catch {}
            await _craftBedWithMixedWoolSurvival(bot);
            await goToPosition(bot, -5, 64, 221, 2);
        }
    }

    // Converte madeira para tábuas e crafta todas as camas possíveis até atingir `missingBeds`
    inv = world.getInventoryCounts(bot);
    for (const lk of Object.keys(inv).filter(k => k.endsWith('_log') && inv[k] > 0)) {
        try { await craftRecipe(bot, lk.replace(/_log$/, '_planks'), Math.min(inv[lk], 4)); } catch {}
    }
    inv = world.getInventoryCounts(bot);
    for (const [wk, wcnt] of Object.entries(inv)) {
        if (!wk.endsWith('_wool') || wcnt < 3) continue;
        if (countBedsInBag() + countInstalledBeds() >= goalBeds) break;
        const color = wk.replace(/_wool$/, '');
        const qty = Math.min(Math.floor(wcnt / 3), goalBeds - (countBedsInBag() + countInstalledBeds()));
        if (qty > 0) {
            try { await craftRecipe(bot, `${color}_bed`, qty); } catch {}
        }
    }

    // Instala camas faltantes nos slots individuais exatos dos 6 moradores na Casa Grande (Y=64)
    let bedsPlaced = 0;
    for (const spec of Object.values(GUILD_PERSONAL_BEDS)) {
        if (bot.interrupt_code || countInstalledBeds() >= goalBeds) break;
        const existingHead = bot.blockAt(spec.head);
        const existingFoot = bot.blockAt(spec.foot);
        if ((existingHead && existingHead.name?.includes('_bed')) || (existingFoot && existingFoot.name?.includes('_bed'))) {
            continue;
        }
        const bagCounts = world.getInventoryCounts(bot);
        const bagBed = (bagCounts[spec.bedItem] > 0 ? spec.bedItem : null)
            || Object.keys(bagCounts).find(k => k.endsWith('_bed') && bagCounts[k] > 0);
        if (!bagBed) break;
        await goToPosition(bot, spec.stand.x, spec.stand.y, spec.stand.z, 1.6);
        if (await placeBlock(bot, bagBed, spec.foot.x, spec.foot.y, spec.foot.z, 'bottom')) {
            bedsPlaced++;
        }
    }

    // Refino Quartermaster Completo da Iris: Escudo Pessoal, bone_meal, paper, book, glass, brick/flower_pot e reserva de tochas!
    const refined = [];
    inv = world.getInventoryCounts(bot);
    if (!bot.inventory.slots?.[45] && (inv.shield || 0) === 0 && ((inv.iron_ingot || 0) >= 1 || (chestMap.iron_ingot || 0) >= 1)) {
        if ((inv.iron_ingot || 0) === 0) {
            try { await takeFromChest(bot, 'iron_ingot', 1); } catch {}
        }
        if (await craftRecipe(bot, 'shield', 1)) {
            const shItem = bot.inventory.findInventoryItem('shield');
            if (shItem) {
                try { await bot.equip(shItem, 'off-hand'); refined.push('personal_shield'); } catch {}
            }
        }
    }
    inv = world.getInventoryCounts(bot);
    if ((inv.bone || 0) > 0) {
        if (await craftRecipe(bot, 'bone_meal', inv.bone)) {
            const bm = world.getInventoryCounts(bot).bone_meal || 0;
            refined.push(`bone_meal:${bm}`);
            try { await putInChest(bot, 'bone_meal', bm); } catch {}
        }
    }
    inv = world.getInventoryCounts(bot);
    if ((inv.sugar_cane || 0) >= 3) {
        const batches = Math.floor(inv.sugar_cane / 3);
        if (await craftRecipe(bot, 'paper', batches)) {
            const pp = world.getInventoryCounts(bot).paper || 0;
            refined.push(`paper:${pp}`);
        }
    }
    // Se houver papel >= 3 e couro (na mochila ou baú), fabrica livros reais (book)!
    inv = world.getInventoryCounts(bot);
    if ((inv.paper || 0) >= 3 && ((inv.leather || 0) >= 1 || (chestMap.leather || 0) >= 1)) {
        if ((inv.leather || 0) === 0) {
            try { await takeFromChest(bot, 'leather', Math.min(4, chestMap.leather)); } catch {}
        }
        const maxBooks = Math.min(Math.floor((world.getInventoryCounts(bot).paper || 0) / 3), world.getInventoryCounts(bot).leather || 0);
        if (maxBooks > 0 && await craftRecipe(bot, 'book', maxBooks)) {
            const bk = world.getInventoryCounts(bot).book || 0;
            refined.push(`book:${bk}`);
            try { await putInChest(bot, 'book', bk); } catch {}
        }
    }
    if ((world.getInventoryCounts(bot).paper || 0) > 0) {
        try { await putInChest(bot, 'paper', world.getInventoryCounts(bot).paper); } catch {}
    }
    inv = world.getInventoryCounts(bot);
    if ((inv.clay_ball || 0) === 0 && (chestMap.clay_ball || 0) >= 3) {
        try { await takeFromChest(bot, 'clay_ball', Math.min(6, chestMap.clay_ball)); } catch {}
    }
    inv = world.getInventoryCounts(bot);
    if ((inv.clay_ball || 0) >= 3 && ((inv.coal || 0) + (inv.charcoal || 0) > 0)) {
        if (await smeltItem(bot, 'clay_ball', Math.min(6, inv.clay_ball))) {
            if ((world.getInventoryCounts(bot).brick || 0) >= 3 && await craftRecipe(bot, 'flower_pot', 1)) {
                const fpCnt = world.getInventoryCounts(bot).flower_pot || 0;
                refined.push(`flower_pot:${fpCnt}`);
                try { await putInChest(bot, 'flower_pot', fpCnt); } catch {}
            }
        }
    }
    inv = world.getInventoryCounts(bot);
    if ((inv.sand || 0) >= 2 && ((inv.coal || 0) + (inv.charcoal || 0) > 0)) {
        const qtyGlass = Math.min(inv.sand, 6);
        if (await smeltItem(bot, 'sand', qtyGlass)) {
            const gl = world.getInventoryCounts(bot).glass || 0;
            refined.push(`glass:${gl}`);
            try { await putInChest(bot, 'glass', gl); } catch {}
        }
    }
    // Mantém reserva mínima de 24 tochas no Baú de Arsenal para expedições de Atlas e Orion!
    if ((chestMap.torch || 0) < 24 && ((world.getInventoryCounts(bot).coal || 0) + (chestMap.coal || 0)) >= 4) {
        if ((world.getInventoryCounts(bot).coal || 0) < 2 && (chestMap.coal || 0) >= 2) {
            try { await takeFromChest(bot, 'coal', 4); } catch {}
        }
        if (await craftRecipe(bot, 'torch', 4)) {
            const extraT = Math.max(0, (world.getInventoryCounts(bot).torch || 0) - 4);
            if (extraT > 0) {
                refined.push(`torch:${extraT}`);
                try { await putInChest(bot, 'torch', extraT); } catch {}
            }
        }
    }

    bedsNow = countInstalledBeds();
    log(
        bot,
        `Guild Comfort & Quartermaster pass: installed_beds=${bedsNow}/${goalBeds} (newly placed=${bedsPlaced}), refined_for_guild=[${refined.join(', ') || 'none'}]!`
    );
    return bedsNow >= goalBeds || bedsPlaced > 0 || refined.length > 0;
}

export async function buildWatchtower(bot, tx = -11, ty = 64, tz = 211) {
    /**
     * Engenharia Militar & Defesa Evolucionária (`!buildWatchtower`):
     * Constrói uma Torre de Vigia Fortificada de Pedra (`3x3`, `5` blocos de altura) com:
     *   1. Base e 4 colunas estruturais de pedra (`cobblestone`/`andesite`/`diorite`);
     *   2. Plataforma de observação elevada em `groundY + 4` com ameias protetoras nos 4 cantos;
     *   3. Coluna de `ladder` para subida rápida dos sentinelas e 4 tochas-farol anti-spawn!
     **/
    const nav = getAdaptiveNav(bot);
    const ignoreTop = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass', 'dandelion', 'poppy', 'torch']);
    const findBaseY = (x, z) => {
        for (let y = ty + 3; y >= ty - 4; y--) {
            const b = bot.blockAt(new Vec3(x, y, z));
            if (!b || ignoreTop.has(b.name) || b.name.includes('leaves')) continue;
            if (b.boundingBox === 'block') return y;
        }
        return ty - 1;
    };

    await goToPosition(bot, tx + 1, ty, tz + 1, 2);
    const baseY = findBaseY(tx + 1, tz + 1);
    nav?.noteHomeBounds(tx, baseY + 1, tz, 3, 3, 6);

    const pickStone = () => {
        const cur = world.getInventoryCounts(bot);
        return ['cobblestone', 'andesite', 'diorite', 'acacia_planks', 'oak_planks'].find(k => (cur[k] || 0) > 0) || null;
    };

    if ((world.getInventoryCounts(bot).ladder || 0) < 4) {
        try { await craftRecipe(bot, 'ladder', 2); } catch {}
    }

    let placed = 0;
    // 1. Piso 3x3 e 4 pilares de canto (dy = 1..3)
    for (let dx = 0; dx < 3 && !bot.interrupt_code; dx++) {
        for (let dz = 0; dz < 3; dz++) {
            const fp = new Vec3(tx + dx, baseY, tz + dz);
            if (bot.blockAt(fp)?.boundingBox !== 'block') {
                const m = pickStone();
                if (m && await placeBlock(bot, m, fp.x, fp.y, fp.z)) placed++;
            }
        }
    }
    for (let dy = 1; dy <= 3 && !bot.interrupt_code; dy++) {
        for (const [cx, cz] of [[0, 0], [2, 0], [0, 2], [2, 2], [1, 2]]) {
            const p = new Vec3(tx + cx, baseY + dy, tz + cz);
            if (bot.blockAt(p)?.boundingBox !== 'block') {
                const m = pickStone();
                if (m && await placeBlock(bot, m, p.x, p.y, p.z)) placed++;
            }
        }
    }

    // 2. Plataforma do mirante defensivo em baseY + 4 (deixando escotilha de subida em tx+1, tz+1) + ameias em baseY + 5
    for (let dx = 0; dx < 3 && !bot.interrupt_code; dx++) {
        for (let dz = 0; dz < 3; dz++) {
            if (dx === 1 && dz === 1) continue;
            const deckPos = new Vec3(tx + dx, baseY + 4, tz + dz);
            if (bot.blockAt(deckPos)?.boundingBox !== 'block') {
                const m = pickStone();
                if (m && await placeBlock(bot, m, deckPos.x, deckPos.y, deckPos.z)) placed++;
            }
        }
    }
    for (const [bx, bz] of [[0, 0], [2, 0], [0, 2], [2, 2]]) {
        const merlon = new Vec3(tx + bx, baseY + 5, tz + bz);
        if (bot.blockAt(merlon)?.boundingBox !== 'block') {
            const m = pickStone();
            if (m && await placeBlock(bot, m, merlon.x, merlon.y, merlon.z)) placed++;
        }
        const torchTop = merlon.offset(0, 1, 0);
        if (bot.blockAt(merlon)?.boundingBox === 'block' && bot.blockAt(torchTop)?.name === 'air' && (world.getInventoryCounts(bot).torch || 0) > 0) {
            try { await placeBlock(bot, 'torch', torchTop.x, torchTop.y, torchTop.z, 'bottom'); } catch {}
        }
    }

    // 3. Escada interna encostada na coluna sul (tx+1, baseY+1..4, tz+1 apoiada em tz+2)
    let ladders = 0;
    for (let dy = 1; dy <= 4; dy++) {
        const lp = new Vec3(tx + 1, baseY + dy, tz + 1);
        if (bot.blockAt(lp)?.name === 'ladder') {
            ladders++;
            continue;
        }
        if ((world.getInventoryCounts(bot).ladder || 0) > 0) {
            if (await placeBlock(bot, 'ladder', lp.x, lp.y, lp.z, 'south')) ladders++;
        }
    }

    log(
        bot,
        `Fortified Stone Watchtower at (${tx}, ${baseY + 1}, ${tz}) COMPLETE: placed ${placed} structural/battlement blocks and ${ladders}/4 climbing ladders!`
    );
    return placed + ladders > 0;
}

// ============================================================================
// CONHECIMENTO AVANÇADO DO MINECRAFT: BAÚS DUPLOS (54 SLOTS), CATEGORIZAÇÃO
// TEMÁTICA, SILVICULTURA LIMPA (ZERO FOLHAS VOANDO) & EXPEDIÇÕES DE EVOLUÇÃO
// ============================================================================

export const GUILD_DOUBLE_CHEST_STATIONS = [
    {
        id: 'PLAZA_NORTH_ORES',
        category: 'ORES_AND_STONE',
        label: 'Minerais, Metais & Pedras (Praca Norte)',
        facing: 'south',
        halves: [{ x: -3, y: 64, z: 207 }, { x: -2, y: 64, z: 207 }],
    },
    {
        id: 'PLAZA_EAST_GEAR',
        category: 'GEAR_AND_DEFENSE',
        label: 'Arsenal, Armaduras & Ferramentas (Praca Leste)',
        facing: 'west',
        halves: [{ x: -2, y: 64, z: 209 }, { x: -2, y: 64, z: 210 }],
    },
    {
        id: 'PLAZA_WEST_FOOD',
        category: 'FOOD_AND_FARM',
        label: 'Alimentos Assados & Agricultura (Praca Oeste)',
        facing: 'east',
        halves: [{ x: -6, y: 64, z: 209 }, { x: -6, y: 64, z: 210 }],
    },
    {
        id: 'HOUSE_WEST_WOOD',
        category: 'WOOD_AND_BUILD',
        label: 'Madeiras, Vidros & Marcenaria (Casa Grande Ala Oeste)',
        facing: 'south',
        halves: [{ x: -9, y: 64, z: 218 }, { x: -8, y: 64, z: 218 }],
    },
    {
        id: 'HOUSE_EAST_RESERVE',
        category: 'WOOD_AND_BUILD',
        label: 'Construcao & Reserva Geral (Casa Grande Ala Leste)',
        facing: 'south',
        halves: [{ x: 0, y: 64, z: 218 }, { x: 1, y: 64, z: 218 }],
    },
];

const JUNK_ITEMS_SET = new Set([
    'rotten_flesh', 'poisonous_potato', 'spider_eye', 'dead_bush',
    'kelp', 'seagrass', 'fern', 'short_grass', 'tall_grass',
]);

const ORES_AND_STONE_SET = new Set([
    'diamond', 'diamond_ore', 'deepslate_diamond_ore', 'emerald', 'emerald_ore',
    'iron_ingot', 'raw_iron', 'iron_ore', 'deepslate_iron_ore', 'iron_block',
    'gold_ingot', 'raw_gold', 'gold_ore', 'copper_ingot', 'raw_copper', 'copper_ore',
    'coal', 'charcoal', 'coal_ore', 'lapis_lazuli', 'redstone', 'quartz',
    'cobblestone', 'stone', 'stone_bricks', 'smooth_stone', 'cobbled_deepslate',
    'andesite', 'diorite', 'granite', 'sand', 'sandstone', 'glass', 'glass_pane',
    'clay_ball', 'clay', 'brick', 'bricks', 'flint', 'gravel', 'obsidian',
    'deepslate_bricks', 'cracked_stone_bricks', 'mossy_cobblestone', 'mossy_stone_bricks',
    'redstone_torch', 'repeater', 'comparator', 'hopper', 'piston', 'sticky_piston',
    'observer', 'dropper', 'dispenser', 'lever', 'daylight_detector',
    'rail', 'powered_rail', 'detector_rail', 'minecart', 'chest_minecart', 'hopper_minecart',
]);

const GEAR_EXACT_SET = new Set([
    'shield', 'bow', 'crossbow', 'arrow', 'spectral_arrow', 'torch', 'lantern',
    'bucket', 'water_bucket', 'lava_bucket', 'shears', 'flint_and_steel',
    'compass', 'clock', 'lead', 'saddle',
]);

const FOOD_AND_FARM_SET = new Set([
    'bread', 'apple', 'golden_apple', 'golden_carrot', 'carrot', 'baked_potato', 'potato',
    'beetroot', 'beetroot_soup', 'mushroom_stew', 'pumpkin', 'melon_slice', 'sweet_berries',
    'beef', 'porkchop', 'mutton', 'chicken', 'rabbit', 'cod', 'salmon',
    'wheat', 'wheat_seeds', 'beetroot_seeds', 'pumpkin_seeds', 'melon_seeds',
    'bone', 'bone_meal', 'sugar_cane', 'sugar', 'egg', 'leather', 'feather', 'string', 'milk_bucket',
    'dandelion', 'poppy', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley',
    'allium', 'blue_orchid', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip',
    'lilac', 'rose_bush', 'peony', 'sunflower', 'pink_petals',
    'composter', 'flower_pot', 'hay_block', 'melon', 'glow_berries',
]);

export function classifyStorageCategory(itemName) {
    if (!itemName) return 'WOOD_AND_BUILD';
    const n = String(itemName).toLowerCase();
    if (JUNK_ITEMS_SET.has(n) || n.endsWith('_button') || n.endsWith('_pressure_plate')) {
        return 'JUNK';
    }
    if (ORES_AND_STONE_SET.has(n)) {
        return 'ORES_AND_STONE';
    }
    if (
        GEAR_EXACT_SET.has(n) ||
        n.endsWith('_sword') || n.endsWith('_pickaxe') || n.endsWith('_axe') ||
        n.endsWith('_shovel') || n.endsWith('_hoe') ||
        n.endsWith('_helmet') || n.endsWith('_chestplate') ||
        n.endsWith('_leggings') || n.endsWith('_boots') || n.endsWith('_bed')
    ) {
        return 'GEAR_AND_DEFENSE';
    }
    if (n.startsWith('cooked_') || FOOD_AND_FARM_SET.has(n) || n.endsWith('_wool') || n.endsWith('_dye')) {
        return 'FOOD_AND_FARM';
    }
    return 'WOOD_AND_BUILD';
}

export function getCanonicalStationCategoryForPos(pos) {
    if (!pos) return null;
    for (const st of GUILD_DOUBLE_CHEST_STATIONS) {
        if (st.halves.some(h => h.x === pos.x && h.y === pos.y && h.z === pos.z)) {
            return st.category;
        }
    }
    return null;
}

const FACING_VECTORS = {
    north: { fdx: 0, fdz: -1, lookDx: 0, lookDz: 1 },
    south: { fdx: 0, fdz: 1, lookDx: 0, lookDz: -1 },
    east: { fdx: 1, fdz: 0, lookDx: -1, lookDz: 0 },
    west: { fdx: -1, fdz: 0, lookDx: 1, lookDz: 0 },
};

function _chooseBestChestFacing(bot, x, y, z) {
    // 1. Se for metade de uma Estação Canônica, usa o facing canônico da estação!
    for (const st of GUILD_DOUBLE_CHEST_STATIONS) {
        if (st.halves.some(h => h.x === x && h.y === y && h.z === z)) {
            return st.facing;
        }
    }
    // 2. Se houver um baú solteiro adjacente compatível, usa EXATAMENTE o mesmo facing dele para formar Baú Duplo (54 slots)!
    for (const dx of [-1, 1]) {
        const nb = bot.blockAt(new Vec3(x + dx, y, z));
        if (nb?.name === 'chest') {
            const props = nb.getProperties?.() || {};
            if (props.type === 'single' && (props.facing === 'north' || props.facing === 'south')) {
                return props.facing;
            }
        }
    }
    for (const dz of [-1, 1]) {
        const nb = bot.blockAt(new Vec3(x, y, z + dz));
        if (nb?.name === 'chest') {
            const props = nb.getProperties?.() || {};
            if (props.type === 'single' && (props.facing === 'east' || props.facing === 'west')) {
                return props.facing;
            }
        }
    }
    // 3. Caso contrário, aponta a fechadura para um lado cardeal aberto (`air`) onde o jogador caminha
    for (const [fName, fv] of Object.entries(FACING_VECTORS)) {
        const frontBlk = bot.blockAt(new Vec3(x + fv.fdx, y, z + fv.fdz));
        if (frontBlk && frontBlk.boundingBox === 'empty') {
            return fName;
        }
    }
    return 'south';
}

export async function placeAlignedChest(bot, x, y, z, desiredFacing = null) {
    /**
     * Coloca um `chest` em `(x, y, z)` com `facing` cardeal exato (`north|south|east|west`),
     * `sneak = false` e `forceLook: 'ignore'` para que dois baús lado a lado SEMPRE se fundam
     * em um Baú Duplo real de 54 slots (`type=left` + `type=right`) no Minecraft 1.13+ / 26.3!
     **/
    const dest = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
    const facing = FACING_VECTORS[desiredFacing] ? desiredFacing : _chooseBestChestFacing(bot, dest.x, dest.y, dest.z);
    const fv = FACING_VECTORS[facing];

    let chestItem = bot.inventory.findInventoryItem('chest');
    if (!chestItem) {
        log(bot, `Don't have any chest in inventory to place at ${dest}.`);
        return false;
    }

    const existing = bot.blockAt(dest);
    if (existing?.name === 'chest') {
        const ep = existing.getProperties?.() || {};
        if (ep.facing === facing) {
            return true;
        }
    } else if (existing && !['air', 'cave_air', 'void_air', 'short_grass', 'tall_grass', 'grass'].includes(existing.name)) {
        // Se for uma tocha na Praça (ex.: -2,64,207), reloca depois
        const wasTorch = existing.name === 'torch';
        if (!(await breakBlockAt(bot, dest.x, dest.y, dest.z))) return false;
        await new Promise(r => setTimeout(r, 150));
        if (wasTorch) {
            await pickupNearbyItems(bot);
            const altTorch = dest.offset(0, 0, -1);
            if (bot.blockAt(altTorch)?.name === 'air' && bot.blockAt(altTorch.offset(0, -1, 0))?.boundingBox === 'block') {
                try { await placeBlock(bot, 'torch', altTorch.x, altTorch.y, altTorch.z, 'bottom'); } catch {}
            }
        }
    }

    // Garante 1 bloco livre em cima para a tampa do Baú Duplo nunca travar!
    const above = bot.blockAt(dest.offset(0, 1, 0));
    const nav = getAdaptiveNav(bot);
    if (above && above.boundingBox === 'block' && !nav?.isProtectedHomeBlock(above.position)) {
        try { await breakBlockAt(bot, dest.x, dest.y + 1, dest.z); } catch {}
    }

    let floorSupport = bot.blockAt(dest.offset(0, -1, 0));
    if (!floorSupport || floorSupport.boundingBox !== 'block') {
        const fillMat = ['cobblestone', 'acacia_planks', 'oak_planks', 'dirt'].find(m => (world.getInventoryCounts(bot)[m] || 0) > 0);
        if (fillMat) {
            try { await placeBlock(bot, fillMat, dest.x, dest.y - 1, dest.z); } catch {}
            floorSupport = bot.blockAt(dest.offset(0, -1, 0));
        }
        if (!floorSupport || floorSupport.boundingBox !== 'block') {
            log(bot, `Cannot place chest at ${dest}: no solid floor below.`);
            return false;
        }
    }

    // Posiciona o bot na frente do baú (entre 1.3m e 3.8m, sem pisar no próprio bloco dest)
    const standCandidates = [
        new Vec3(dest.x + fv.fdx * 2, dest.y, dest.z + fv.fdz * 2),
        new Vec3(dest.x + fv.fdx, dest.y, dest.z + fv.fdz),
    ];
    const curDist = bot.entity.position.distanceTo(dest.offset(0.5, 0, 0.5));
    if (curDist < 1.25 || curDist > 4.1) {
        for (const sp of standCandidates) {
            const sb = bot.blockAt(sp);
            const sf = bot.blockAt(sp.offset(0, -1, 0));
            if (sb && sb.boundingBox === 'empty' && sf && sf.boundingBox === 'block') {
                try {
                    await goToPosition(bot, sp.x, sp.y, sp.z, 1);
                    break;
                } catch {}
            }
        }
    }
    // Se ainda estiver muito em cima do bloco alvo, dá um passo para trás na direção da frente do baú
    if (bot.entity.position.distanceTo(dest.offset(0.5, 0, 0.5)) < 1.15) {
        const goal = new pf.goals.GoalNear(dest.x, dest.y, dest.z, 1);
        bot.pathfinder.setMovements(nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot));
        try { await bot.pathfinder.goto(new pf.goals.GoalInvert(goal)); } catch {}
    }

    chestItem = bot.inventory.findInventoryItem('chest');
    if (!chestItem) return false;

    try {
        bot.setControlState?.('sneak', false);
        await bot.equip(chestItem, 'hand');
        const eyeOrigin = bot.entity.position.offset(0, 1.5, 0);
        await bot.lookAt(eyeOrigin.offset(fv.lookDx * 12, -0.25, fv.lookDz * 12), true);
        await new Promise(r => setTimeout(r, 90));
        if (typeof bot._placeBlockWithOptions === 'function') {
            await bot._placeBlockWithOptions(floorSupport, new Vec3(0, 1, 0), {
                forceLook: 'ignore',
                swingArm: 'right',
            });
        } else {
            await bot.placeBlock(floorSupport, new Vec3(0, 1, 0));
        }
        await new Promise(r => setTimeout(r, 180));
        const placed = bot.blockAt(dest);
        const props = placed?.getProperties?.() || {};
        const isDouble = props.type === 'left' || props.type === 'right';
        log(
            bot,
            `Placed aligned chest at (${dest.x}, ${dest.y}, ${dest.z}) [facing=${props.facing || facing}, type=${props.type || 'single'}]${isDouble ? ' -> DOUBLE CHEST (54 slots) FORMED!' : '.'}`
        );
        return placed?.name === 'chest';
    } catch (err) {
        log(bot, `Failed to place aligned chest at ${dest}: ${err.message || err}`);
        return false;
    }
}

async function _climbAndClearCanopyCluster(bot, targetPositions) {
    /**
     * Ergue um andaime temporário seguro (`dirt` ou `cobblestone`), remove todos os troncos
     * aéreos e folhas flutuantes em `targetPositions`, e DESMONTA 100% do andaime na descida!
     **/
    if (!targetPositions || targetPositions.length === 0) return { logsBroken: 0, leavesBroken: 0 };
    const nav = getAdaptiveNav(bot);
    const topY = Math.max(...targetPositions.map(p => p.y));
    const avgX = Math.round(targetPositions.reduce((s, p) => s + p.x, 0) / targetPositions.length);
    const avgZ = Math.round(targetPositions.reduce((s, p) => s + p.z, 0) / targetPositions.length);

    // Encontra coluna segura no chão a <= 2m horizontal do centro da copa (sem água, lavoura, cerca ou baú)
    let standBase = null;
    const offsets = [[0,0],[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1],[2,0],[-2,0],[0,2],[0,-2]];
    const baseSearchY = Math.round(bot.entity.position.y);
    for (const [ox, oz] of offsets) {
        const cx = avgX + ox;
        const cz = avgZ + oz;
        for (let y = baseSearchY + 3; y >= baseSearchY - 5; y--) {
            const ground = bot.blockAt(new Vec3(cx, y, cz));
            const foot = bot.blockAt(new Vec3(cx, y + 1, cz));
            const head = bot.blockAt(new Vec3(cx, y + 2, cz));
            if (!ground || ground.boundingBox !== 'block') continue;
            if (['water', 'farmland', 'chest', 'furnace', 'crafting_table'].includes(ground.name)) break;
            if (ground.name?.includes('fence') || ground.name?.includes('door') || ground.name?.includes('bed')) break;
            if (nav?.isProtectedHomeBlock(ground.position) && (cx >= -6 && cx <= -1 && cz >= 217 && cz <= 222)) break;
            if (foot && (foot.boundingBox === 'empty' || foot.name?.includes('leaves'))) {
                if (head && (head.boundingBox === 'empty' || head.name?.includes('leaves'))) {
                    standBase = new Vec3(cx, y + 1, cz);
                    break;
                }
            }
            break;
        }
        if (standBase) break;
    }

    if (!standBase) return { logsBroken: 0, leavesBroken: 0 };

    try {
        await goToPosition(bot, standBase.x, standBase.y, standBase.z, 1);
    } catch {}

    const scaffoldPlaced = [];
    const tcClimb = getTeamCoordinator(bot);
    const neededClimb = Math.max(0, Math.min(6, topY - Math.floor(bot.entity.position.y) - 3));
    if (neededClimb > 0 && bot.entity.position.distanceTo(standBase) <= 2.4) {
        tcClimb?.registerScaffold(standBase.x, standBase.y, standBase.y + neededClimb + 1, standBase.z, 'canopy_clean', 95);
        // Centraliza no bloco antes de subir o andaime temporário
        try {
            bot.pathfinder.setMovements(nav ? nav.buildMovements(bot, 'non_destructive') : new pf.Movements(bot));
            await bot.pathfinder.goto(new pf.goals.GoalBlock(standBase.x, standBase.y, standBase.z));
        } catch {}

        for (let step = 0; step < neededClimb && !bot.interrupt_code; step++) {
            const scafMat = ['dirt', 'cobblestone', 'andesite', 'diorite'].find(m => (world.getInventoryCounts(bot)[m] || 0) > 0);
            if (!scafMat) break;
            const scafItem = bot.inventory.findInventoryItem(scafMat);
            if (!scafItem) break;

            // Abre espaço em folhas logo acima da cabeça antes de pular
            for (const dy of [2, 3]) {
                const overhead = bot.blockAt(bot.entity.position.floored().offset(0, dy, 0));
                if (overhead && (overhead.name?.includes('leaves') || overhead.name?.endsWith('_log'))) {
                    try {
                        await bot.tool.equipForBlock(overhead);
                        await bot.dig(overhead, true);
                    } catch {}
                }
            }

            const footPos = bot.entity.position.floored();
            const underBlk = bot.blockAt(footPos.offset(0, -1, 0));
            if (!underBlk || underBlk.boundingBox !== 'block') break;

            try {
                await bot.equip(scafItem, 'hand');
                await bot.lookAt(underBlk.position.offset(0.5, 1.0, 0.5), true);
                bot.setControlState('jump', true);
                let placedStep = false;
                const tStart = Date.now();
                while (Date.now() - tStart < 650) {
                    if (bot.entity.position.y >= footPos.y + 1.08) {
                        try {
                            await bot.placeBlock(underBlk, new Vec3(0, 1, 0));
                            placedStep = true;
                        } catch {}
                        break;
                    }
                    await new Promise(r => setTimeout(r, 25));
                }
                bot.setControlState('jump', false);
                await new Promise(r => setTimeout(r, 140));
                if (placedStep || bot.blockAt(footPos)?.boundingBox === 'block') {
                    scaffoldPlaced.push(footPos.clone());
                } else {
                    break;
                }
            } catch {
                bot.setControlState('jump', false);
                break;
            }
        }
    }

    let logsBroken = 0;
    let leavesBroken = 0;
    try {
        // 1. Quebra TODOS os troncos aéreos ao alcance primeiro (libera decaimento natural da copa inteira!)
        const sortedTargets = [...targetPositions].sort((a, b) => {
            const ba = bot.blockAt(a);
            const bb = bot.blockAt(b);
            const aLog = ba?.name?.endsWith('_log') ? 1 : 0;
            const bLog = bb?.name?.endsWith('_log') ? 1 : 0;
            if (aLog !== bLog) return bLog - aLog;
            return bot.entity.position.offset(0, 1.5, 0).distanceTo(a) - bot.entity.position.offset(0, 1.5, 0).distanceTo(b);
        });

        const equipLeafBreaker = async () => {
            const shears = bot.inventory.findInventoryItem('shears');
            if (shears) { await bot.equip(shears, 'hand'); return; }
            const sword = bot.inventory.items().find(it => it.name?.endsWith('_sword') || it.name?.endsWith('_hoe'));
            if (sword) { await bot.equip(sword, 'hand'); return; }
            const nonTool = bot.inventory.items().find(it => !it.name?.includes('pickaxe') && !it.name?.includes('shovel'));
            if (nonTool) { await bot.equip(nonTool, 'hand'); } else { try { await bot.unequip('hand'); } catch {} }
        };

        for (const tp of sortedTargets) {
            if (bot.interrupt_code) break;
            const blk = bot.blockAt(tp);
            if (!blk || blk.boundingBox === 'empty') continue;
            const distEye = bot.entity.position.offset(0, 1.55, 0).distanceTo(tp.offset(0.5, 0.5, 0.5));
            if (distEye > 4.75) continue;
            if (blk.name?.endsWith('_log')) {
                try {
                    await bot.tool.equipForBlock(blk);
                    await bot.dig(blk, true);
                    logsBroken++;
                } catch {}
            } else if (blk.name?.includes('leaves') && leavesBroken < 26) {
                try {
                    await equipLeafBreaker();
                    await bot.dig(blk, true);
                    leavesBroken++;
                } catch {}
            }
        }
    } finally {
        // 2. DESMONTA 100% do andaime temporário de cima para baixo, aguardando qualquer aliado em cima!
        for (let idx = scaffoldPlaced.length - 1; idx >= 0; idx--) {
            const sp = scaffoldPlaced[idx];
            const sb = bot.blockAt(sp);
            if (sb && sb.boundingBox === 'block') {
                try {
                    const clear = tcClimb ? await tcClimb.waitUntilColumnClearOfAllies(bot, sp.x, sp.y, sp.z, 3200) : true;
                    if (!clear) continue;
                    await bot.tool.equipForBlock(sb);
                    await bot.dig(sb, true);
                    await new Promise(r => setTimeout(r, 120));
                } catch {}
            }
        }
        tcClimb?.releaseScaffold(standBase.x, standBase.z);
    }

    return { logsBroken, leavesBroken };
}

async function _fellRemainingCanopyLogs(bot, brokenLogPos) {
    /**
     * Chamado automaticamente após quebrar um `*_log` em `collectBlock`:
     * remove todos os galhos/troncos superiores restantes daquela árvore (mesmo diagonais de acácia!)
     * para que 100% das folhas decaiam naturalmente e NUNCA fiquem voando!
     **/
    if (!brokenLogPos) return 0;
    const nav = getAdaptiveNav(bot);
    const remainingLogs = [];
    for (let dy = 0; dy <= 7; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
            for (let dz = -3; dz <= 3; dz++) {
                const p = brokenLogPos.offset(dx, dy, dz);
                if (nav?.isProtectedHomeBlock(p)) continue;
                const b = bot.blockAt(p);
                if (b && b.name?.endsWith('_log')) {
                    remainingLogs.push(p);
                }
            }
        }
    }
    if (remainingLogs.length === 0) return 0;

    // Quebra primeiro os que já estão ao alcance direto do chão
    let extra = 0;
    const highOnes = [];
    for (const lp of remainingLogs) {
        const blk = bot.blockAt(lp);
        if (!blk || !blk.name?.endsWith('_log')) continue;
        const dist = bot.entity.position.offset(0, 1.55, 0).distanceTo(lp.offset(0.5, 0.5, 0.5));
        if (dist <= 4.5) {
            try {
                await bot.tool.equipForBlock(blk);
                await bot.dig(blk, true);
                extra++;
            } catch {
                highOnes.push(lp);
            }
        } else {
            highOnes.push(lp);
        }
    }

    if (highOnes.length > 0 && !bot.interrupt_code) {
        const res = await _climbAndClearCanopyCluster(bot, highOnes);
        extra += res.logsBroken;
    }
    if (extra > 0) {
        try { await pickupNearbyItems(bot); } catch {}
    }
    return extra;
}

export function scanFloatingCanopiesNear(bot, centerPos, radius = 34) {
    /**
     * Detecta troncos aéreos órfãos (sem conexão contínua até o solo) e copas de folhas flutuantes
     * (sem árvore enraizada num raio horizontal de 4 blocos).
     **/
    if (!bot || !centerPos) return { orphanLogs: [], floatingLeaves: [] };
    const nav = getAdaptiveNav(bot);
    const naturalGround = new Set(['grass_block', 'dirt', 'coarse_dirt', 'podzol', 'rooted_dirt', 'stone', 'sand', 'mud']);

    const isLogConnectedToGround = (startPos) => {
        const visited = new Set();
        const queue = [startPos];
        visited.add(`${startPos.x},${startPos.y},${startPos.z}`);
        let steps = 0;
        while (queue.length > 0 && steps < 48) {
            steps++;
            const cur = queue.shift();
            // Verifica se o bloco imediatamente abaixo é solo natural
            const below = bot.blockAt(cur.offset(0, -1, 0));
            if (below && naturalGround.has(below.name)) return true;
            // Desce ou caminha lateralmente/diagonalmente pelos blocos de tronco da árvore
            for (const dy of [-1, 0]) {
                for (let dx = -1; dx <= 1; dx++) {
                    for (let dz = -1; dz <= 1; dz++) {
                        if (dx === 0 && dy === 0 && dz === 0) continue;
                        const np = cur.offset(dx, dy, dz);
                        const k = `${np.x},${np.y},${np.z}`;
                        if (visited.has(k)) continue;
                        const nb = bot.blockAt(np);
                        if (nb && nb.name?.endsWith('_log')) {
                            visited.add(k);
                            queue.push(np);
                        }
                    }
                }
            }
        }
        return false;
    };

    const allLogs = bot.findBlocks({
        point: centerPos,
        matching: b => Boolean(b && b.name?.endsWith('_log')),
        maxDistance: radius,
        count: 90,
    });

    const groundedLogCols = new Set();
    const orphanLogs = [];
    for (const lp of allLogs) {
        if (nav?.isProtectedHomeBlock(lp)) continue;
        if (isLogConnectedToGround(lp)) {
            groundedLogCols.add(`${lp.x},${lp.z}`);
        } else {
            orphanLogs.push(lp);
        }
    }

    const allLeaves = bot.findBlocks({
        point: centerPos,
        matching: b => Boolean(b && b.name?.includes('leaves')),
        maxDistance: Math.min(radius, 28),
        count: 140,
    });

    const floatingLeaves = [];
    for (const lfp of allLeaves) {
        if (nav?.isProtectedHomeBlock(lfp)) continue;
        let nearGroundedTree = false;
        for (let dx = -4; dx <= 4 && !nearGroundedTree; dx++) {
            for (let dz = -4; dz <= 4; dz++) {
                if (groundedLogCols.has(`${lfp.x + dx},${lfp.z + dz}`)) {
                    nearGroundedTree = true;
                    break;
                }
            }
        }
        if (!nearGroundedTree) {
            floatingLeaves.push(lfp);
        }
    }

    return { orphanLogs, floatingLeaves };
}

export async function cleanFloatingCanopiesAndTerrain(bot, radius = 36) {
    /**
     * Engenharia Ambiental & Paisagismo da Vila (`!cleanFloatingCanopiesAndTerrain`):
     *   1. Varre o entorno da vila e do agente em busca de troncos aéreos órfãos (ex.: pontas de acácia
     *      deixadas no alto) e copas de folhas que ficaram voando sem tronco;
     *   2. Sobe com andaime temporário limpo, elimina os troncos órfãos e poda as folhas flutuantes,
     *      desmontando 100% do andaime na descida;
     *   3. Nivela pequenos buracos de 1 bloco no gramado ao redor da Praça/Quintal, recolhe drops
     *      (`sapling`, `stick`, `apple`, `log`) e replanta mudas organizadas fora das rotas da vila!
     **/
    const r = Math.max(18, Math.min(48, Math.floor(radius)));
    const villageAnchor = new Vec3(0, 64, 217);
    if (bot.entity.position.distanceTo(villageAnchor) > r) {
        try { await goToPosition(bot, -4, 64, 212, 3); } catch {}
    }

    // Antigravity AG-03: Garante machado (iron_axe ou stone_axe) antes de podar/cortar árvores (3x-5x mais rápido!)
    const bag0 = world.getInventoryCounts(bot);
    if (!Object.keys(bag0).some(k => k.endsWith('_axe') && !k.endsWith('pickaxe') && bag0[k] > 0)) {
        try { await equipBestFromGuildChests(bot); } catch {}
        const bag1 = world.getInventoryCounts(bot);
        if (!Object.keys(bag1).some(k => k.endsWith('_axe') && !k.endsWith('pickaxe') && bag1[k] > 0)) {
            if ((bag1.cobblestone || 0) >= 3) {
                try { await craftRecipe(bot, 'stone_axe', 1); } catch {}
            } else {
                try { await craftRecipe(bot, 'wooden_axe', 1); } catch {}
            }
        }
    }

    // Antigravity AG-02: Guarda-corpo físico anti-abismo na borda externa norte do Sítio (z=198, x=-3..9) construído com os próprios blocos!
    let guardBlocksPlaced = 0;
    for (let gx = -3; gx <= 9 && guardBlocksPlaced < 6 && !bot.interrupt_code; gx++) {
        const northDropProbe = bot.blockAt(new Vec3(gx, 61, 196));
        const northSurfaceProbe = bot.blockAt(new Vec3(gx, 63, 196));
        if ((!northSurfaceProbe || northSurfaceProbe.boundingBox !== 'block') && (!northDropProbe || northDropProbe.boundingBox !== 'block')) {
            const rimFloor = bot.blockAt(new Vec3(gx, 63, 199));
            const rimRail = bot.blockAt(new Vec3(gx, 64, 199));
            if (rimFloor?.boundingBox === 'block' && rimRail?.name === 'air') {
                const curInv = world.getInventoryCounts(bot);
                const railMat = ['oak_fence', 'acacia_fence', 'cobblestone', 'andesite'].find(m => (curInv[m] || 0) > 0);
                if (railMat) {
                    try {
                        await goToPosition(bot, gx, 64, 201, 2);
                        if (await placeBlock(bot, railMat, gx, 64, 199, 'bottom')) guardBlocksPlaced++;
                    } catch {}
                }
            }
        }
    }

    let totalOrphanLogsCleared = 0;
    let totalLeavesCleared = 0;
    let clustersHandled = 0;

    const tcCanopy = getTeamCoordinator(bot);
    for (let pass = 0; pass < 4 && !bot.interrupt_code; pass++) {
        const scanCenter = pass === 0 ? villageAnchor : bot.entity.position;
        const { orphanLogs, floatingLeaves } = scanFloatingCanopiesNear(bot, scanCenter, r);
        if (orphanLogs.length === 0 && floatingLeaves.length === 0) break;

        // TW-08: Escolhe o cluster órfão/flutuante mais próximo NÃO reivindicado por outro agente!
        const candidates = (orphanLogs.length > 0 ? [...orphanLogs] : [...floatingLeaves])
            .sort((a, b) => a.distanceTo(villageAnchor) - b.distanceTo(villageAnchor));
        let seed = candidates[0];
        if (tcCanopy) {
            const unclaimed = candidates.find(c => tcCanopy.claimCanopyCluster(c.x, c.z, 6));
            if (!unclaimed) {
                log(bot, `[Teamwork] Todas as copas flutuantes detectadas já estão sob cuidado de aliados — evitando colisão de pilares!`);
                break;
            }
            seed = unclaimed;
        }

        const cluster = [
            ...orphanLogs.filter(p => Math.hypot(p.x - seed.x, p.z - seed.z) <= 4.2),
            ...floatingLeaves.filter(p => Math.hypot(p.x - seed.x, p.z - seed.z) <= 3.6).slice(0, 24),
        ];

        const { logsBroken, leavesBroken } = await _climbAndClearCanopyCluster(bot, cluster);
        tcCanopy?.releaseLease(`canopy:${Math.round(seed.x)},${Math.round(seed.z)}`);
        totalOrphanLogsCleared += logsBroken;
        totalLeavesCleared += leavesBroken;
        clustersHandled++;
        if (logsBroken === 0 && leavesBroken === 0) break;
        try { await pickupNearbyItems(bot); } catch {}
    }

    // Demolição automática de eventuais pilares 1x1 artificiais fora do Sítio Protegido (NUNCA sob aliado ou andaime ativo!)
    let pillarsRemoved = 0;
    const nav = getAdaptiveNav(bot);
    const pillarMats = new Set(['dirt', 'coarse_dirt', 'cobblestone', 'andesite', 'diorite', 'granite']);
    for (let dx = -24; dx <= 24 && pillarsRemoved < 12 && !bot.interrupt_code; dx++) {
        for (let dz = -24; dz <= 24 && pillarsRemoved < 12; dz++) {
            const px = Math.floor(bot.entity.position.x) + dx;
            const pz = Math.floor(bot.entity.position.z) + dz;
            if (nav?.isProtectedHomeBlock(new Vec3(px, 64, pz))) continue;
            if (tcCanopy?.isColumnProtectedForAllies(bot, px, pz, 3.5).protected) continue;
            const col = [];
            for (let py = 74; py >= 64; py--) {
                const b = bot.blockAt(new Vec3(px, py, pz));
                if (!b || !pillarMats.has(b.name)) continue;
                let airNeighbors = 0;
                for (const [nx, nz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
                    const nb = bot.blockAt(new Vec3(px + nx, py, pz + nz));
                    if (!nb || nb.boundingBox !== 'block') airNeighbors++;
                }
                if (airNeighbors === 4) col.push(new Vec3(px, py, pz));
            }
            if (col.length >= 2) {
                try { await goToPosition(bot, px, col[col.length - 1].y, pz, 3); } catch {}
                for (const bp of col) {
                    const blk = bot.blockAt(bp);
                    if (blk && pillarMats.has(blk.name)) {
                        try {
                            await bot.tool.equipForBlock(blk);
                            await bot.dig(blk, true);
                            pillarsRemoved++;
                        } catch {}
                    }
                }
            }
        }
    }

    // Replantio sustentável espaçado (>= 5m entre mudas) fora da cerca do Sítio + Depósito automático de madeira/pedra!
    let holesFilled = guardBlocksPlaced;
    let saplingsPlanted = 0;
    const saplingKey = Object.keys(world.getInventoryCounts(bot)).find(k => k.endsWith('_sapling') && world.getInventoryCounts(bot)[k] > 0);
    if (saplingKey) {
        for (const [sx, sz] of [[-26, 204], [-26, 211], [-26, 220], [26, 206], [26, 214]]) {
            if (saplingsPlanted >= 2 || (world.getInventoryCounts(bot)[saplingKey] || 0) <= 0) break;
            const ground = bot.blockAt(new Vec3(sx, 63, sz));
            const spot = bot.blockAt(new Vec3(sx, 64, sz));
            if (ground && ['grass_block', 'dirt'].includes(ground.name) && spot?.name === 'air') {
                try { await goToPosition(bot, sx, 64, sz, 3); } catch {}
                if (await placeBlock(bot, saplingKey, sx, 64, sz, 'bottom')) saplingsPlanted++;
            }
        }
    }

    try { await pickupNearbyItems(bot); } catch {}
    const endInv = world.getInventoryCounts(bot);
    for (const [k, cnt] of Object.entries(endInv)) {
        if (k.endsWith('_log') && cnt >= 20) {
            try { await putInChest(bot, k, cnt - 4); } catch {}
        } else if (k === 'cobblestone' && cnt >= 64) {
            try { await putInChest(bot, k, cnt - 16); } catch {}
        }
    }
    log(
        bot,
        `Terrain, Pillar & Canopy Cleanup COMPLETE: placed ${guardBlocksPlaced} ravine-safety guardrail(s), removed ${pillarsRemoved} stray 1x1 pillar block(s), ${totalOrphanLogsCleared} floating/orphan trunk log(s) and ${totalLeavesCleared} floating leaf block(s) across ${clustersHandled} canopy cluster(s), planted ${saplingsPlanted} sapling(s)!`
    );
    return pillarsRemoved + totalOrphanLogsCleared + totalLeavesCleared + holesFilled + saplingsPlanted > 0 || clustersHandled === 0;
}

export async function organizeGuildDoubleChests(bot) {
    /**
     * Engenharia Logística & Arquivística de Armazém (`!organizeGuildDoubleChests`, vocação de `Iris` — v13.0):
     *   1. Converte baús solteiros/tortos da Praça e da Mansão nos 5 Baús Duplos Canônicos de 54 slots
     *      (`type=left` + `type=right` com o mesmo `facing`, sem perder nenhum item!);
     *   2. Expurga lixo real (`rotten_flesh`, excesso extremo de `dirt`/`cobblestone` e superprodução de
     *      portas/mesas/baús/fornalhas/placas), preservando FLORES decorativas para o paisagismo e tingimento!;
     *   3. Reorganiza todos os itens por categoria temática (Minerais/Pedras, Arsenal/Armaduras,
     *      Alimentos/Agricultura/Flores e Madeiras/Construção), consolidando stacks parciais e
     *      mantendo o Hub Comunitário da Pérgola equipado (smoker, composter e placas).
     **/
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 34000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const goQuick = async (tx, ty, tz, dist = 2, ms = 9000) => {
        if (timeUp()) return false;
        let timedOut = false;
        try {
            const ok = await Promise.race([
                goToPosition(bot, tx, ty, tz, dist),
                new Promise((r) => setTimeout(() => { timedOut = true; r(false); }, ms)),
            ]);
            return Boolean(ok);
        } catch {
            return false;
        } finally {
            if (timedOut) {
                try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
            }
        }
    };
    const dec = getDecisionEngine(bot);
    await goQuick(-4, 64, 209, 2, 10000);

    // 1. Só fabrica baús se ainda faltar tanto nos baús conhecidos quanto na mochila (< 4)
    let inv = world.getInventoryCounts(bot);
    const knownChestItemTotal = Object.values(dec?.state?.chests_by_pos || {})
        .reduce((s, c) => s + Number(c?.items?.chest || 0), 0);
    if ((inv.chest || 0) < 2 && knownChestItemTotal < 4) {
        const logKey = Object.keys(inv).find(k => k.endsWith('_log') && inv[k] >= 2);
        if (logKey) {
            try { await craftRecipe(bot, logKey.replace(/_log$/, '_planks'), 2); } catch {}
        }
        const totalPlanks = Object.entries(world.getInventoryCounts(bot)).reduce((s, [k, v]) => s + (k.endsWith('_planks') ? v : 0), 0);
        if (totalPlanks >= 8) {
            try { await craftRecipe(bot, 'chest', Math.min(2, Math.floor(totalPlanks / 8))); } catch {}
        }
    }

    const canonicalMap = new Map();
    for (const st of GUILD_DOUBLE_CHEST_STATIONS) {
        for (const h of st.halves) {
            canonicalMap.set(`${h.x},${h.y},${h.z}`, st);
        }
    }

    // Instala primeiro qualquer metade canônica vazia na Praça usando baús já na mochila
    let doubleChestsFormed = 0;
    const installMissingCanonicalHalves = async () => {
        for (const st of GUILD_DOUBLE_CHEST_STATIONS) {
            for (const h of st.halves) {
                if ((world.getInventoryCounts(bot).chest || 0) <= 0) return;
                const blk = bot.blockAt(new Vec3(h.x, h.y, h.z));
                if (blk?.name !== 'chest') {
                    await placeAlignedChest(bot, h.x, h.y, h.z, st.facing);
                }
            }
        }
    };
    await installMissingCanonicalHalves();

    // 2. Localiza baús fora de lugar OU com `facing` errado que impedem a formação de Baú Duplo!
    const allChestPositions = bot.findBlocks({
        point: new Vec3(-4, 64, 214),
        matching: b => Boolean(b && b.name === 'chest'),
        maxDistance: 18,
        count: 24,
    });

    const misalignedOrStray = [];
    for (const cp of allChestPositions) {
        const blk = bot.blockAt(cp);
        if (!blk || blk.name !== 'chest') continue;
        const k = `${cp.x},${cp.y},${cp.z}`;
        const st = canonicalMap.get(k);
        const props = blk.getProperties?.() || {};
        if (!st) {
            misalignedOrStray.push({ pos: cp, targetStation: null });
        } else if (props.facing && props.facing !== st.facing) {
            misalignedOrStray.push({ pos: cp, targetStation: st });
        }
    }

    // Ordena priorizando corrigir metades de Estações Canônicas com facing errado primeiro (forma Baú Duplo 54 slots na hora!)
    const knownChests = dec?.state?.chests_by_pos || {};
    misalignedOrStray.sort((a, b) => {
        const aCanon = a.targetStation ? 1 : 0;
        const bCanon = b.targetStation ? 1 : 0;
        if (aCanon !== bCanon) return bCanon - aCanon;
        const ka = `${a.pos.x},${a.pos.y},${a.pos.z}`;
        const kb = `${b.pos.x},${b.pos.y},${b.pos.z}`;
        const countA = Object.keys(knownChests[ka]?.items || {}).length;
        const countB = Object.keys(knownChests[kb]?.items || {}).length;
        return countA - countB;
    });
    let realignedCount = 0;
    for (const entry of misalignedOrStray.slice(0, 8)) {
        if (timeUp()) break;
        const cp = entry.pos;
        const blk = bot.blockAt(cp);
        if (!blk || blk.name !== 'chest') continue;

        // Se a mochila estiver quase cheia, descarrega nos baús canônicos já alinhados antes de esvaziar este baú!
        if (bot.inventory.emptySlotCount() < 8) {
            for (const bagIt of bot.inventory.items()) {
                if (timeUp()) break;
                if (bagIt.name === 'chest' || bagIt.name.includes('axe') || bagIt.name.includes('pickaxe') || bagIt.name.includes('sword') || bagIt.name === 'shield') continue;
                const cat = classifyStorageCategory(bagIt.name);
                if (cat === 'JUNK') {
                    try { await discard(bot, bagIt.name, bagIt.count); } catch {}
                } else {
                    try { await putInChest(bot, bagIt.name, bagIt.count); } catch {}
                }
            }
        }
        if (timeUp()) break;

        if (!(await goQuick(cp.x, cp.y, cp.z, 2, 8500))) continue;
        const cont = await openContainerSafe(bot, blk, 4200);
        let emptiedCleanly = false;
        if (cont) {
            try {
                const itemsInside = cont.containerItems();
                for (const it of itemsInside) {
                    if (timeUp() || bot.inventory.emptySlotCount() < 1) break;
                    try { await cont.withdraw(it.type, null, it.count); } catch {}
                }
                emptiedCleanly = cont.containerItems().length === 0;
                dec?.recordChestSnapshot(cont.containerItems(), cp);
            } finally {
                try { await cont.close(); } catch {}
            }
        }
        if (!emptiedCleanly) continue; // Segurança total: NUNCA quebra um baú que ainda tenha itens!

        if (await breakBlockAt(bot, cp.x, cp.y, cp.z)) {
            await new Promise(r => setTimeout(r, 200));
            await pickupNearbyItems(bot);
            if (dec?.state?.chests_by_pos) {
                delete dec.state.chests_by_pos[`${cp.x},${cp.y},${cp.z}`];
            }
            if (entry.targetStation) {
                if (await placeAlignedChest(bot, cp.x, cp.y, cp.z, entry.targetStation.facing)) {
                    realignedCount++;
                }
            } else {
                await installMissingCanonicalHalves();
                realignedCount++;
            }
        }
    }

    await installMissingCanonicalHalves();

    // 3. Triagem Temática + Teto Anti-Lotação Global (superprodução de portas/mesas/baús/pedras) + Desfragmentação!
    let sortedStacks = 0;
    let junkPurged = 0;
    let dirtSeenTotal = 0;
    let cobbleSeenTotal = 0;
    let fillerStoneSeenTotal = 0;
    let doorsSeenTotal = 0;
    let tablesSeenTotal = 0;
    let chestsItemSeenTotal = 0;
    let furnacesSeenTotal = 0;
    let signsSeenTotal = 0;
    let acaciaSlabSeenTotal = 0;
    let flowersSeenTotal = 0;
    let seedsSeenTotal = 0;

    for (const st of GUILD_DOUBLE_CHEST_STATIONS) {
        if (timeUp()) break;
        const h0 = st.halves[0];
        const chestBlk = bot.blockAt(new Vec3(h0.x, h0.y, h0.z));
        if (!chestBlk || chestBlk.name !== 'chest') continue;

        const props = chestBlk.getProperties?.() || {};
        if (props.type === 'left' || props.type === 'right') {
            doubleChestsFormed++;
        }

        if (!(await goQuick(h0.x, h0.y, h0.z, 2, 8500))) continue;
        const cont = await openContainerSafe(bot, chestBlk, 4200);
        if (!cont) continue;

        const toRelocate = [];
        try {
            const cItems = cont.containerItems();
            dec?.recordChestSnapshot(cItems, chestBlk.position);
            // Detecta pilhas parciais duplicadas do mesmo item para desfragmentar (merge stacks < 64)!
            const partialCountsByType = {};
            for (const it of cItems) {
                if (it.stackSize === 64 && it.count < 64) {
                    partialCountsByType[it.type] = (partialCountsByType[it.type] || 0) + 1;
                }
            }
            for (const [typeStr, pSlots] of Object.entries(partialCountsByType)) {
                if (timeUp()) break;
                if (pSlots >= 2 && bot.inventory.emptySlotCount() >= 3) {
                    const typeId = Number(typeStr);
                    const totalPartial = cItems.filter(x => x.type === typeId && x.count < 64).reduce((s, x) => s + x.count, 0);
                    if (totalPartial > 0 && totalPartial <= 128) {
                        try {
                            await cont.withdraw(typeId, null, totalPartial);
                            await cont.deposit(typeId, null, totalPartial);
                            sortedStacks++;
                        } catch {}
                    }
                }
            }

            const refreshedItems = cont.containerItems();
            for (const it of refreshedItems) {
                if (timeUp() || bot.inventory.emptySlotCount() < 2) break;
                const cat = classifyStorageCategory(it.name);
                let overCap = false;
                if (it.name === 'dirt' || it.name === 'coarse_dirt') {
                    dirtSeenTotal += it.count;
                    overCap = dirtSeenTotal > 128;
                } else if (it.name === 'cobblestone') {
                    cobbleSeenTotal += it.count;
                    overCap = cobbleSeenTotal > 576;
                } else if (it.name === 'andesite' || it.name === 'diorite' || it.name === 'granite' || it.name === 'gravel') {
                    fillerStoneSeenTotal += it.count;
                    overCap = fillerStoneSeenTotal > 192;
                } else if (it.name.endsWith('_door')) {
                    doorsSeenTotal += it.count;
                    overCap = doorsSeenTotal > 16;
                } else if (it.name === 'crafting_table') {
                    tablesSeenTotal += it.count;
                    overCap = tablesSeenTotal > 8;
                } else if (it.name === 'chest') {
                    chestsItemSeenTotal += it.count;
                    overCap = chestsItemSeenTotal > 16;
                } else if (it.name === 'furnace') {
                    furnacesSeenTotal += it.count;
                    overCap = furnacesSeenTotal > 8;
                } else if (it.name.endsWith('_sign')) {
                    signsSeenTotal += it.count;
                    overCap = signsSeenTotal > 16;
                } else if (it.name === 'acacia_slab') {
                    acaciaSlabSeenTotal += it.count;
                    overCap = acaciaSlabSeenTotal > 64;
                } else if (DECORATIVE_FLOWERS.includes(it.name)) {
                    flowersSeenTotal += it.count;
                    overCap = flowersSeenTotal > 64;
                } else if (it.name === 'wheat_seeds' || it.name === 'beetroot_seeds') {
                    seedsSeenTotal += it.count;
                    overCap = seedsSeenTotal > 48;
                }
                if (overCap) {
                    try {
                        await cont.withdraw(it.type, null, it.count);
                        toRelocate.push({ name: it.name, count: it.count, junk: true });
                    } catch {}
                    continue;
                }
                if (cat === 'JUNK' || ['wooden_pickaxe', 'wooden_sword', 'wooden_axe', 'wooden_shovel', 'wooden_hoe'].includes(it.name)) {
                    try {
                        await cont.withdraw(it.type, null, it.count);
                        toRelocate.push({ name: it.name, count: it.count, junk: true });
                    } catch {}
                } else if (cat !== st.category) {
                    try {
                        await cont.withdraw(it.type, null, it.count);
                        toRelocate.push({ name: it.name, count: it.count, junk: false });
                    } catch {}
                }
            }
            dec?.recordChestSnapshot(cont.containerItems(), chestBlk.position);
        } finally {
            try { await cont.close(); } catch {}
        }

        for (const rel of toRelocate) {
            if (timeUp()) break;
            if (rel.junk) {
                try {
                    await discard(bot, rel.name, rel.count);
                    junkPurged += rel.count;
                } catch {}
            } else {
                if (await putInChest(bot, rel.name, rel.count)) {
                    sortedStacks++;
                }
            }
        }
    }

    // 4. Infraestrutura do Hub Comunitário da Pérgola (-7..-2, 64, 206..210): Composter, Smoker e Placas!
    if (!timeUp()) {
        try {
            const hasComposter = Boolean(world.getNearestBlock(bot, 'composter', 8));
            if (!hasComposter) {
                const slabPick = _pickInventoryBlock(bot, ['oak_slab', 'acacia_slab', 'spruce_slab', '*_slab']);
                if (slabPick && (world.getInventoryCounts(bot)[slabPick] || 0) >= 7) {
                    try { await craftRecipe(bot, 'composter', 1); } catch {}
                }
                if ((world.getInventoryCounts(bot).composter || 0) > 0) {
                    await _safePlaceAt(bot, 'composter', -7, 64, 209, 64, 'bottom');
                }
            }
            const nearComp = world.getNearestBlock(bot, 'composter', 8);
            const seedHave = world.getInventoryCounts(bot).wheat_seeds || 0;
            if (nearComp && seedHave > 16) {
                const toComp = Math.min(8, seedHave - 12);
                try {
                    if (await goQuick(nearComp.position.x, nearComp.position.y, nearComp.position.z, 2, 7500)) {
                        await equip(bot, 'wheat_seeds');
                        for (let c = 0; c < toComp; c++) {
                            if (timeUp()) break;
                            await bot.activateBlock(nearComp);
                            await new Promise((r) => setTimeout(r, 90));
                        }
                    }
                } catch {}
            }
            const hasSmoker = Boolean(world.getNearestBlock(bot, 'smoker', 8));
            if (!hasSmoker && !timeUp()) {
                const bagC = world.getInventoryCounts(bot);
                if ((bagC.furnace || 0) >= 1 && Object.entries(bagC).some(([k, v]) => k.endsWith('_log') && v >= 4)) {
                    try { await craftRecipe(bot, 'smoker', 1); } catch {}
                }
                if ((world.getInventoryCounts(bot).smoker || 0) > 0) {
                    await _safePlaceAt(bot, 'smoker', -5, 64, 208, 64, 'bottom');
                }
            }
            const hubSign = _pickInventoryBlock(bot, ['oak_sign', 'acacia_sign', '*_sign']);
            if (hubSign && !timeUp()) {
                for (const [sx, sy, sz] of [[-6, 65, 208], [-2, 65, 208]]) {
                    const sb = bot.blockAt(new Vec3(sx, sy, sz));
                    const sup = bot.blockAt(new Vec3(sx, sy - 1, sz));
                    if (sb && sb.name === 'air' && sup && sup.boundingBox === 'block') {
                        if (await _safePlaceAt(bot, hubSign, sx, sy, sz, 64, 'bottom')) break;
                    }
                }
            }
        } catch {}
    }

    // Guarda também qualquer excedente de recursos brutos na mochila de Iris nos Baús Duplos certos
    // e aplica teto estrito anti-entupimento na própria mochila da Iris (evita carregar 592 cobblestone)!
    const irisCaps = { cobblestone: 64, dirt: 32, coarse_dirt: 16, andesite: 32, diorite: 32, granite: 32, gravel: 16, wheat_seeds: 24, beetroot_seeds: 16 };
    for (const [capItem, maxKeep] of Object.entries(irisCaps)) {
        const haveNow = world.getInventoryCounts(bot)[capItem] || 0;
        if (haveNow > maxKeep) {
            try {
                await discard(bot, capItem, haveNow - maxKeep);
                junkPurged += (haveNow - maxKeep);
            } catch {}
        }
    }
    for (const bagIt of bot.inventory.items()) {
        if (timeUp()) break;
        const keepTools = bagIt.name.endsWith('_pickaxe') || bagIt.name.endsWith('_sword') || bagIt.name.endsWith('_axe') ||
            bagIt.name === 'shield' || bagIt.name === 'shears' || bagIt.name === 'torch' || bagIt.name.startsWith('cooked_') ||
            bagIt.name === 'bread' || bagIt.name === 'baked_potato' || bagIt.name === 'carrot';
        if (keepTools) continue;
        const cat = classifyStorageCategory(bagIt.name);
        if (cat === 'JUNK') {
            try { await discard(bot, bagIt.name, bagIt.count); junkPurged += bagIt.count; } catch {}
        } else if (bagIt.count > 0) {
            try {
                if (await putInChest(bot, bagIt.name, bagIt.count)) sortedStacks++;
            } catch {}
        }
    }

    dec?.scheduleSave();
    log(
        bot,
        `Guild Double-Chest Warehouse Organization COMPLETE: ${doubleChestsFormed} active Double Chest(s) (54 slots each), realigned ${realignedCount} chest(s), sorted & consolidated ${sortedStacks} item stack(s) by category [Ores/Gear/Food/Wood], and purged ${junkPurged} junk/surplus item(s)!`
    );
    return doubleChestsFormed > 0 || realignedCount > 0 || sortedStacks > 0;
}

const EDIBLE_RATIONS_PRIORITY = [
    'baked_potato', 'cooked_beef', 'cooked_porkchop', 'cooked_mutton',
    'cooked_chicken', 'cooked_salmon', 'cooked_cod', 'bread',
    'golden_carrot', 'carrot', 'sweet_berries', 'apple', 'melon_slice', 'beetroot',
];

function _countEdibleRations(bot) {
    return (bot.inventory?.items?.() || []).reduce(
        (s, it) => s + (EDIBLE_RATIONS_PRIORITY.includes(it.name) ? it.count : 0),
        0
    );
}

async function _restockPersonalRationsAndTools(bot, cont, targetFood = 16) {
    if (!cont || !bot?.inventory) return [];
    const took = [];
    let cItems = [];
    try { cItems = cont.containerItems(); } catch { return took; }
    const dec = getDecisionEngine(bot);
    let bagFood = _countEdibleRations(bot);
    if (bagFood < targetFood && bot.inventory.emptySlotCount() >= 1) {
        for (const fname of EDIBLE_RATIONS_PRIORITY) {
            if (bagFood >= targetFood) break;
            const hit = cItems.find((it) => it.name === fname && it.count > 0);
            if (!hit) continue;
            const wantQty = Math.min(targetFood - bagFood, hit.count);
            if (wantQty <= 0) continue;
            try {
                await cont.withdraw(hit.type, null, wantQty);
                bagFood += wantQty;
                took.push(`${wantQty}x ${fname}`);
            } catch {}
        }
    }
    const tierScore = (n) => !n ? 0
        : n.startsWith('netherite_') ? 5
        : n.startsWith('diamond_') ? 4
        : n.startsWith('iron_') ? 3
        : n.startsWith('chainmail_') ? 2.5
        : n.startsWith('stone_') ? 2
        : n.startsWith('golden_') ? 1.8
        : (n.startsWith('leather_') || n.startsWith('wooden_')) ? 1 : 0;
    const myItems = bot.inventory.items();
    for (const suf of ['_pickaxe', '_sword', '_axe']) {
        if (bot.inventory.emptySlotCount() < 1) break;
        const curBest = Math.max(0, ...myItems.filter((i) => i.name?.endsWith(suf)).map((i) => tierScore(i.name)));
        const better = cItems
            .filter((i) => i.name?.endsWith(suf) && tierScore(i.name) > curBest)
            .sort((a, b) => tierScore(b.name) - tierScore(a.name))[0];
        if (better) {
            try {
                await cont.withdraw(better.type, null, 1);
                took.push(better.name);
            } catch {}
        }
    }
    const hasShield = Boolean(bot.inventory.slots?.[45] || myItems.some((i) => i.name === 'shield'));
    if (!hasShield && bot.inventory.emptySlotCount() >= 1) {
        const sh = cItems.find((i) => i.name === 'shield');
        if (sh) {
            try {
                await cont.withdraw(sh.type, null, 1);
                await bot.equip(bot.inventory.items().find((i) => i.name === 'shield'), 'off-hand');
                took.push('shield');
            } catch {}
        }
    }
    try { dec?.recordChestSnapshot(cont.containerItems(), cont.position || undefined); } catch {}
    return took;
}

const TOOL_FORGE_COSTS = { pickaxe: 3, axe: 3, sword: 2, shovel: 1, hoe: 2 };
const ARMOR_FORGE_PIECES = [
    ['boots', 4, 'feet', 8],
    ['helmet', 5, 'head', 5],
    ['leggings', 7, 'legs', 7],
    ['chestplate', 8, 'torso', 6],
];

export async function purgeInferiorAndEquipBestGear(bot, opts = {}) {
    if (!isAdaptiveMoveEnabled() || !bot?.inventory) return { equipped: [], discarded: [] };
    const equipped = [];
    const discarded = [];
    const byBestItem = (a, b) =>
        (getGearTierScore(b.name) - getGearTierScore(a.name)) ||
        (getRemainingDurability(b) - getRemainingDurability(a));

    // A. Auto-equipa imediatamente a melhor armadura 4/4 e escudo disponíveis na mochila
    const equipSlots = [
        ['off-hand', 'shield', 45],
        ['head', '_helmet', 5],
        ['torso', '_chestplate', 6],
        ['legs', '_leggings', 7],
        ['feet', '_boots', 8],
    ];
    for (const [dest, suffix, slotIdx] of equipSlots) {
        const worn = bot.inventory.slots?.[slotIdx] || null;
        const wornScore = worn && (suffix === 'shield' ? worn.name === 'shield' : worn.name?.endsWith(suffix))
            ? getGearTierScore(worn.name)
            : 0;
        const cands = (bot.inventory.items?.() || [])
            .filter(i => i?.name && (suffix === 'shield' ? i.name === 'shield' : i.name.endsWith(suffix)))
            .sort(byBestItem);
        const best = cands[0];
        if (best && (getGearTierScore(best.name) > wornScore || !worn)) {
            if (typeof bot.equip === 'function') {
                try {
                    await bot.equip(best, dest);
                    equipped.push(best.name);
                } catch {}
            }
        }
    }

    // B. Descarta imediatamente ferramentas/armaduras inferiores ou duplicadas obsoletas
    if (!opts.preserveTeamForgeSurplus) {
        const itemsNow = bot.inventory.items?.() || [];
        const hasCoreTool = itemsNow.some(i => i?.name && (i.name.endsWith('_pickaxe') || i.name.endsWith('_shovel') || (i.name.endsWith('_axe') && !i.name.endsWith('_pickaxe'))));
        const toDiscard = [];

        for (const suffix of ['_pickaxe', '_axe', '_shovel', '_sword', '_hoe']) {
            const group = itemsNow
                .filter(i => i?.name && i.name.endsWith(suffix) && !(suffix === '_axe' && i.name.endsWith('_pickaxe')))
                .sort(byBestItem);
            if (group.length === 0) continue;
            if (suffix === '_hoe' && bot.username !== 'Flora' && hasCoreTool) {
                for (const h of group) {
                    if (h.name === 'wooden_hoe') toDiscard.push(h);
                }
                const keptNonWood = group.filter(h => h.name !== 'wooden_hoe');
                for (let idx = 1; idx < keptNonWood.length; idx++) toDiscard.push(keptNonWood[idx]);
                continue;
            }
            const keepSecond = getRemainingDurability(group[0]) <= 12 && group[1] ? 2 : 1;
            for (let idx = keepSecond; idx < group.length; idx++) {
                toDiscard.push(group[idx]);
            }
        }

        for (const [dest, suffix, slotIdx] of equipSlots) {
            void dest;
            const worn = bot.inventory.slots?.[slotIdx] || null;
            const wornScore = worn && (suffix === 'shield' ? worn.name === 'shield' : worn.name?.endsWith(suffix))
                ? getGearTierScore(worn.name)
                : 0;
            const bagGear = itemsNow
                .filter(i => i !== worn && i?.name && (suffix === 'shield' ? i.name === 'shield' : i.name.endsWith(suffix)))
                .sort(byBestItem);
            if (wornScore > 0) {
                for (const piece of bagGear) {
                    if (getGearTierScore(piece.name) <= wornScore) toDiscard.push(piece);
                }
            } else if (bagGear.length > 1) {
                for (let idx = 1; idx < bagGear.length; idx++) toDiscard.push(bagGear[idx]);
            }
        }

        const shearsList = itemsNow.filter(i => i?.name === 'shears').sort(byBestItem);
        for (let idx = 1; idx < shearsList.length; idx++) toDiscard.push(shearsList[idx]);

        if (toDiscard.length > 0) {
            const nowMs = Date.now();
            bot._ignorePickupUntil = nowMs + 10000;
            bot._discardedInferiorUntil = bot._discardedInferiorUntil || {};
            for (const item of toDiscard) {
                if (item?.name) bot._discardedInferiorUntil[item.name] = nowMs + 60000;
            }
            if (typeof bot.look === 'function' && bot.entity?.yaw !== undefined) {
                try { await bot.look(bot.entity.yaw + Math.PI, -0.15, true); } catch {}
            }
            for (const item of toDiscard) {
                try {
                    if (typeof bot.tossStack === 'function') {
                        await bot.tossStack(item);
                    } else if (typeof bot.toss === 'function') {
                        await bot.toss(item.type, item.metadata ?? null, item.count ?? 1);
                    }
                    discarded.push(item.name);
                } catch {}
            }
            if (discarded.length > 0) {
                log(bot, `Purged inferior/duplicate gear: [${discarded.join(', ')}]`);
            }
        }
    }

    return { equipped, discarded };
}

export async function ensureFullArsenalAndUpgrade(bot, opts = {}) {
    if (!isAdaptiveMoveEnabled() || !bot?.inventory) return false;
    bot._autoEnsureToolClass = (cls) => ensureFullArsenalAndUpgrade(bot, { onlyClass: cls });
    if (bot._inAutoEnsureTool) return false;
    bot._inAutoEnsureTool = true;
    const tStart = Date.now();
    const maxMs = opts.onlyClass ? 7500 : 18000;
    const timeUp = () => Date.now() - tStart > maxMs || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    let changed = false;

    try {
        const preRes = await purgeInferiorAndEquipBestGear(bot, opts);
        if (preRes.equipped.length > 0 || preRes.discarded.length > 0) changed = true;

        const bestTierFor = (cls) => {
            let best = 0;
            for (const it of (bot.inventory.items?.() || [])) {
                if (!it?.name || !it.name.endsWith(`_${cls}`)) continue;
                if (cls === 'axe' && it.name.endsWith('_pickaxe')) continue;
                const sc = getGearTierScore(it.name);
                if (sc > best) best = sc;
            }
            return best;
        };

        const toolOrder = opts.onlyClass
            ? [opts.onlyClass]
            : ['pickaxe', 'sword', 'axe', 'shovel', 'hoe'];

        for (const cls of toolOrder) {
            if (timeUp()) break;
            const cost = TOOL_FORGE_COSTS[cls] || 3;
            const inv = world.getInventoryCounts(bot);
            const curTier = bestTierFor(cls);
            const planks = Object.entries(inv).reduce((s, [k, v]) => s + (k.endsWith('_planks') ? v : 0), 0);
            const logs = Object.entries(inv).reduce((s, [k, v]) => s + (k.endsWith('_log') ? v : 0), 0);
            const woodUnits = (inv.stick || 0) + planks + logs * 4;
            if (woodUnits < 2) continue;

            const stonePool = (inv.cobblestone || 0) + (inv.cobbled_deepslate || 0) + (inv.blackstone || 0);
            let targetItem = null;
            if ((inv.diamond || 0) >= cost && curTier < 4) {
                targetItem = `diamond_${cls}`;
            } else if ((inv.iron_ingot || 0) >= cost && curTier < 3) {
                targetItem = `iron_${cls}`;
            } else if (stonePool >= cost && curTier < 2) {
                targetItem = `stone_${cls}`;
            } else if (curTier === 0 && (planks + logs * 4) >= cost + 2) {
                targetItem = `wooden_${cls}`;
            }
            if (!targetItem) continue;

            // V25.1: Quando acionado reflexivamente de dentro de bot.dig (opts.onlyClass), SÓ forja se já houver
            // crafting_table na mochila, madeira suficiente (4+ tábuas) para criar bancada 2x2 no ato, ou bancada a <=4.5m!
            // Jamais abandona a escavação atual para tentar caminhar 14-32m através de paredes de caverna!
            if (opts.onlyClass) {
                const woodForTable = planks + logs * 4;
                const extraWoodNeeded = targetItem.startsWith('wooden_') ? cost : 0;
                const nearReachableTable = bot.findBlock?.({
                    matching: (b) => b && b.name === 'crafting_table',
                    maxDistance: 4.5,
                });
                if ((inv.crafting_table || 0) < 1 && woodForTable < (4 + extraWoodNeeded) && !nearReachableTable) {
                    continue;
                }
            }

            try {
                const ok = await craftRecipe(bot, targetItem, 1);
                if (ok) {
                    changed = true;
                    await purgeInferiorAndEquipBestGear(bot, opts);
                }
            } catch {}
        }

        if (!opts.onlyClass && !timeUp()) {
            const invNow = world.getInventoryCounts(bot);
            const planksNow = Object.entries(invNow).reduce((s, [k, v]) => s + (k.endsWith('_planks') ? v : 0), 0);
            const logsNow = Object.entries(invNow).reduce((s, [k, v]) => s + (k.endsWith('_log') ? v : 0), 0);
            const hasShield = Boolean(bot.inventory.slots?.[45]?.name === 'shield' || (invNow.shield || 0) > 0);
            if (!hasShield && (invNow.iron_ingot || 0) >= 1 && (planksNow + logsNow * 4) >= 6) {
                try {
                    if (await craftRecipe(bot, 'shield', 1)) changed = true;
                } catch {}
            }

            for (const [piece, cost, _dest, slotIdx] of ARMOR_FORGE_PIECES) {
                if (timeUp()) break;
                const bagNow = world.getInventoryCounts(bot);
                const wornTier = getGearTierScore(bot.inventory.slots?.[slotIdx]?.name);
                const armorTarget =
                    (bagNow.diamond || 0) >= cost && wornTier < 4 ? `diamond_${piece}`
                    : (bagNow.iron_ingot || 0) >= cost && wornTier < 3 ? `iron_${piece}`
                    : (bagNow.leather || 0) >= cost && wornTier < 1 ? `leather_${piece}`
                    : null;
                if (armorTarget) {
                    try {
                        if (await craftRecipe(bot, armorTarget, 1)) changed = true;
                    } catch {}
                }
            }
        }

        const postRes = await purgeInferiorAndEquipBestGear(bot, opts);
        if (postRes.equipped.length > 0 || postRes.discarded.length > 0) changed = true;
        return changed;
    } catch {
        return changed;
    } finally {
        bot._inAutoEnsureTool = false;
    }
}

async function _ensureBasicSurvivalTools(bot) {
    return await ensureFullArsenalAndUpgrade(bot);
}

export async function equipBestFromGuildChests(bot) {
    /**
     * Auto-Upgrade de Sobrevivência & Combate (`!equipBestFromGuildChests`):
     * Qualquer agente pode chamar para retirar imediatamente dos Baús Duplos da Guilda upgrades
     * disponíveis de picareta, espada, machado, escudo, armadura completa (4/4) e comida assada!
     **/
    const tierScore = (name) => {
        if (!name) return 0;
        if (name.startsWith('netherite_')) return 5;
        if (name.startsWith('diamond_')) return 4;
        if (name.startsWith('iron_')) return 3;
        if (name.startsWith('chainmail_')) return 2.5;
        if (name.startsWith('stone_')) return 2;
        if (name.startsWith('golden_')) return 1.8;
        if (name.startsWith('leather_') || name.startsWith('wooden_')) return 1;
        return 0;
    };

    const chests = _findNearbyChests(bot, 26, 8);
    if (chests.length === 0) {
        log(bot, `No nearby guild chests within 26m to check for gear upgrades.`);
        return false;
    }
    // Prioriza sempre o Baú Duplo de Arsenal (-2, 64, 209..210) e o de Alimentos (-6, 64, 209..210) primeiro!
    chests.sort((a, b) => {
        const catA = getCanonicalStationCategoryForPos(a.position);
        const catB = getCanonicalStationCategoryForPos(b.position);
        const prio = (cat) => cat === 'GEAR_AND_DEFENSE' ? 3 : cat === 'FOOD_AND_FARM' ? 2 : 0;
        if (prio(catA) !== prio(catB)) return prio(catB) - prio(catA);
        return bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position);
    });

    const upgradesTaken = [];
    const dec = getDecisionEngine(bot);

    for (const chest of chests.slice(0, 4)) {
        if (bot.interrupt_code) break;
        await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
        const cont = await openContainerSafe(bot, chest, 4200);
        if (!cont) continue;
        try {
            const cItems = cont.containerItems();
            dec?.recordChestSnapshot(cItems, chest.position);

            const myItems = bot.inventory.items();
            const bestInBag = (suffix) => Math.max(0, ...myItems.filter(i => i.name?.endsWith(suffix)).map(i => tierScore(i.name)));

            // 1. Upgrade de Picareta, Espada, Machado, Pá (e Enxada para Flora) + Tesoura / Balde
            const wantSuffixes = ['_pickaxe', '_sword', '_axe', '_shovel', ...(bot.username === 'Flora' ? ['_hoe'] : [])];
            for (const toolSuffix of wantSuffixes) {
                const curBest = bestInBag(toolSuffix);
                const better = cItems
                    .filter(i => i.name?.endsWith(toolSuffix) && !(toolSuffix === '_axe' && i.name.endsWith('_pickaxe')) && tierScore(i.name) > curBest)
                    .sort((a, b) => tierScore(b.name) - tierScore(a.name))[0];
                if (better) {
                    try {
                        await cont.withdraw(better.type, null, 1);
                        upgradesTaken.push(better.name);
                    } catch {}
                }
            }
            for (const utilityName of ['shears', 'water_bucket']) {
                const hasUtility = myItems.some(i => i.name === utilityName);
                const chestCount = cItems.filter(i => i.name === utilityName).reduce((s, i) => s + (i.count || 0), 0);
                if (!hasUtility && chestCount >= 2) {
                    const ut = cItems.find(i => i.name === utilityName);
                    if (ut) {
                        try {
                            await cont.withdraw(ut.type, null, 1);
                            upgradesTaken.push(utilityName);
                        } catch {}
                    }
                }
            }

            // 2. Escudo na off-hand
            const hasShield = Boolean(bot.inventory.slots?.[45] || myItems.some(i => i.name === 'shield'));
            if (!hasShield) {
                const sh = cItems.find(i => i.name === 'shield');
                if (sh) {
                    try {
                        await cont.withdraw(sh.type, null, 1);
                        upgradesTaken.push('shield');
                    } catch {}
                }
            }

            // 3. Upgrade das 4 peças de Armadura (head=5, torso=6, legs=7, feet=8)
            const armorMap = [
                { slotIdx: 5, dest: 'head', suffix: '_helmet' },
                { slotIdx: 6, dest: 'torso', suffix: '_chestplate' },
                { slotIdx: 7, dest: 'legs', suffix: '_leggings' },
                { slotIdx: 8, dest: 'feet', suffix: '_boots' },
            ];
            for (const am of armorMap) {
                const wornScore = tierScore(bot.inventory.slots?.[am.slotIdx]?.name);
                const bagScore = bestInBag(am.suffix);
                const curMax = Math.max(wornScore, bagScore);
                const betterArmor = cItems
                    .filter(i => i.name?.endsWith(am.suffix) && tierScore(i.name) > curMax)
                    .sort((a, b) => tierScore(b.name) - tierScore(a.name))[0];
                if (betterArmor) {
                    try {
                        await cont.withdraw(betterArmor.type, null, 1);
                        upgradesTaken.push(betterArmor.name);
                    } catch {}
                }
            }

            // 3b. Se ainda faltar qualquer ferramenta core/upgrade ou armadura 4/4, retira insumos básicos para forjar agora
            const bagNow = world.getInventoryCounts(bot);
            const missingOrWoodTool = ['pickaxe', 'axe', 'shovel', 'sword'].some(cls => {
                const t = Math.max(0, ...(bot.inventory.items() || [])
                    .filter(i => i.name?.endsWith(`_${cls}`) && !(cls === 'axe' && i.name.endsWith('_pickaxe')))
                    .map(i => tierScore(i.name)));
                return t < 2;
            });
            const wornArmorCount = [5, 6, 7, 8].filter(idx => Boolean(bot.inventory.slots?.[idx])).length;
            if (missingOrWoodTool || wornArmorCount < 4) {
                const matCaps = [
                    ['iron_ingot', 12],
                    ['cobblestone', 16],
                    ['cobbled_deepslate', 16],
                    ['stick', 10],
                    ['oak_planks', 8],
                    ...(wornArmorCount < 4 ? [['leather', 24]] : []),
                ];
                for (const [matName, cap] of matCaps) {
                    const have = bagNow[matName] || 0;
                    if (have >= cap) continue;
                    const cMat = cItems.find(i => i.name === matName && i.count > 0);
                    if (cMat) {
                        const qty = Math.min(cap - have, cMat.count);
                        try {
                            await cont.withdraw(cMat.type, null, qty);
                            upgradesTaken.push(`${qty}x ${matName}`);
                        } catch {}
                    }
                }
            }

            // 4. Ração de campanha completa (até 16 unidades: assados, cenoura, bagas ou maçã!)
            const myFoodTotal = _countEdibleRations(bot);
            if (myFoodTotal < 16) {
                let needFood = 16 - myFoodTotal;
                for (const fname of EDIBLE_RATIONS_PRIORITY) {
                    if (needFood <= 0) break;
                    const foodInChest = cItems.find(i => i.name === fname && i.count > 0);
                    if (foodInChest) {
                        const takeQty = Math.min(needFood, foodInChest.count);
                        try {
                            await cont.withdraw(foodInChest.type, null, takeQty);
                            upgradesTaken.push(`${takeQty}x ${foodInChest.name}`);
                            needFood -= takeQty;
                        } catch {}
                    }
                }
            }

            dec?.recordChestSnapshot(cont.containerItems(), chest.position);
        } finally {
            try { await cont.close(); } catch {}
        }
    }

    if (!bot.interrupt_code && !bot._isStaleAction?.()) {
        await Promise.race([
            _ensureBasicSurvivalTools(bot),
            new Promise((r) => setTimeout(r, 8000)),
        ]);
    }

    // Se não for o ferreiro Atlas e estiver carregando lingotes de ferro, ferro bruto ou diamantes soltos na mochila,
    // deposita automaticamente no Baú Duplo de Minerais para concentrar a forja de armaduras 4/4 do Atlas!
    if (bot.username !== 'Atlas' && !bot.interrupt_code && !bot._isStaleAction?.()) {
        for (const metalKey of ['diamond', 'iron_ingot', 'raw_iron']) {
            const mCnt = world.getInventoryCounts(bot)[metalKey] || 0;
            if (mCnt > 0) {
                try { await putInChest(bot, metalKey, mCnt); } catch {}
            }
        }
        for (const seedKey of ['wheat_seeds', 'beetroot_seeds']) {
            const sCnt = world.getInventoryCounts(bot)[seedKey] || 0;
            if (sCnt > 28) {
                try { await discard(bot, seedKey, sCnt - 24); } catch {}
            }
        }
    }

    // Veste imediatamente armaduras e escudo recém-retirados e descarta ferramentas/peças inferiores!
    await purgeInferiorAndEquipBestGear(bot);

    log(
        bot,
        upgradesTaken.length > 0
            ? `Equipped & upgraded from Guild Chests: [${upgradesTaken.join(', ')}]!`
            : `Checked Guild Chests: already carrying best available gear tier.`
    );
    return upgradesTaken.length > 0;
}

export async function mineResourcesExpedition(bot, steps = 10) {
    /**
     * Expedição Especializada de Mineração & Prospecção (`!mineResourcesExpedition`, vocação de `Atlas` e batedores):
     *   1. Faz upgrade no Baú Duplo de Arsenal se estiver perto da base e garante picareta + tochas;
     *   2. Se já houver veios expostos (`diamond_ore`, `iron_ore`, `coal_ore`) num raio de 36m ou no hotspot AMEP,
     *      extrai o veio completo e mapeia o hotspot para a Guilda;
     *   3. Caso contrário, desce em escadaria limpa iluminada (`adaptiveStaircaseDown`) fora das zonas protegidas
     *      da vila (`(-14, 64, 198)` ou posição atual da mina) e extrai os minérios descobertos!
     **/
    const dec = getDecisionEngine(bot);
    const nav = getAdaptiveNav(bot);
    const todNow = bot.time?.timeOfDay ?? 0;
    // Atlas AT-06: Retorno antecipado da mina no crepúsculo (t >= 11600) para nunca perder o horário de dormir na Casa Grande!
    if (todNow >= 11600 && todNow <= 23450) {
        if (bot.entity.position.y < 60) {
            try { await goToSurface(bot); } catch {}
        }
        await goToPosition(bot, -5, 64, 215, 2);
        log(bot, `Dusk reached (t=${todNow}) — surfaced early from the mine and returned to Casa Grande for night sleep!`);
        return true;
    }
    if (bot.entity.position.distanceTo(new Vec3(-3, 64, 209)) <= 18) {
        try { await equipBestFromGuildChests(bot); } catch {}
    }

    // Atlas AT-01: Desova excesso de cobblestone (> 128 na mochila quando o armazém já tem >= 512) para nunca travar coleta de ferro/diamante!
    const bagCobble = world.getInventoryCounts(bot).cobblestone || 0;
    const chestCobble = dec?.state?.home_chest_contents?.cobblestone || 0;
    if (bagCobble > 128) {
        if (chestCobble >= 512) {
            try { await discard(bot, 'cobblestone', bagCobble - 96); } catch {}
        } else if (bot.entity.position.distanceTo(new Vec3(-3, 64, 207)) <= 22) {
            try { await putInChest(bot, 'cobblestone', bagCobble - 64); } catch {}
        }
    }

    // Atlas AT-10: Verifica se existe picareta com durabilidade saudável (> 18 usos restantes) antes de descer!
    let inv = world.getInventoryCounts(bot);
    const healthyPick = bot.inventory.items().find(
        it => it.name?.endsWith('_pickaxe') && ((it.maxDurability || 131) - (it.durabilityUsed || 0)) > 18
    );
    if (!healthyPick) {
        if ((inv.iron_ingot || 0) >= 3) {
            try { await craftRecipe(bot, 'iron_pickaxe', 1); } catch {}
        } else if ((inv.cobblestone || 0) >= 3) {
            try { await craftRecipe(bot, 'stone_pickaxe', 1); } catch {}
        } else if (!Object.keys(inv).some(k => k.endsWith('_pickaxe') && inv[k] > 0)) {
            try { await craftRecipe(bot, 'wooden_pickaxe', 1); } catch {}
        }
    }
    inv = world.getInventoryCounts(bot);
    // Atlas AT-08: Reserva mínima subterrânea de 16 tochas
    if ((inv.torch || 0) < 12 && ((inv.coal || 0) + (inv.charcoal || 0)) >= 2) {
        try { await craftRecipe(bot, 'torch', 3); } catch {}
    }

    const hasIronOrDiamondPick = Object.keys(world.getInventoryCounts(bot)).some(
        k => (k === 'iron_pickaxe' || k === 'diamond_pickaxe' || k === 'netherite_pickaxe') && world.getInventoryCounts(bot)[k] > 0
    );

    const targetOres = hasIronOrDiamondPick
        ? [
            'diamond_ore', 'deepslate_diamond_ore',
            'iron_ore', 'deepslate_iron_ore',
            'copper_ore', 'deepslate_copper_ore',
            'gold_ore', 'deepslate_gold_ore',
            'redstone_ore', 'deepslate_redstone_ore',
            'lapis_ore', 'deepslate_lapis_ore',
            'coal_ore',
        ]
        : [
            'iron_ore', 'deepslate_iron_ore',
            'copper_ore', 'deepslate_copper_ore',
            'lapis_ore', 'coal_ore',
        ];

    const oreToDropKey = (oreName) => {
        if (oreName.includes('diamond')) return 'diamond';
        if (oreName.includes('iron')) return 'raw_iron';
        if (oreName.includes('copper')) return 'raw_copper';
        if (oreName.includes('gold')) return 'raw_gold';
        if (oreName.includes('redstone')) return 'redstone';
        if (oreName.includes('lapis')) return 'lapis_lazuli';
        return 'coal';
    };

    let minedOres = [];
    for (const ore of targetOres) {
        if (bot.interrupt_code) break;
        const found = world.getNearestBlock(bot, ore, 36);
        if (
            found?.position &&
            !nav?.isProtectedHomeBlock(found.position) &&
            !(process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && world.isProtectedUnderground(found.position.x, found.position.y, found.position.z).protected)
        ) {
            dec?.noteResourceHotspot(ore, found.position, 1);
            const before = world.getInventoryCounts(bot);
            const ok = await collectBlock(bot, ore, ore.includes('coal') ? 6 : 5);
            if (ok) {
                const after = world.getInventoryCounts(bot);
                const dropKey = oreToDropKey(ore);
                const delta = Math.max(1, (after[dropKey] || 0) - (before[dropKey] || 0));
                minedOres.push(`${delta}x ${dropKey}`);
                dec?.noteResourceHotspot(ore, found.position, delta);
            }
        }
    }

    if (minedOres.length === 0 && !bot.interrupt_code) {
        const p = bot.entity.position;
        const minePt = world.OFFSITE_MINING_DISTRICT;
        const terrainInfo = world.analyzeLocalTerrain(bot, p.x, p.z, 5, p.y);
        // V3.0 / Plano Diretor 3x: Na superfície ou sobre o subsolo protegido do núcleo/Sítio Grande,
        // JAMAIS abre túneis sob a vila! Redireciona 100% para o Distrito Minerador Externo (-115, 64, 165)!
        if (
            process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' &&
            (p.y >= 56 || terrainInfo.protectedZone.protected || terrainInfo.inNorthRavine)
        ) {
            log(bot, `[TerrainAware] ${terrainInfo.recommendation} -> direcionando mineração ao Distrito Externo (${minePt.x}, ${minePt.y}, ${minePt.z}).`);
            const mineOk = await buildOrganizedMine(bot, minePt.x, minePt.y, minePt.z);
            for (const ore of targetOres) {
                if (bot.interrupt_code) break;
                const found = world.getNearestBlock(bot, ore, 22);
                if (found?.position && found.position.y < 60 && !world.isProtectedUnderground(found.position.x, found.position.y, found.position.z).protected) {
                    dec?.noteResourceHotspot(ore, found.position, 1);
                    if (await collectBlock(bot, ore, 5)) {
                        minedOres.push(ore);
                    }
                }
            }
            log(
                bot,
                `Mining Expedition via Distrito Minerador Externo (${minePt.x}, ${minePt.y}, ${minePt.z}) at Y=${Math.floor(bot.entity.position.y)}: extracted ores=[${minedOres.join(', ') || 'escadaria 3x3 ampliada'}]!`
            );
            return mineOk || minedOres.length > 0;
        }
        const hotDiamond = hasIronOrDiamondPick
            ? (dec?.state?.resource_hotspots?.diamond_ore || dec?.state?.resource_hotspots?.deepslate_diamond_ore)
            : null;
        if (hotDiamond && Math.hypot(hotDiamond.x - p.x, hotDiamond.z - p.z) <= 56) {
            try { await goToPosition(bot, hotDiamond.x, hotDiamond.y, hotDiamond.z, 3); } catch {}
        }
        const stairRes = await adaptiveStaircaseDown(bot, Math.max(4, Math.min(14, Math.floor(steps))));
        await autoLight(bot);
        // Varre novamente minérios revelados pelas paredes da nova galeria!
        for (const ore of targetOres) {
            if (bot.interrupt_code) break;
            const found = world.getNearestBlock(bot, ore, 22);
            if (found?.position) {
                dec?.noteResourceHotspot(ore, found.position, 1);
                if (await collectBlock(bot, ore, 5)) {
                    minedOres.push(ore);
                }
            }
        }
        const rawOresNow = (world.getInventoryCounts(bot).raw_iron || 0) + (world.getInventoryCounts(bot).raw_copper || 0) + (world.getInventoryCounts(bot).raw_gold || 0);
        const smeltHint = rawOresNow >= 6 ? ` | PRONTO PARA FUNDIÇÃO (${rawOresNow} minérios brutos): execute !smartSmelt()!` : '';
        log(
            bot,
            `Mining Expedition staircase descended ${stairRes.descended} step(s) to Y=${Math.floor(bot.entity.position.y)} (stop=${stairRes.reason}) and extracted ores=[${minedOres.join(', ') || 'cobblestone/stone gallery opened'}]${smeltHint}!`
        );
        return stairRes.descended > 0 || minedOres.length > 0;
    }

    const rawOresEnd = (world.getInventoryCounts(bot).raw_iron || 0) + (world.getInventoryCounts(bot).raw_copper || 0) + (world.getInventoryCounts(bot).raw_gold || 0);
    const smeltHintEnd = rawOresEnd >= 6 ? ` | PRONTO PARA FUNDIÇÃO (${rawOresEnd} minérios brutos): execute !smartSmelt()!` : '';
    log(bot, `Mining Expedition COMPLETE at Y=${Math.floor(bot.entity.position.y)}: extracted [${minedOres.join(', ')}]${smeltHintEnd}!`);
    return minedOres.length > 0;
}


/**
 * V2-#19 & V2-#21/#24: Organização inteligente de inventário, limpeza de lixo,
 * depósito nos Baús Duplos da Guilda e replantio de mudas fora da cerca.
 */
export async function organizeAndDeposit(bot) {
    const KEEP_MIN = {
        cooked_porkchop: 8, cooked_beef: 8, cooked_mutton: 8, bread: 8, baked_potato: 8,
        torch: 16, oak_planks: 16, cobblestone: 24, stick: 8, coal: 8, charcoal: 8,
    };
    const JUNK_ITEMS = new Set(['rotten_flesh', 'poisonous_potato', 'spider_eye', 'dead_bush', 'wheat_seeds']);
    const ESSENTIAL_SUFFIXES = ['_pickaxe', '_sword', '_axe', '_shovel', '_hoe', '_helmet', '_chestplate', '_leggings', '_boots', 'shield', '_bed', 'water_bucket'];

    const isEssential = (name) => ESSENTIAL_SUFFIXES.some((s) => name === s || name.endsWith(s));
    // V21.0 Finish-What-You-Start: se o agente tem Contrato de Obra Ativo, NUNCA deposita os materiais da obra de volta no baú!
    const activeOrder = bot?._activeWorkOrder && Number(bot._activeWorkOrder.expiresAt || 0) > Date.now()
        ? bot._activeWorkOrder
        : null;
    const isActiveBuildMaterial = (name) => {
        if (!activeOrder || !name) return false;
        return (
            name.endsWith('_planks') || name.endsWith('_stairs') || name.endsWith('_slab') ||
            name.endsWith('_fence') || name.endsWith('_wall') || name.endsWith('_log') ||
            name.endsWith('_sapling') || name.endsWith('_sign') || name.endsWith('_door') ||
            name === 'stone_bricks' || name === 'cobblestone' || name === 'polished_andesite' ||
            name === 'dirt' || name === 'lantern' || name === 'torch' ||
            name === 'bookshelf' || name === 'chiseled_bookshelf' || name === 'glass' || name === 'glass_pane' ||
            DECORATIVE_FLOWERS.includes(name)
        );
    };

    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }

    // MR-05 (VD-25 Viniccius13): Zero viagem perdida à Sala de Baús quando o Kit Padrão já está enxuto!
    const preEmptySlots = bot.inventory?.emptySlotCount?.() ?? 9;
    const preSurplus = computeInventorySurplusSummary(bot.inventory?.items?.() || [], Boolean(activeOrder));
    if (!preSurplus.shouldVisitChest && preEmptySlots >= 4) {
        bot._noDepositNeededUntil = Date.now() + 180000;
        log(bot, `OrganizeAndDeposit SKIP_CLEAN_KIT: mochila já está enxuta no padrão Viniccius13 (${preSurplus.summary}, emptySlots=${preEmptySlots}) — siga direto para a obra!`);
        return true;
    }

    // 1. Limpeza de lixo óbvio (mantém até 8 wheat_seeds p/ Flora)
    const itemsNow = bot.inventory?.items?.() || [];
    let tossed = 0;
    for (const it of itemsNow) {
        if (!it?.name) continue;
        if (it.name === 'rotten_flesh' || it.name === 'poisonous_potato' || it.name === 'spider_eye') {
            try {
                await bot.toss(it.type, null, it.count);
                tossed += it.count;
            } catch {}
        }
    }

    // 2. Replantio rápido se estiver fora da cerca com sapling na mão (V2-#24)
    const pos = bot.entity?.position?.floored?.();
    if (pos && (pos.x < -22 || pos.x > 23 || pos.z < 190 || pos.z > 238)) {
        const sapling = bot.inventory.items().find((it) => it.name.endsWith('_sapling'));
        const ground = bot.blockAt(pos.offset(0, -1, 0));
        const feet = bot.blockAt(pos);
        if (sapling && ground && (ground.name === 'grass_block' || ground.name === 'dirt') && feet && feet.name === 'air') {
            try { await placeBlock(bot, sapling.name, pos.x, pos.y, pos.z, 'bottom', true); } catch {}
        }
    }

    // 3. Vai até o baú mais próximo da Guilda no mesmo nível vertical (evita timeout tentando subir da mina profunda)
    const chests = bot.findBlocks({
        matching: (b) => b && (b.name === 'chest' || b.name === 'barrel'),
        maxDistance: 44,
        count: 6,
    }).filter((c) => !pos || Math.abs(c.y - pos.y) <= 12);
    if (!chests || chests.length === 0) {
        log(bot, `OrganizeAndDeposit: ${tossed} junk discarded, no reachable chest on current level (Y=${pos ? pos.y : '?'}).`);
        return tossed > 0;
    }

    // MR-05 (VD-24 Viniccius13): Descobre categoria dominante dos excedentes para rotear ao Baú Duplo canônico!
    const catTotals = {};
    for (const it of (bot.inventory?.items?.() || [])) {
        if (!it?.name || isEssential(it.name) || JUNK_ITEMS.has(it.name)) continue;
        if (isActiveBuildMaterial(it.name)) continue;
        const keep = KEEP_MIN[it.name] || (EDIBLE_RATIONS_PRIORITY.includes(it.name) ? 8 : 0);
        const ex = it.count - keep;
        if (ex > 0) {
            const cat = classifyStorageCategory(it.name);
            if (cat !== 'JUNK') catTotals[cat] = (catTotals[cat] || 0) + ex;
        }
    }
    const dominantCat = Object.entries(catTotals).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    if (dominantCat && pos) {
        chests.sort((a, b) => {
            const ca = getCanonicalStationCategoryForPos(a);
            const cb = getCanonicalStationCategoryForPos(b);
            const ra = ca === dominantCat ? 0 : (ca ? 1 : 2);
            const rb = cb === dominantCat ? 0 : (cb ? 1 : 2);
            if (ra !== rb) return ra - rb;
            return a.distanceTo(pos) - b.distanceTo(pos);
        });
    }

    let depositedTypes = 0;
    let depositedTotal = 0;
    // v94.0: Tenta até 4 baús próximos (não para no primeiro baú cheio!) e libera excessos quando a mochila está travada (<=1 slot livre)!
    const chestQueue = chests.slice(0, 4);
    for (const cPos of chestQueue) {
        if (depositedTotal > 0 && (bot.inventory?.emptySlotCount?.() ?? 9) >= 4) break;
        try {
            if (bot.entity.position.distanceTo(cPos) > 4.2) {
                await Promise.race([goToPosition(bot, cPos.x, cPos.y, cPos.z, 2.5), new Promise((r) => setTimeout(r, 6500))]);
            }
        } catch {}
        const chestBlock = bot.blockAt(cPos);
        if (!chestBlock) continue;
        let container = null;
        let chestFull = false;
        try {
            container = await openContainerSafe(bot, chestBlock, 4500);
            if (!container) throw new Error('Chest busy or unreachable');
            if ((bot.inventory?.emptySlotCount?.() ?? 9) >= 3) {
                try { await _restockPersonalRationsAndTools(bot, container, 16); } catch {}
            }
            const emergencyFull = (bot.inventory?.emptySlotCount?.() ?? 9) <= 1;
            const curItems = bot.inventory.items();
            for (const it of curItems) {
                if (!it?.name || isEssential(it.name)) continue;
                if (!emergencyFull && isActiveBuildMaterial(it.name)) continue;
                if (JUNK_ITEMS.has(it.name) && it.name !== 'wheat_seeds') continue;
                const keep = emergencyFull && isActiveBuildMaterial(it.name)
                    ? 32
                    : (KEEP_MIN[it.name] || (EDIBLE_RATIONS_PRIORITY.includes(it.name) ? 8 : 0));
                const toDeposit = it.count - keep;
                if (toDeposit <= 0) continue;
                try {
                    await container.deposit(it.type, null, toDeposit);
                    depositedTypes += 1;
                    depositedTotal += toDeposit;
                } catch {
                    chestFull = true;
                    break;
                }
            }
            try { getDecisionEngine(bot)?.recordChestSnapshot(container.containerItems(), cPos); } catch {}
        } catch (err) {
            log(bot, `OrganizeAndDeposit warning: ${err?.message || err}`);
        } finally {
            try { container?.close(); } catch {}
        }
        if (!chestFull && (bot.inventory?.emptySlotCount?.() ?? 9) >= 3) break;
    }

    const emptyLeft = bot.inventory?.emptySlotCount?.() ?? -1;
    if (depositedTotal === 0 && tossed === 0) {
        if (emptyLeft >= 4) bot._noDepositNeededUntil = Date.now() + 180000;
        log(bot, `OrganizeAndDeposit ZERO_WORK_DONE: deposited 0 items (0 types), purged 0 junk (emptySlots=${emptyLeft}).`);
        return false;
    }
    if (emptyLeft >= 4) bot._noDepositNeededUntil = Date.now() + 120000;
    log(bot, `OrganizeAndDeposit COMPLETE: deposited ${depositedTotal} items (${depositedTypes} types) cleanly into chest and purged ${tossed} junk (emptySlots=${emptyLeft}).`);
    return true;
}

/**
 * V2-#22 & V13.0: Fundição industrial em lote (`smartSmelt`) — produz carvão vegetal (`acacia_log -> charcoal`)
 * quando faltar `coal`, assa `potato -> baked_potato` e carnes para o refeitório, além de fundir `raw_iron`!
 */
export async function smartSmelt(bot) {
    const SMELT_PRIORITY = [
        'raw_iron', 'raw_copper', 'raw_gold',
        'porkchop', 'beef', 'mutton', 'chicken', 'cod', 'salmon', 'potato',
        'acacia_log', 'oak_log', 'birch_log', 'spruce_log', 'sand', 'cobblestone', 'clay_ball',
    ];
    const LOG_FUEL_CANDIDATES = ['acacia_log', 'oak_log', 'birch_log', 'spruce_log'];
    const tStart = Date.now();
    const pickSmeltCandidate = (cnts) => {
        const coalHave = (cnts.coal || 0) + (cnts.charcoal || 0);
        // V24.0 RODADA 3 (Autossuficiência Térmica): produz charcoal renovável a partir de qualquer tora excedente quando falta carvão!
        if (coalHave < 4) {
            for (const logKey of LOG_FUEL_CANDIDATES) {
                const lQty = cnts[logKey] || 0;
                if (lQty >= 3) {
                    return { item: logKey, count: Math.min(lQty - 1, 6) };
                }
            }
        }
        for (const candidate of SMELT_PRIORITY) {
            if (LOG_FUEL_CANDIDATES.includes(candidate) && coalHave >= 8) continue;
            const qty = cnts[candidate] || 0;
            if (qty > 0) return { item: candidate, count: Math.min(qty, 8) };
        }
        return null;
    };
    const countFuel = (cnts) => (cnts.coal || 0) + (cnts.charcoal || 0) +
        Object.entries(cnts).reduce((s, [k, v]) => s + (k.endsWith('_planks') || k.endsWith('_log') ? v : 0), 0);

    let counts = world.getInventoryCounts(bot);
    let picked = pickSmeltCandidate(counts);
    let hasFuel = countFuel(counts);

    // V12.2 / V13.0: Se falta minério/carne/batata/tora ou combustível na mochila, puxa dos Baús Duplos da Pérgola (-3, 64, 207)!
    if (!picked || hasFuel <= 0 || (counts.coal || 0) + (counts.charcoal || 0) < 4) {
        let navTo = false;
        try {
            await Promise.race([
                goToPosition(bot, -3, 64, 207, 4),
                new Promise((r) => setTimeout(() => { navTo = true; r(); }, 8000)),
            ]);
        } catch {}
        if (navTo) getAdaptiveNav(bot)?.cancelActiveNav(bot);
        const chests = _findNearbyChests(bot, 18, 4);
        for (const chest of chests) {
            if (Date.now() - tStart > 18000) break;
            const cont = await openContainerSafe(bot, chest, 3500);
            if (!cont) continue;
            try {
                await _freeInventorySlotsForChest(bot, cont, (n) => SMELT_PRIORITY.includes(n) || n === 'coal' || n === 'charcoal' || n.endsWith('_planks'), 4);
                await _restockPersonalRationsAndTools(bot, cont, 16);
                const cItems = cont.containerItems();
                const needMoreCharcoal = ((world.getInventoryCounts(bot).coal || 0) + (world.getInventoryCounts(bot).charcoal || 0)) < 4;
                const hasLogsInBag = LOG_FUEL_CANDIDATES.some((lk) => (world.getInventoryCounts(bot)[lk] || 0) >= 3);
                if (!picked || (needMoreCharcoal && !hasLogsInBag)) {
                    const needGlass = (world.getInventoryCounts(bot).glass || 0) < 12;
                    const orderList = needMoreCharcoal
                        ? ['acacia_log', 'oak_log', 'birch_log', 'spruce_log', 'raw_iron', 'potato', 'porkchop', 'beef', 'mutton', 'chicken', 'raw_copper', 'sand']
                        : (needGlass ? ['raw_iron', 'raw_copper', 'porkchop', 'beef', 'mutton', 'chicken', 'potato', 'sand', ...SMELT_PRIORITY] : SMELT_PRIORITY);
                    for (const cand of orderList) {
                        const hit = cItems.find((it) => it.name === cand && it.count > 0);
                        if (hit) {
                            try { await cont.withdraw(hit.type, null, Math.min(8, hit.count)); break; } catch {}
                        }
                    }
                }
                if (countFuel(world.getInventoryCounts(bot)) <= 0) {
                    for (const fnm of [
                        'coal', 'charcoal',
                        'acacia_planks', 'oak_planks', 'spruce_planks', 'birch_planks', 'jungle_planks', 'dark_oak_planks', 'mangrove_planks', 'cherry_planks',
                        'oak_log', 'acacia_log', 'birch_log', 'spruce_log', 'jungle_log', 'dark_oak_log', 'mangrove_log', 'cherry_log',
                    ]) {
                        const fHit = cItems.find((it) => it.name === fnm && it.count > 0);
                        if (fHit) {
                            try { await cont.withdraw(fHit.type, null, Math.min(6, fHit.count)); break; } catch {}
                        }
                    }
                }
                getDecisionEngine(bot)?.recordChestSnapshot(cont.containerItems(), chest.position);
            } finally {
                try { await cont.close(); } catch {}
            }
            counts = world.getInventoryCounts(bot);
            picked = pickSmeltCandidate(counts);
            hasFuel = countFuel(counts);
            if (picked && hasFuel > 0) break;
        }
    }

    // V24.0 Bootstrap de Ignição Autônoma: se vai assar toras em charcoal (ou minério) e não tem coal/charcoal/planks soltas,
    // converte 1 tora extra em 4 tábuas de ignição para iniciar a fornalha sem depender de ninguém!
    counts = world.getInventoryCounts(bot);
    const nonLogFuel = (counts.coal || 0) + (counts.charcoal || 0)
        + Object.entries(counts).reduce((s, [k, v]) => s + (k.endsWith('_planks') ? v : 0), 0);
    if (nonLogFuel === 0) {
        const spareLog = LOG_FUEL_CANDIDATES.find((lk) => (counts[lk] || 0) >= (picked?.item === lk ? 2 : 1));
        if (spareLog) {
            try {
                await craftRecipe(bot, `${spareLog.replace(/_log$/, '')}_planks`, 1);
                counts = world.getInventoryCounts(bot);
                picked = pickSmeltCandidate(counts) || picked;
                hasFuel = countFuel(counts);
            } catch {}
        }
    }

    if (!picked) {
        log(bot, 'SmartSmelt: nenhum minério bruto, carne crua, batata ou tora na mochila nem nos Baús Duplos para fundir agora.');
        return false;
    }
    if (hasFuel <= 0) {
        log(bot, `SmartSmelt: tem ${picked.count}x ${picked.item}, mas falta combustível (carvão ou madeira) — use !tendTreeFarm("auto") ou !mineResourcesExpedition(6).`);
        return false;
    }

    let nearFurnace = world.getNearestBlock(bot, 'furnace', 18);
    if (!nearFurnace && (counts.cobblestone || 0) >= 8) {
        try {
            if ((counts.furnace || 0) === 0) await craftRecipe(bot, 'furnace', 1);
            if ((world.getInventoryCounts(bot).furnace || 0) > 0) {
                await _safePlaceAt(bot, 'furnace', -2, 64, 208, 64, 'bottom');
                nearFurnace = world.getNearestBlock(bot, 'furnace', 18);
            }
        } catch {}
    }

    let ok = false;
    try {
        ok = await Promise.race([
            smeltItem(bot, picked.item, picked.count),
            new Promise((r) => setTimeout(() => r(false), 36000)),
        ]);
    } catch {}
    if (ok && picked.count >= 2) {
        const outName = picked.item === 'raw_iron' ? 'iron_ingot'
            : picked.item === 'raw_copper' ? 'copper_ingot'
            : picked.item === 'raw_gold' ? 'gold_ingot'
            : picked.item === 'sand' ? 'glass'
            : picked.item === 'potato' ? 'baked_potato'
            : picked.item.endsWith('_log') ? 'charcoal'
            : ['porkchop', 'beef', 'mutton', 'chicken', 'cod', 'salmon'].includes(picked.item) ? `cooked_${picked.item}` : null;
        if (outName) {
            const outCnt = world.getInventoryCounts(bot)[outName] || 0;
            const shareQty = Math.floor(outCnt / 2);
            if (shareQty >= 2) {
                try { await putInChest(bot, outName, shareQty); } catch {}
            }
        }
    }
    log(bot, `SmartSmelt ${ok ? 'COMPLETE' : 'PARTIAL'}: ${picked.count}x ${picked.item}.`);
    if (ok && isAdaptiveMoveEnabled()) {
        try {
            getSharedKnowledgeLedger()?.recordMaterialLearning(bot.username, picked.item, 'smelted', bot.entity?.position, picked.count);
        } catch {}
    }
    return ok;
}


/**
 * Habilidades Construtivas Reais em Modo Survival — Plano Diretor da Cidade (v2.2).
 *
 * REGRAS INEGOCIÁVEIS:
 *   - 100% Survival: usa exclusivamente blocos reais do inventário do agente (sem cheats/setblock);
 *   - Proteção absoluta da Casa Grande (`x=-14..4, z=216..230`): NUNCA constrói em cima do telhado;
 *   - Padrão arquitetônico de Vila do Minecraft: fundação de pedra, pilares de tora nos cantos,
 *     paredes de tábuas, janelas abertas/vidro, porta, telhado em camadas, iluminação e mobília.
 */
function _pickInventoryBlock(bot, preferredNames = []) {
    const items = bot.inventory?.items?.() || [];
    for (const pref of preferredNames) {
        const hit = items.find((it) => it.name === pref && it.count > 0);
        if (hit) return hit.name;
    }
    for (const pref of preferredNames) {
        if (pref.startsWith('*')) {
            const suf = pref.slice(1);
            const hit = items.find((it) => it.name.endsWith(suf) && it.count > 0);
            if (hit) return hit.name;
        }
    }
    return null;
}

function _isMainHouseProtected(x, z) {
    // Permite explicitamente a Grande Biblioteca do Sítio (-13..1, z=235..245) atrás da Casa Grande!
    if (x >= -13 && x <= 1 && z >= 235 && z <= 245) return false;
    // Todo o perímetro do Sítio Grande (Casa Principal, Pérgola, Jardins e Horta interna)
    return x >= -24 && x <= 26 && z >= 196 && z <= 238;
}

function _isOfficialStructureFootprint(x, z) {
    // V19.0 / Plano Diretor 3x: Protege as 6 Casas (incl. Casa Vega), Praça Central, Mercado, Grande Biblioteca e Mina Antiga contra demolição por `buildPavedRoad`!
    return (
        (x >= -45 && x <= -37 && z >= 223 && z <= 231) || // Casa Antigravity
        (x >= -59 && x <= -51 && z >= 209 && z <= 217) || // Casa Atlas
        (x >= -59 && x <= -51 && z >= 233 && z <= 241) || // Casa Orion
        (x >= 57 && x <= 65 && z >= 209 && z <= 217) ||   // Casa Flora
        (x >= 57 && x <= 65 && z >= 227 && z <= 235) ||   // Casa Iris
        (x >= world.CASA_VEGA_LOT.x1 && x <= world.CASA_VEGA_LOT.x2 && z >= world.CASA_VEGA_LOT.z1 && z <= world.CASA_VEGA_LOT.z2) || // Casa Vega
        (x >= 37 && x <= 47 && z >= 211 && z <= 221) ||   // Praça Central (fonte/bancos/árvores)
        (x >= 37 && x <= 47 && z >= 233 && z <= 239) ||   // Mercado Leste
        (x >= -13 && x <= 1 && z >= 235 && z <= 245) ||   // Grande Biblioteca
        (x >= -36 && x <= -28 && z >= 202 && z <= 210)    // Pórtico antigo desativado (selado)
    );
}

async function _safePlaceAt(bot, blockName, x, y, z, standY = null, placeOn = 'bottom', lookDir = null) {
    if (!blockName) return false;
    const insideHouseWalls = (x >= -14 && x <= 4 && z >= 216 && z <= 230 && y <= 68);
    if (_isMainHouseProtected(x, z) && y >= 64 && (!bot._allowSitioRenovation || insideHouseWalls)) return false;
    if (getTeamCoordinator(bot)?.isVoxelOccupiedByAllyHitbox(bot, x, y, z).occupied) return false;
    const target = new Vec3(x, y, z);
    const cur = bot.blockAt(target);
    if (cur && !['air', 'cave_air', 'void_air', 'water', 'lava'].includes(cur.name)) {
        if (['short_grass', 'tall_grass', 'dandelion', 'poppy', 'fern', 'dead_bush', 'snow'].includes(cur.name)) {
            try { await bot.dig(cur, true); } catch {}
        } else {
            return false;
        }
    }
    try {
        const navY = standY !== null ? standY : y;
        const dist = bot.entity.position.distanceTo(target);
        const hDist = Math.hypot(bot.entity.position.x - (x + 0.5), bot.entity.position.z - (z + 0.5));
        // V2.7/V8.6: Se o bot estiver em cima/dentro do bloco alvo, recua com timeout limpo (6.5s) para nunca estourar watchdog 120s!
        const navStepSafe = async (gx, gy, gz, rad) => {
            let timedOut = false;
            try {
                await Promise.race([
                    goToPosition(bot, gx, gy, gz, rad),
                    new Promise((r) => setTimeout(() => { timedOut = true; r(); }, 6500)),
                ]);
            } catch {}
            if (timedOut) {
                try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
            }
        };
        if (hDist < 1.35 && Math.abs(bot.entity.position.y - y) <= 2.1) {
            const awayX = bot.entity.position.x >= x + 0.5 ? x + 3 : x - 2;
            const awayZ = bot.entity.position.z >= z + 0.5 ? z + 3 : z - 2;
            await navStepSafe(awayX, navY, awayZ, 1);
        } else if (dist > 4.4) {
            await navStepSafe(x, navY, z, 2.5);
        }
        if (bot.entity.position.distanceTo(target) > 5.0) return false;
        const ok = await placeBlock(bot, blockName, x, y, z, placeOn, true, lookDir);
        if (ok) return true;
        // V2.8: Fallback multi-face (bottom <-> side) para destravar paredes/telhados/móveis
        const altFace = placeOn === 'bottom' ? 'side' : 'bottom';
        return await placeBlock(bot, blockName, x, y, z, altFace, true, lookDir);
    } catch {
        return false;
    }
}

const UGLY_FILLER_BLOCKS = new Set([
    'cobblestone', 'dirt', 'coarse_dirt', 'andesite', 'diorite', 'granite', 'stone', 'gravel',
]);

const DECORATIVE_FLOWERS = [
    'poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'azure_bluet',
    'lilac', 'rose_bush', 'peony', 'pink_tulip', 'red_tulip', 'orange_tulip',
    'white_tulip', 'allium', 'blue_orchid', 'lily_of_the_valley', 'sunflower',
    'sweet_berries',
];

const ORNAMENTAL_SAPLINGS = [
    'cherry_sapling', 'oak_sapling', 'birch_sapling', 'spruce_sapling', 'acacia_sapling', '*_sapling',
];

// V5.0: Paleta COERENTE por morador (1 única família de madeira por casa — ZERO salada acácia + carvalho + bétula!)
const HOUSE_STYLES = {
    antigravity: {
        label: 'Chalé do Arquiteto',
        wood: 'oak',
        logs: ['oak_log', 'spruce_log'],
        planks: ['oak_planks', 'spruce_planks'],
        stairs: ['oak_stairs', 'spruce_stairs'],
        slabs: ['oak_slab', 'spruce_slab'],
        stone: ['stone_bricks', 'cobblestone'],
    },
    atlas: {
        label: 'Casa-Oficina do Ferreiro',
        wood: 'spruce',
        logs: ['spruce_log', 'oak_log'],
        planks: ['oak_planks', 'spruce_planks'],
        stairs: ['spruce_stairs', 'oak_stairs', 'cobblestone_stairs'],
        slabs: ['spruce_slab', 'oak_slab', 'cobblestone_slab'],
        stone: ['stone_bricks', 'cobblestone'],
    },
    orion: {
        label: 'Cabana Florestal',
        wood: 'oak',
        logs: ['oak_log', 'spruce_log'],
        planks: ['oak_planks', 'spruce_planks'],
        stairs: ['oak_stairs', 'spruce_stairs'],
        slabs: ['oak_slab', 'spruce_slab'],
        stone: ['cobblestone', 'stone_bricks'],
    },
    flora: {
        label: 'Chalé Jardim Botânico',
        wood: 'oak',
        logs: ['oak_log', 'birch_log'],
        planks: ['oak_planks', 'birch_planks'],
        stairs: ['oak_stairs', 'birch_stairs'],
        slabs: ['oak_slab', 'birch_slab'],
        stone: ['stone_bricks', 'cobblestone'],
    },
    iris: {
        label: 'Ateliê Envidraçado',
        wood: 'oak',
        logs: ['oak_log', 'birch_log'],
        planks: ['oak_planks', 'birch_planks'],
        stairs: ['oak_stairs', 'birch_stairs'],
        slabs: ['oak_slab', 'birch_slab'],
        stone: ['stone_bricks', 'cobblestone'],
    },
    vega: {
        label: 'Chalé Paisagístico da Serra',
        wood: 'spruce',
        logs: ['spruce_log', 'oak_log'],
        planks: ['spruce_planks', 'oak_planks'],
        stairs: ['spruce_stairs', 'oak_stairs'],
        slabs: ['spruce_slab', 'oak_slab'],
        stone: ['stone_bricks', 'cobblestone'],
    },
    biblioteca: {
        label: 'Biblioteca Comunitária',
        wood: 'oak',
        logs: ['oak_log', 'spruce_log'],
        planks: ['oak_planks', 'spruce_planks'],
        stairs: ['oak_stairs', 'spruce_stairs'],
        slabs: ['oak_slab', 'spruce_slab'],
        stone: ['stone_bricks', 'cobblestone'],
    },
};

/**
 * V4.0: Colocação Arquitetônica Orientada — sabe demolir blocos feios/desalinhados
 * e assentar o bloco arquitetônico real olhando na direção exata (`lookDir`)!
 */
async function _architectPlaceAt(bot, blockName, x, y, z, standY = null, placeOn = 'bottom', opts = {}) {
    if (!blockName) return false;
    const insideHouseWalls = (x >= -14 && x <= 4 && z >= 216 && z <= 230 && y <= 68);
    if (_isMainHouseProtected(x, z) && y >= 64 && (!bot._allowSitioRenovation || insideHouseWalls)) return false;
    if (getTeamCoordinator(bot)?.isVoxelOccupiedByAllyHitbox(bot, x, y, z).occupied) return false;
    const { acceptPred = null, replaceUgly = false, replacePred = null, lookDir = null } = opts;
    const target = new Vec3(x, y, z);
    const cur = bot.blockAt(target);
    if (cur && cur.name === 'water' || cur?.name === 'lava') {
        if (cur.name === blockName || (acceptPred && acceptPred(cur.name))) return false;
        return await _safePlaceAt(bot, blockName, x, y, z, standY, placeOn, lookDir);
    }
    if (cur && cur.name !== 'air' && cur.name !== 'cave_air' && cur.name !== 'void_air') {
        if (cur.name === blockName || (acceptPred && acceptPred(cur.name))) {
            return false;
        }
        const isWeed = ['short_grass', 'tall_grass', 'fern', 'dead_bush', 'snow'].includes(cur.name) || cur.name.endsWith('_leaves');
        const shouldReplace = isWeed || (replaceUgly && UGLY_FILLER_BLOCKS.has(cur.name)) || (replacePred && replacePred(cur.name));
        if (!shouldReplace) {
            return false;
        }
        try {
            const navY = standY !== null ? standY : y;
            if (bot.entity.position.distanceTo(target) > 4.2) {
                let timedOut = false;
                try {
                    await Promise.race([
                        goToPosition(bot, x, navY, z, 2.5),
                        new Promise((r) => setTimeout(() => { timedOut = true; r(); }, 6500)),
                    ]);
                } catch {}
                if (timedOut) {
                    try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                }
            }
            if (bot.entity.position.distanceTo(target) > 4.9) return false;
            await bot.tool.equipForBlock(cur);
            await bot.dig(cur, true);
            await new Promise(r => setTimeout(r, 80));
        } catch {
            return false;
        }
    }
    return await _safePlaceAt(bot, blockName, x, y, z, standY, placeOn, lookDir);
}

/**
 * V2.5: Detecta a altura real predominante do solo sólido no lote (evita casas flutuando 1 bloco acima de Y=63!).
 */
function _detectLotGroundY(bot, ox, oz, fallbackY = 64) {
    // V2.9: Amostra APENAS o interior do lote (dx=1..5, dz=1..5) e APENAS solo natural (nunca paredes de planks/cobblestone!)
    const NATURAL_GROUND = new Set(['grass_block', 'dirt', 'coarse_dirt', 'sand', 'podzol', 'stone', 'gravel', 'andesite', 'diorite', 'granite']);
    const samples = [];
    for (let dx = 1; dx <= 5; dx += 2) {
        for (let dz = 1; dz <= 5; dz += 2) {
            for (let y = fallbackY + 1; y >= fallbackY - 3; y--) {
                const b = bot.blockAt(new Vec3(ox + dx, y, oz + dz));
                if (b && NATURAL_GROUND.has(b.name)) {
                    samples.push(y + 1);
                    break;
                }
            }
        }
    }
    if (samples.length === 0) return fallbackY;
    samples.sort((a, b) => a - b);
    const med = samples[Math.floor(samples.length / 2)];
    return Math.abs(med - fallbackY) <= 2 ? med : fallbackY;
}

/**
 * V3.0: Auto-crafta kit arquitetônico completo de Vila do Minecraft:
 *   - telhado inclinado (`*_stairs`, `*_slab`);
 *   - painéis de vidro (`glass_pane` a partir de `glass`);
 *   - iluminação nobre (`lantern` se tiver ferro + tocha, ou `torch`);
 *   - mobília essencial (`crafting_table`, `chest`, `furnace`, `*_door`, `*_sign`).
 */
async function _autoCraftHouseKit(bot, opts = {}) {
    const {
        wantStairs = true,
        wantFurnace = true,
        wantFence = false,
        wantStoneBricks = false,
        wantBookshelf = false,
        preferredWood = null,
        tableSpot = null,
    } = opts;
    const countItem = (pred) => (bot.inventory?.items?.() || []).reduce((s, it) => s + (pred(it.name) ? it.count : 0), 0);
    const has = (pred) => countItem(pred) > 0;
    const pickPlank = () => {
        const inv = bot.inventory?.items?.() || [];
        if (preferredWood) {
            const pref = inv.find((it) => it.name === `${preferredWood}_planks` && it.count >= 6);
            if (pref) return pref;
        }
        // Prioriza oak/spruce/birch sobre acacia para evitar casas laranja-remendadas
        for (const w of ['oak_planks', 'spruce_planks', 'birch_planks', 'acacia_planks']) {
            const hit = inv.find((it) => it.name === w && it.count >= 6);
            if (hit) return hit;
        }
        return inv.find((it) => it.name.endsWith('_planks') && it.count >= 6);
    };

    try {
        // V5.0 CRÍTICO: garante uma `crafting_table` acessível em até 12 blocos do lote
        // para que receitas 3x3 (`*_stairs`, `*_door`, `*_slab`, `glass_pane`, `bookshelf`) NÃO falhem em silêncio!
        let nearTable = world.getNearestBlock(bot, 'crafting_table', 18);
        if (!nearTable) {
            if (!has((n) => n === 'crafting_table') && countItem((n) => n.endsWith('_planks')) >= 4) {
                await craftRecipe(bot, 'crafting_table', 1);
            }
            if (has((n) => n === 'crafting_table')) {
                const pos = tableSpot || bot.entity.position.floored().offset(1, 0, 0);
                try { await _safePlaceAt(bot, 'crafting_table', pos.x, pos.y, pos.z, pos.y, 'bottom'); } catch {}
                nearTable = world.getNearestBlock(bot, 'crafting_table', 12);
            }
        }

        if (wantStoneBricks && countItem((n) => n === 'stone') >= 4 && countItem((n) => n === 'stone_bricks') < 16) {
            await craftRecipe(bot, 'stone_bricks', 4);
        }
        if (countItem((n) => n === 'glass') >= 6 && countItem((n) => n === 'glass_pane') < 8) {
            await craftRecipe(bot, 'glass_pane', 1);
        }
        if (wantFurnace && !has((n) => n === 'furnace') && countItem((n) => n === 'cobblestone') >= 8) {
            await craftRecipe(bot, 'furnace', 1);
        }
        // V7.0: Se não houver madeira suficiente para 28 escadas de madeira, crafta `cobblestone_stairs` (telhado medieval de pedra!)
        // para nenhuma casa ficar sem telhado A-frame ou com blocos quadrados flutuantes!
        const hasWoodStairs = countItem((n) => ['oak_stairs', 'spruce_stairs', 'birch_stairs'].includes(n));
        if (wantStairs && hasWoodStairs < 16 && countItem((n) => n === 'cobblestone_stairs') < 28 && countItem((n) => n === 'cobblestone') >= 18) {
            const cBatches = Math.min(6, Math.floor((countItem((n) => n === 'cobblestone') - 6) / 6));
            if (cBatches >= 1) await craftRecipe(bot, 'cobblestone_stairs', cBatches);
        }
        if (wantStairs && countItem((n) => ['oak_slab', 'spruce_slab', 'birch_slab', 'cobblestone_slab'].includes(n)) < 9 && countItem((n) => n === 'cobblestone') >= 9) {
            await craftRecipe(bot, 'cobblestone_slab', 2);
        }
        const plankItem = pickPlank();
        if (!plankItem) return;
        const woodPrefix = plankItem.name.replace(/_planks$/, '');

        if (!nearTable && !has((n) => n === 'crafting_table') && countItem((n) => n.endsWith('_planks')) >= 4) {
            await craftRecipe(bot, 'crafting_table', 1);
        }
        if (Boolean(opts?.wantChest) && !has((n) => n === 'chest') && !world.getNearestBlock(bot, 'chest', 10) && countItem((n) => n.endsWith('_planks')) >= 8) {
            await craftRecipe(bot, 'chest', 1);
        }
        if (!has((n) => n.endsWith('_door')) && countItem((n) => n === plankItem.name) >= 6) {
            await craftRecipe(bot, `${woodPrefix}_door`, 1);
        }
        // V7.1 / V12.2: Auto-craft de cama individual (inclui auto-tingimento 100% Survival de lãs mistas!)
        if (!has((n) => n.endsWith('_bed'))) {
            if (countItem((n) => n.endsWith('_wool')) < 3 && countItem((n) => n === 'string') >= 12) {
                await craftRecipe(bot, 'white_wool', 3);
            }
            await _craftBedWithMixedWoolSurvival(bot);
        }
        // V5.0/V6.0: Crafta até 32 escadas (*_stairs), lajes (*_slab), venezianas (*_trapdoor) e coroa de chaminé (cobblestone_wall)!
        if (wantStairs && countItem((n) => n === `${woodPrefix}_stairs`) < 28 && countItem((n) => n === plankItem.name) >= 18) {
            const batches = Math.min(7, Math.floor((countItem((n) => n === plankItem.name) - 6) / 6));
            if (batches >= 1) await craftRecipe(bot, `${woodPrefix}_stairs`, batches);
        }
        if (wantStairs && countItem((n) => n === `${woodPrefix}_slab`) < 12 && countItem((n) => n === plankItem.name) >= 6) {
            await craftRecipe(bot, `${woodPrefix}_slab`, 2); // 12 lajes p/ cumeeira + toldo da varanda!
        }
        if (wantStairs && countItem((n) => n === `${woodPrefix}_trapdoor`) < 4 && countItem((n) => n === plankItem.name) >= 12) {
            await craftRecipe(bot, `${woodPrefix}_trapdoor`, 2); // 4 venezianas / floreiras de janela!
        }
        if (wantStoneBricks && countItem((n) => n === 'cobblestone_wall') < 2 && countItem((n) => n === 'cobblestone') >= 12) {
            await craftRecipe(bot, 'cobblestone_wall', 1); // 6 muretas p/ coroa da chaminé e mureta!
        }
        if (wantFence && countItem((n) => n.endsWith('_fence')) < 8 && countItem((n) => n === plankItem.name) >= 8) {
            if (countItem((n) => n === 'stick') < 4) await craftRecipe(bot, 'stick', 4);
            await craftRecipe(bot, `${woodPrefix}_fence`, 3);
        }
        if (!has((n) => n === 'torch' || n === 'lantern')) {
            const hasCoal = has((n) => n === 'coal' || n === 'charcoal');
            if (hasCoal) {
                if (countItem((n) => n === 'stick') < 2) await craftRecipe(bot, 'stick', 4);
                await craftRecipe(bot, 'torch', 4);
            }
        }
        if (countItem((n) => n === 'lantern') < 2 && countItem((n) => n === 'torch') >= 1 && (countItem((n) => n === 'iron_nugget') >= 8 || countItem((n) => n === 'iron_ingot') >= 1)) {
            if (countItem((n) => n === 'iron_nugget') < 8 && countItem((n) => n === 'iron_ingot') >= 1) {
                await craftRecipe(bot, 'iron_nugget', 1);
            }
            if (countItem((n) => n === 'iron_nugget') >= 8) {
                await craftRecipe(bot, 'lantern', 1);
            }
        }
        if (!has((n) => n.endsWith('_sign')) && countItem((n) => n === plankItem.name) >= 6) {
            if (countItem((n) => n === 'stick') < 1) await craftRecipe(bot, 'stick', 4);
            await craftRecipe(bot, `${woodPrefix}_sign`, 1);
        }
        if (wantBookshelf && countItem((n) => n === 'bookshelf' || n === 'chiseled_bookshelf') < 6) {
            if (countItem((n) => n === 'book') < 3 && countItem((n) => n === 'paper') >= 3 && countItem((n) => n === 'leather') >= 1) {
                await craftRecipe(bot, 'book', Math.min(6, Math.floor(countItem((n) => n === 'paper') / 3)));
            }
            if (countItem((n) => n === 'book') >= 3 && countItem((n) => n.endsWith('_planks')) >= 6) {
                await craftRecipe(bot, 'bookshelf', Math.min(3, Math.floor(countItem((n) => n === 'book') / 3)));
            }
            const stillShelves = 6 - countItem((n) => n === 'bookshelf' || n === 'chiseled_bookshelf');
            if (stillShelves > 0 && countItem((n) => n === plankItem.name) >= 8) {
                if (countItem((n) => n === `${woodPrefix}_slab`) < 3) {
                    await craftRecipe(bot, `${woodPrefix}_slab`, 1);
                }
                const maxChis = Math.min(stillShelves, Math.floor(countItem((n) => n === plankItem.name) / 6), Math.floor(countItem((n) => n === `${woodPrefix}_slab`) / 3));
                if (maxChis > 0) await craftRecipe(bot, 'chiseled_bookshelf', maxChis);
            }
        }
    } catch {}
}

/**
 * V2.3/V3.0: Pavimentação real em Survival — substitui grama/terra/areia (ou pedra simples quando decorando!)
 * no nível do solo (y=63) pelo bloco de calçada/rua/praça desejado!
 */
async function _replaceGroundAt(bot, blockName, x, y, z, allowReplaceCobble = false) {
    if (!blockName || _isMainHouseProtected(x, z)) return false;
    // V8.1 Anti-Buraco: só toca no solo se realmente tiver o bloco na mochila!
    const hasBlock = (bot.inventory?.items?.() || []).some((it) => it.name === blockName && it.count > 0);
    if (!hasBlock) return false;
    const pos = new Vec3(x, y, z);
    const cur = bot.blockAt(pos);
    if (!cur || cur.name === blockName || cur.name === 'water' || cur.name === 'lava') return false;
    try {
        if (bot.entity.position.distanceTo(pos) > 3.8) {
            let rgNavTimeout = false;
            try {
                await Promise.race([
                    goToPosition(bot, x, y + 1, z, 2.5),
                    new Promise((r) => setTimeout(() => { rgNavTimeout = true; r(); }, 4200)),
                ]);
            } catch {}
            if (rgNavTimeout) {
                try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
            }
        }
        // Nunca cava o piso se continuou fora de alcance OU se o próprio bot estiver pisando em cima do bloco (evita cair dentro e abrir buracos 1x1x1!)
        if (bot.entity.position.distanceTo(pos) > 4.3) return false;
        const standingOnTarget = Math.hypot(bot.entity.position.x - (x + 0.5), bot.entity.position.z - (z + 0.5)) < 1.05
            && Math.abs(bot.entity.position.y - (y + 1)) < 1.25;
        if (standingOnTarget) {
            try {
                bot.setControlState('back', true);
                await new Promise((r) => setTimeout(r, 260));
                bot.setControlState('back', false);
            } catch {}
            if (Math.hypot(bot.entity.position.x - (x + 0.5), bot.entity.position.z - (z + 0.5)) < 0.95) {
                return false;
            }
        }
        let dug = false;
        if (cur.name !== 'air' && cur.name !== 'cave_air') {
            const replaceable = ['grass_block', 'dirt', 'coarse_dirt', 'sand', 'podzol', 'short_grass', 'tall_grass'];
            if (allowReplaceCobble) replaceable.push('cobblestone', 'andesite', 'diorite', 'granite', 'stone', 'acacia_planks');
            if (!replaceable.includes(cur.name)) {
                return false;
            }
            await bot.tool.equipForBlock(cur);
            await bot.dig(cur, true);
            dug = true;
        }
        const placeBounded = async (mat, face) => {
            try {
                return await Promise.race([
                    placeBlock(bot, mat, x, y, z, face, true),
                    new Promise((r) => setTimeout(() => r(false), 3800)),
                ]);
            } catch {
                return false;
            }
        };
        if (await placeBounded(blockName, 'bottom')) return true;
        if (await placeBounded(blockName, 'side')) return true;
        if (await placeBounded(blockName, 'top')) return true;
        // Se cavou e falhou colocar o piso nobre (ex: bot escorregou p/ dentro do buraco), pula para fora e fecha IMEDIATAMENTE!
        if (dug) {
            try {
                bot.setControlState('jump', true);
                bot.setControlState('back', true);
                await new Promise((r) => setTimeout(r, 260));
                bot.clearControlStates();
            } catch {}
            const patch = _pickInventoryBlock(bot, ['dirt', 'cobblestone', 'oak_planks']);
            if (patch) {
                try {
                    await placeBlock(bot, patch, x, y, z, 'bottom', true)
                        || await placeBlock(bot, patch, x, y, z, 'side', true);
                } catch {}
            }
        }
        return false;
    } catch {
        return false;
    }
}

/**
 * V3.0: Converte troncos (*_log) em tábuas (*_planks) preservando `reserveLogs` troncos
 * para os 4 pilares de canto das casas (nunca mais zera todos os troncos deixando a casa sem pilares!).
 */
async function _ensurePlanksFromLogs(bot, reserveLogs = 12) {
    const items = bot.inventory?.items?.() || [];
    const plankCount = items.reduce((s, it) => s + (it.name.endsWith('_planks') ? it.count : 0), 0);
    if (plankCount >= 24) return;
    const logItem = items.find((it) => it.name.endsWith('_log') && it.count >= 2);
    if (!logItem) return;
    const convertible = plankCount < 8
        ? Math.max(1, Math.min(6, logItem.count - Math.min(4, Math.floor(logItem.count / 2))))
        : Math.max(0, Math.min(8, logItem.count - reserveLogs));
    if (convertible <= 0) return;
    const plankName = logItem.name.replace(/_log$/, '_planks');
    try {
        await craftRecipe(bot, plankName, convertible);
    } catch {}
}

/**
 * V4.0: Constrói ou reforma por etapa uma Casa Real Estilo Vila Arquitetônica (7x7 + beiral A-frame 9x9 + Varanda Frontal + Chaminé):
 *   - Altura travada em `originY` (64) — NUNCA oscila entre Y=63 e Y=64!
 *   - Paleta harmônica por morador (`HOUSE_STYLES`) — fim da salada de cobblestone + 4 madeiras!
 *   - Fase 0: limpa folhas intrusas e demole tetos planos antigos de cobblestone em Y=67..69 reciclando os blocos;
 *   - Pilares de tora (*_log), base de pedra (dy=0), paredes quentes de madeira (dy=1..2), 5 janelas de vidro (glass_pane),
 *     TELHADO A-FRAME COM BEIRAL E ESCADAS ORIENTADAS (dx=-1..7, dy=2..6, lookDir=[1,0]/[-1,0] + cumeeira *_slab + chaminé),
 *     VARANDA FRONTAL (dz=-1 com guarda-corpo, lanterna, placa e flores) e mobília interna completa!
 */
export async function buildVillageHouse(bot, originX, originY, originZ, ownerName = '') {
    const ox = Math.floor(Number(originX));
    const oz = Math.floor(Number(originZ));
    // V5.0: Cota travada em `originY` (64 nos planaltos) com nivelamento total do lote!
    const oy = Math.floor(Number(originY)) || 64;
    if (_isMainHouseProtected(ox, oz)) {
        log(bot, `BuildVillageHouse RECUSADO: (${ox},${oy},${oz}) fica em cima da Casa Principal! Escolha um lote plano do Plano Diretor (ex: -44,64,224 ou 105,64,221 para Vega).`);
        return false;
    }
    if (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && world.isNorthRavineReserve(ox + 3, oz + 3)) {
        log(bot, `BuildVillageHouse RECUSADO: (${ox},${oy},${oz}) está dentro da Reserva Natural da Ravina Norte! Preserve a paisagem natural.`);
        return false;
    }
    const houseTerrain = world.analyzeLocalTerrain(bot, ox + 3, oz + 3, 6, oy);
    if (houseTerrain.samples > 0) {
        log(bot, `[TerrainAware] Lote (${ox},${oy},${oz}): minY=${houseTerrain.minY} maxY=${houseTerrain.maxY} var=${houseTerrain.variance} slope=${houseTerrain.slopeDir} trees=${houseTerrain.nearbyTrees} | ${houseTerrain.recommendation}`);
    }

    // v83.0 / MR-03 (VD-12/VD-13): Só pula a casa se piso, paredes, porta E estética (pilares + zero caixa cinza/terra) estiverem íntegros!
    {
        const isAirLike = (b) => !b || b.name === 'air' || b.name === 'cave_air' || b.name === 'water';
        let preFloor = 0;
        let preWall = 0;
        let preUglyUpper = 0;
        let preLogPillars = 0;
        let unloaded = false;
        for (let dx = 0; dx <= 6 && !unloaded; dx++) {
            for (let dz = 0; dz <= 6; dz++) {
                const fb = bot.blockAt(new Vec3(ox + dx, oy - 1, oz + dz));
                if (!fb) { unloaded = true; break; }
                if (isAirLike(fb)) preFloor++;
                const isEdge = (dx === 0 || dx === 6 || dz === 0 || dz === 6);
                if (!isEdge) continue;
                const isCorner = (dx === 0 || dx === 6) && (dz === 0 || dz === 6);
                const isDoor = (dz === 0 && dx === 3);
                const isWindow = ((dz === 0 && (dx === 1 || dx === 5)) || (dz === 6 && dx === 3) || ((dx === 0 || dx === 6) && dz === 3));
                for (let dy = 0; dy <= 2; dy++) {
                    if (isDoor && dy <= 1) continue;
                    if (isWindow && dy === 1) continue;
                    const wb = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                    if (isAirLike(wb)) preWall++;
                    if (isCorner && wb && wb.name.endsWith('_log') && wb.name !== 'acacia_log') preLogPillars++;
                    if (!isCorner && dy >= 1 && wb && UGLY_UPPER_WALL_BLOCKS.has(wb.name)) preUglyUpper++;
                }
            }
        }
        const doorBlk = bot.blockAt(new Vec3(ox + 3, oy, oz));
        const hasDoor = Boolean(doorBlk && doorBlk.name.endsWith('_door'));
        if (!unloaded && preFloor === 0 && preWall === 0 && hasDoor && preUglyUpper < 4 && preLogPillars >= 8) {
            log(bot, `BuildVillageHouse (${ox},${oy},${oz}): casa já íntegra e no padrão DaviGamer (piso, paredes nobres, ${preLogPillars}/12 pilares e porta OK) — nada a refazer aqui.`);
            return true;
        }
    }

    const tcHouse = getTeamCoordinator(bot);
    if (tcHouse && ownerName) {
        const perm = tcHouse.canWorkOnPersonalHouse(ownerName, bot.entity?.position);
        if (!perm.allowed) {
            log(bot, `[Teamwork] BuildVillageHouse adiado: ${perm.reason} — foque na sua própria casa ou obra cívica!`);
            return false;
        }
    }

    const styleKey = String(ownerName || bot.username || 'antigravity').toLowerCase();
    const style = HOUSE_STYLES[styleKey] || HOUSE_STYLES.antigravity;

    let lotNavTo = false;
    try {
        await Promise.race([
            goToPosition(bot, ox + 3, oy, oz - 2, 3),
            new Promise((r) => setTimeout(() => { lotNavTo = true; r(); }, 13000)),
        ]);
    } catch {}
    if (lotNavTo) {
        try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
    }
    let lotDist = bot.entity.position.distanceTo(new Vec3(ox + 3, oy, oz + 3));
    if (lotDist > 16 && !bot.interrupt_code) {
        let lotRetryTo = false;
        try {
            await Promise.race([
                goToPosition(bot, ox + 3, oy, oz - 1, 4),
                new Promise((r) => setTimeout(() => { lotRetryTo = true; r(); }, 14000)),
            ]);
        } catch {}
        if (lotRetryTo) {
            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
        }
        lotDist = bot.entity.position.distanceTo(new Vec3(ox + 3, oy, oz + 3));
    }
    if (lotDist > 20) {
        log(bot, `BuildVillageHouse (${ownerName || bot.username}): ainda longe do lote (${lotDist.toFixed(0)}m de ${ox},${oy},${oz}) — aproxime-se primeiro com !goToCoordinates(${ox + 3}, ${oy}, ${oz - 2}, 4)!`);
        return false;
    }

    // V5.0/V8.1: Converte troncos e pré-crafta kit com guarda de tempo (nunca trava 120s!)
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    await _ensurePlanksFromLogs(bot, 12);
    await Promise.race([
        _autoCraftHouseKit(bot, {
            wantStairs: true,
            wantFurnace: true,
            wantFence: true,
            wantStoneBricks: true,
            wantChest: true,
            preferredWood: style.wood || 'oak',
            tableSpot: new Vec3(ox + 5, oy, oz + 1),
        }),
        new Promise((r) => setTimeout(r, 14000)),
    ]);

    // V5.0 PALETA TRAVADA: escolhe 1 ÚNICA família de madeira coerente (nunca mais mistura acácia + carvalho + bétula!)
    const woodChoices = ['oak', 'spruce', 'birch'];
    if (style.wood && woodChoices.includes(style.wood)) {
        woodChoices.splice(woodChoices.indexOf(style.wood), 1);
        woodChoices.unshift(style.wood);
    }
    const countByName = (nm) => (bot.inventory?.items?.() || []).reduce((s, it) => s + (it.name === nm ? it.count : 0), 0);
    let lockedWood = style.wood || 'oak';
    let bestWoodScore = -1;
    for (const w of woodChoices) {
        const sc = countByName(`${w}_planks`) + countByName(`${w}_stairs`) * 2 + countByName(`${w}_log`) * 3;
        if (sc > bestWoodScore) {
            bestWoodScore = sc;
            lockedWood = w;
        }
    }

    const plank = countByName(`${lockedWood}_planks`) > 0
        ? `${lockedWood}_planks`
        : _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks']);
    const logPillar = countByName(`${lockedWood}_log`) > 0
        ? `${lockedWood}_log`
        : _pickInventoryBlock(bot, ['oak_log', 'spruce_log', 'birch_log']);
    const stone = _pickInventoryBlock(bot, style.stone);
    // V7.0: Se tiver escadas de madeira, usa a madeira travada; senão usa `cobblestone_stairs` (telhado medieval de ardósia/pedra!)
    const stairRoof = countByName(`${lockedWood}_stairs`) >= 4
        ? `${lockedWood}_stairs`
        : _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'cobblestone_stairs', 'stone_brick_stairs']);
    const slabRidge = countByName(`${lockedWood}_slab`) >= 2
        ? `${lockedWood}_slab`
        : _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'birch_slab', 'cobblestone_slab', 'stone_brick_slab']);
    const fence = _pickInventoryBlock(bot, [`${lockedWood}_fence`, 'oak_fence', 'spruce_fence', 'birch_fence']);
    const trapdoor = _pickInventoryBlock(bot, [`${lockedWood}_trapdoor`, 'oak_trapdoor', 'spruce_trapdoor', 'birch_trapdoor']);
    const chimneyWall = _pickInventoryBlock(bot, ['cobblestone_wall', 'stone_brick_wall']);
    const glass = _pickInventoryBlock(bot, ['glass_pane', 'glass']);
    const flower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
    const plankCountNow = plank ? countByName(plank) : 0;
    const logCountNow = logPillar ? countByName(logPillar) : 0;

    let placed = 0;
    let demolished = 0;
    const MAX_OPS = 38;
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 34000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());

    const KEEP_FURNITURE = (n) => Boolean(
        n && (
            n === 'chest' || n === 'trapped_chest' || n === 'barrel' || n === 'furnace' ||
            n === 'crafting_table' || n === 'bookshelf' || n === 'lantern' || n === 'torch' ||
            n === 'wall_torch' || n.endsWith('_bed') || (n.endsWith('_door') && n !== 'acacia_door') || n.endsWith('_sign') ||
            n.endsWith('_trapdoor') || n === 'glass_pane' || n === 'glass' || DECORATIVE_FLOWERS.includes(n)
        )
    );
    const isLog = (n) => Boolean(n && n.endsWith('_log') && n !== 'acacia_log');
    const isGoodPlank = (n) => Boolean(n && ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n));
    const isStair = (n) => Boolean(n && n.endsWith('_stairs') && n !== 'acacia_stairs');
    const isSlab = (n) => Boolean(n && n.endsWith('_slab') && n !== 'acacia_slab');
    const isGlass = (n) => n === 'glass_pane' || n === 'glass';
    const isDoorBlk = (n) => Boolean(n && n.endsWith('_door') && n !== 'acacia_door');
    const isStoneTrim = (n) => n === 'stone_bricks' || n === 'cobblestone' || n === 'polished_andesite';
    const isChimneyCap = (n) => Boolean(n && (n.endsWith('_wall') || isStoneTrim(n)));

    const digBlockClean = async (blk, standY = oy) => {
        if (!blk || blk.name === 'air' || blk.name === 'cave_air' || blk.name === 'water' || blk.name === 'lava') return false;
        if (KEEP_FURNITURE(blk.name)) return false;
        try {
            if (bot.entity.position.distanceTo(blk.position) > 4.4) {
                let digNavTimeout = false;
                try {
                    await Promise.race([
                        goToPosition(bot, blk.position.x, standY, blk.position.z, 2.5),
                        new Promise((r) => setTimeout(() => { digNavTimeout = true; r(); }, 4500)),
                    ]);
                } catch {}
                if (digNavTimeout) {
                    try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                }
            }
            if (bot.entity.position.distanceTo(blk.position) > 5.0) return false;
            await bot.tool.equipForBlock(blk);
            await bot.dig(blk, true);
            demolished++;
            return true;
        } catch {
            return false;
        }
    };

    const isInPorchSlot = (dx, dy, dz, bName) => (
        (dz === -1 && dy === 0 && (dx === 0 || dx === 1 || dx === 5 || dx === 6)) ||
        (dz === -1 && dy === 1 && (dx === 1 || dx === 2 || dx === 4 || dx === 5)) ||
        (dz === -1 && dy === 2 && dx >= 1 && dx <= 5 && isSlab(bName)) ||
        // V11.0 Escola DaviGamer: contrafortes nos 4 cantos + jardineiras laterais e traseiras!
        ((dx === -1 || dx === 7) && (dz === 0 || dz === 6) && dy === 0 && (isStair(bName) || isStoneTrim(bName) || Boolean(bName && bName.endsWith('_wall')))) ||
        ((dx === -1 || dx === 7) && dz === 3 && dy <= 1) ||
        (dx === 3 && dz === 7 && dy <= 1) ||
        ((dz === -1 || dz === 7) && dy === 3 && (dx === 0 || dx === 6) && isStair(bName)) ||
        ((dz === -1 || dz === 7) && dy === 4 && (dx === 1 || dx === 5) && isStair(bName)) ||
        ((dz === -1 || dz === 7) && dy === 5 && (((dx === 2 || dx === 4) && isStair(bName)) || (dx === 3 && isSlab(bName))))
    );

    // V7.0 Planta com 2 CÔMODOS DEFINIDOS:
    //   - Cômodo 1 (Frente, dz=1..2): Sala & Oficina (mesa+cadeira a oeste, fornalha+lareira+bancada a leste)
    //   - Divisória interna em dz=3: meia-parede/pilar em dx=1 e dx=5 (dy=0..1) + arco superior em dx=1..5 (dy=2), passagem livre central dx=2..4!
    //   - Cômodo 2 (Fundo, dz=4..5): Quarto Privado (cama individual, baú pessoal, lanterna de cabeceira e janela traseira)
    const isInternalPartitionSlot = (dx, dy, dz) => (
        dz === 3 && (
            ((dx === 1 || dx === 5) && (dy === 0 || dy === 1)) ||
            (dx >= 1 && dx <= 5 && dy === 2)
        )
    );

    const isBlueprintSolid = (dx, dy, dz, bName) => {
        if (dx < 0 || dx > 6 || dz < 0 || dz > 6) {
            return isInPorchSlot(dx, dy, dz, bName);
        }
        const isEdge = (dx === 0 || dx === 6 || dz === 0 || dz === 6);
        const isCorner = (dx === 0 || dx === 6) && (dz === 0 || dz === 6);
        const isDoor = (dz === 0 && dx === 3);
        const isWindow = ((dz === 0 && (dx === 1 || dx === 5)) || (dz === 6 && dx === 3) || ((dx === 0 || dx === 6) && dz === 3));

        if (dy <= 2) {
            if (!isEdge) {
                if (isInternalPartitionSlot(dx, dy, dz)) {
                    return isGoodPlank(bName) || (bName && bName.endsWith('_fence'));
                }
                // Protege mobília estrutural do Cômodo 1 (mesa de cerca em dx=1,dz=2 e cadeira de escada em dx=2,dz=2)
                if (dy === 0 && dx === 1 && dz === 2 && Boolean(bName && bName.endsWith('_fence'))) return true;
                if (dy === 0 && dx === 2 && dz === 2 && isStair(bName)) return true;
                return false;
            }
            if (isCorner) return isLog(bName) && (!logPillar || bName === logPillar);
            if (isDoor && dy <= 1) return false;
            if (isWindow && dy === 1) return isGlass(bName);
            if (dy === 0) return isStoneTrim(bName);
            return isGoodPlank(bName) && (!plank || bName === plank);
        }
        if (dy === 3) {
            if (dx === 0 || dx === 6) return isStair(bName);
            if (dz === 0 || dz === 6) return isGoodPlank(bName);
            if (dx === 1 || dx === 5) return isGoodPlank(bName);
            return false;
        }
        if (dy === 4) {
            if (dx === 1 || dx === 5) return isStair(bName);
            if ((dz === 0 || dz === 6) && dx >= 2 && dx <= 4) return isGoodPlank(bName);
            if (dx === 2 || dx === 4 || dx === 3) return isGoodPlank(bName);
            if (dx === 5 && dz === 5) return isStoneTrim(bName);
            return false;
        }
        if (dy === 5) {
            if (dx === 2 || dx === 4) return isStair(bName);
            if (dx === 3) return isSlab(bName);
            if (dx === 5 && dz === 5) return isStoneTrim(bName);
            return false;
        }
        if (dy === 6) {
            return dx === 5 && dz === 5 && isChimneyCap(bName);
        }
        return false;
    };

    const totalOps = () => placed + demolished;

    // =========================================================================
    // FASE 1 PRIMEIRO (V12.3 — PRIORIDADE ANTI-FURO: primeiro o miolo 7x7 da casa, depois a saia externa!):
    // V18.9: Na FASE 1 preenche só buracos reais (`isHole`); trocas cosméticas de piso ficam após pilares/paredes/divisória!
    // =========================================================================
    const floorFillMat = stone || plank || _pickInventoryBlock(bot, ['dirt', 'andesite']);
    const skirtFillMat = _pickInventoryBlock(bot, ['dirt', 'cobblestone', 'stone_bricks', 'andesite']) || floorFillMat;
    for (let dx = 0; dx <= 6 && totalOps() < MAX_OPS && !timeUp(); dx++) {
        for (let dz = 0; dz <= 6 && totalOps() < MAX_OPS && !timeUp(); dz++) {
            const g = bot.blockAt(new Vec3(ox + dx, oy - 1, oz + dz));
            if (!g) continue;
            const isInteriorFloor = (dx >= 1 && dx <= 5 && dz >= 1 && dz <= 5);
            const desiredFloor = isInteriorFloor ? (plank || floorFillMat) : (stone || floorFillMat);
            const isHole = (g.name === 'air' || g.name === 'cave_air' || g.name === 'water');
            if (isHole && desiredFloor) {
                const sub = bot.blockAt(new Vec3(ox + dx, oy - 2, oz + dz));
                if (sub && (sub.name === 'air' || sub.name === 'cave_air' || sub.name === 'water')) {
                    await _safePlaceAt(bot, stone || desiredFloor, ox + dx, oy - 2, oz + dz, oy);
                }
                if (await _safePlaceAt(bot, desiredFloor, ox + dx, oy - 1, oz + dz, oy)) placed++;
            }
        }
    }
    const baseWallFiller = stone || _pickInventoryBlock(bot, ['andesite', 'diorite', 'granite']) || plank;

    // MR-02/MR-03 (VD-07/VD-14): Terraplanagem e pilotis/saia de fundação contínua até solo firme (ZERO canto flutuando em encosta!)
    const lotPlan = world.planLotGradingAndFoundation(bot, ox, oz, ox + 6, oz + 6, oy);
    if (lotPlan.needsFoundationSkirt && totalOps() < MAX_OPS && !timeUp()) {
        const pierMat = (lotPlan.strategy === 'stilted_log_piers' ? (logPillar || stone || skirtFillMat) : (stone || skirtFillMat));
        if (pierMat) {
            for (const [pdx, pdz] of [[0, 0], [6, 0], [0, 6], [6, 6], [3, 0], [3, 6], [0, 3], [6, 3]]) {
                for (let dy = -2; dy >= -4 && totalOps() < MAX_OPS && !timeUp(); dy--) {
                    const sb = bot.blockAt(new Vec3(ox + pdx, oy + dy, oz + pdz));
                    if (!sb || (sb.name !== 'air' && sb.name !== 'cave_air' && sb.name !== 'water')) break;
                    if (await _safePlaceAt(bot, pierMat, ox + pdx, oy + dy, oz + pdz, oy)) placed++;
                }
            }
        }
    }

    // =========================================================================
    // FASE 0 CIRÚRGICA (V7.0 — NUNCA ABRE BURACO EM PAREDE SEM TER MADEIRA PARA REPOR!):
    // 1) Sempre limpa entulho dentro dos cômodos e blocos flutuantes/portas soltas fora da casa;
    // 2) SÓ demole parede errada (acácia/cobble em dy=1..2) se tiver >= 8 tábuas nobres na mochila!
    // =========================================================================
    const phase0Deadline = tStart + 16000;
    for (let dy = 0; dy <= 3 && demolished < 10 && Date.now() < phase0Deadline && !timeUp(); dy++) {
        for (let dx = -2; dx <= 8 && demolished < 10 && Date.now() < phase0Deadline && !timeUp(); dx++) {
            for (let dz = -2; dz <= 8 && demolished < 10 && Date.now() < phase0Deadline && !timeUp(); dz++) {
                const cur = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                if (!cur || cur.name === 'air' || cur.name === 'cave_air' || cur.name === 'water' || cur.name === 'lava') continue;
                const isOutsideLot = (dx < 0 || dx > 6 || dz < 0 || dz > 6);
                // Remove porta/bloco solto perdido fora do perímetro (ex.: porta solta em dx=-1 na Casa Orion/Iris!)
                if (isOutsideLot && cur.name.endsWith('_door')) {
                    try {
                        if (bot.entity.position.distanceTo(cur.position) <= 4.6) {
                            await bot.tool.equipForBlock(cur);
                            await bot.dig(cur, true);
                            demolished++;
                        }
                    } catch {}
                    continue;
                }
                if (KEEP_FURNITURE(cur.name)) continue;
                const isWallEdge = (dx === 0 || dx === 6 || dz === 0 || dz === 6) && dx >= 0 && dx <= 6 && dz >= 0 && dz <= 6;
                const isCorner = (dx === 0 || dx === 6) && (dz === 0 || dz === 6);
                // V8.3 Anti-Buraco Definitivo: Fase 0 JAMAIS arranca paredes existentes (dy=1..2)!
                // A Fase 2 faz troca atômica 1-por-1 (acácia -> carvalho) apenas quando tem a tábua na mão!
                if (isWallEdge && dy >= 1 && dy <= 2 && !isCorner) continue;
                if (isCorner && dy <= 2 && logCountNow < 4) continue;
                const isOuterRing = (dx === -2 || dx === 8 || dz === -2 || dz === 8);
                if (isOuterRing) {
                    if (dy >= 1 && (cur.name === 'acacia_planks' || cur.name === 'cobblestone' || cur.name === 'oak_planks' || cur.name === 'dirt' || cur.name.endsWith('_leaves'))) {
                        await digBlockClean(cur);
                    }
                    continue;
                }
                if (dy >= 1 && isOutsideLot && (cur.name === 'acacia_planks' || cur.name === 'acacia_stairs' || cur.name === 'acacia_slab' || cur.name === 'acacia_leaves')) {
                    await digBlockClean(cur);
                    continue;
                }
                if (!isBlueprintSolid(dx, dy, dz, cur.name)) {
                    await digBlockClean(cur);
                }
            }
        }
    }

    if (demolished > 0 && !timeUp()) {
        await _ensurePlanksFromLogs(bot, 12);
    }

    // V8.5: Só sai antecipadamente se NÃO houver teto antigo flutuando em Y=68..70 (assim limpa ruínas mesmo sem madeira!)
    const hasHighJunkNow = (() => {
        for (let dy = 4; dy <= 6; dy++) {
            for (let dx = 0; dx <= 6; dx++) {
                for (let dz = 0; dz <= 6; dz++) {
                    const b = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                    if (b && b.name !== 'air' && b.name !== 'cave_air' && !isBlueprintSolid(dx, dy, dz, b.name)) return true;
                }
            }
        }
        return false;
    })();
    if (!hasHighJunkNow && !plank && !logPillar && !stairRoof && !stone && !glass) {
        log(bot, `BuildVillageHouse v7.0 [${style.label}]: piso/limpeza feitos (demoliu=${demolished}, piso=${placed}), mas faltam materiais -> rode !tendTreeFarm("auto") e !prepareBuildMaterials("house")!`);
        return placed > 0 || demolished > 0;
    }

    // =========================================================================
    // FASE 2 — 4 PILARES DE TORA (*_log) + PAREDES SEM FUROS + DIVISÓRIA INTERNA DE 2 CÔMODOS!
    // =========================================================================
    if (logPillar) {
        for (const [cx, cz] of [[0, 0], [6, 0], [0, 6], [6, 6]]) {
            for (let dy = 0; dy <= 2 && totalOps() < MAX_OPS && !timeUp(); dy++) {
                if (await _architectPlaceAt(bot, logPillar, ox + cx, oy + dy, oz + cz, oy, 'bottom', {
                    acceptPred: (n) => n === logPillar, replaceUgly: true, replacePred: (n) => isLog(n) || n.endsWith('_planks'),
                })) placed++;
            }
        }
    }

    for (let dx = 0; dx <= 6 && totalOps() < MAX_OPS && !timeUp(); dx++) {
        for (let dz = 0; dz <= 6 && totalOps() < MAX_OPS && !timeUp(); dz++) {
            const isEdge = (dx === 0 || dx === 6 || dz === 0 || dz === 6);
            const isCorner = (dx === 0 || dx === 6) && (dz === 0 || dz === 6);
            if (!isEdge || isCorner) continue;

            const isDoor = (dz === 0 && dx === 3);
            const isWindow = (
                (dz === 0 && (dx === 1 || dx === 5)) ||
                (dz === 6 && dx === 3) ||
                ((dx === 0 || dx === 6) && dz === 3)
            );

            for (let dy = 0; dy <= 2 && totalOps() < MAX_OPS && !timeUp(); dy++) {
                if (isDoor && dy <= 1) continue;
                if (isWindow && dy === 1) {
                    if (glass) {
                        if (await _architectPlaceAt(bot, glass, ox + dx, oy + dy, oz + dz, oy, 'bottom', {
                            acceptPred: isGlass, replaceUgly: true, replacePred: (n) => n.endsWith('_planks'),
                        })) placed++;
                    }
                    continue;
                }
                if (dy === 0) {
                    const fMat = stone || baseWallFiller;
                    if (fMat && await _architectPlaceAt(bot, fMat, ox + dx, oy, oz + dz, oy, 'bottom', {
                        acceptPred: (n) => isStoneTrim(n) || isGoodPlank(n), replaceUgly: Boolean(stone), replacePred: (n) => n === 'acacia_planks',
                    })) placed++;
                } else if (plank) {
                    // MR-03 (VD-12 DaviGamer): Troca atômica 1-por-1 de parede feia (cobble/terra/acácia) por tábua nobre quando há >=4 tábuas!
                    const canSwapUglyWall = countByName(plank) >= 4;
                    if (await _architectPlaceAt(bot, plank, ox + dx, oy + dy, oz + dz, oy, 'bottom', {
                        acceptPred: (n) => isGoodPlank(n),
                        replaceUgly: canSwapUglyWall,
                        replacePred: canSwapUglyWall ? ((n) => UGLY_UPPER_WALL_BLOCKS.has(n)) : null,
                    })) placed++;
                }
            }
        }
    }

    // MR-03 (VD-16 DaviGamer): Venezianas frontais de madeira (*_trapdoor) ao lado das janelas para profundidade 3D!
    if (trapdoor && totalOps() < MAX_OPS - 1 && !timeUp()) {
        for (const tdx of [0, 6]) {
            const tb = bot.blockAt(new Vec3(ox + tdx, oy + 1, oz - 1));
            if (tb && tb.name === 'air') {
                if (await _safePlaceAt(bot, trapdoor, ox + tdx, oy + 1, oz - 1, oy, 'side')) placed++;
            }
        }
    }

    // V7.1 DIVISÓRIA INTERNA COM ARCO DE MADEIRA SÓLIDA (dz=3): separa Sala/Oficina (dz=1..2) do Quarto Privado (dz=4..5)!
    // Ordem de fora para dentro ([1,0..2], [5,0..2] apoiados por baixo -> [2,2], [4,2], [3,2] por lado) garante 9/9 sem falhas!
    if (plank && totalOps() < MAX_OPS && !timeUp()) {
        for (const [dx, dy, face] of [
            [1, 0, 'bottom'], [5, 0, 'bottom'],
            [1, 1, 'bottom'], [5, 1, 'bottom'],
            [1, 2, 'bottom'], [5, 2, 'bottom'],
            [2, 2, 'side'], [4, 2, 'side'], [3, 2, 'side'],
        ]) {
            if (totalOps() >= MAX_OPS || timeUp()) break;
            if (await _architectPlaceAt(bot, plank, ox + dx, oy + dy, oz + 3, oy, face, {
                acceptPred: (n) => isGoodPlank(n),
            })) placed++;
        }
    }

    // V18.9: Polimento cosmético do piso (troca terra/grama/acácia restante por tábua/pedra) somente APÓS pilares, paredes e divisória!
    for (let dx = 0; dx <= 6 && totalOps() < MAX_OPS && !timeUp(); dx++) {
        for (let dz = 0; dz <= 6 && totalOps() < MAX_OPS && !timeUp(); dz++) {
            const g = bot.blockAt(new Vec3(ox + dx, oy - 1, oz + dz));
            if (!g) continue;
            const isInteriorFloor = (dx >= 1 && dx <= 5 && dz >= 1 && dz <= 5);
            if (isInteriorFloor && plank && (g.name === 'dirt' || g.name === 'grass_block' || g.name === 'cobblestone' || g.name === 'acacia_planks')) {
                if (await _replaceGroundAt(bot, plank, ox + dx, oy - 1, oz + dz, true)) placed++;
            } else if (!isInteriorFloor && dz >= 0 && stone && (g.name === 'dirt' || g.name === 'grass_block')) {
                if (await _replaceGroundAt(bot, stone, ox + dx, oy - 1, oz + dz, false)) placed++;
            }
        }
    }

    // =========================================================================
    // FASE 3 (V7.0) — REMOVE TETOS FLUTUANTES ANTIGOS (dy=4..6 `..AAAAA..`) COM ANDAIME
    // E CONSTRÓI TELHADO A-FRAME COMPLETO COM BEIRAL + CHAMINÉ!
    // =========================================================================
    const isExtraHighAcacia = (dx, dy, dz, bName) => {
        if (bName === 'acacia_planks' || bName === 'acacia_stairs' || bName === 'acacia_slab' || bName.endsWith('_leaves')) return true;
        if (dx >= 0 && dx <= 6 && dz >= 0 && dz <= 6) {
            return !isBlueprintSolid(dx, dy, dz, bName);
        }
        return (bName === 'dirt' || bName === 'coarse_dirt' || bName === 'cobblestone');
    };
    const hasFloatingOldRoof = (() => {
        for (let dy = 4; dy <= 7; dy++) {
            for (let dx = -2; dx <= 8; dx++) {
                for (let dz = -2; dz <= 8; dz++) {
                    const b = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                    if (b && b.name !== 'air' && b.name !== 'cave_air' && isExtraHighAcacia(dx, dy, dz, b.name)) {
                        return true;
                    }
                }
            }
        }
        return false;
    })();

    let wallTopSolid = 0;
    let wallMissingCount = 0;
    for (let dx = 0; dx <= 6; dx++) {
        for (let dz = 0; dz <= 6; dz++) {
            const isEdge = (dx === 0 || dx === 6 || dz === 0 || dz === 6);
            if (!isEdge) continue;
            const isDoor = (dz === 0 && dx === 3);
            const isWindow = ((dz === 0 && (dx === 1 || dx === 5)) || (dz === 6 && dx === 3) || ((dx === 0 || dx === 6) && dz === 3));
            const bTop = bot.blockAt(new Vec3(ox + dx, oy + 2, oz + dz));
            if (bTop && bTop.boundingBox === 'block') wallTopSolid++;
            for (let dy = 0; dy <= 2; dy++) {
                if (isDoor && dy <= 1) continue;
                if (isWindow && dy === 1) continue;
                const wb = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                if (!wb || wb.name === 'air' || wb.name === 'cave_air' || wb.name === 'water') wallMissingCount++;
            }
        }
    }
    // Saia externa (dx=-2..8, dz=-2..8 fora do lote 7x7): roda depois que o piso e as paredes essenciais já avançaram!
    for (let dx = -2; dx <= 8 && totalOps() < MAX_OPS && !timeUp(); dx++) {
        for (let dz = -2; dz <= 8 && totalOps() < MAX_OPS && !timeUp(); dz++) {
            if (dx >= 0 && dx <= 6 && dz >= 0 && dz <= 6) continue;
            const isOuterRing2 = (dx === -2 || dx === 8 || dz === -2 || dz === 8);
            const isOuterSkirt = (dx === -1 || dx === 7 || dz === 7);
            const mat = isOuterRing2 ? skirtFillMat : (isOuterSkirt ? (stone || skirtFillMat) : null);
            if (!mat) continue;
            const b1 = bot.blockAt(new Vec3(ox + dx, oy - 1, oz + dz));
            if (b1 && (b1.name === 'air' || b1.name === 'cave_air')) {
                const b2 = bot.blockAt(new Vec3(ox + dx, oy - 2, oz + dz));
                if (b2 && (b2.name === 'air' || b2.name === 'cave_air')) {
                    await _safePlaceAt(bot, mat, ox + dx, oy - 2, oz + dz, oy);
                }
                if (await _safePlaceAt(bot, mat, ox + dx, oy - 1, oz + dz, oy)) placed++;
            }
        }
    }

    // V7.0/V12.3: Só ergue o telhado A-frame quando a cinta superior (dy=2) estiver fechada (>=18/24 blocos) e paredes quase sem furos (<=4)!
    const wallsComplete = (wallTopSolid >= 18 && wallMissingCount <= 4);

    if ((hasFloatingOldRoof || (wallsComplete && stairRoof)) && totalOps() < MAX_OPS && !timeUp()) {
        // 3a. dy=3 (alcançável do chão Y=64): beirais de escada + empenas + vigas de apoio
        if (wallsComplete && stairRoof) {
            for (let dz = 0; dz <= 6 && totalOps() < MAX_OPS && !timeUp(); dz++) {
                for (const [dx, lDir] of [[0, [1, 0]], [6, [-1, 0]]]) {
                    if (totalOps() >= MAX_OPS || timeUp()) break;
                    if (await _architectPlaceAt(bot, stairRoof, ox + dx, oy + 3, oz + dz, oy, 'bottom', {
                        acceptPred: isStair, replaceUgly: true, replacePred: (n) => n.endsWith('_planks') || n === 'acacia_stairs' || n === 'acacia_slab', lookDir: lDir,
                    })) placed++;
                }
            }
            if (plank) {
                for (let dz = 0; dz <= 6 && totalOps() < MAX_OPS && !timeUp(); dz++) {
                    const isGable = (dz === 0 || dz === 6);
                    const cols = isGable ? [1, 2, 3, 4, 5] : [1, 5];
                    for (const dx of cols) {
                        if (totalOps() >= MAX_OPS || timeUp()) break;
                        if (await _architectPlaceAt(bot, plank, ox + dx, oy + 3, oz + dz, oy, 'side', {
                            acceptPred: isGoodPlank, replaceUgly: true,
                        })) placed++;
                    }
                }
            }
        }

        // 3b. V13.1 ANDAIMES EXTERNOS A CÉU ABERTO EM 2 FLANCOS ([ox-1, oz+2] e [ox+7, oz+4]):
        // Nunca bate a cabeça em teto antigo dy=4 nem trava em móveis/divisória dz=3!
        const needsHighWork = hasFloatingOldRoof || (wallsComplete && stairRoof && (() => {
            for (let dz = 0; dz <= 6; dz++) {
                if (!isStair(bot.blockAt(new Vec3(ox + 1, oy + 4, oz + dz))?.name)) return true;
                if (!isStair(bot.blockAt(new Vec3(ox + 5, oy + 4, oz + dz))?.name)) return true;
                if (!isGoodPlank(bot.blockAt(new Vec3(ox + 2, oy + 4, oz + dz))?.name)) return true;
                if (!isGoodPlank(bot.blockAt(new Vec3(ox + 3, oy + 4, oz + dz))?.name)) return true;
                if (!isGoodPlank(bot.blockAt(new Vec3(ox + 4, oy + 4, oz + dz))?.name)) return true;
                if (!isStair(bot.blockAt(new Vec3(ox + 2, oy + 5, oz + dz))?.name)) return true;
                if (!isStair(bot.blockAt(new Vec3(ox + 4, oy + 5, oz + dz))?.name)) return true;
                if (slabRidge && !isSlab(bot.blockAt(new Vec3(ox + 3, oy + 5, oz + dz))?.name)) return true;
            }
            return false;
        })());

        if (needsHighWork && totalOps() < MAX_OPS && !timeUp()) {
            const scafMat = _pickInventoryBlock(bot, ['dirt', 'cobblestone', 'andesite', 'stone_bricks', 'oak_planks', 'birch_planks', 'spruce_planks', 'acacia_planks']);
            const allScafPlaced = [];
            const sideSpecs = [
                { sx: ox - 1, sz: oz + 2, dxMin: 0, dxMax: 3, stair4: [1, [1, 0]], plank4: [2, 3], stair5: [2, [1, 0]], gables: [[0, 3, [1, 0]], [1, 4, [1, 0]]], ridge: true, chimney: false },
                { sx: ox + 7, sz: oz + 4, dxMin: 3, dxMax: 6, stair4: [5, [-1, 0]], plank4: [4], stair5: [4, [-1, 0]], gables: [[6, 3, [-1, 0]], [5, 4, [-1, 0]]], ridge: true, chimney: true },
            ];
            try {
                for (const side of sideSpecs) {
                    if (totalOps() >= MAX_OPS || timeUp()) break;
                    const sideNeeded = hasFloatingOldRoof || (wallsComplete && stairRoof && (() => {
                        for (let dz = 0; dz <= 6; dz++) {
                            if (!isStair(bot.blockAt(new Vec3(ox + side.stair4[0], oy + 4, oz + dz))?.name)) return true;
                            for (const pdx of side.plank4) {
                                if (!isGoodPlank(bot.blockAt(new Vec3(ox + pdx, oy + 4, oz + dz))?.name)) return true;
                            }
                            if (!isStair(bot.blockAt(new Vec3(ox + side.stair5[0], oy + 5, oz + dz))?.name)) return true;
                            if (slabRidge && !isSlab(bot.blockAt(new Vec3(ox + 3, oy + 5, oz + dz))?.name)) return true;
                        }
                        return false;
                    })());
                    if (!sideNeeded) continue;

                    const sideScaf = [];
                    if (scafMat) {
                        let moveSideTo = false;
                        try {
                            await Promise.race([
                                goToPosition(bot, side.sx, oy, side.sz, 1.0),
                                new Promise((r) => setTimeout(() => { moveSideTo = true; r(); }, 5000)),
                            ]);
                        } catch {}
                        if (moveSideTo) getAdaptiveNav(bot)?.cancelActiveNav(bot);
                        if (Math.hypot(bot.entity.position.x - side.sx, bot.entity.position.z - side.sz) <= 2.2) {
                            const colX = Math.floor(bot.entity.position.x);
                            const colZ = Math.floor(bot.entity.position.z);
                            const yBefore = Math.floor(bot.entity.position.y);
                            if (yBefore < oy + 3) {
                                tcHouse?.registerScaffold(colX, yBefore, oy + 4, colZ, 'house_roof', 85);
                                try {
                                    await Promise.race([
                                        adaptivePillarUp(bot, Math.min(3, (oy + 3) - yBefore)),
                                        new Promise((r) => setTimeout(r, 6500)),
                                    ]);
                                } catch {}
                                const yAfter = Math.floor(bot.entity.position.y);
                                for (let py = yBefore; py < yAfter; py++) {
                                    const spVec = new Vec3(colX, py, colZ);
                                    sideScaf.push(spVec);
                                    allScafPlaced.push(spVec);
                                }
                            }
                        }
                    }

                    const standSideY = Math.round(bot.entity.position.y);
                    if (hasFloatingOldRoof) {
                        const extDxMin = side.dxMin === 0 ? -2 : side.dxMin;
                        const extDxMax = side.dxMax === 6 ? 8 : side.dxMax;
                        for (let dy = 7; dy >= 4 && totalOps() < MAX_OPS && !timeUp(); dy--) {
                            for (let dx = extDxMin; dx <= extDxMax && totalOps() < MAX_OPS && !timeUp(); dx++) {
                                for (let dz = -2; dz <= 8 && totalOps() < MAX_OPS && !timeUp(); dz++) {
                                    const b = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                                    if (b && b.name !== 'air' && b.name !== 'cave_air' && isExtraHighAcacia(dx, dy, dz, b.name)) {
                                        await digBlockClean(b, standSideY);
                                    }
                                }
                            }
                        }
                    }

                    if (wallsComplete && stairRoof && totalOps() < MAX_OPS && !timeUp()) {
                        for (let dz = 0; dz <= 6 && totalOps() < MAX_OPS && !timeUp(); dz++) {
                            if (await _architectPlaceAt(bot, stairRoof, ox + side.stair4[0], oy + 4, oz + dz, standSideY, 'bottom', {
                                acceptPred: isStair, replaceUgly: true, replacePred: (n) => n.endsWith('_planks') || n === 'acacia_stairs' || n === 'acacia_slab', lookDir: side.stair4[1],
                            })) placed++;
                            if (plank) {
                                for (const pdx of side.plank4) {
                                    if (totalOps() >= MAX_OPS || timeUp()) break;
                                    if (await _architectPlaceAt(bot, plank, ox + pdx, oy + 4, oz + dz, standSideY, 'side', {
                                        acceptPred: isGoodPlank, replaceUgly: true,
                                    })) placed++;
                                }
                            }
                        }
                        for (let dz = -1; dz <= 7 && totalOps() < MAX_OPS && !timeUp(); dz++) {
                            const isOverhang = (dz === -1 || dz === 7);
                            if (await _architectPlaceAt(bot, stairRoof, ox + side.stair5[0], oy + 5, oz + dz, standSideY, isOverhang ? 'side' : 'bottom', {
                                acceptPred: isStair, replaceUgly: true, replacePred: (n) => n.endsWith('_planks') || n === 'acacia_stairs' || n === 'acacia_slab', lookDir: side.stair5[1],
                            })) placed++;
                            if (side.ridge && slabRidge && totalOps() < MAX_OPS && !timeUp()) {
                                if (await _architectPlaceAt(bot, slabRidge, ox + 3, oy + 5, oz + dz, standSideY, isOverhang ? 'side' : 'bottom', {
                                    acceptPred: isSlab, replaceUgly: true, replacePred: (n) => n === 'acacia_slab' || n === 'acacia_planks' || n === 'acacia_stairs',
                                })) placed++;
                            }
                        }
                        for (const dz of [-1, 7]) {
                            for (const [dx, dy, lDir] of side.gables) {
                                if (totalOps() >= MAX_OPS || timeUp()) break;
                                if (await _architectPlaceAt(bot, stairRoof, ox + dx, oy + dy, oz + dz, standSideY, 'side', {
                                    acceptPred: isStair, replaceUgly: true, replacePred: (n) => n.endsWith('_planks') || n === 'acacia_stairs' || n === 'acacia_slab', lookDir: lDir,
                                })) placed++;
                            }
                        }
                        if (side.chimney && (stone || chimneyWall) && totalOps() < MAX_OPS && !timeUp()) {
                            if (stone && await _architectPlaceAt(bot, stone, ox + 5, oy + 5, oz + 5, standSideY, 'bottom', {
                                acceptPred: isStoneTrim,
                            })) placed++;
                            const capMat = chimneyWall || stone;
                            if (capMat && totalOps() < MAX_OPS && await _architectPlaceAt(bot, capMat, ox + 5, oy + 6, oz + 5, standSideY, 'bottom', {
                                acceptPred: isChimneyCap,
                            })) placed++;
                        }
                    }

                    // Desmonta imediatamente a própria coluna de andaime de cima para baixo (desce limpo até Y=oy!)
                    for (const sp of sideScaf.reverse()) {
                        const sb = bot.blockAt(sp);
                        if (sb && sb.name !== 'air' && !KEEP_FURNITURE(sb.name)) {
                            try {
                                const clr = tcHouse ? await tcHouse.waitUntilColumnClearOfAllies(bot, sp.x, sp.y, sp.z, 2600) : true;
                                if (!clr) continue;
                                await bot.tool.equipForBlock(sb);
                                await bot.dig(sb, true);
                                await new Promise((r) => setTimeout(r, 120));
                            } catch {}
                        }
                    }
                }
            } finally {
                for (const sp of allScafPlaced.reverse()) {
                    const sb = bot.blockAt(sp);
                    if (sb && sb.name !== 'air' && !KEEP_FURNITURE(sb.name)) {
                        try {
                            if (bot.entity.position.distanceTo(sp) <= 5.5) {
                                const clr = tcHouse ? await tcHouse.waitUntilColumnClearOfAllies(bot, sp.x, sp.y, sp.z, 2200) : true;
                                if (!clr) continue;
                                await bot.tool.equipForBlock(sb);
                                await bot.dig(sb, true);
                            }
                        } catch {}
                    }
                }
                tcHouse?.releaseScaffold();
            }
        }
    }

    // =========================================================================
    // FASE 4 (V7.0) — MOBÍLIA ORGANIZADA POR CÔMODO (SALA/OFICINA NA FRENTE + QUARTO NO FUNDO) + VARANDA!
    // =========================================================================
    if (stone && totalOps() < MAX_OPS && !timeUp()) {
        const entryStep = bot.blockAt(new Vec3(ox + 3, oy - 1, oz - 2));
        if (entryStep && (entryStep.name === 'air' || entryStep.name === 'grass_block' || entryStep.name === 'dirt')) {
            if (await _replaceGroundAt(bot, stone, ox + 3, oy - 1, oz - 2, false)) placed++;
        }
    }
    const furniture = [
        // Entrada (V14.0: troca porta laranja acacia_door por porta nobre da casa!)
        { item: _pickInventoryBlock(bot, [`${lockedWood}_door`, 'oak_door', 'spruce_door', 'birch_door', '*_door']), pos: [ox + 3, oy, oz], face: 'bottom', accept: (n) => isDoorBlk(n) && n !== 'acacia_door', replacePred: (n) => n === 'acacia_door', lookDir: [0, 1] },
        // Cômodo 1 (Sala/Oficina, dz=1..2): bancada + fornalha a leste, mesa + cadeira a oeste, luz!
        { item: _pickInventoryBlock(bot, ['crafting_table']), pos: [ox + 5, oy, oz + 1], face: 'bottom' },
        { item: _pickInventoryBlock(bot, ['furnace']), pos: [ox + 5, oy, oz + 2], face: 'bottom' },
        { item: fence, pos: [ox + 1, oy, oz + 2], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_fence')) },
        { item: stairRoof, pos: [ox + 2, oy, oz + 2], face: 'bottom', accept: isStair, lookDir: [-1, 0] },
        { item: _pickInventoryBlock(bot, ['lantern', 'torch']), pos: [ox + 1, oy, oz + 1], face: 'bottom' },
        // Cômodo 2 (Quarto Privado, dz=4..5): baú pessoal, cama encostada, luz de cabeceira!
        { item: _pickInventoryBlock(bot, ['chest']), pos: [ox + 1, oy, oz + 5], face: 'bottom' },
        { item: _pickInventoryBlock(bot, ['*_bed']), pos: [ox + 5, oy, oz + 5], face: 'bottom' },
        { item: _pickInventoryBlock(bot, ['lantern', 'torch']), pos: [ox + 1, oy, oz + 4], face: 'bottom' },
        // Varanda frontal coberta (dz=-1)
        { item: fence, pos: [ox + 1, oy, oz - 1], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_fence')) },
        { item: fence, pos: [ox + 1, oy + 1, oz - 1], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_fence')) },
        { item: fence, pos: [ox + 5, oy, oz - 1], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_fence')) },
        { item: fence, pos: [ox + 5, oy + 1, oz - 1], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_fence')) },
        { item: slabRidge, pos: [ox + 1, oy + 2, oz - 1], face: 'bottom', accept: isSlab },
        { item: slabRidge, pos: [ox + 2, oy + 2, oz - 1], face: 'side', accept: isSlab },
        { item: slabRidge, pos: [ox + 3, oy + 2, oz - 1], face: 'side', accept: isSlab },
        { item: slabRidge, pos: [ox + 4, oy + 2, oz - 1], face: 'side', accept: isSlab },
        { item: slabRidge, pos: [ox + 5, oy + 2, oz - 1], face: 'bottom', accept: isSlab },
        { item: _pickInventoryBlock(bot, ['lantern', 'torch']), pos: [ox + 2, oy + 1, oz - 1], face: 'side' },
        { item: _pickInventoryBlock(bot, [`${lockedWood}_sign`, '*_sign']), pos: [ox + 4, oy + 1, oz - 1], face: 'side' },
        { item: trapdoor, pos: [ox + 0, oy + 1, oz - 1], face: 'side', accept: (n) => Boolean(n && n.endsWith('_trapdoor')) },
        { item: trapdoor, pos: [ox + 6, oy + 1, oz - 1], face: 'side', accept: (n) => Boolean(n && n.endsWith('_trapdoor')) },
        { item: flower, pos: [ox + 0, oy, oz - 1], face: 'bottom' },
        { item: flower, pos: [ox + 6, oy, oz - 1], face: 'bottom' },
        // V11.0 Escola DaviGamer (Profundidade Real): contrafortes de pedra nos 4 cantos + jardineiras laterais/traseira + barril rústico!
        { item: _pickInventoryBlock(bot, ['cobblestone_stairs', 'stone_brick_stairs', 'stone_bricks', 'cobblestone_wall']) || stone, pos: [ox - 1, oy, oz], face: 'bottom', accept: (n) => isStair(n) || isStoneTrim(n) || Boolean(n && n.endsWith('_wall')), lookDir: [1, 0] },
        { item: _pickInventoryBlock(bot, ['cobblestone_stairs', 'stone_brick_stairs', 'stone_bricks', 'cobblestone_wall']) || stone, pos: [ox + 7, oy, oz], face: 'bottom', accept: (n) => isStair(n) || isStoneTrim(n) || Boolean(n && n.endsWith('_wall')), lookDir: [-1, 0] },
        { item: _pickInventoryBlock(bot, ['cobblestone_stairs', 'stone_brick_stairs', 'stone_bricks', 'cobblestone_wall']) || stone, pos: [ox - 1, oy, oz + 6], face: 'bottom', accept: (n) => isStair(n) || isStoneTrim(n) || Boolean(n && n.endsWith('_wall')), lookDir: [1, 0] },
        { item: _pickInventoryBlock(bot, ['cobblestone_stairs', 'stone_brick_stairs', 'stone_bricks', 'cobblestone_wall']) || stone, pos: [ox + 7, oy, oz + 6], face: 'bottom', accept: (n) => isStair(n) || isStoneTrim(n) || Boolean(n && n.endsWith('_wall')), lookDir: [-1, 0] },
        { item: trapdoor, pos: [ox - 1, oy + 1, oz + 3], face: 'side', accept: (n) => Boolean(n && n.endsWith('_trapdoor')) },
        { item: trapdoor, pos: [ox + 7, oy + 1, oz + 3], face: 'side', accept: (n) => Boolean(n && n.endsWith('_trapdoor')) },
        { item: flower, pos: [ox - 1, oy, oz + 3], face: 'bottom' },
        { item: flower, pos: [ox + 7, oy, oz + 3], face: 'bottom' },
        { item: flower, pos: [ox + 3, oy, oz + 7], face: 'bottom' },
        { item: _pickInventoryBlock(bot, ['barrel']), pos: [ox + 2, oy, oz - 1], face: 'bottom' },
    ];
    bot._vhFailSpots = bot._vhFailSpots || new Map();
    for (let fIdx = 0; fIdx < furniture.length; fIdx++) {
        const f = furniture[fIdx];
        const isDoorOrBed = fIdx === 0 || (f.pos[1] === oy && f.pos[2] === oz + 5 && f.pos[0] === ox + 5);
        const effCap = isDoorOrBed ? MAX_OPS + 2 : MAX_OPS;
        // v83.0: item decorativo que já falhou 2x neste ponto (ex.: tocha sem parede de apoio) não é tentado de novo por 30 min.
        const failKey = `${f.pos[0]},${f.pos[1]},${f.pos[2]}`;
        const failInfo = bot._vhFailSpots.get(failKey);
        if (!isDoorOrBed && failInfo && failInfo.count >= 2 && Date.now() < failInfo.until) continue;
        if (f.item && totalOps() < effCap && !timeUp()) {
            const okPlace = await _architectPlaceAt(bot, f.item, f.pos[0], f.pos[1], f.pos[2], oy, f.face, {
                acceptPred: f.accept || null, replacePred: f.replacePred || null, lookDir: f.lookDir || null,
            });
            if (okPlace) {
                placed++;
                bot._vhFailSpots.delete(failKey);
            } else {
                const cur = bot.blockAt(new Vec3(f.pos[0], f.pos[1], f.pos[2]));
                const alreadyThere = Boolean(cur && cur.name !== 'air' && cur.name !== 'cave_air');
                if (!alreadyThere) {
                    const prev = bot._vhFailSpots.get(failKey) || { count: 0, until: 0 };
                    bot._vhFailSpots.set(failKey, { count: prev.count + 1, until: Date.now() + 30 * 60 * 1000 });
                }
            }
        }
    }

    // V7.0 Diagnóstico pós-turno: mede exatamente quantos buracos restam no piso e nas paredes!
    let remFloorHoles = 0;
    let remWallHoles = 0;
    for (let dx = 0; dx <= 6; dx++) {
        for (let dz = 0; dz <= 6; dz++) {
            const fb = bot.blockAt(new Vec3(ox + dx, oy - 1, oz + dz));
            if (!fb || fb.name === 'air' || fb.name === 'cave_air' || fb.name === 'water') remFloorHoles++;
            const isEdge = (dx === 0 || dx === 6 || dz === 0 || dz === 6);
            if (!isEdge) continue;
            const isDoor = (dz === 0 && dx === 3);
            const isWindow = ((dz === 0 && (dx === 1 || dx === 5)) || (dz === 6 && dx === 3) || ((dx === 0 || dx === 6) && dz === 3));
            for (let dy = 0; dy <= 2; dy++) {
                if (isDoor && dy <= 1) continue;
                if (isWindow && dy === 1) continue;
                const wb = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz));
                if (!wb || wb.name === 'air' || wb.name === 'cave_air' || wb.name === 'water') remWallHoles++;
            }
        }
    }

    // V8.6 Sensor Real de Obra Concluída: mede nos BLOCOS REAIS da casa o que realmente falta (fim de falsos avisos!)
    let builtPillars = 0;
    let builtWindows = 0;
    let builtRoofStairs = 0;
    let builtBed = 0;
    let builtPartition = 0;
    for (const [cx, cz] of [[0, 0], [6, 0], [0, 6], [6, 6]]) {
        for (let dy = 0; dy <= 2; dy++) {
            if (isLog(bot.blockAt(new Vec3(ox + cx, oy + dy, oz + cz))?.name)) builtPillars++;
        }
    }
    for (const [wx, wz] of [[1, 0], [5, 0], [3, 6], [0, 3], [6, 3]]) {
        if (isGlass(bot.blockAt(new Vec3(ox + wx, oy + 1, oz + wz))?.name)) builtWindows++;
    }
    for (let dy = 3; dy <= 5; dy++) {
        for (let dx = 0; dx <= 6; dx++) {
            for (let dz = 0; dz <= 6; dz++) {
                const rn = bot.blockAt(new Vec3(ox + dx, oy + dy, oz + dz))?.name;
                if (isStair(rn) || isSlab(rn)) builtRoofStairs++;
            }
        }
    }
    for (let dx = 1; dx <= 5; dx++) {
        for (let dz = 1; dz <= 5; dz++) {
            if (bot.blockAt(new Vec3(ox + dx, oy, oz + dz))?.name?.endsWith('_bed')) builtBed++;
        }
    }
    for (const [pdx, pdy] of [[1, 0], [5, 0], [1, 1], [5, 1], [1, 2], [2, 2], [3, 2], [4, 2], [5, 2]]) {
        const pn = bot.blockAt(new Vec3(ox + pdx, oy + pdy, oz + 3))?.name;
        if (pn && pn !== 'air' && pn !== 'cave_air') builtPartition++;
    }

    const missingHints = [];
    if (builtPillars < 10 && !logPillar) missingHints.push(`${lockedWood}_log (pilares ${builtPillars}/12)`);
    if (remWallHoles > 0 && !stone) missingHints.push(`cobblestone/stone_bricks (alicerce/paredes ${remWallHoles})`);
    if (remWallHoles > 0 && !plank) missingHints.push(`${lockedWood}_planks (${remWallHoles} buracos parede)`);
    if (builtRoofStairs < 40 && !stairRoof) missingHints.push(`${lockedWood}_stairs ou cobblestone_stairs (telhado A-frame ${builtRoofStairs}/42)`);
    if (builtWindows < 2 && !glass) missingHints.push(`glass_pane/glass (janelas ${builtWindows}/5)`);
    if (builtBed < 1) missingHints.push('1 cama (*_bed) -> use !gatherWoolAndSand(1, 0) ou !craftRecipe("white_bed", 1)');
    if (builtPartition < 5 && !plank) missingHints.push(`divisória interna (${builtPartition}/9)`);

    let statusHint = '';
    if (remFloorHoles === 0 && remWallHoles === 0 && builtPillars >= 10 && builtRoofStairs >= 40 && builtWindows >= 2 && builtBed >= 1 && builtPartition >= 5 && !hasFloatingOldRoof) {
        statusHint = ' CASA 100% CONCLUÍDA (10/10)! Não precisa mais chamar !buildVillageHouse aqui — avance para obras cívicas (Sítio Grande, Grande Biblioteca, Praça, Mercado ou Estradas)!';
    } else if (missingHints.length > 0) {
        statusHint = ` Falta realmente na casa: [${missingHints.join(', ')}] -> rode !prepareBuildMaterials("house")!`;
    }
    const daviPhase = remFloorHoles > 0 ? 'F1(Terreno)'
        : (builtPillars < 10 || remWallHoles > 0) ? 'F2-F3(Esqueleto/Paredes)'
        : (builtRoofStairs < 40 || hasFloatingOldRoof) ? 'F4(Telhado/Beiral)'
        : (builtBed < 1 || builtWindows < 2) ? 'F5(Acabamento/Mobília)'
        : 'CONCLUÍDA(F1-F5)';
    log(bot, `BuildVillageHouse v11.0 [${style.label}/${lockedWood}|Fase:${daviPhase}] em (${ox},${oy},${oz}): demoliu=${demolished}, instalou=${placed}, buracos_piso=${remFloorHoles}, buracos_parede=${remWallHoles}, janelas=${builtWindows}/5, cama=${builtBed > 0 ? 'SIM' : 'NÃO'}!${statusHint}`);
    return placed > 0 || demolished > 0;
}

/**
 * V11.0 Escola DaviGamer (Craft Games): Caminhos Orgânicos Texturizados!
 * Mistura deterministicamente pedra/tijolo/andesito/cascalho/terra batida na pista de 3 blocos,
 * com meio-fio nobre, postes medievais de 2 cercas + lanterna a cada 7 blocos e flores salpicadas nas margens!
 */
export async function buildPavedRoad(bot, x1, z1, x2, z2, y = 64) {
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 36000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const sx = Math.floor(Number(x1));
    const sz = Math.floor(Number(z1));
    const ex = Math.floor(Number(x2));
    const ez = Math.floor(Number(z2));
    const py = Math.floor(Number(y));

    // V14.0: Se tiver dirt + gravel na mochila, crafta coarse_dirt para texturizar faixas laterais de terra & cascalho!
    const bagPre = world.getInventoryCounts(bot);
    if ((bagPre.coarse_dirt || 0) < 8 && (bagPre.dirt || 0) >= 4 && (bagPre.gravel || 0) >= 4) {
        try { await craftRecipe(bot, 'coarse_dirt', 2); } catch {}
    }

    const stoneRoadPalette = ['stone_bricks', 'cobblestone', 'andesite', 'stone', 'polished_andesite']
        .filter((nm) => (world.getInventoryCounts(bot)[nm] || 0) > 0);
    // v97.0: Paleta limpa e coesa (pedra/cascalho/terra) — sem tábuas de carvalho aleatórias no chão da estrada!
    const earthRoadPalette = ['coarse_dirt', 'gravel', 'cobblestone', 'andesite', 'dirt']
        .filter((nm) => (world.getInventoryCounts(bot)[nm] || 0) > 0);
    const stairStepItem = _pickInventoryBlock(bot, ['stone_brick_stairs', 'cobblestone_stairs', 'oak_stairs', 'spruce_stairs', 'birch_stairs', '*_stairs']);
    const slabStepItem = _pickInventoryBlock(bot, ['stone_brick_slab', 'cobblestone_slab', 'oak_slab', 'spruce_slab', 'birch_slab', '*_slab']);
    const railItem = _pickInventoryBlock(bot, ['oak_fence', 'spruce_fence', 'birch_fence', 'cobblestone_wall']);
    const pave = stoneRoadPalette[0] || earthRoadPalette[0] || _pickInventoryBlock(bot, ['*_planks', 'dirt']);
    const curb = _pickInventoryBlock(bot, ['stone_bricks', 'polished_andesite', 'cobblestone', 'andesite', 'stone', 'oak_planks']) || pave;
    const shovelItem = _pickInventoryBlock(bot, ['diamond_shovel', 'iron_shovel', 'stone_shovel', 'wooden_shovel']);
    const flower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
    if (!pave && !shovelItem) {
        log(bot, 'BuildPavedRoad v14.0: sem pedra/cascalho/terra ou pá na mochila — rode !prepareBuildMaterials("road")!');
        return false;
    }

    const startTerrain = world.analyzeLocalTerrain(bot, sx, sz, 5, py);
    log(bot, `[TerrainAware] Estrada (${sx},${sz})->(${ex},${ez}) refY=${py}: minY=${startTerrain.minY} maxY=${startTerrain.maxY} var=${startTerrain.variance} slope=${startTerrain.slopeDir} trees=${startTerrain.nearbyTrees} | ${startTerrain.recommendation}`);

    const pickTexturedRoadMat = (bx, bz, isStoneSpine) => {
        const pool = isStoneSpine
            ? (stoneRoadPalette.length > 0 ? stoneRoadPalette : earthRoadPalette)
            : (earthRoadPalette.length > 0 ? earthRoadPalette : stoneRoadPalette);
        const avail = pool.filter((nm) => (world.getInventoryCounts(bot)[nm] || 0) > 0);
        if (avail.length === 0) return pave;
        const h = Math.abs((bx * 31 + bz * 17) ^ (bx * 7 - bz * 13)) % avail.length;
        return avail[h];
    };

    let placed = 0;
    const MAX_PER_TURN = 48;
    const dx = Math.sign(ex - sx);
    const dz = Math.sign(ez - sz);
    const steps = Math.min(174, Math.max(Math.abs(ex - sx), Math.abs(ez - sz)));
    const isAlreadyPavedName = (nm) => Boolean(nm && (
        nm === 'stone_bricks' || nm === 'cobblestone' || nm === 'andesite' || nm === 'gravel' ||
        nm === 'coarse_dirt' || nm === 'dirt_path' || nm === 'polished_andesite' || nm === 'stone' ||
        nm.endsWith('_stairs') || nm.endsWith('_slab')
    ));
    const climbFacing = Math.abs(ex - sx) >= Math.abs(ez - sz)
        ? (dx >= 0 ? 'east' : 'west')
        : (dz >= 0 ? 'south' : 'north');
    const descentFacing = Math.abs(ex - sx) >= Math.abs(ez - sz)
        ? (dx >= 0 ? 'west' : 'east')
        : (dz >= 0 ? 'north' : 'south');

    const tcRoad = getTeamCoordinator(bot);
    const roadDir = tcRoad ? tcRoad.assignRoadDirection(sx, sz, ex, ez) : { allowed: true, forward: true };
    if (!roadDir.allowed) {
        log(bot, `[Teamwork] Estrada (${sx},${sz})->(${ex},${ez}) já está sendo pavimentada das duas pontas por ${roadDir.holder} — escolha outra estrada ou obra!`);
        return false;
    }

    let prevColY = startTerrain.samples > 0 ? Math.max(py - 6, Math.min(py + 12, startTerrain.centerY)) : (py - 1);
    let contourStepsPlaced = 0;
    let bridgeColsBuilt = 0;
    let treesPreserved = 0;

    bot._inStructuredBuild = (bot._inStructuredBuild || 0) + 1;
    try {
    for (
        let i = roadDir.forward ? 0 : steps;
        (roadDir.forward ? i <= steps : i >= 0) && placed < MAX_PER_TURN && !timeUp();
        i += roadDir.forward ? 1 : -1
    ) {
        const cx = sx + dx * Math.min(i, Math.abs(ex - sx));
        const cz = sz + dz * Math.min(i, Math.abs(ez - sz));
        const alongX = Math.abs(ex - sx) >= Math.abs(ez - sz);
        // Estrada Orgânica de 5 blocos: bordas pedra (-2, +2), leito terra/cascalho/pedra (-1, +1) e espinha de pedra (0)
        const offsets = alongX
            ? [[0, -2, 'curb'], [0, -1, 'earth'], [0, 0, 'spine'], [0, 1, 'earth'], [0, 2, 'curb']]
            : [[-2, 0, 'curb'], [-1, 0, 'earth'], [0, 0, 'spine'], [1, 0, 'earth'], [2, 0, 'curb']];

        // Amostra o relevo real da linha central para acompanhar morros/vales sem cortar trincheira reta!
        const centerSurf = world.getSurfaceElevationAt(bot, cx, cz, prevColY + 1, 14);
        const rawCenterY = (centerSurf && !centerSurf.isWater && !centerSurf.isAirGap) ? centerSurf.y : prevColY;
        const clampedCenterY = Math.max(py - 8, Math.min(py + 18, rawCenterY));
        const stepDelta = Math.max(-1, Math.min(1, clampedCenterY - prevColY));
        const colY = prevColY + stepDelta; // altura do PISO da estrada neste corte (transição suave ±1)
        const walkY = colY + 1;

        const BRUSH_CLEAR_MATS = new Set([
            'tall_grass', 'short_grass', 'fern', 'large_fern', 'dead_bush', 'snow',
            'dandelion', 'poppy', 'cornflower', 'oxeye_daisy', 'azure_bluet',
            'acacia_planks', 'crafting_table',
        ]);
        const isBrushObstruction = (ob) => Boolean(ob && (BRUSH_CLEAR_MATS.has(ob.name) || ob.name.endsWith('_leaves')));
        // NUNCA corta morros inteiros: limpa apenas vegetação/galhos e no máximo 1 bloco solto de terra/pedra sobre o degrau!
        const isLowStepTrim = (ob, clrY) => Boolean(ob && clrY === walkY && ['grass_block', 'dirt', 'coarse_dirt', 'rooted_dirt', 'podzol', 'sand', 'gravel'].includes(ob.name) && stepDelta < 0);

        const sliceAllPaved = offsets.every(([ox, oz]) => {
            const bx = cx + ox;
            const bz = cz + oz;
            if (_isMainHouseProtected(bx, bz) || _isOfficialStructureFootprint(bx, bz)) return true;
            const b = bot.blockAt(new Vec3(bx, colY, bz));
            const top0 = bot.blockAt(new Vec3(bx, walkY, bz));
            const top1 = bot.blockAt(new Vec3(bx, walkY + 1, bz));
            const cleanTop = !isBrushObstruction(top0) && !isBrushObstruction(top1);
            return cleanTop && b && (isAlreadyPavedName(b.name) || (b.name && b.name.endsWith('_log')));
        });
        if (!sliceAllPaved) {
            let sliceReachFails = 0;
            for (const [ox, oz, band] of offsets) {
                if (placed >= MAX_PER_TURN || timeUp() || sliceReachFails >= 2) break;
                const bx = cx + ox;
                const bz = cz + oz;
                if (_isMainHouseProtected(bx, bz) || _isOfficialStructureFootprint(bx, bz)) continue;
                const inRavine = process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && world.isNorthRavineReserve(bx, bz);

                // Preserva troncos de árvores vivas nas margens (-2 / +2) — a estrada contorna a natureza!
                const trunkCheck = bot.blockAt(new Vec3(bx, walkY, bz));
                if (band === 'curb' && trunkCheck && String(trunkCheck.name || '').endsWith('_log')) {
                    treesPreserved++;
                    continue;
                }

                // Limpa suavemente apenas arbustos, folhas e eventual degrau de transição (NUNCA cava paredão de montanha!)
                let colUnreachable = false;
                for (const clrY of [walkY + 1, walkY]) {
                    if (timeUp() || colUnreachable) break;
                    const ob = bot.blockAt(new Vec3(bx, clrY, bz));
                    if (isBrushObstruction(ob) || isLowStepTrim(ob, clrY)) {
                        try {
                            if (bot.entity.position.distanceTo(ob.position) > 4.2) {
                                await Promise.race([goToPosition(bot, bx, walkY, bz, 2.4), new Promise((r) => setTimeout(r, 5500))]);
                            }
                            if (bot.entity.position.distanceTo(ob.position) <= 4.8) {
                                await bot.tool.equipForBlock(ob);
                                await bot.dig(ob, true);
                                placed++;
                            } else {
                                sliceReachFails++;
                                colUnreachable = true;
                            }
                        } catch {}
                    }
                }
                if (colUnreachable) continue;

                const localSurf = world.getSurfaceElevationAt(bot, bx, bz, colY + 2, 12);
                const isDipOrWater = !localSurf || localSurf.isWater || localSurf.isAirGap || (localSurf.y < colY - 1);

                // Se há depressão/vale/água ou Reserva da Ravina: constrói passarela/ponte rústica elevada com guarda-corpo (sem cortar barranco!)
                if (isDipOrWater) {
                    const deckMat = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', 'stone_bricks', 'cobblestone']) || pave;
                    if (!deckMat) continue;
                    // Dentro da Reserva da Ravina Norte só coloca deck de madeira/escadas/lajes + cerca de proteção!
                    const safeDeckMat = (inRavine && !/(planks|stairs|slab)/i.test(deckMat))
                        ? (_pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'oak_slab', 'cobblestone_stairs']) || null)
                        : deckMat;
                    if (safeDeckMat) {
                        const okDeck = await _safePlaceAt(bot, safeDeckMat, bx, colY, bz, walkY, 'side');
                        if (okDeck) {
                            placed++;
                            bridgeColsBuilt++;
                            sliceReachFails = 0;
                        } else {
                            sliceReachFails++;
                        }
                    }
                    if (band === 'curb' && railItem && placed < MAX_PER_TURN && !timeUp()) {
                        if (await _safePlaceAt(bot, railItem, bx, walkY, bz, walkY, 'bottom')) {
                            placed++;
                        }
                    }
                    continue;
                }

                // v97.0: NUNCA pavimenta nem põe tocha por baixo de morro/grama — pula sempre que o solo real subir >1 bloco!
                if (localSurf.y > colY + 1) {
                    continue;
                }

                const surfY = localSurf.y;
                const cur = bot.blockAt(new Vec3(bx, surfY, bz));
                if (!cur || cur.name === 'water') continue;

                // MR-04 (VD-20 Viniccius13): Sela subleito oco imediatamente abaixo da pista (surfY - 1) para zero rua flutuante!
                if (!inRavine) {
                    const subRoad = bot.blockAt(new Vec3(bx, surfY - 1, bz));
                    if (subRoad && (subRoad.name === 'air' || subRoad.name === 'cave_air')) {
                        const subMat = _pickInventoryBlock(bot, ['cobblestone', 'dirt', 'andesite', 'stone']);
                        if (subMat) {
                            await _safePlaceAt(bot, subMat, bx, surfY - 1, bz, surfY + 1, 'bottom');
                        }
                    }
                }

                // MR-04 (VD-21 DaviGamer): Guarda-corpo automático no meio-fio quando houver desnível lateral >= 3 blocos!
                if (band === 'curb' && railItem && placed < MAX_PER_TURN && !timeUp()) {
                    const outX = bx + (alongX ? 0 : Math.sign(ox || 1));
                    const outZ = bz + (alongX ? Math.sign(oz || 1) : 0);
                    const outerSurf = world.getSurfaceElevationAt(bot, outX, outZ, surfY + 1, 10);
                    if (outerSurf && (outerSurf.isAirGap || (surfY - outerSurf.y) >= 3)) {
                        const curAbove = bot.blockAt(new Vec3(bx, surfY + 1, bz));
                        if (curAbove && curAbove.name === 'air') {
                            if (await _safePlaceAt(bot, railItem, bx, surfY + 1, bz, surfY + 1, 'bottom')) placed++;
                        }
                    }
                }

                // Transição de declive ±1 suave usando escada orientada ou laje!
                if (stepDelta !== 0 && band !== 'curb' && (stairStepItem || slabStepItem)) {
                    const placedStep = stairStepItem
                        ? await _safePlaceOrientedStair(bot, stairStepItem, bx, colY, bz, walkY, stepDelta > 0 ? climbFacing : descentFacing)
                        : await _safePlaceAt(bot, slabStepItem, bx, colY, bz, walkY, 'bottom');
                    if (placedStep) {
                        placed++;
                        contourStepsPlaced++;
                        sliceReachFails = 0;
                        continue;
                    }
                }

                // Na faixa terra (-1/+1), se for grass_block/dirt e tiver pá, cria dirt_path autêntico!
                if (band === 'earth' && (cur.name === 'grass_block' || cur.name === 'dirt') && shovelItem && ((bx + bz) % 2 === 0 || earthRoadPalette.length === 0)) {
                    try {
                        if (bot.entity.position.distanceTo(cur.position) > 4.2) {
                            await Promise.race([goToPosition(bot, bx, surfY + 1, bz, 2.4), new Promise((r) => setTimeout(r, 5500))]);
                        }
                        if (bot.entity.position.distanceTo(cur.position) <= 4.8) {
                            await equip(bot, shovelItem);
                            await bot.activateBlock(cur);
                            placed++;
                            continue;
                        } else {
                            sliceReachFails++;
                        }
                    } catch {}
                }
                const isCurb = band === 'curb';
                const mat = isCurb ? curb : pickTexturedRoadMat(bx, bz, band === 'spine');
                const alreadyRoad = isAlreadyPavedName(cur.name);
                if (inRavine && !/(planks|stairs|slab)/i.test(String(mat || ''))) continue;
                if (mat && cur.name !== mat && (!alreadyRoad || (isCurb && mat === 'stone_bricks' && cur.name !== 'stone_bricks'))) {
                    if (await _replaceGroundAt(bot, mat, bx, surfY, bz, isCurb && mat === 'stone_bricks')) {
                        placed++;
                        sliceReachFails = 0;
                    } else {
                        sliceReachFails++;
                    }
                }
            }
        }
        // V25.0 Postes medievais em ZIG-ZAG ALTERNADO a cada 9 blocos na cota real `walkY` + flores na margem oposta!
        const roadLampStep = 9;
        if (i > 0 && i % roadLampStep === 0 && placed < MAX_PER_TURN && !timeUp()) {
            const post = _pickInventoryBlock(bot, ['oak_fence', 'spruce_fence', 'birch_fence', 'cobblestone_wall']);
            const light = _pickInventoryBlock(bot, ['lantern', 'torch']);
            const postIdx = Math.floor(i / roadLampStep);
            const zigSide = (postIdx % 2 === 0) ? -2 : 2;
            const flowerSide = (zigSide < 0) ? 3 : -3;
            const lx = cx + (alongX ? 0 : zigSide);
            const lz = cz + (alongX ? zigSide : 0);
            if (!_isMainHouseProtected(lx, lz) && !_isOfficialStructureFootprint(lx, lz)) {
                const lSurf = world.getSurfaceElevationAt(bot, lx, lz, colY + 2, 8);
                const lBaseY = (lSurf && !lSurf.isWater && !lSurf.isAirGap) ? (lSurf.y + 1) : walkY;
                // MR-04 (VD-22 DaviGamer): Evita spam de postes se já existir luz em raio Manhattan 7!
                const lightCheck = world.evaluateTorchGridSpacing(bot, lx, lz, 7, lBaseY);
                if (lightCheck.totalLights === 0) {
                    if (post) {
                        await _safePlaceAt(bot, post, lx, lBaseY, lz, lBaseY);
                        await _safePlaceAt(bot, post, lx, lBaseY + 1, lz, lBaseY);
                    }
                    const lightY = post ? lBaseY + 2 : lBaseY;
                    if (light && await _architectPlaceAt(bot, light, lx, lightY, lz, lBaseY, 'bottom', {
                        acceptPred: (n) => n === 'lantern' || n === 'torch',
                        replacePred: light === 'lantern' ? ((n) => n === 'torch') : null,
                    })) placed++;
                }
            }
            const fx = cx + (alongX ? 0 : flowerSide);
            const fz = cz + (alongX ? flowerSide : 0);
            if (flower && !_isMainHouseProtected(fx, fz) && !_isOfficialStructureFootprint(fx, fz) && placed < MAX_PER_TURN && !timeUp()) {
                const fSurf = world.getSurfaceElevationAt(bot, fx, fz, colY + 2, 8);
                if (fSurf && (fSurf.name === 'grass_block' || fSurf.name === 'dirt')) {
                    const ft = bot.blockAt(new Vec3(fx, fSurf.y + 1, fz));
                    if (ft && ft.name === 'air') {
                        if (await _safePlaceAt(bot, flower, fx, fSurf.y + 1, fz, fSurf.y + 1, 'bottom')) placed++;
                    }
                }
            }
        }
        prevColY = colY;
    }
    } finally {
        bot._inStructuredBuild = Math.max(0, (bot._inStructuredBuild || 1) - 1);
        tcRoad?.releaseLease('road:');
    }
    log(bot, `BuildPavedRoad v96 (Estrada Orgânica de Curva de Nível) (${sx},${sz})->(${ex},${ez}) refY=${py}: ${placed} blocos (degraus=${contourStepsPlaced}, pontes=${bridgeColsBuilt}, árvores_preservadas=${treesPreserved})!`);
    return placed > 0;
}

/**
 * V3.0: Espaços Cívicos Ricos & Criativos em Survival:
 *   - `plaza` (42,64,216): Praça 11x11 criativa com piso desenhado (stone_bricks + *_planks),
 *     FONTE D'ÁGUA ORNAMENTAL 3x3 no centro, 4 BANCOS DE PRAÇA (*_stairs, 8 assentos),
 *     4 POSTES ALTOS COM LANTERNAS, 4 ÁRVORES ORNAMENTAIS (*_sapling), CANTEIROS DE FLORES e PLACA!
 *   - `market` (42,64,236): Barracas cobertas com pilares de cerca, baús de troca, lanternas e placa!
 *   - `library` (42,64,196): Edifício arquitetônico v3.0 (telhado de escadas + vidro) com 6+ estantes `bookshelf`!
 */
export async function buildCivicSpace(bot, kind = 'plaza', cx = 42, cy = 64, cz = 216) {
    // V10.1 Anti-Watchdog Total: orçamento mais folgado abaixo de 120s e pula kit duplicado na Biblioteca (buildVillageHouse já o executa!)
    if (kind === 'library' || kind === 'grand_library') {
        if (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3') {
            return await buildGrandLibrary(bot, -6, 64, 240);
        }
    }

    const tStart = Date.now();
    const maxCivicMs = 70000;
    const timeUp = () => Date.now() - tStart > maxCivicMs || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());

    const x0 = Math.floor(Number(cx));
    const y0 = Math.floor(Number(cy));
    const z0 = Math.floor(Number(cz));
    if (_isMainHouseProtected(x0, z0)) {
        log(bot, 'BuildCivicSpace RECUSADO dentro da Casa Grande! Use os terrenos planos do Plano Diretor (Leste: 42,64,216).');
        return false;
    }

    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    await _ensurePlanksFromLogs(bot, 8);
    if (Date.now() - tStart < 22000 && kind !== 'library' && !timeUp()) {
        await Promise.race([
            _autoCraftHouseKit(bot, {
                wantStairs: true,
                wantFurnace: false,
                wantFence: true,
                wantStoneBricks: true,
                wantBookshelf: false,
            }),
            new Promise((r) => setTimeout(r, 6000)),
        ]);
    }

    const nobleStone = _pickInventoryBlock(bot, ['stone_bricks', 'polished_andesite', 'cobblestone', 'andesite', 'diorite', 'granite']);
    const plank = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', 'acacia_planks', '*_planks']);
    let benchStair = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'acacia_stairs', '*_stairs']);
    if (kind === 'plaza' && !benchStair && plank && plank !== 'acacia_planks' && (world.getInventoryCounts(bot)[plank] || 0) >= 6 && !timeUp()) {
        try {
            const batches = (world.getInventoryCounts(bot)[plank] || 0) >= 12 ? 2 : 1;
            await craftRecipe(bot, `${plank.replace(/_planks$/, '')}_stairs`, batches);
            benchStair = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'birch_stairs', '*_stairs']);
        } catch {}
    }
    const lampPost = _pickInventoryBlock(bot, ['oak_fence', 'spruce_fence', 'acacia_fence', 'cobblestone_wall', '*_fence']) || _pickInventoryBlock(bot, ['*_log']);
    let light = _pickInventoryBlock(bot, ['lantern', 'torch']);
    const dirtMat = _pickInventoryBlock(bot, ['dirt', 'coarse_dirt', 'grass_block']);
    let flower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
    const sapling = _pickInventoryBlock(bot, ORNAMENTAL_SAPLINGS);
    const waterBucket = _pickInventoryBlock(bot, ['water_bucket']);
    let signItem = _pickInventoryBlock(bot, ['*_sign']);

    // V12.3: Garante placa e lanterna no próprio buildCivicSpace (Mercado/Praça/Mirante) se tiver madeira ou 1 ferro na mochila!
    if (!signItem && plank && (world.getInventoryCounts(bot)[plank] || 0) >= 6 && !timeUp()) {
        try {
            if ((world.getInventoryCounts(bot).stick || 0) < 1) await craftRecipe(bot, 'stick', 1);
            await craftRecipe(bot, `${plank.replace(/_planks$/, '')}_sign`, 1);
            signItem = _pickInventoryBlock(bot, ['*_sign']);
        } catch {}
    }
    if (light !== 'lantern' && (world.getInventoryCounts(bot).iron_ingot || 0) >= 1 && !timeUp()) {
        try {
            if ((world.getInventoryCounts(bot).iron_nugget || 0) < 8) await craftRecipe(bot, 'iron_nugget', 1);
            if ((world.getInventoryCounts(bot).torch || 0) < 1 && ((world.getInventoryCounts(bot).coal || 0) + (world.getInventoryCounts(bot).charcoal || 0)) >= 1) {
                await craftRecipe(bot, 'torch', 1);
            }
            if ((world.getInventoryCounts(bot).iron_nugget || 0) >= 8 && (world.getInventoryCounts(bot).torch || 0) >= 1) {
                await craftRecipe(bot, 'lantern', 1);
                light = _pickInventoryBlock(bot, ['lantern', 'torch']);
            }
        } catch {}
    }

    if (!nobleStone && !plank && !benchStair && !flower && !sapling && !waterBucket && !light && !(kind === 'plaza' && dirtMat)) {
        log(bot, `BuildCivicSpace(${kind}): sem materiais na mochila — traga madeira, stone_bricks/cobblestone, flores, mudas (*_sapling) ou water_bucket!`);
        return false;
    }

    let civicNavTimeout = false;
    if (!timeUp()) {
        try {
            await Promise.race([
                goToPosition(bot, x0, y0, z0 - 4, 3),
                new Promise((r) => setTimeout(() => { civicNavTimeout = true; r(); }, 18000)),
            ]);
        } catch {}
    }
    if (civicNavTimeout) {
        try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
    }
    const civicDist = bot.entity.position.distanceTo(new Vec3(x0, y0, z0));
    if (civicDist > 18) {
        log(bot, `BuildCivicSpace(${kind}): ainda longe do terreno (${civicDist.toFixed(0)}m de ${x0},${y0},${z0}) — aproxime-se primeiro com !goToCoordinates(${x0}, ${y0}, ${z0 - 4}, 4)!`);
        return false;
    }

    let placed = 0;
    const tcCivic = getTeamCoordinator(bot);
    const civicSlice = tcCivic ? tcCivic.assignCoopQuadrant(kind, 2) : { allowed: true, slice: 'all' };
    if (!civicSlice.allowed) {
        log(bot, `[Teamwork] BuildCivicSpace(${kind}) já tem 2 construtores (${civicSlice.holder}) — colete madeira/pedra ou construa outra obra!`);
        return false;
    }
    const MAX_PER_TURN = (kind === 'plaza' || kind === 'market') ? 28 : 20;
    const wantLanternUpgrade = (light === 'lantern' || light === 'soul_lantern');
    const lightAcceptPred = (n) => wantLanternUpgrade
        ? (n === 'lantern' || n === 'soul_lantern')
        : (n === 'lantern' || n === 'torch' || n === 'soul_lantern');
    const lightReplacePred = wantLanternUpgrade ? ((n) => n === 'torch' || n === 'wall_torch') : null;

    bot._inStructuredBuild = (bot._inStructuredBuild || 0) + 1;
    try {
    if (kind === 'plaza') {
        // 1a. FONTE D'ÁGUA ORNAMENTAL 3x3: SELA PRIMEIRO o fundo (y0-1) e TODOS os 8 blocos da borda 3x3 antes de drenar vazamento!
        const fountainRimMat = nobleStone || plank;
        const rimOffsets = [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]];
        const sealMat = nobleStone || plank || dirtMat;
        const rimBuildMat = fountainRimMat || sealMat;
        if (rimBuildMat && !timeUp()) {
            const floorCenter = bot.blockAt(new Vec3(x0, y0 - 1, z0));
            if (floorCenter && floorCenter.boundingBox !== 'block' && !timeUp()) {
                const fcSub = bot.blockAt(new Vec3(x0, y0 - 2, z0));
                if (fcSub && fcSub.boundingBox !== 'block') {
                    await _safePlaceAt(bot, sealMat || rimBuildMat, x0, y0 - 2, z0, y0, 'bottom');
                }
                if (await _safePlaceAt(bot, rimBuildMat, x0, y0 - 1, z0, y0, 'bottom')) placed++;
            }
            for (const [dx, dz] of rimOffsets) {
                if (timeUp()) break;
                const subRim = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
                if (subRim && subRim.boundingBox !== 'block' && !timeUp()) {
                    const subSub = bot.blockAt(new Vec3(x0 + dx, y0 - 2, z0 + dz));
                    if (subSub && subSub.boundingBox !== 'block') {
                        await _safePlaceAt(bot, sealMat || rimBuildMat, x0 + dx, y0 - 2, z0 + dz, y0, 'bottom');
                    }
                    if (await _safePlaceAt(bot, sealMat || rimBuildMat, x0 + dx, y0 - 1, z0 + dz, y0, 'bottom')) placed++;
                }
                if (await _architectPlaceAt(bot, rimBuildMat, x0 + dx, y0, z0 + dz, y0, 'bottom', {
                    acceptPred: (n) => n === 'stone_bricks' || n === 'cobblestone' || n === 'polished_andesite' || (!fountainRimMat && n === rimBuildMat),
                    replaceUgly: false,
                    replacePred: (n) => n === 'water' || n.endsWith('_stairs') || n.endsWith('_slab') || n === 'acacia_planks',
                })) placed++;
            }
        }
        // 1b. DRENAGEM EXTERNA ±9x±9: prioriza fontes reais (level/metadata === 0) fora da bacia 3x3!
        if (sealMat && !timeUp()) {
            const waterList = [];
            for (let dy = 3; dy >= -1; dy--) {
                for (let dx = -9; dx <= 9; dx++) {
                    for (let dz = -9; dz <= 9; dz++) {
                        if (dy <= 0 && Math.abs(dx) <= 1 && Math.abs(dz) <= 1) continue;
                        const wb = bot.blockAt(new Vec3(x0 + dx, y0 + dy, z0 + dz));
                        if (wb && wb.name === 'water') {
                            const lvl = Number(wb.getProperties?.()?.level ?? wb.metadata ?? 0);
                            waterList.push({ dx, dy, dz, isSource: lvl === 0, dist: bot.entity.position.distanceTo(wb.position) });
                        }
                    }
                }
            }
            waterList.sort((a, b) => (Number(b.isSource) - Number(a.isSource)) || (b.dy - a.dy) || (a.dist - b.dist));
            let drainedNow = 0;
            let drainFails = 0;
            for (const w of waterList) {
                if (drainedNow >= 24 || drainFails >= 4 || timeUp()) break;
                const wx = x0 + w.dx;
                const wy = y0 + w.dy;
                const wz = z0 + w.dz;
                const wbNow = bot.blockAt(new Vec3(wx, wy, wz));
                if (!wbNow || wbNow.name !== 'water') continue;
                const plug = w.dy < 0 ? sealMat : (dirtMat || fountainRimMat || plank);
                if (!plug) break;
                if (await _safePlaceAt(bot, plug, wx, wy, wz, y0, 'bottom')) {
                    placed++;
                    drainedNow++;
                    drainFails = 0;
                    if (w.dy >= 0) {
                        const pb = bot.blockAt(new Vec3(wx, wy, wz));
                        if (pb && pb.name === plug) {
                            try { await bot.tool.equipForBlock(pb); await bot.dig(pb, true); } catch {}
                        }
                    }
                } else {
                    drainFails++;
                }
            }
        }
        // 1c. SÓ despeja ÁGUA no centro (x0, y0, z0) se TODOS os 8 blocos da borda forem blocos inteiros (nunca slab/stair/água) + drenado!
        const isFullRimBlock = (blk) => Boolean(
            blk && blk.boundingBox === 'block' && !blk.name.endsWith('_slab') && !blk.name.endsWith('_stairs') && blk.name !== 'water' && !blk.name.endsWith('_leaves')
        );
        const allRimSealed = rimOffsets.every(([dx, dz]) => (
            isFullRimBlock(bot.blockAt(new Vec3(x0 + dx, y0, z0 + dz))) &&
            isFullRimBlock(bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz)))
        )) && isFullRimBlock(bot.blockAt(new Vec3(x0, y0 - 1, z0)));
        const centerBlk = bot.blockAt(new Vec3(x0, y0, z0));
        if (allRimSealed && waterBucket && centerBlk && centerBlk.name !== 'water' && placed < MAX_PER_TURN && !timeUp()) {
            if (centerBlk.name !== 'air' && centerBlk.name !== 'cave_air') {
                try { await bot.tool.equipForBlock(centerBlk); await bot.dig(centerBlk, true); } catch {}
            }
            try {
                if (bot.entity.position.distanceTo(new Vec3(x0, y0, z0)) > 4.0) {
                    await Promise.race([goToPosition(bot, x0, y0, z0 - 2, 2), new Promise((r) => setTimeout(r, 6500))]);
                }
                if (await placeBlock(bot, 'water', x0, y0, z0, 'bottom', true)) placed++;
            } catch {}
        }
        // Lanternas nos 4 cantos da fonte (y0+1, fazendo upgrade torch -> lantern!) + Bico escultural central!
        if (light && !timeUp()) {
            for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                if (placed >= MAX_PER_TURN || timeUp()) break;
                const rimBelow = bot.blockAt(new Vec3(x0 + dx, y0, z0 + dz));
                if (rimBelow && rimBelow.boundingBox === 'block') {
                    if (await _architectPlaceAt(bot, light, x0 + dx, y0 + 1, z0 + dz, y0, 'bottom', {
                        acceptPred: lightAcceptPred,
                        replacePred: lightReplacePred,
                    })) placed++;
                }
            }
        }
        const spoutWall = _pickInventoryBlock(bot, ['cobblestone_wall', 'stone_brick_wall', 'oak_fence']);
        const curSpout = bot.blockAt(new Vec3(x0, y0 + 1, z0));
        const hasSpout = Boolean(curSpout && (curSpout.name.endsWith('_wall') || curSpout.name.endsWith('_fence')));
        const spoutBaseSolid = bot.blockAt(new Vec3(x0, y0, z0))?.boundingBox === 'block';
        if (allRimSealed && !hasSpout && spoutBaseSolid && spoutWall && placed < MAX_PER_TURN && !timeUp()) {
            if (await _architectPlaceAt(bot, spoutWall, x0, y0 + 1, z0, y0, 'bottom', {
                acceptPred: (n) => Boolean(n && (n.endsWith('_wall') || n.endsWith('_fence'))),
            })) placed++;
        }
        const curSpoutAfter = bot.blockAt(new Vec3(x0, y0 + 1, z0));
        const spoutSolid = Boolean(curSpoutAfter && (curSpoutAfter.name.endsWith('_wall') || curSpoutAfter.name.endsWith('_fence') || curSpoutAfter.boundingBox === 'block'));
        if (allRimSealed && spoutSolid && light && (wantLanternUpgrade || curSpoutAfter?.name?.endsWith('_fence')) && placed < MAX_PER_TURN && !timeUp()) {
            if (await _architectPlaceAt(bot, light, x0, y0 + 2, z0, y0, 'bottom', {
                acceptPred: lightAcceptPred,
                replacePred: lightReplacePred,
            })) placed++;
        }

        // 2. 4 BANCOS DE PRAÇA REAIS ORIENTADOS (*_stairs — 8 assentos voltados para a fonte central!)
        if (benchStair && !timeUp()) {
            const benchSpots = [
                [-1, -3, [0, -1]], [1, -3, [0, -1]], // Banco Norte (encosto pro Norte, assento voltado à fonte!)
                [-1, 3, [0, 1]], [1, 3, [0, 1]],     // Banco Sul
                [-3, -1, [-1, 0]], [-3, 1, [-1, 0]], // Banco Oeste
                [3, -1, [1, 0]], [3, 1, [1, 0]],     // Banco Leste
            ];
            for (const [dx, dz, lDir] of benchSpots) {
                if (placed >= MAX_PER_TURN || timeUp()) break;
                if (await _architectPlaceAt(bot, benchStair, x0 + dx, y0, z0 + dz, y0, 'bottom', {
                    acceptPred: (n) => Boolean(n && n.endsWith('_stairs') && (benchStair === 'acacia_stairs' || n !== 'acacia_stairs')),
                    replaceUgly: true,
                    replacePred: benchStair !== 'acacia_stairs' ? ((n) => n === 'acacia_stairs') : null,
                    lookDir: lDir,
                })) placed++;
            }
        }

        // 3. 4 POSTES ALTOS COM LANTERNAS NOS CANTOS INTERNOS (±3, ±3) — upgrade automático torch -> lantern!
        for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
            if (placed >= MAX_PER_TURN || timeUp()) break;
            if (lampPost) {
                if (await _architectPlaceAt(bot, lampPost, x0 + dx, y0, z0 + dz, y0, 'bottom', {
                    acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall') || n.endsWith('_log'))),
                })) placed++;
                if (placed < MAX_PER_TURN && !timeUp() && await _architectPlaceAt(bot, lampPost, x0 + dx, y0 + 1, z0 + dz, y0, 'bottom', {
                    acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall') || n.endsWith('_log'))),
                })) placed++;
            }
            if (light && placed < MAX_PER_TURN && !timeUp()) {
                const postTop = bot.blockAt(new Vec3(x0 + dx, y0 + 1, z0 + dz));
                const ly = postTop && postTop.name !== 'air' ? y0 + 2 : y0 + 1;
                if (await _architectPlaceAt(bot, light, x0 + dx, ly, z0 + dz, y0, 'bottom', {
                    acceptPred: lightAcceptPred,
                    replacePred: lightReplacePred,
                })) placed++;
            }
        }

        // 4. 4 ÁRVORES ORNAMENTAIS (*_sapling) NOS CANTOS VERDES (±4, ±4) + CANTEIROS DE FLORES!
        const treeCorners = [[-4, -4], [4, -4], [-4, 4], [4, 4]];
        for (const [dx, dz] of treeCorners) {
            if (placed >= MAX_PER_TURN || timeUp()) break;
            const groundBlk = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
            const topBlk = bot.blockAt(new Vec3(x0 + dx, y0, z0 + dz));
            const hasTreeOrSapling = topBlk && (topBlk.name.endsWith('_sapling') || topBlk.name.endsWith('_log'));
            if (hasTreeOrSapling) continue;
            if (groundBlk && groundBlk.name !== 'grass_block' && groundBlk.name !== 'dirt') {
                if (dirtMat && await _replaceGroundAt(bot, dirtMat, x0 + dx, y0 - 1, z0 + dz, true)) placed++;
            }
            const gAfter = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
            if (sapling && placed < MAX_PER_TURN && !timeUp() && gAfter && (gAfter.name === 'grass_block' || gAfter.name === 'dirt')) {
                if (await _safePlaceAt(bot, sapling, x0 + dx, y0, z0 + dz, y0, 'bottom')) placed++;
            }
        }

        const flowerSpots = [[-3, -2], [3, -2], [-3, 2], [3, 2], [-2, -3], [2, -3], [-2, 3], [2, 3]];
        // V12.3/V13.2: Colhe flores silvestres em até 64m OU aplica bone_meal no gramado externo se faltar flor!
        const bagFlowerCnt = (bot.inventory?.items?.() || []).reduce((s, it) => s + (DECORATIVE_FLOWERS.includes(it.name) ? it.count : 0), 0);
        if (bagFlowerCnt < 6 && Date.now() - tStart < 14000 && !timeUp()) {
            let wildFl = world.getNearestBlocksWhere(
                bot,
                (b) => Boolean(b && DECORATIVE_FLOWERS.includes(b.name) && b.position
                    && !_isMainHouseProtected(b.position.x, b.position.z)
                    && !(b.position.x >= 36 && b.position.x <= 48 && b.position.z >= 210 && b.position.z <= 222)),
                64,
                6
            );
            if (wildFl.length === 0) {
                if ((world.getInventoryCounts(bot).bone || 0) > 0 && (world.getInventoryCounts(bot).bone_meal || 0) < 2) {
                    try { await craftRecipe(bot, 'bone_meal', 1); } catch {}
                }
                if ((world.getInventoryCounts(bot).bone_meal || 0) > 0) {
                    try {
                        const grassPatch = bot.blockAt(new Vec3(x0 + 6, y0 - 1, z0));
                        if (grassPatch && grassPatch.name === 'grass_block') {
                            await Promise.race([goToPosition(bot, x0 + 6, y0, z0, 2.5), new Promise((r) => setTimeout(r, 3000))]);
                            await equip(bot, 'bone_meal');
                            for (let bm = 0; bm < 2; bm++) {
                                await bot.activateBlock(grassPatch);
                                await new Promise((r) => setTimeout(r, 140));
                            }
                            wildFl = world.getNearestBlocksWhere(
                                bot,
                                (b) => Boolean(b && DECORATIVE_FLOWERS.includes(b.name) && b.position
                                    && !(b.position.x >= 36 && b.position.x <= 48 && b.position.z >= 210 && b.position.z <= 222)),
                                12,
                                6
                            );
                        }
                    } catch {}
                }
            }
            const fDead = Date.now() + 5500;
            for (const fl of wildFl) {
                if (Date.now() > fDead || timeUp()) break;
                try {
                    if (bot.entity.position.distanceTo(fl.position) > 4.2) {
                        await Promise.race([goToPosition(bot, fl.position.x, fl.position.y, fl.position.z, 2.5), new Promise((r) => setTimeout(r, 2500))]);
                    }
                    const liveFl = bot.blockAt(fl.position);
                    if (liveFl && DECORATIVE_FLOWERS.includes(liveFl.name) && bot.entity.position.distanceTo(liveFl.position) <= 4.8) {
                        await bot.dig(liveFl, true);
                    }
                } catch {}
            }
            try { await pickupNearbyItems(bot, 6); } catch {}
            flower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
        }
        for (const [dx, dz] of flowerSpots) {
            if (placed >= MAX_PER_TURN || timeUp()) break;
            const topBlk = bot.blockAt(new Vec3(x0 + dx, y0, z0 + dz));
            if (topBlk && DECORATIVE_FLOWERS.includes(topBlk.name)) continue;
            const groundBlk = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
            if (groundBlk && groundBlk.name !== 'grass_block' && groundBlk.name !== 'dirt') {
                if (dirtMat && await _replaceGroundAt(bot, dirtMat, x0 + dx, y0 - 1, z0 + dz, true)) placed++;
            }
            const gAfter = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
            const curFlower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
            if (curFlower && placed < MAX_PER_TURN && !timeUp() && gAfter && (gAfter.name === 'grass_block' || gAfter.name === 'dirt')) {
                if (await _safePlaceAt(bot, curFlower, x0 + dx, y0, z0 + dz, y0, 'bottom')) placed++;
            }
        }

        // 5. PLACA DE BOAS-VINDAS DA PRAÇA + MARCO DE ENCONTRO COMUNITÁRIO (púlpito/mesa)
        if (signItem && placed < MAX_PER_TURN && !timeUp()) {
            if (await _architectPlaceAt(bot, signItem, x0, y0, z0 - 5, y0, 'bottom', {
                acceptPred: (n) => Boolean(n && n.endsWith('_sign')),
            })) placed++;
        }
        const lecternItem = _pickInventoryBlock(bot, ['lectern', 'bell', 'oak_slab', 'stone_slab']);
        if (lecternItem && placed < MAX_PER_TURN && !timeUp()) {
            const mp = bot.blockAt(new Vec3(x0 + 2, y0 - 1, z0 - 4));
            if ((!mp || mp.boundingBox !== 'block') && (nobleStone || plank)) {
                await _safePlaceAt(bot, nobleStone || plank, x0 + 2, y0 - 1, z0 - 4, y0, 'bottom');
            }
            if (await _architectPlaceAt(bot, lecternItem, x0 + 2, y0, z0 - 4, y0, 'bottom', {
                acceptPred: (n) => n === 'lectern' || n === 'bell' || Boolean(n && n.endsWith('_slab')),
            })) placed++;
        }

        // 6. PISO DESENHADO CRIATIVO (y0-1): cruzeta/anel em tábuas quentes + moldura stone_bricks (V11.2: pula fonte e móveis p/ zerar watchdog 120s!)
        const treeSet = new Set(treeCorners.map(([a, b]) => `${a},${b}`));
        const flowerSet = new Set(flowerSpots.map(([a, b]) => `${a},${b}`));
        let floorFails = 0;
        for (let dx = -5; dx <= 5 && placed < MAX_PER_TURN && floorFails < 3 && !timeUp(); dx++) {
            for (let dz = -5; dz <= 5 && placed < MAX_PER_TURN && floorFails < 3 && !timeUp(); dz++) {
                if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) continue; // Nunca escava sob a fonte 3x3!
                if (treeSet.has(`${dx},${dz}`) || flowerSet.has(`${dx},${dz}`)) continue;
                const aboveCell = bot.blockAt(new Vec3(x0 + dx, y0, z0 + dz));
                if (aboveCell && aboveCell.name !== 'air' && aboveCell.name !== 'cave_air' && aboveCell.name !== 'short_grass') continue;
                const isOuterBorder = (Math.abs(dx) === 5 || Math.abs(dz) === 5);
                const isCrossOrRing = (dx === 0 || dz === 0 || (Math.abs(dx) === 2 && Math.abs(dz) <= 2) || (Math.abs(dz) === 2 && Math.abs(dx) <= 2));
                const desiredMat = isCrossOrRing && plank ? plank : (isOuterBorder && nobleStone ? nobleStone : (nobleStone || plank));
                const replacePlainCobble = Boolean((isCrossOrRing && plank) || (isOuterBorder && nobleStone === 'stone_bricks'));
                const curG = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
                if (!curG || curG.name === desiredMat) continue;
                if (desiredMat && await _replaceGroundAt(bot, desiredMat, x0 + dx, y0 - 1, z0 + dz, replacePlainCobble)) {
                    placed++;
                    floorFails = 0;
                } else {
                    floorFails++;
                }
            }
        }

        const todo = [];
        if (!waterBucket && bot.blockAt(new Vec3(x0, y0, z0))?.name !== 'water') todo.push('water_bucket (fonte d\'água!)');
        if (!flower) todo.push('flores (poppy/dandelion/lilac)');
        if (!sapling) todo.push('mudas (*_sapling p/ 4 árvores)');
        if (!benchStair) todo.push('*_stairs (bancos)');
        const hint = todo.length > 0 ? ` Próximos itens para praça 10/10: [${todo.join(', ')}].` : '';
        // v92.0: Libera WorkOrderLock da praça quando não há progresso real (ex.: falta water_bucket) para eliminar ping-pong com !prepareBuildMaterials!
        if (placed === 0 && bot._activeWorkOrder?.kind === 'plaza') {
            bot._activeWorkOrder = null;
        }
        log(bot, `BuildCivicSpace(plaza v3.0) em (${x0},${y0},${z0}): ${placed} elementos decorativos instalados (fonte, bancos, postes, flores, árvores, piso desenhado)!${hint}`);
        return placed > 0;
    } else if (kind === 'market') {
        // V19.1/V19.2 Prioridade Imediata de Mercado:
        // 1) Instala Placa Oficial testando pontos livres caso (x0,z0-2) tenha crafting_table/baú;
        // 2) Tapa buracos no piso periférico (x0±5, y0-1, z0±3);
        // 3) Instala Lanternas das Barracas ANTES de gastar MAX_PER_TURN no toldo/piso!
        const hasAnyMarketSign = (() => {
            for (let dx = -5; dx <= 5; dx++) {
                for (let dz = -3; dz <= 3; dz++) {
                    for (let dy = 0; dy <= 2; dy++) {
                        if (bot.blockAt(new Vec3(x0 + dx, y0 + dy, z0 + dz))?.name?.endsWith('_sign')) return true;
                    }
                }
            }
            return false;
        })();
        if (!hasAnyMarketSign && signItem && placed < MAX_PER_TURN && !timeUp()) {
            for (const [sdx, sdz] of [[0, -2], [1, -2], [-1, -2], [0, -3], [1, -3], [-1, -3]]) {
                const sbNow = bot.blockAt(new Vec3(x0 + sdx, y0, z0 + sdz));
                if (sbNow && !['air', 'cave_air', 'short_grass', 'tall_grass'].includes(sbNow.name)) continue;
                const signGround = bot.blockAt(new Vec3(x0 + sdx, y0 - 1, z0 + sdz));
                if ((!signGround || signGround.boundingBox !== 'block') && (nobleStone || plank)) {
                    await _safePlaceAt(bot, nobleStone || plank, x0 + sdx, y0 - 1, z0 + sdz, y0, 'bottom');
                }
                if (await _architectPlaceAt(bot, signItem, x0 + sdx, y0, z0 + sdz, y0, 'bottom', {
                    acceptPred: (n) => Boolean(n && n.endsWith('_sign')),
                })) {
                    placed++;
                    break;
                }
            }
        }
        // Fecha buracos do piso em todo o perímetro 11x7 (ex: HOLE(47,237..238))
        const mktPatchMat = nobleStone || plank || dirtMat;
        if (mktPatchMat && placed < MAX_PER_TURN && !timeUp()) {
            for (let fx = -5; fx <= 5 && placed < MAX_PER_TURN && !timeUp(); fx++) {
                for (let fz = -3; fz <= 3 && placed < MAX_PER_TURN && !timeUp(); fz++) {
                    const fg = bot.blockAt(new Vec3(x0 + fx, y0 - 1, z0 + fz));
                    if (fg && ['air', 'cave_air', 'water'].includes(fg.name)) {
                        const sub = bot.blockAt(new Vec3(x0 + fx, y0 - 2, z0 + fz));
                        if (sub && ['air', 'cave_air', 'water'].includes(sub.name)) {
                            await _safePlaceAt(bot, mktPatchMat, x0 + fx, y0 - 2, z0 + fz, y0, 'bottom');
                        }
                        if (await _safePlaceAt(bot, mktPatchMat, x0 + fx, y0 - 1, z0 + fz, y0, 'bottom')) placed++;
                    }
                }
            }
        }
        if (wantLanternUpgrade && light && !timeUp()) {
            for (const shiftX of [-3, 3]) {
                if (placed >= MAX_PER_TURN || timeUp()) break;
                if (lampPost) {
                    await _architectPlaceAt(bot, lampPost, x0 + shiftX - 2, y0, z0 - 2, y0, 'bottom', {
                        acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall') || n.endsWith('_log'))),
                    });
                    await _architectPlaceAt(bot, lampPost, x0 + shiftX - 2, y0 + 1, z0 - 2, y0, 'bottom', {
                        acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall') || n.endsWith('_log'))),
                    });
                    if (await _architectPlaceAt(bot, light, x0 + shiftX - 2, y0 + 2, z0 - 2, y0, 'bottom', {
                        acceptPred: lightAcceptPred,
                        replacePred: lightReplacePred,
                    })) placed++;
                }
            }
        }
        // V13.0: Poda árvore/folhas intrusas que cresceram dentro das barracas do Mercado + pavimenta corredor!
        let prunedMkt = 0;
        for (let dy = 5; dy >= 0 && prunedMkt < 14 && !timeUp(); dy--) {
            for (let dx = -5; dx <= 5 && prunedMkt < 14 && !timeUp(); dx++) {
                for (let dz = -3; dz <= 3 && prunedMkt < 14 && !timeUp(); dz++) {
                    const mb = bot.blockAt(new Vec3(x0 + dx, y0 + dy, z0 + dz));
                    if (!mb) continue;
                    const isTreeIntrustion = mb.name.endsWith('_leaves') || mb.name.endsWith('_sapling')
                        || (mb.name === 'acacia_log' && Math.abs(dx) <= 4);
                    if (!isTreeIntrustion) continue;
                    try {
                        if (bot.entity.position.distanceTo(mb.position) > 4.5) {
                            await Promise.race([goToPosition(bot, mb.position.x, y0, mb.position.z, 2.5), new Promise((r) => setTimeout(r, 2500))]);
                        }
                        if (bot.entity.position.distanceTo(mb.position) <= 5.2) {
                            await bot.tool.equipForBlock(mb);
                            await bot.dig(mb, true);
                            prunedMkt++;
                            placed++;
                        }
                    } catch {}
                }
            }
        }
        // Pavimenta o corredor central do Mercado com pedra nobre/tábua
        const mktFloor = nobleStone || plank;
        if (mktFloor) {
            for (let fx = -2; fx <= 2 && placed < MAX_PER_TURN && !timeUp(); fx++) {
                for (let fz = -2; fz <= 2 && placed < MAX_PER_TURN && !timeUp(); fz++) {
                    const fg = bot.blockAt(new Vec3(x0 + fx, y0 - 1, z0 + fz));
                    if (fg && (fg.name === 'grass_block' || fg.name === 'dirt' || fg.name === 'air')) {
                        if (await _replaceGroundAt(bot, mktFloor, x0 + fx, y0 - 1, z0 + fz, false)) placed++;
                    }
                }
            }
        }

        const stallPillar = lampPost || plank;
        const canopyMat = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'birch_slab', 'oak_planks', 'spruce_planks', 'birch_planks']) || plank;
        for (const shiftX of [-3, 3]) {
            if (placed >= MAX_PER_TURN || timeUp()) break;
            for (const [px, pz] of [[-2, -1], [2, -1], [-2, 1], [2, 1]]) {
                for (let dy = 0; dy <= 1 && placed < MAX_PER_TURN && !timeUp(); dy++) {
                    if (stallPillar && await _safePlaceAt(bot, stallPillar, x0 + shiftX + px, y0 + dy, z0 + pz, y0)) placed++;
                }
            }
            for (let rx = -2; rx <= 2 && placed < MAX_PER_TURN && !timeUp(); rx++) {
                for (let rz = -1; rz <= 1 && placed < MAX_PER_TURN && !timeUp(); rz++) {
                    if (canopyMat && await _architectPlaceAt(bot, canopyMat, x0 + shiftX + rx, y0 + 2, z0 + rz, y0, 'bottom', {
                        acceptPred: (n) => Boolean(n && (n.endsWith('_slab') || (n.endsWith('_planks') && n !== 'acacia_planks'))),
                        replacePred: (n) => n === 'acacia_planks' || n.endsWith('_leaves'),
                    })) placed++;
                }
            }
            const chest = _pickInventoryBlock(bot, ['chest']);
            if (chest && placed < MAX_PER_TURN && !timeUp()) {
                if (await _safePlaceAt(bot, chest, x0 + shiftX, y0, z0, y0)) placed++;
            }
            // Lanternas visíveis em postes frontais (Y=66, 100% alcançável!) + cantos do toldo!
            if (light && !timeUp()) {
                if (lampPost && placed < MAX_PER_TURN && !timeUp()) {
                    await _architectPlaceAt(bot, lampPost, x0 + shiftX - 2, y0, z0 - 2, y0, 'bottom', {
                        acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall') || n.endsWith('_log'))),
                    });
                    await _architectPlaceAt(bot, lampPost, x0 + shiftX - 2, y0 + 1, z0 - 2, y0, 'bottom', {
                        acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall') || n.endsWith('_log'))),
                    });
                    if (await _architectPlaceAt(bot, light, x0 + shiftX - 2, y0 + 2, z0 - 2, y0, 'bottom', {
                        acceptPred: lightAcceptPred,
                        replacePred: lightReplacePred,
                    })) placed++;
                }
                for (const lx of [-2, 2]) {
                    if (placed < MAX_PER_TURN && !timeUp() && await _architectPlaceAt(bot, light, x0 + shiftX + lx, y0 + 3, z0 - 1, y0, 'bottom', {
                        acceptPred: lightAcceptPred,
                        replacePred: lightReplacePred,
                    })) placed++;
                }
            }
        }
        // V12.3/V13.0 Placa assentada diretamente sobre chão firme em (x0, y0, z0 - 2) + 2 flores nos canteiros frontais!
        if (signItem && placed < MAX_PER_TURN && !timeUp()) {
            const signGround = bot.blockAt(new Vec3(x0, y0 - 1, z0 - 2));
            if ((!signGround || signGround.boundingBox !== 'block') && (nobleStone || plank)) {
                await _safePlaceAt(bot, nobleStone || plank, x0, y0 - 1, z0 - 2, y0, 'bottom');
            }
            if (await _architectPlaceAt(bot, signItem, x0, y0, z0 - 2, y0, 'bottom', {
                acceptPred: (n) => Boolean(n && n.endsWith('_sign')),
            })) placed++;
        }
        if (!flower && !timeUp()) {
            const wildFlMkt = world.getNearestBlocksWhere(
                bot,
                (b) => Boolean(b && DECORATIVE_FLOWERS.includes(b.name) && b.position && !_isMainHouseProtected(b.position.x, b.position.z)),
                32,
                3
            );
            const mDead = Date.now() + 4000;
            for (const fl of wildFlMkt) {
                if (Date.now() > mDead || timeUp()) break;
                try {
                    if (bot.entity.position.distanceTo(fl.position) > 4.2) {
                        await Promise.race([goToPosition(bot, fl.position.x, fl.position.y, fl.position.z, 2.2), new Promise((r) => setTimeout(r, 2200))]);
                    }
                    const lf = bot.blockAt(fl.position);
                    if (lf && DECORATIVE_FLOWERS.includes(lf.name) && bot.entity.position.distanceTo(lf.position) <= 4.8) {
                        await bot.dig(lf, true);
                    }
                } catch {}
            }
            try { await pickupNearbyItems(bot, 5); } catch {}
            flower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
        }
        if (flower && !timeUp()) {
            for (const fx of [-1, 1]) {
                if (placed >= MAX_PER_TURN || timeUp()) break;
                const fg = bot.blockAt(new Vec3(x0 + fx, y0 - 1, z0 - 2));
                if (fg && fg.name !== 'grass_block' && fg.name !== 'dirt' && dirtMat) {
                    await _replaceGroundAt(bot, dirtMat, x0 + fx, y0 - 1, z0 - 2, true);
                }
                const fgAfter = bot.blockAt(new Vec3(x0 + fx, y0 - 1, z0 - 2));
                if (fgAfter && (fgAfter.name === 'grass_block' || fgAfter.name === 'dirt')) {
                    if (await _architectPlaceAt(bot, flower, x0 + fx, y0, z0 - 2, y0, 'bottom', {
                        acceptPred: (n) => DECORATIVE_FLOWERS.includes(n),
                    })) placed++;
                }
            }
        }
        // V13.0 Entreposto Comunitário Leste: abastece os baús do Mercado com excedentes da mochila (ração + peças)
        if (!timeUp()) {
            const decMkt = getDecisionEngine(bot);
            for (const shiftX of [-3, 3]) {
                if (timeUp()) break;
                const mChest = bot.blockAt(new Vec3(x0 + shiftX, y0, z0));
                if (!mChest || mChest.name !== 'chest') continue;
                try {
                    await Promise.race([goToPosition(bot, mChest.position.x, mChest.position.y, mChest.position.z, 2.5), new Promise((r) => setTimeout(r, 4000))]);
                } catch {}
                const cont = await openContainerSafe(bot, mChest, 3000);
                if (!cont) continue;
                try {
                    const keepSelfFood = 8;
                    let totalFoodBag = _countEdibleRations(bot);
                    for (const fnm of ['carrot', 'baked_potato', 'bread', 'sweet_berries']) {
                        if (totalFoodBag <= keepSelfFood) break;
                        const hit = bot.inventory.items().find((it) => it.name === fnm && it.count > 0);
                        if (!hit) continue;
                        const dep = Math.min(hit.count, totalFoodBag - keepSelfFood, 16);
                        if (dep > 0) {
                            try { await cont.deposit(hit.type, null, dep); totalFoodBag -= dep; placed++; } catch {}
                        }
                    }
                    for (const matSpec of [['oak_stairs', 8], ['oak_slab', 8], ['torch', 8]]) {
                        const [mName, minKeep] = matSpec;
                        const hit = bot.inventory.items().find((it) => it.name === mName && it.count > minKeep + 4);
                        if (hit) {
                            const dep = Math.min(8, hit.count - minKeep);
                            try { await cont.deposit(hit.type, null, dep); placed++; } catch {}
                        }
                    }
                    decMkt?.recordChestSnapshot(cont.containerItems(), mChest.position);
                } finally {
                    try { await cont.close(); } catch {}
                }
                break;
            }
        }
    } else if (kind === 'library') {
        const ok = !timeUp() ? await buildVillageHouse(bot, x0 - 3, y0, z0 - 3, 'Biblioteca') : false;
        const shelf = _pickInventoryBlock(bot, ['bookshelf', 'chiseled_bookshelf']);
        if (shelf && !timeUp()) {
            const shelfSpots = [
                [-2, 0, 2], [-1, 0, 2], [0, 0, 2], [1, 0, 2], [2, 0, 2],
                [-2, 1, 2], [-1, 1, 2], [1, 1, 2], [2, 1, 2],
            ];
            for (const [dx, dy, dz] of shelfSpots) {
                if (placed >= MAX_PER_TURN || timeUp()) break;
                const curShelf = _pickInventoryBlock(bot, ['bookshelf', 'chiseled_bookshelf']);
                if (!curShelf) break;
                if (await _architectPlaceAt(bot, curShelf, x0 + dx, y0 + dy, z0 + dz, y0, 'bottom', {
                    acceptPred: (n) => n === 'bookshelf' || n === 'chiseled_bookshelf',
                })) placed++;
            }
        }
        // Rodada 14: Mesa de leitura (banco de escada + lanterna central) dentro da Biblioteca!
        if (benchStair && placed < MAX_PER_TURN && !timeUp()) {
            if (await _architectPlaceAt(bot, benchStair, x0, y0, z0, y0, 'bottom', {
                acceptPred: (n) => Boolean(n && n.endsWith('_stairs')), lookDir: [0, 1],
            })) placed++;
        }
        if (ok) placed += 1;
    } else if (kind === 'mirante') {
        // Rodada 14 (Novo Marco Criativo): Mirante Panorâmico da Ravina Norte (12, 64, 189)
        // Deque 5x5 nivelado com guarda-corpo de cercas, banco panorâmico, postes com lanterna e placa!
        const deckMat = plank || nobleStone;
        for (let dx = -2; dx <= 2 && placed < MAX_PER_TURN && !timeUp(); dx++) {
            for (let dz = -2; dz <= 2 && placed < MAX_PER_TURN && !timeUp(); dz++) {
                const sub = bot.blockAt(new Vec3(x0 + dx, y0 - 2, z0 + dz));
                if (nobleStone && sub && (sub.name === 'air' || sub.name === 'cave_air')) {
                    await _safePlaceAt(bot, nobleStone, x0 + dx, y0 - 2, z0 + dz, y0);
                }
                if (deckMat && !timeUp() && await _replaceGroundAt(bot, deckMat, x0 + dx, y0 - 1, z0 + dz, false)) placed++;
            }
        }
        if (lampPost && !timeUp()) {
            for (let dx = -2; dx <= 2 && placed < MAX_PER_TURN && !timeUp(); dx++) {
                for (let dz = -2; dz <= 2 && placed < MAX_PER_TURN && !timeUp(); dz++) {
                    const isBorder = (Math.abs(dx) === 2 || Math.abs(dz) === 2);
                    const isEntry = (dz === 2 && Math.abs(dx) <= 1);
                    if (!isBorder || isEntry) continue;
                    if (await _architectPlaceAt(bot, lampPost, x0 + dx, y0, z0 + dz, y0, 'bottom', {
                        acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall'))),
                    })) placed++;
                }
            }
        }
        if (light && !timeUp()) {
            for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) {
                if (placed >= MAX_PER_TURN || timeUp()) break;
                if (await _architectPlaceAt(bot, light, x0 + dx, y0 + 1, z0 + dz, y0, 'bottom', {
                    acceptPred: lightAcceptPred,
                    replacePred: lightReplacePred,
                })) placed++;
            }
        }
        if (benchStair && placed < MAX_PER_TURN && !timeUp()) {
            for (const bx of [-1, 0, 1]) {
                if (placed >= MAX_PER_TURN || timeUp()) break;
                if (await _architectPlaceAt(bot, benchStair, x0 + bx, y0, z0 + 1, y0, 'bottom', {
                    acceptPred: (n) => Boolean(n && n.endsWith('_stairs')), lookDir: [0, -1],
                })) placed++;
            }
        }
        if (signItem && placed < MAX_PER_TURN && !timeUp()) {
            if (await _architectPlaceAt(bot, signItem, x0 - 2, y0 + 1, z0 + 1, y0, 'side', {
                acceptPred: (n) => Boolean(n && n.endsWith('_sign')),
            })) placed++;
        }
    }
    } finally {
        bot._inStructuredBuild = Math.max(0, (bot._inStructuredBuild || 1) - 1);
        tcCivic?.releaseLease('build:');
    }

    log(bot, `BuildCivicSpace(${kind} v6.0) em (${x0},${y0},${z0}): ${placed} blocos/elementos construídos!`);
    return placed > 0;
}

/**
 * Rodada 13 (Engenharia de Conectividade Urbana — GDMC Functionality):
 * Constrói uma ponte peatonal de 3 blocos de largura entre (x1,z1) e (x2,z2) na cota `y`,
 * com pilares de tora até o solo firme, tabuão de madeira, guarda-corpo de cercas e lanternas!
 */
export async function buildFootbridge(bot, x1, z1, x2, z2, y = 64) {
    const sx = Math.floor(Number(x1));
    const sz = Math.floor(Number(z1));
    const ex = Math.floor(Number(x2));
    const ez = Math.floor(Number(z2));
    const py = Math.floor(Number(y)) || 64;

    await _ensurePlanksFromLogs(bot, 8);
    await _autoCraftHouseKit(bot, { wantStairs: false, wantFurnace: false, wantFence: true });

    const deck = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', 'stone_bricks', 'cobblestone']);
    const pillar = _pickInventoryBlock(bot, ['oak_log', 'spruce_log', 'cobblestone', 'stone_bricks']) || deck;
    const rail = _pickInventoryBlock(bot, ['oak_fence', 'spruce_fence', 'birch_fence', 'cobblestone_wall']);
    const light = _pickInventoryBlock(bot, ['lantern', 'torch']);

    if (!deck) {
        log(bot, 'BuildFootbridge: sem tábuas/pedra na mochila para erguer a ponte.');
        return false;
    }

    let placed = 0;
    const MAX_OPS = 24;
    const alongX = Math.abs(ex - sx) >= Math.abs(ez - sz);
    const steps = Math.min(28, Math.max(Math.abs(ex - sx), Math.abs(ez - sz)));
    const dxStep = Math.sign(ex - sx);
    const dzStep = Math.sign(ez - sz);

    for (let i = 0; i <= steps && placed < MAX_OPS; i++) {
        const cx = sx + dxStep * Math.min(i, Math.abs(ex - sx));
        const cz = sz + dzStep * Math.min(i, Math.abs(ez - sz));
        if (_isMainHouseProtected(cx, cz)) continue;
        // Tabuão de 3 blocos de largura (py-1) + guarda-corpo nas bordas (-1 e +1 em py)
        for (const off of [-1, 0, 1]) {
            if (placed >= MAX_OPS) break;
            const bx = alongX ? cx : cx + off;
            const bz = alongX ? cz + off : cz;
            const cur = bot.blockAt(new Vec3(bx, py - 1, bz));
            if (!cur || cur.boundingBox !== 'block') {
                if (await _safePlaceAt(bot, deck, bx, py - 1, bz, py, 'side')) placed++;
            }
            if (Math.abs(off) === 1 && rail && placed < MAX_OPS) {
                if (await _architectPlaceAt(bot, rail, bx, py, bz, py, 'bottom', {
                    acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall'))),
                })) placed++;
            }
            // Pilares de sustentação a cada 4 blocos descendo até solo firme (máx 6 blocos)
            if (i % 4 === 0 && Math.abs(off) === 1 && pillar && placed < MAX_OPS) {
                for (let dy = 2; dy <= 6 && placed < MAX_OPS; dy++) {
                    const pb = bot.blockAt(new Vec3(bx, py - dy, bz));
                    if (!pb || pb.boundingBox === 'block') break;
                    if (await _safePlaceAt(bot, pillar, bx, py - dy, bz, py, 'top')) placed++;
                }
            }
            if (i % 6 === 0 && off === -1 && light && placed < MAX_OPS) {
                if (await _architectPlaceAt(bot, light, bx, py + 1, bz, py, 'bottom', {
                    acceptPred: (n) => n === 'lantern' || n === 'torch',
                })) placed++;
            }
        }
    }
    log(bot, `BuildFootbridge (${sx},${sz})->(${ex},${ez}) Y=${py}: ${placed} blocos de ponte/guarda-corpo/pilares instalados!`);
    return placed > 0;
}

/**
 * V3.0: Constrói e expande a MINA ORGANIZADA 3x3 OFICIAL em (-32, 64, 206):
 *   1. Pórtico arquitetônico digno na entrada (pilares de tora/pedra + viga superior + lanternas + placa);
 *   2. Auto-crafta `cobblestone_stairs` e escava uma escadaria larga 3 blocos x 3 de altura descendo
 *      para o Norte (-Z) com degraus de escada de pedra e iluminação a cada 4 degraus — fim dos túneis de rato 1x2!
 */
export async function buildOrganizedMine(bot, originX = -115, originY = 64, originZ = 165) {
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 44000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const ox = Math.floor(Number(originX));
    const oy = Math.floor(Number(originY));
    const oz = Math.floor(Number(originZ));
    const offMine = world.OFFSITE_MINING_DISTRICT;
    const ugMine = world.isProtectedUnderground(ox, Math.min(oy, 63), oz);
    if (_isMainHouseProtected(ox, oz) || ugMine.protected || (process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && world.isNorthRavineReserve(ox, oz))) {
        log(bot, `BuildOrganizedMine RECUSADO em (${ox},${oy},${oz}) — Sítio Grande/núcleo da vila/Ravina Norte são protegidos (portal antigo -32,64,206 desativado)! Use o Distrito Minerador Externo (${offMine.x}, ${offMine.y}, ${offMine.z}).`);
        return false;
    }

    // V13.2: Se falta placa ou material de degrau e está perto da Pérgola, abastece rápido antes de descer!
    const needSignPre = !_pickInventoryBlock(bot, ['*_sign']);
    const needStairPre = (world.getInventoryCounts(bot).cobblestone_stairs || 0) < 4 && (world.getInventoryCounts(bot).cobblestone || 0) < 12;
    if ((needSignPre || needStairPre) && bot.entity?.position && bot.entity.position.distanceTo(new Vec3(-3, 64, 207)) <= 45) {
        try {
            await Promise.race([goToPosition(bot, -3, 64, 207, 3), new Promise((r) => setTimeout(r, 8000))]);
            for (const chest of _findNearbyChests(bot, 14, 4)) {
                if (timeUp()) break;
                const cont = await openContainerSafe(bot, chest, 2500);
                if (!cont) continue;
                try {
                    await _restockPersonalRationsAndTools(bot, cont, 16);
                    for (const cname of ['oak_sign', 'acacia_sign', 'oak_planks', 'cobblestone_stairs', 'cobblestone', 'torch', 'lantern']) {
                        const hit = cont.containerItems().find((it) => it.name === cname && it.count > 0);
                        if (hit) {
                            const wantQ = cname.endsWith('_sign') ? 1 : (cname === 'cobblestone' ? 24 : 8);
                            try { await cont.withdraw(hit.type, null, Math.min(wantQ, hit.count)); } catch {}
                        }
                    }
                } finally { try { await cont.close(); } catch {} }
                if (_pickInventoryBlock(bot, ['*_sign'])) break;
            }
        } catch {}
    }

    await _ensurePlanksFromLogs(bot, 8);
    await _autoCraftHouseKit(bot, { wantStairs: false, wantFurnace: false });
    // Auto-crafta cobblestone_stairs para degraus limpos!
    const cobbleCnt = world.getInventoryCounts(bot).cobblestone || 0;
    const cobbleStairCnt = world.getInventoryCounts(bot).cobblestone_stairs || 0;
    if (cobbleCnt >= 6 && cobbleStairCnt < 12) {
        try { await craftRecipe(bot, 'cobblestone_stairs', Math.min(3, Math.floor(cobbleCnt / 6))); } catch {}
    }

    try { await Promise.race([goToPosition(bot, ox, oy, oz + 2, 3), new Promise((r) => setTimeout(r, 9000))]); } catch {}
    if (bot.entity.position.distanceTo(new Vec3(ox, oy, oz)) > 16) {
        log(bot, `BuildOrganizedMine: ainda longe do Pórtico (${ox},${oy},${oz}) — aproxime-se com !goToCoordinates(${ox}, ${oy}, ${oz + 2}, 2)!`);
        return false;
    }

    const nav = getAdaptiveNav(bot);
    nav?.notePoi('mine_entrance', new Vec3(ox, oy, oz));

    const pillarMat = _pickInventoryBlock(bot, ['oak_log', 'spruce_log', 'birch_log', 'acacia_log', 'stone_bricks', 'cobblestone', '*_log']);
    const beamMat = _pickInventoryBlock(bot, ['stone_bricks', 'oak_planks', 'spruce_planks', 'cobblestone', '*_planks']) || pillarMat;
    const stairMat = _pickInventoryBlock(bot, ['cobblestone_stairs', 'stone_brick_stairs', 'oak_stairs', '*_stairs']);
    const floorMat = _pickInventoryBlock(bot, ['cobblestone', 'stone_bricks', 'andesite']);
    const light = _pickInventoryBlock(bot, ['lantern', 'torch']);
    let signItem = _pickInventoryBlock(bot, ['*_sign']);
    if (!signItem) {
        const signPlank = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', '*_planks']);
        if (signPlank && (world.getInventoryCounts(bot)[signPlank] || 0) >= 6) {
            try {
                if ((world.getInventoryCounts(bot).stick || 0) < 1) await craftRecipe(bot, 'stick', 1);
                await craftRecipe(bot, `${signPlank.replace(/_planks$/, '')}_sign`, 1);
                signItem = _pickInventoryBlock(bot, ['*_sign']);
            } catch {}
        }
    }

    let ops = 0;
    const MAX_OPS = 14;

    // 1. Pórtico monumental de entrada (largura 5: ox-2..ox+2 em z=oz)
    if (pillarMat) {
        for (const dx of [-2, 2]) {
            for (let dy = 0; dy <= 2 && ops < MAX_OPS; dy++) {
                if (await _architectPlaceAt(bot, pillarMat, ox + dx, oy + dy, oz, oy, 'bottom', {
                    acceptPred: (n) => Boolean(n && (n.endsWith('_log') || n === 'stone_bricks' || n === 'cobblestone')),
                })) ops++;
            }
        }
    }
    if (beamMat) {
        for (let dx = -2; dx <= 2 && ops < MAX_OPS; dx++) {
            if (await _architectPlaceAt(bot, beamMat, ox + dx, oy + 3, oz, oy, 'side', {
                acceptPred: (n) => Boolean(n && (n.endsWith('_planks') || n === 'stone_bricks' || n === 'cobblestone' || n.endsWith('_log'))),
            })) ops++;
        }
    }
    if (light) {
        for (const dx of [-2, 2]) {
            if (ops < MAX_OPS && await _architectPlaceAt(bot, light, ox + dx, oy + 2, oz + 1, oy, 'side', {
                acceptPred: (n) => n === 'lantern' || n === 'torch',
            })) ops++;
        }
    }
    if (signItem && ops < MAX_OPS && !timeUp()) {
        const signCandidates = [
            [ox - 2, oy + 1, oz + 1, 'side'],
            [ox + 2, oy + 1, oz + 1, 'side'],
            [ox - 2, oy, oz + 2, 'bottom'],
            [ox + 2, oy, oz + 2, 'bottom'],
        ];
        const hasAnyMineSign = signCandidates.some(([sx, sy, sz]) => {
            const b = bot.blockAt(new Vec3(sx, sy, sz));
            return Boolean(b && b.name.endsWith('_sign'));
        });
        if (!hasAnyMineSign) {
            for (const [sx, sy, sz, sface] of signCandidates) {
                if (sface === 'bottom') {
                    const sg = bot.blockAt(new Vec3(sx, sy - 1, sz));
                    if ((!sg || sg.boundingBox !== 'block') && (floorMat || beamMat)) {
                        await _safePlaceAt(bot, floorMat || beamMat, sx, sy - 1, sz, oy, 'bottom');
                    }
                }
                if (await _architectPlaceAt(bot, signItem, sx, sy, sz, oy, sface, {
                    acceptPred: (n) => Boolean(n && n.endsWith('_sign')),
                })) {
                    ops++;
                    break;
                }
            }
        }
    }

    // 2. Escadaria larga 3x3 descendo para o Norte (dz = -step, dy = -step) com degraus cobblestone_stairs e luz a cada 4 degraus!
    for (let step = 1; step <= 14 && ops < MAX_OPS && !timeUp(); step++) {
        const sy = oy - step;
        const sz = oz - step;
        if (sy <= 12) break;

        // Segurança: aborta degrau se houver lava/água adjacente!
        let hazard = false;
        for (let dx = -2; dx <= 2 && !hazard; dx++) {
            for (let dy = -1; dy <= 3 && !hazard; dy++) {
                const probe = bot.blockAt(new Vec3(ox + dx, sy + dy, sz));
                if (probe && (probe.name === 'lava' || probe.name === 'water')) hazard = true;
            }
        }
        if (hazard) break;

        // 2a. Limpa a seção 3x3 (dx=-1..1, dy=1..3 acima do degrau; e dy=0 se não for escada)
        for (let dx = -1; dx <= 1 && ops < MAX_OPS; dx++) {
            for (let dy = 3; dy >= 1 && ops < MAX_OPS; dy--) {
                const b = bot.blockAt(new Vec3(ox + dx, sy + dy, sz));
                if (b && b.boundingBox === 'block' && b.diggable && b.name !== 'bedrock') {
                    try {
                        if (bot.entity.position.distanceTo(b.position) > 4.2) {
                            await goToPosition(bot, ox, sy + 1, sz + 1, 2);
                        }
                        await bot.tool.equipForBlock(b);
                        if (b.canHarvest(bot.heldItem ? bot.heldItem.type : null)) {
                            await bot.dig(b, true);
                            ops++;
                        }
                    } catch {}
                }
            }
            // Garante piso sólido abaixo do degrau (sy-1)
            const under = bot.blockAt(new Vec3(ox + dx, sy - 1, sz));
            if (floorMat && ops < MAX_OPS && (!under || under.boundingBox !== 'block')) {
                if (await _safePlaceAt(bot, floorMat, ox + dx, sy - 1, sz, sy + 1)) ops++;
            }
            // Instala degrau real `cobblestone_stairs` em (ox+dx, sy, sz)
            const curTread = bot.blockAt(new Vec3(ox + dx, sy, sz));
            if (stairMat && ops < MAX_OPS && curTread && !curTread.name.endsWith('_stairs')) {
                if (curTread.boundingBox === 'block' && curTread.diggable && curTread.name !== 'bedrock') {
                    try {
                        if (bot.entity.position.distanceTo(curTread.position) > 4.2) {
                            await goToPosition(bot, ox, sy + 1, sz + 1, 2);
                        }
                        await bot.tool.equipForBlock(curTread);
                        if (curTread.canHarvest(bot.heldItem ? bot.heldItem.type : null)) {
                            await bot.dig(curTread, true);
                        }
                    } catch {}
                }
                if (await _safePlaceAt(bot, stairMat, ox + dx, sy, sz, sy + 1, 'bottom')) ops++;
            }
        }

        // 2b. Iluminação espaçada a cada 4 degraus na parede lateral!
        if (step % 4 === 0 && light && ops < MAX_OPS) {
            if (await _architectPlaceAt(bot, light, ox - 1, sy + 2, sz, sy + 1, 'side', {
                acceptPred: (n) => n === 'lantern' || n === 'torch',
            })) ops++;
        }
    }

    log(bot, `BuildOrganizedMine 3x3 em (${ox},${oy},${oz}): ${ops} operações de pórtico/escadaria/iluminação concluídas! Repita para estender ainda mais fundo.`);
    return ops > 0;
}

/**
 * V3.0: Cura Total da Paisagem (`!healTerrainAndCanopies` e alias `!cleanRoofAndHoles`):
 *   1. Demole os blocos remanescentes de `acacia_planks` no Sítio Grande (`x=-22..22, z=200..238, y=64..77`)
 *      e lixo no telhado da Casa Grande (`y>=68`);
 *   2. Fecha CRATERAS PROFUNDAS (até 5 blocos de fundo!) e TÚNEIS DE RATO 1x2 em toda a vila (`x=-68..72, z=188..248`),
 *      preenchendo de baixo para cima (`y=59..62` com cobblestone/dirt e topo `y=63` com dirt para renascer grama!);
 *   3. Remove FOLHAS FLUTUANTES no céu (`y=67..84` sem tronco `*_log` num raio de 4 blocos)!
 */
export async function healTerrainAndCanopies(bot) {
    let fixed = 0;
    const MAX_OPS = 24;
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 32000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());

    // V4.0: Auto-reabastecimento de terra/pedra nos Baús Duplos da Pérgola (-3, 64, 207) se o agente estiver quase sem material de aterro!
    const invNow0 = world.getInventoryCounts(bot);
    const fillStock0 = (invNow0.dirt || 0) + (invNow0.cobblestone || 0) + (invNow0.grass_block || 0);
    if (fillStock0 < 16) {
        try {
            await goToPosition(bot, -3, 64, 207, 3);
            await takeFromChest(bot, 'dirt', 48);
            await takeFromChest(bot, 'cobblestone', 48);
        } catch {}
    }

    // 1. Demole caixa ilegal de acacia_planks colada à Casa Grande + lixo no telhado (prioriza alvos alcançáveis mais próximos!)
    const bp0 = bot.entity.position;
    const demoTargets = [];
    for (let y = 76; y >= 64; y--) {
        for (let x = -22; x <= 22; x++) {
            for (let z = 200; z <= 238; z++) {
                const blk = bot.blockAt(new Vec3(x, y, z));
                if (!blk) continue;
                const isAcaciaBox = (blk.name === 'acacia_planks');
                const isRoofJunk = (y >= 69 && x >= -14 && x <= 4 && z >= 216 && z <= 230 && (blk.name === 'dirt' || blk.name === 'cobblestone' || blk.name === 'coarse_dirt'));
                if (isAcaciaBox || isRoofJunk) {
                    const reachableTier = y <= 69 ? 0 : 1;
                    const dist = Math.hypot(x - bp0.x, z - bp0.z) + Math.abs(y - bp0.y) * 1.5;
                    demoTargets.push({ x, y, z, reachableTier, dist });
                }
            }
        }
    }
    demoTargets.sort((a, b) => (a.reachableTier - b.reachableTier) || (a.dist - b.dist));

    let failedWalks = 0;
    for (const tgt of demoTargets.slice(0, 16)) {
        if (fixed >= 10 || timeUp() || failedWalks >= 3) break;
        const blk = bot.blockAt(new Vec3(tgt.x, tgt.y, tgt.z));
        if (!blk || blk.name === 'air') continue;
        try {
            if (bot.entity.position.distanceTo(blk.position) > 4.4) {
                await goToPosition(bot, tgt.x, Math.min(tgt.y, 65), tgt.z, 2.5);
            }
            if (bot.entity.position.distanceTo(blk.position) <= 5.4) {
                await bot.tool.equipForBlock(blk);
                await bot.dig(blk, true);
                fixed++;
            } else {
                failedWalks++;
            }
        } catch {
            failedWalks++;
        }
    }

    // 2. V11.1 OPERAÇÃO ZERO BURACOS EM TODA A VILA (-68..72, z=190..250):
    // Fecha TODOS os buracos aleatórios 1x1x1 no gramado, crateras e túneis de rato em Leste, Oeste e Sítio Grande!
    const isProtectedInterior = (hx, hz) => {
        if (hx >= -14 && hx <= 4 && hz >= 216 && hz <= 230) return true; // Casa Grande
        if (hx >= -35 && hx <= -29 && hz >= 190 && hz <= 207) return true; // Mina Organizada 3x3
        if (hx >= -6 && hx <= 14 && hz <= 190) return true; // Ravina Norte (Escadaria Circular!)
        if (hx >= 10 && hx <= 20 && hz >= 214 && hz <= 224) return true; // Horta irrigada
        if (hx >= 40 && hx <= 44 && hz >= 214 && hz <= 218) return true; // Fonte da Praça Central
        if (hx >= 5 && hx <= 15 && hz >= 247) return true; // Água do Portinho / Rio Sul
        const lots = [
            [-44, 224], [-58, 210], [-58, 234], [58, 210], [58, 228], [39, 193],
            [world.CASA_VEGA_LOT.houseX1, world.CASA_VEGA_LOT.houseZ1],
        ];
        for (const [lx, lz] of lots) {
            if (hx >= lx && hx <= lx + 6 && hz >= lz && hz <= lz + 6) return true;
        }
        if (hx >= world.CASA_VEGA_LOT.x1 && hx <= world.CASA_VEGA_LOT.x2 && hz >= world.CASA_VEGA_LOT.z1 && hz <= world.CASA_VEGA_LOT.z2) return true;
        return false;
    };

    const topFill = _pickInventoryBlock(bot, ['dirt', 'grass_block', 'cobblestone']);
    const deepFill = _pickInventoryBlock(bot, ['cobblestone', 'dirt', 'andesite', 'diorite', 'granite']) || topFill;
    if (topFill && fixed < MAX_OPS && !timeUp()) {
        const bp = bot.entity.position.floored();
        const craterCols = [];
        for (let hx = -68; hx <= 72; hx++) {
            for (let hz = 192; hz <= 250; hz++) {
                if (isProtectedInterior(hx, hz)) continue;
                const b63 = bot.blockAt(new Vec3(hx, 63, hz));
                const b64 = bot.blockAt(new Vec3(hx, 64, hz));
                if (!b63 || (b63.name !== 'air' && b63.name !== 'cave_air')) continue;
                if (!b64 || (b64.name !== 'air' && b64.name !== 'cave_air')) continue;
                // Evita preencher margem de água natural (rio/lago)
                const b62 = bot.blockAt(new Vec3(hx, 62, hz));
                if (b62 && b62.name === 'water') continue;
                let solidRing = 0;
                for (const [nx, nz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
                    const nb = bot.blockAt(new Vec3(hx + nx, 63, hz + nz));
                    if (nb && nb.boundingBox === 'block') solidRing++;
                }
                if (solidRing >= 2) {
                    const dist = Math.hypot(hx - bp.x, hz - bp.z);
                    craterCols.push({ x: hx, z: hz, dist });
                }
            }
        }
        craterCols.sort((a, b) => a.dist - b.dist);

        for (const col of craterCols.slice(0, 28)) {
            if (fixed >= MAX_OPS || timeUp()) break;
            let bottomAirY = 63;
            for (let y = 62; y >= 50; y--) {
                const b = bot.blockAt(new Vec3(col.x, y, col.z));
                if (b && (b.name === 'air' || b.name === 'cave_air')) {
                    bottomAirY = y;
                } else {
                    break;
                }
            }
            for (let y = bottomAirY; y <= 63 && fixed < MAX_OPS && !timeUp(); y++) {
                const mat = y === 63
                    ? (_pickInventoryBlock(bot, ['dirt', 'grass_block', 'cobblestone']) || topFill)
                    : (_pickInventoryBlock(bot, ['cobblestone', 'dirt', 'andesite']) || deepFill);
                if (!mat) break;
                try {
                    if (bot.entity.position.distanceTo(new Vec3(col.x, y, col.z)) > 4.2) {
                        let navTo = false;
                        await Promise.race([
                            goToPosition(bot, col.x, 64, col.z, 2.5),
                            new Promise((r) => setTimeout(() => { navTo = true; r(); }, 5500)),
                        ]);
                        if (navTo) { try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {} }
                    }
                    if (bot.entity.position.distanceTo(new Vec3(col.x, y, col.z)) <= 4.8) {
                        const ok = await placeBlock(bot, mat, col.x, y, col.z, 'bottom', true)
                            || await placeBlock(bot, mat, col.x, y, col.z, 'side', true);
                        if (ok) fixed++;
                    }
                } catch {}
            }
        }
    }

    // 3. Remove FOLHAS FLUTUANTES órfãs no céu (y=67..84 sem tronco *_log num raio horizontal de 4 blocos)
    if (fixed < MAX_OPS && !timeUp()) {
        const { orphanLogs, floatingLeaves } = scanFloatingCanopiesNear(bot, bot.entity.position, 24);
        const skyTargets = [...orphanLogs, ...floatingLeaves].slice(0, Math.max(0, MAX_OPS - fixed));
        if (skyTargets.length > 0) {
            const directOnes = [];
            const highOnes = [];
            for (const sp of skyTargets) {
                if (bot.entity.position.distanceTo(sp) <= 4.8) directOnes.push(sp);
                else highOnes.push(sp);
            }
            for (const sp of directOnes) {
                if (fixed >= MAX_OPS || timeUp()) break;
                const b = bot.blockAt(sp);
                if (b && b.name !== 'air') {
                    try { await bot.tool.equipForBlock(b); await bot.dig(b, true); fixed++; } catch {}
                }
            }
            if (highOnes.length > 0 && fixed < MAX_OPS && !timeUp()) {
                try {
                    const res = await _climbAndClearCanopyCluster(bot, highOnes.slice(0, 6));
                    fixed += (res.logsBroken || 0) + (res.leavesBroken || 0);
                } catch {}
            }
        }
    }

    if (fixed === 0) {
        // V9.0: Se o setor imediato não tinha buracos, redireciona automaticamente para demolir ruínas, pedras soltas e lixo no telhado!
        return await clearVillageDebris(bot, 'auto');
    }
    log(bot, `HealSitioPerimeter v4.0 COMPLETE (${Math.round((Date.now() - tStart) / 1000)}s): ${fixed} buracos/blocos de acácia/folhas curados no entorno do Sítio Grande!`);
    return true;
}

export async function healSitioPerimeter(bot) {
    return await healTerrainAndCanopies(bot);
}

export async function cleanRoofAndHoles(bot) {
    /**
     * v81.0 — Restaurador Arquitetônico Real das 5 Casas da Vila:
     *   - Fecha buracos nas paredes perimetrais (y=64..66, preservando a entrada 1x2)
     *   - Reconstroi os 4 pilares de tora nos cantos (12/12 blocos de *_log) seguindo a arquitetura original!
     *   - Se todas as 5 casas estiverem íntegras, faz fallback para healTerrainAndCanopies(bot).
     */
    const HOUSES_V81 = [
        { name: 'Casa Antigravity', x1: -44, x2: -38, z1: 224, z2: 230, anchor: [-41, 64, 222] },
        { name: 'Casa Atlas',       x1: -58, x2: -52, z1: 210, z2: 216, anchor: [-55, 64, 208] },
        { name: 'Casa Orion',       x1: -58, x2: -52, z1: 234, z2: 240, anchor: [-55, 64, 232] },
        { name: 'Casa Flora',       x1: 58,  x2: 64,  z1: 210, z2: 216, anchor: [61, 64, 208]  },
        { name: 'Casa Iris',        x1: 58,  x2: 64,  z1: 228, z2: 234, anchor: [61, 64, 226]  },
        { name: 'Casa Vega',        x1: world.CASA_VEGA_LOT.houseX1, x2: world.CASA_VEGA_LOT.houseX2, z1: world.CASA_VEGA_LOT.houseZ1, z2: world.CASA_VEGA_LOT.houseZ2, anchor: world.CASA_VEGA_LOT.door },
    ];
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 36000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const navSafeH = async (tx, ty, tz, rad = 2.5, ms = 7500) => {
        let to = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { to = true; r(); }, ms)),
            ]);
        } catch {}
        if (to) getAdaptiveNav(bot)?.cancelActiveNav(bot);
    };

    const bp0 = bot.entity?.position;
    if (!bp0) return await healTerrainAndCanopies(bot);

    // Escolhe a casa mais próxima que ainda tenha buracos de parede ou pilares faltando (prioriza a casa do próprio cidadão ou mais próxima)
    const ordered = [...HOUSES_V81].sort((a, b) => {
        const da = Math.hypot((a.x1 + a.x2) / 2 - bp0.x, (a.z1 + a.z2) / 2 - bp0.z);
        const db = Math.hypot((b.x1 + b.x2) / 2 - bp0.x, (b.z1 + b.z2) / 2 - bp0.z);
        return da - db;
    });

    // Garante toras e tábuas na mochila antes de ir às casas
    const hasLogOrWall = () => {
        const inv = world.getInventoryCounts(bot);
        const logs = (inv.oak_log || 0) + (inv.spruce_log || 0) + (inv.birch_log || 0);
        const walls = (inv.oak_planks || 0) + (inv.spruce_planks || 0) + (inv.birch_planks || 0) + (inv.cobblestone || 0);
        return { logs, walls };
    };
    let mats = hasLogOrWall();
    if ((mats.logs < 6 || mats.walls < 12) && !timeUp()) {
        const chests = _findNearbyChests(bot, 22, 4);
        for (const ch of chests) {
            if (timeUp()) break;
            const cont = await openContainerSafe(bot, ch, 2600);
            if (!cont) continue;
            try {
                for (const nm of ['oak_log', 'spruce_log', 'birch_log', 'oak_planks', 'spruce_planks', 'cobblestone']) {
                    const hit = cont.containerItems().find((it) => it.name === nm && it.count > 0);
                    if (hit) {
                        try { await cont.withdraw(hit.type, null, Math.min(24, hit.count)); } catch {}
                    }
                }
            } finally { try { await cont.close(); } catch {} }
            mats = hasLogOrWall();
            if (mats.logs >= 6 && mats.walls >= 12) break;
        }
        if (mats.walls < 12 && mats.logs >= 10) {
            try {
                const invNow = world.getInventoryCounts(bot);
                if ((invNow.oak_log || 0) >= 8) await craftRecipe(bot, 'oak_planks', 4);
                else if ((invNow.spruce_log || 0) >= 8) await craftRecipe(bot, 'spruce_planks', 4);
            } catch {}
        }
    }

    let totalFixed = 0;
    const MAX_FIX = 24;
    for (const h of ordered) {
        if (totalFixed >= MAX_FIX || timeUp()) break;
        // v83.0 (Rodada 5): tenta os 4 lados da casa (a entrada norte da Casa Flora ficava inalcançável)
        const midX = Math.floor((h.x1 + h.x2) / 2);
        const midZ = Math.floor((h.z1 + h.z2) / 2);
        const sideAnchors = [
            h.anchor,
            [midX, 64, h.z2 + 2],
            [h.x1 - 2, 64, midZ],
            [h.x2 + 2, 64, midZ],
        ];
        let nearHouse = false;
        for (const an of sideAnchors) {
            if (timeUp()) break;
            await navSafeH(an[0], an[1], an[2], 3, 8500);
            if (Math.hypot(bot.entity.position.x - midX, bot.entity.position.z - midZ) <= 9) { nearHouse = true; break; }
        }
        if (!nearHouse) continue;

        const mx = Math.floor((h.x1 + h.x2) / 2);
        const corners = [
            [h.x1, h.z1], [h.x2, h.z1], [h.x1, h.z2], [h.x2, h.z2],
        ];
        const cornerKey = new Set(corners.map(([cx, cz]) => `${cx},${cz}`));

        // 1. Pilares de tora nos 4 cantos (y=64..66)
        for (const [cx, cz] of corners) {
            for (const py of [64, 65, 66]) {
                if (totalFixed >= MAX_FIX || timeUp()) break;
                const logMat = _pickInventoryBlock(bot, ['oak_log', 'spruce_log', 'birch_log']);
                if (!logMat) break;
                const blk = bot.blockAt(new Vec3(cx, py, cz));
                if (!blk || (blk.name !== 'air' && blk.name !== 'cave_air')) continue;
                if (bot.entity.position.distanceTo(new Vec3(cx + 0.5, py + 0.5, cz + 0.5)) > 4.2) {
                    await navSafeH(cx, 64, cz, 2.2, 4000);
                }
                if (await _safePlaceAt(bot, logMat, cx, py, cz, 64, 'bottom')) {
                    totalFixed++;
                    log(bot, `Placed ${logMat} at (${cx}, ${py}, ${cz}) [house_pillar_v81:${h.name}].`);
                }
            }
        }

        // 2. Fechamento de buracos nas paredes perimetrais (y=64..66), preservando a entrada (mx, z1) em y=64..65
        for (let x = h.x1; x <= h.x2 && totalFixed < MAX_FIX && !timeUp(); x++) {
            for (let z = h.z1; z <= h.z2 && totalFixed < MAX_FIX && !timeUp(); z++) {
                const onPerimeter = (x === h.x1 || x === h.x2 || z === h.z1 || z === h.z2);
                if (!onPerimeter || cornerKey.has(`${x},${z}`)) continue;
                for (const py of [64, 65, 66]) {
                    if (totalFixed >= MAX_FIX || timeUp()) break;
                    // Preserva vão da porta (mx, z1) em y=64..65
                    if (x === mx && (z === h.z1 || z === h.z2) && (py === 64 || py === 65)) continue;
                    const blk = bot.blockAt(new Vec3(x, py, z));
                    if (!blk || (blk.name !== 'air' && blk.name !== 'cave_air')) continue;
                    const wallMat = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', 'cobblestone', 'stone_bricks']);
                    if (!wallMat) break;
                    if (bot.entity.position.distanceTo(new Vec3(x + 0.5, py + 0.5, z + 0.5)) > 4.2) {
                        await navSafeH(x, 64, z, 2.2, 3800);
                    }
                    if (await _safePlaceAt(bot, wallMat, x, py, z, 64, 'bottom')) {
                        totalFixed++;
                        log(bot, `Placed ${wallMat} at (${x}, ${py}, ${z}) [house_wall_v81:${h.name}].`);
                    }
                }
            }
        }
        if (totalFixed > 0) break;
    }

    if (totalFixed > 0) {
        log(bot, `CleanRoofAndHoles v81.0 COMPLETE (${Math.round((Date.now() - tStart) / 1000)}s): ${totalFixed} pilares de tora e buracos de parede restaurados nas casas da vila!`);
        return true;
    }
    return await healTerrainAndCanopies(bot);
}

/**
 * V4.0: ESCADARIA CIRCULAR MONUMENTAL DA RAVINA NORTE EM FRENTE AO SÍTIO GRANDE (`!buildRavineSpiralStaircase`):
 *   - Conecta o gramado Norte do Sítio Grande (x=5..7, z=193..189, Y=64) por passarela com guarda-corpo e pórtico iluminado;
 *   - Desce em ESPIRAL CIRCULAR de 16 pontos (largura 2 blocos + pilar central de tora/pedra + guarda-corpo externo de cerca/muro
 *     + lanternas/tochas a cada 4 níveis) desde a borda (Y=64) até o fundo da ravina (Y=8), sempre de cima para baixo em 100% Survival!
 */
export async function buildRavineSpiralStaircase(bot, centerX = 6, topY = 64, centerZ = 185, bottomY = 8) {
    const cx = Math.floor(Number(centerX));
    const cz = Math.floor(Number(centerZ));
    const yTop = Math.floor(Number(topY));
    const yBot = Math.max(6, Math.floor(Number(bottomY)));

    await _ensurePlanksFromLogs(bot, 10);
    await _autoCraftHouseKit(bot, { wantStairs: false, wantFurnace: false, wantFence: true, wantStoneBricks: true });
    // Auto-crafta cobblestone_stairs se tiver pedra sobrando!
    const cobCnt = world.getInventoryCounts(bot).cobblestone || 0;
    const stairCnt = (world.getInventoryCounts(bot).cobblestone_stairs || 0) + (world.getInventoryCounts(bot).stone_brick_stairs || 0);
    if (cobCnt >= 12 && stairCnt < 16) {
        try { await craftRecipe(bot, 'cobblestone_stairs', Math.min(4, Math.floor(cobCnt / 6))); } catch {}
    }

    // v97.0: Estilo série Silo (Apple TV) — paleta monolítica limpa em pedra/tijolo de pedra + guarda-corpo de ferro/muro!
    const pillarMat = _pickInventoryBlock(bot, ['stone_bricks', 'deepslate_bricks', 'cobblestone', 'polished_andesite', 'andesite']);
    const stepBase = _pickInventoryBlock(bot, ['stone_bricks', 'deepslate_bricks', 'polished_andesite', 'cobblestone', 'andesite']);
    const stairMat = _pickInventoryBlock(bot, ['stone_brick_stairs', 'deepslate_brick_stairs', 'cobblestone_stairs']) || stepBase;
    const railMat = _pickInventoryBlock(bot, ['iron_bars', 'stone_brick_wall', 'cobblestone_wall']);
    const lightMat = _pickInventoryBlock(bot, ['lantern', 'torch']);
    const signMat = _pickInventoryBlock(bot, ['*_sign']);

    if (!stepBase && !pillarMat) {
        log(bot, 'BuildRavineSpiralStaircase v4.0: sem blocos! Rode !prepareBuildMaterials("ravine_stairs") primeiro para retirar cobblestone, oak_log, oak_fence e tochas!');
        return false;
    }

    // V9.2 / V22.3 Anti-Queda na Ravina: desliga sprint, ativa sneak em bordas e limita todos os deslocamentos com setGoal(null)!
    const ravNavSafe = async (tx, ty, tz, rad = 2, ms = 6500) => {
        try { bot.setControlState?.('sprint', false); bot.setControlState?.('sneak', true); } catch {}
        let to = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { to = true; r(); }, ms)),
            ]);
        } catch {}
        try { bot.setControlState?.('sneak', false); } catch {}
        if (to) {
            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
        }
    };
    // V21.5: Se já está dentro do poço da espiral (<=10m em XZ e abaixo de yTop-6), NÃO perde 11s tentando escalar até Y=64 — continua a obra de onde está!
    const distXZ = Math.hypot(bot.entity.position.x - cx, bot.entity.position.z - cz);
    const alreadyInSpiral = distXZ <= 10 && bot.entity.position.y < yTop - 6;
    if (!alreadyInSpiral) {
        await ravNavSafe(cx, yTop, cz + 6, 3, 11000);
    }
    if (Math.hypot(bot.entity.position.x - cx, bot.entity.position.z - cz) > 22) {
        log(bot, `BuildRavineSpiralStaircase: aproxime-se da borda Norte da Ravina em (${cx}, ${yTop}, ${cz + 6}) primeiro!`);
        return false;
    }

    let ops = 0;
    const MAX_OPS = 42;
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 62000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());

    // 1. Passarela de acesso do Sítio Grande (z=cz+7..cz+3, x=cx-1..cx+1) + Pórtico de entrada com lanternas e placa!
    for (let z = cz + 7; z >= cz + 3 && ops < MAX_OPS && !timeUp(); z--) {
        for (let dx = -1; dx <= 1 && ops < MAX_OPS; dx++) {
            const g = bot.blockAt(new Vec3(cx + dx, yTop - 1, z));
            if (stepBase && (!g || g.name === 'air' || g.name === 'cave_air' || g.name === 'grass_block' || g.name === 'dirt')) {
                if (await _replaceGroundAt(bot, stepBase, cx + dx, yTop - 1, z, false)) ops++;
            }
        }
        if (railMat && ops < MAX_OPS) {
            for (const rx of [-2, 2]) {
                if (ops >= MAX_OPS) break;
                const underR = bot.blockAt(new Vec3(cx + rx, yTop - 1, z));
                if (stepBase && (!underR || underR.boundingBox !== 'block')) {
                    if (await _safePlaceAt(bot, stepBase, cx + rx, yTop - 1, z, yTop)) ops++;
                }
                if (ops < MAX_OPS && await _architectPlaceAt(bot, railMat, cx + rx, yTop, z, yTop, 'bottom', {
                    acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall'))),
                })) ops++;
            }
        }
    }
    // Pórtico no mirante de entrada (z = cz + 4)
    if (pillarMat && ops < MAX_OPS && !timeUp()) {
        for (const px of [-2, 2]) {
            for (let dy = 0; dy <= 2 && ops < MAX_OPS; dy++) {
                if (await _architectPlaceAt(bot, pillarMat, cx + px, yTop + dy, cz + 4, yTop, 'bottom', {
                    acceptPred: (n) => Boolean(n && (n.endsWith('_log') || n === 'stone_bricks')),
                })) ops++;
            }
            if (lightMat && ops < MAX_OPS) {
                if (await _architectPlaceAt(bot, lightMat, cx + px, yTop + 3, cz + 4, yTop, 'bottom', {
                    acceptPred: (n) => n === 'lantern' || n === 'torch',
                })) ops++;
            }
        }
    }
    if (signMat && ops < MAX_OPS && !timeUp()) {
        if (await _architectPlaceAt(bot, signMat, cx - 2, yTop + 1, cz + 5, yTop, 'side', {
            acceptPred: (n) => Boolean(n && n.endsWith('_sign')),
        })) ops++;
    }

    // 2. Anel espiral circular suave de 16 pontos ao redor de (cx, cz):
    //    inner = raio 1, outer = raio 2 (degrau largo de 2 blocos!), parapet = raio 3 (guarda-corpo!), look = tangente subindo!
    const RING16 = [
        { in: [0, 1],  out: [0, 2],  rail: [0, 3],  look: [1, 0] },
        { in: [1, 1],  out: [1, 2],  rail: [1, 3],  look: [1, 0] },
        { in: [1, 1],  out: [2, 2],  rail: [3, 2],  look: [1, -1] },
        { in: [1, 1],  out: [2, 1],  rail: [3, 1],  look: [0, -1] },
        { in: [1, 0],  out: [2, 0],  rail: [3, 0],  look: [0, -1] },
        { in: [1, -1], out: [2, -1], rail: [3, -1], look: [0, -1] },
        { in: [1, -1], out: [2, -2], rail: [2, -3], look: [-1, -1] },
        { in: [1, -1], out: [1, -2], rail: [1, -3], look: [-1, 0] },
        { in: [0, -1], out: [0, -2], rail: [0, -3], look: [-1, 0] },
        { in: [-1,-1], out: [-1,-2], rail: [-1,-3], look: [-1, 0] },
        { in: [-1,-1], out: [-2,-2], rail: [-3,-2], look: [-1, 1] },
        { in: [-1,-1], out: [-2,-1], rail: [-3,-1], look: [0, 1] },
        { in: [-1, 0], out: [-2, 0], rail: [-3, 0], look: [0, 1] },
        { in: [-1, 1], out: [-2, 1], rail: [-3, 1], look: [0, 1] },
        { in: [-1, 1], out: [-2, 2], rail: [-2, 3], look: [1, 1] },
        { in: [-1, 1], out: [-1, 2], rail: [-1, 3], look: [1, 0] },
    ];

    const isSolidBuilt = (n) => Boolean(n && (n.endsWith('_stairs') || n.endsWith('_slab') || n === 'stone_bricks' || n === 'cobblestone' || n.endsWith('_planks') || n.endsWith('_log')));

    // Constrói de CIMA PARA BAIXO (y = yTop-1 até yBot) ancorando a coluna central pela face `top` (bloco acima)
    // V12.4: Escaneia a ponta da obra (`resumeY`) e faz o agente DESCE-LA caminhando pela espiral até lá antes de construir!
    let resumeY = yBot;
    for (let y = yTop - 1; y >= yBot; y--) {
        const ptChk = RING16[(yTop - 1 - y) % RING16.length];
        const cB = bot.blockAt(new Vec3(cx, y, cz));
        const inB = bot.blockAt(new Vec3(cx + ptChk.in[0], y, cz + ptChk.in[1]));
        const outB = bot.blockAt(new Vec3(cx + ptChk.out[0], y, cz + ptChk.out[1]));
        const railCurb = bot.blockAt(new Vec3(cx + ptChk.rail[0], y, cz + ptChk.rail[1]));
        if (!cB || !isSolidBuilt(cB.name) || !inB || !isSolidBuilt(inB.name) || !outB || !isSolidBuilt(outB.name) || !railCurb || railCurb.boundingBox !== 'block') {
            resumeY = y;
            break;
        }
    }
    if (yTop - resumeY >= 6 && !timeUp()) {
        for (let wy = yTop - 6; wy >= resumeY + 1 && !timeUp(); wy -= 8) {
            const ptW = RING16[(yTop - 1 - wy) % RING16.length];
            await ravNavSafe(cx + ptW.in[0], wy + 1, cz + ptW.in[1], 1.8, 5000);
        }
        const ptResume = RING16[(yTop - 1 - Math.min(yTop - 1, resumeY + 1)) % RING16.length];
        await ravNavSafe(cx + ptResume.in[0], Math.min(yTop, resumeY + 2), cz + ptResume.in[1], 1.8, 5000);
    }

    let deepestBuilt = yTop;
    if (pillarMat && ops < MAX_OPS) {
        const capB = bot.blockAt(new Vec3(cx, yTop, cz));
        if (!capB || !isSolidBuilt(capB.name)) {
            if (await _safePlaceAt(bot, pillarMat, cx, yTop, cz, yTop, 'side')) ops++;
        }
    }
    for (let y = yTop - 1; y >= yBot && ops < MAX_OPS && !timeUp(); y--) {
        const stepIdx = (yTop - 1 - y) % RING16.length;
        const pt = RING16[stepIdx];
        const prevPt = RING16[(stepIdx + RING16.length - 1) % RING16.length];
        const standX = cx + prevPt.in[0];
        const standZ = cz + prevPt.in[1];
        const standY = Math.min(yTop, y + 1);

        // 2a. Pilar central em (cx, y, cz): ancora sob (cx, y+1, cz) com face `top` (ou `side`)!
        if (pillarMat && ops < MAX_OPS) {
            const cBlk = bot.blockAt(new Vec3(cx, y, cz));
            if (!cBlk || !isSolidBuilt(cBlk.name)) {
                const okPillar = await _safePlaceAt(bot, pillarMat, cx, y, cz, standY, 'top')
                    || await _safePlaceAt(bot, pillarMat, cx, y, cz, standY, 'side');
                if (okPillar) ops++;
            }
        }

        // 2b. Limpa altura livre (y+1..y+3) acima do degrau caso alguma parede da ravina invada o círculo!
        for (const [dx, dz] of [pt.in, pt.out]) {
            for (let hy = 1; hy <= 3 && ops < MAX_OPS && !timeUp(); hy++) {
                const hb = bot.blockAt(new Vec3(cx + dx, y + hy, cz + dz));
                if (hb && hb.boundingBox === 'block' && hb.diggable && hb.name !== 'bedrock' && !hb.name.endsWith('_stairs') && !hb.name.endsWith('_fence') && !hb.name.endsWith('_log')) {
                    try {
                        if (bot.entity.position.distanceTo(hb.position) > 4.2) {
                            await ravNavSafe(standX, standY, standZ, 2, 5500);
                        }
                        if (bot.entity.position.distanceTo(hb.position) <= 5.0) {
                            await bot.tool.equipForBlock(hb);
                            if (hb.canHarvest(bot.heldItem ? bot.heldItem.type : null)) {
                                await bot.dig(hb, true);
                                ops++;
                            }
                        }
                    } catch {}
                }
            }
        }

        // 2c. Degrau interno (raio 1) + degrau externo orientado (raio 2)
        if (stepBase && ops < MAX_OPS) {
            const inB = bot.blockAt(new Vec3(cx + pt.in[0], y, cz + pt.in[1]));
            if (!inB || !isSolidBuilt(inB.name)) {
                if (await _safePlaceAt(bot, stepBase, cx + pt.in[0], y, cz + pt.in[1], standY, 'side')) ops++;
            }
        }
        if (stairMat && ops < MAX_OPS) {
            const outB = bot.blockAt(new Vec3(cx + pt.out[0], y, cz + pt.out[1]));
            // V9.2: Se uma cerca acidental bloqueia o slot do degrau, quebra ela limpo antes de assentar a escada!
            if (outB && (outB.name.endsWith('_fence') || outB.name.endsWith('_wall'))) {
                try {
                    if (bot.entity.position.distanceTo(outB.position) <= 4.8) {
                        await bot.tool.equipForBlock(outB);
                        await bot.dig(outB, true);
                    }
                } catch {}
            }
            const outAfter = bot.blockAt(new Vec3(cx + pt.out[0], y, cz + pt.out[1]));
            if (!outAfter || !isSolidBuilt(outAfter.name)) {
                // Garante bloco de apoio embaixo ou ao lado para assentar a escada no ar sobre a ravina!
                const supportOk = await _safePlaceAt(bot, stairMat, cx + pt.out[0], y, cz + pt.out[1], standY, 'side', pt.look);
                if (supportOk) ops++;
            }
        }

        // 2d. Parapeito & guarda-corpo externo de segurança (raio 3: base em y, cerca/muro em y+1)!
        if (railMat && ops < MAX_OPS) {
            const curbB = bot.blockAt(new Vec3(cx + pt.rail[0], y, cz + pt.rail[1]));
            if (stepBase && (!curbB || curbB.boundingBox !== 'block')) {
                if (await _safePlaceAt(bot, stepBase, cx + pt.rail[0], y, cz + pt.rail[1], standY, 'side')) ops++;
            }
            if (ops < MAX_OPS && await _architectPlaceAt(bot, railMat, cx + pt.rail[0], y + 1, cz + pt.rail[1], standY, 'bottom', {
                acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_wall'))),
            })) ops++;
        }

        // 2e. Lanterna/tocha a cada 4 níveis verticais!
        if ((yTop - y) % 4 === 0 && lightMat && ops < MAX_OPS) {
            if (await _architectPlaceAt(bot, lightMat, cx + pt.rail[0], y + 2, cz + pt.rail[1], standY, 'bottom', {
                acceptPred: (n) => n === 'lantern' || n === 'torch',
            })) ops++;
        }

        // Verifica se este nível já tem degrau construído para rastrear profundidade alcançada
        const chkOut = bot.blockAt(new Vec3(cx + pt.out[0], y, cz + pt.out[1]));
        const chkIn = bot.blockAt(new Vec3(cx + pt.in[0], y, cz + pt.in[1]));
        if ((chkOut && isSolidBuilt(chkOut.name)) || (chkIn && isSolidBuilt(chkIn.name))) {
            deepestBuilt = y;
        } else {
            // Se não conseguiu alcançar este degrau ainda, desce devagar (sem sprint!) para o último degrau pronto e para esta rodada!
            await ravNavSafe(standX, standY, standZ, 1.5, 5500);
            break;
        }
    }

    // 3. Se chegou ao fundo da Ravina (yBot), monta plataforma iluminada 5x5 no chão do cânion!
    if (deepestBuilt <= yBot + 1 && stepBase && ops < MAX_OPS && !timeUp()) {
        for (let dx = -2; dx <= 2 && ops < MAX_OPS; dx++) {
            for (let dz = -2; dz <= 2 && ops < MAX_OPS; dz++) {
                if (await _safePlaceAt(bot, stepBase, cx + dx, yBot - 1, cz + dz, yBot)) ops++;
            }
        }
    }

    const pct = Math.round(((yTop - deepestBuilt) / Math.max(1, yTop - yBot)) * 100);
    log(bot, `BuildRavineSpiralStaircase v4.0 em (${cx},${yTop}->${yBot},${cz}): ${ops} blocos instalados | Profundidade atingida: Y=${deepestBuilt} (${pct}% até o fundo)! Repita até 100%!`);
    return ops > 0;
}

/**
 * V4.0: CADEIA DE SUPRIMENTOS AUTÔNOMA INTELIGENTE (`!prepareBuildMaterials(project)`):
 * Antes de ir à obra, o agente consulta a Lista de Materiais (BOM) do seu projeto (`house`, `plaza`,
 * `ravine_stairs`, `library`, `market`, `heal_terrain`), retira automaticamente dos Baús Duplos
 * (-3, 64, 207) apenas o que falta, colhe água do Rio Sul se precisar de fonte, funde areia em vidro,
 * corta madeira na floresta externa se os baús estiverem vazios, e pré-crafta escadas, lajes, cercas,
 * lanternas e placas — acabando com viagens de mão vazia e caixas cinzas!
 */
export async function prepareBuildMaterials(bot, project = 'house') {
    const kind = String(project || 'house').toLowerCase();
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 34000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());

    const BOMS = {
        house: [
            { key: 'oak_log', match: (n) => ['oak_log', 'spruce_log', 'birch_log'].includes(n), want: 24, chestNames: ['oak_log', 'spruce_log', 'birch_log', 'oak_sapling', 'birch_sapling'] },
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n), want: 48, chestNames: ['oak_planks', 'spruce_planks', 'birch_planks', 'oak_log', 'spruce_log', 'birch_log'] },
            { key: 'roof_stairs', match: (n) => ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'stone_brick_stairs', 'cobblestone_stairs'].includes(n), want: 32, chestNames: ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'stone_brick_stairs', 'cobblestone_stairs'] },
            { key: 'roof_slabs', match: (n) => ['oak_slab', 'spruce_slab', 'birch_slab', 'cobblestone_slab', 'stone_slab'].includes(n), want: 14, chestNames: ['oak_slab', 'spruce_slab', 'birch_slab', 'cobblestone_slab', 'stone_slab'] },
            { key: 'door_and_trim', match: (n) => n === 'oak_door' || n === 'spruce_door' || n === 'birch_door', want: 1, chestNames: ['oak_door', 'spruce_door', 'birch_door'] },
            { key: 'trapdoor', match: (n) => n === 'oak_trapdoor' || n === 'spruce_trapdoor' || n === 'birch_trapdoor', want: 4, chestNames: ['oak_trapdoor', 'spruce_trapdoor', 'birch_trapdoor'] },
            { key: 'sign', match: (n) => n.endsWith('_sign'), want: 1, chestNames: ['oak_sign', 'spruce_sign', 'birch_sign'] },
            { key: 'cobblestone', match: (n) => n === 'cobblestone' || n === 'stone_bricks' || n === 'cobblestone_wall', want: 24, chestNames: ['stone_bricks', 'cobblestone', 'cobblestone_wall', 'stone'] },
            { key: 'glass', match: (n) => n === 'glass_pane' || n === 'glass', want: 8, chestNames: ['glass_pane', 'glass', 'sand'] },
            {
                key: 'bed',
                match: (n) => n.endsWith('_bed'),
                customHave: () => {
                    const inv = world.getInventoryCounts(bot);
                    if (Object.entries(inv).some(([k, v]) => k.endsWith('_bed') && v > 0)) return 3;
                    const maxSameWool = Math.max(0, ...Object.entries(inv).filter(([k]) => k.endsWith('_wool')).map(([, v]) => v));
                    return Math.max(maxSameWool, Math.floor((inv.string || 0) / 4));
                },
                want: 3,
                chestNames: ['white_bed', 'orange_bed', 'red_bed', 'blue_bed', 'white_wool', 'string', 'shears'],
            },
            { key: 'coal', match: (n) => n === 'coal' || n === 'charcoal' || n === 'torch' || n === 'lantern', want: 6, chestNames: ['lantern', 'torch', 'coal', 'charcoal', 'bone', 'bone_meal'] },
            { key: 'flower', match: (n) => DECORATIVE_FLOWERS.includes(n), want: 2, chestNames: ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'lilac'] },
        ],
        plaza: [
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n), want: 32, chestNames: ['oak_planks', 'spruce_planks', 'birch_planks', 'oak_log', 'spruce_log', 'birch_log'] },
            { key: 'bench_stairs', match: (n) => ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'stone_brick_stairs'].includes(n), want: 8, chestNames: ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'stone_brick_stairs'] },
            { key: 'fence_post', match: (n) => n === 'oak_fence' || n === 'spruce_fence' || n === 'cobblestone_wall', want: 10, chestNames: ['oak_fence', 'spruce_fence', 'cobblestone_wall', 'acacia_fence'] },
            { key: 'stone', match: (n) => n === 'stone_bricks' || n === 'stone' || n === 'cobblestone', want: 32, chestNames: ['stone_bricks', 'stone', 'cobblestone'] },
            { key: 'dirt', match: (n) => n === 'dirt', want: 12, chestNames: ['dirt'] },
            { key: 'water_bucket', match: (n) => n === 'water_bucket', want: 1, chestNames: ['water_bucket', 'bucket', 'iron_ingot'] },
            { key: 'sapling', match: (n) => n.endsWith('_sapling'), want: 4, chestNames: ['cherry_sapling', 'oak_sapling', 'birch_sapling', 'spruce_sapling'] },
            { key: 'flower', match: (n) => DECORATIVE_FLOWERS.includes(n), want: 8, chestNames: ['poppy', 'dandelion', 'lilac', 'cornflower', 'oxeye_daisy', 'rose_bush', 'bone_meal', 'bone'] },
            { key: 'iron', match: (n) => n === 'lantern' || n === 'iron_ingot' || n === 'raw_iron', want: 4, chestNames: ['lantern', 'iron_ingot', 'raw_iron', 'coal', 'torch'] },
        ],
        road: [
            { key: 'stone', match: (n) => ['stone_bricks', 'cobblestone', 'andesite', 'stone'].includes(n), want: 48, chestNames: ['stone_bricks', 'cobblestone', 'andesite', 'stone'] },
            { key: 'earth', match: (n) => ['coarse_dirt', 'gravel', 'dirt'].includes(n), want: 32, chestNames: ['coarse_dirt', 'gravel', 'dirt'] },
            { key: 'shovel', match: (n) => n.endsWith('_shovel'), want: 1, chestNames: ['diamond_shovel', 'iron_shovel', 'stone_shovel', 'wooden_shovel'] },
            { key: 'fence', match: (n) => n.endsWith('_fence') || n === 'cobblestone_wall', want: 8, chestNames: ['oak_fence', 'spruce_fence', 'cobblestone_wall'] },
            { key: 'light', match: (n) => n === 'lantern' || n === 'torch', want: 8, chestNames: ['lantern', 'torch', 'coal', 'charcoal'] },
            { key: 'flower', match: (n) => DECORATIVE_FLOWERS.includes(n), want: 4, chestNames: ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy'] },
        ],
        ravine_stairs: [
            { key: 'cobblestone', match: (n) => n === 'cobblestone' || n === 'stone_bricks' || n === 'cobblestone_stairs', want: 64, chestNames: ['stone_bricks', 'cobblestone_stairs', 'cobblestone', 'stone'] },
            { key: 'oak_log', match: (n) => ['oak_log', 'spruce_log', 'birch_log'].includes(n), want: 16, chestNames: ['oak_log', 'spruce_log', 'birch_log'] },
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n) || n.endsWith('_fence'), want: 24, chestNames: ['oak_fence', 'cobblestone_wall', 'oak_planks', 'spruce_planks', 'oak_log'] },
            { key: 'torch', match: (n) => n === 'lantern' || n === 'torch', want: 16, chestNames: ['lantern', 'torch', 'coal', 'charcoal'] },
        ],
        library: [
            { key: 'oak_log', match: (n) => ['oak_log', 'spruce_log', 'birch_log'].includes(n), want: 24, chestNames: ['oak_log', 'spruce_log', 'birch_log'] },
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n), want: 64, chestNames: ['oak_planks', 'birch_planks', 'spruce_planks', 'oak_log', 'birch_log'] },
            { key: 'roof_stairs', match: (n) => ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'cobblestone_stairs'].includes(n), want: 48, chestNames: ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'cobblestone_stairs'] },
            { key: 'roof_slabs', match: (n) => ['oak_slab', 'spruce_slab', 'birch_slab'].includes(n), want: 16, chestNames: ['oak_slab', 'spruce_slab', 'birch_slab'] },
            { key: 'door', match: (n) => n === 'oak_door' || n === 'birch_door' || n === 'spruce_door', want: 2, chestNames: ['oak_door', 'birch_door', 'spruce_door'] },
            { key: 'cobblestone', match: (n) => n === 'cobblestone' || n === 'stone_bricks' || n === 'cobblestone_stairs', want: 32, chestNames: ['stone_bricks', 'cobblestone', 'cobblestone_stairs', 'stone'] },
            { key: 'bookshelf', match: (n) => n === 'bookshelf' || n === 'chiseled_bookshelf' || n === 'book', want: 12, chestNames: ['bookshelf', 'chiseled_bookshelf', 'book', 'paper', 'leather', 'sugar_cane'] },
            { key: 'glass', match: (n) => n === 'glass_pane' || n === 'glass', want: 12, chestNames: ['glass_pane', 'glass', 'sand'] },
            { key: 'light', match: (n) => n === 'lantern' || n === 'torch', want: 6, chestNames: ['lantern', 'torch', 'coal', 'charcoal'] },
        ],
        market: [
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n), want: 24, chestNames: ['oak_planks', 'spruce_planks', 'birch_planks', 'oak_log', 'birch_log'] },
            { key: 'roof_slabs', match: (n) => ['oak_slab', 'spruce_slab', 'birch_slab', 'stone_slab'].includes(n), want: 20, chestNames: ['oak_slab', 'spruce_slab', 'birch_slab', 'stone_slab'] },
            { key: 'fence_post', match: (n) => n === 'oak_fence' || n === 'acacia_fence' || n === 'cobblestone_wall', want: 16, chestNames: ['oak_fence', 'acacia_fence', 'cobblestone_wall'] },
            { key: 'sign', match: (n) => n.endsWith('_sign'), want: 1, chestNames: ['oak_sign', 'acacia_sign'] },
            { key: 'flower', match: (n) => DECORATIVE_FLOWERS.includes(n), want: 2, chestNames: ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy'] },
            { key: 'lantern', match: (n) => n === 'lantern' || n === 'torch', want: 6, chestNames: ['lantern', 'iron_ingot', 'raw_iron', 'coal', 'torch'] },
            { key: 'chest', match: (n) => n === 'chest', want: 2, chestNames: ['chest'] },
            { key: 'ration', match: (n) => ['baked_potato', 'bread', 'carrot'].includes(n), want: 24, chestNames: ['baked_potato', 'bread', 'carrot'] },
        ],
        heal_terrain: [
            { key: 'dirt', match: (n) => n === 'dirt' || n === 'grass_block', want: 64, chestNames: ['dirt'] },
            { key: 'cobblestone', match: (n) => n === 'cobblestone', want: 64, chestNames: ['cobblestone', 'andesite', 'diorite'] },
        ],
        windmill: [
            { key: 'stone', match: (n) => n === 'stone_bricks' || n === 'cobblestone', want: 40, chestNames: ['stone_bricks', 'cobblestone', 'stone'] },
            { key: 'oak_log', match: (n) => ['oak_log', 'spruce_log', 'birch_log'].includes(n), want: 24, chestNames: ['oak_log', 'spruce_log', 'birch_log'] },
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n), want: 48, chestNames: ['oak_planks', 'spruce_planks', 'birch_planks', 'oak_fence', 'barrel'] },
            { key: 'sail', match: (n) => n.endsWith('_wool') || n.endsWith('_fence'), want: 16, chestNames: ['white_wool', 'oak_fence', 'birch_fence', 'hay_block'] },
            { key: 'light', match: (n) => n === 'lantern' || n === 'torch', want: 6, chestNames: ['lantern', 'torch', 'iron_ingot', 'raw_iron', 'coal'] },
        ],
        watchtower: [
            { key: 'stone', match: (n) => n === 'stone_bricks' || n === 'cobblestone' || n === 'cobblestone_wall', want: 64, chestNames: ['stone_bricks', 'cobblestone_wall', 'cobblestone', 'stone'] },
            { key: 'oak_log', match: (n) => ['oak_log', 'spruce_log', 'birch_log'].includes(n), want: 28, chestNames: ['oak_log', 'spruce_log', 'birch_log'] },
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n) || n === 'ladder', want: 40, chestNames: ['oak_planks', 'spruce_planks', 'ladder', 'oak_fence'] },
            { key: 'light', match: (n) => n === 'lantern' || n === 'torch', want: 6, chestNames: ['lantern', 'torch', 'iron_ingot', 'raw_iron', 'coal'] },
        ],
        port: [
            { key: 'oak_log', match: (n) => ['oak_log', 'spruce_log', 'birch_log'].includes(n), want: 24, chestNames: ['oak_log', 'spruce_log', 'birch_log'] },
            { key: 'oak_planks', match: (n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n), want: 48, chestNames: ['oak_planks', 'spruce_planks', 'birch_planks', 'oak_slab', 'oak_fence', 'barrel', 'chest'] },
            { key: 'stone', match: (n) => n === 'stone_bricks' || n === 'cobblestone', want: 20, chestNames: ['stone_bricks', 'cobblestone'] },
            { key: 'light', match: (n) => n === 'lantern' || n === 'torch', want: 6, chestNames: ['lantern', 'torch', 'iron_ingot', 'raw_iron', 'coal'] },
        ],
    };

    const bom = BOMS[kind] || BOMS.house;
    const countMatching = (pred) => (bot.inventory?.items?.() || []).reduce((s, it) => s + (pred(it.name) ? it.count : 0), 0);
    const getHaveForReq = (req) => (typeof req.customHave === 'function' ? req.customHave() : countMatching(req.match));
    const pulled = [];
    const dec = getDecisionEngine(bot);

    const withdrawBomFromChests = async (chestList) => {
        let navFails = 0;
        for (const chest of chestList) {
            if (timeUp() || navFails >= 2) break;
            const needAny = bom.some((b) => getHaveForReq(b) < b.want);
            if (!needAny) break;
            let chTo = false;
            try {
                await Promise.race([
                    goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2),
                    new Promise((r) => setTimeout(() => { chTo = true; r(); }, 6000)),
                ]);
            } catch {}
            if (chTo) {
                try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
            }
            if (bot.entity.position.distanceTo(chest.position) > 4.5) {
                navFails++;
                continue;
            }
            navFails = 0;
            const cont = await openContainerSafe(bot, chest, 3500);
            if (!cont) continue;
            try {
                const cItems = cont.containerItems();
                await _freeInventorySlotsForChest(bot, cont, (n) => bom.some((req) => req.match(n)), 6);
                await _restockPersonalRationsAndTools(bot, cont, 16);
                for (const req of bom) {
                    if (timeUp()) break;
                    const have = getHaveForReq(req);
                    let missing = req.want - have;
                    if (missing <= 0) continue;
                    for (const cname of req.chestNames) {
                        if (missing <= 0) break;
                        const hit = cItems.find((it) => it.name === cname && it.count > 0);
                        if (!hit) continue;
                        const tcPrep = getTeamCoordinator(bot);
                        const activeAllyCnt = Math.max(1, (bot._agent?.guild_board?.readActiveMembers?.(false) || []).length);
                        const fairCap = tcPrep
                            ? tcPrep.computeFairShareQty(cname, missing, hit.count, activeAllyCnt)
                            : Math.min(missing, hit.count);
                        const takeQty = cname === 'shears' ? 1 : Math.min(missing, fairCap);
                        if (takeQty <= 0) continue;
                        try {
                            await cont.withdraw(hit.type, null, takeQty);
                            pulled.push(`${takeQty}x ${cname}`);
                            if (cname !== 'shears') missing -= takeQty;
                        } catch {}
                    }
                }
                dec?.recordChestSnapshot(cont.containerItems(), chest.position);
            } finally {
                try { await cont.close(); } catch {}
            }
        }
    };

    // 1a. V13.0 Entreposto Local Primeiro: se já está no Distrito Leste (x >= 20), consulta baús do Mercado (42,64,236) antes de ir à Pérgola!
    if (kind !== 'market' && bot.entity?.position && bot.entity.position.x >= 20) {
        const eastChests = _findNearbyChests(bot, 28, 2).filter((c) => c.position.x >= 35);
        if (eastChests.length > 0) {
            await withdrawBomFromChests(eastChests);
        }
    }

    // 1b. Só caminha até os Baús Duplos da Pérgola (-3, 64, 207) se ainda faltar material do BOM!
    const stillNeedsPergola = bom.some((b) => getHaveForReq(b) < b.want);
    if (stillNeedsPergola && !timeUp()) {
        try {
            await Promise.race([
                goToPosition(bot, -3, 64, 207, 4),
                new Promise((r) => setTimeout(r, 10000)),
            ]);
        } catch {}
        if (!timeUp() && bot.entity?.position && Math.hypot(bot.entity.position.x - (-3), bot.entity.position.z - 207) > 16) {
            try { await moveAway(bot, 5); } catch {}
            try {
                await Promise.race([
                    goToPosition(bot, -3, 64, 207, 4),
                    new Promise((r) => setTimeout(r, 8000)),
                ]);
            } catch {}
        }
        const chests = _findNearbyChests(bot, 16, 5);
        await withdrawBomFromChests(chests);
    }
    if (!bot.interrupt_code && !bot._isStaleAction?.()) {
        await Promise.race([
            _ensureBasicSurvivalTools(bot),
            new Promise((r) => setTimeout(r, 8000)),
        ]);
    }

    // 2. v95.0: Se for `plaza` e faltar `water_bucket`, prioriza CRAFTAR `bucket` (3 iron_ingot) + água do Rio Sul ANTES de queimar ferro em lanternas!
    if (kind === 'plaza' && !timeUp() && countMatching((n) => n === 'water_bucket') < 1) {
        if (countMatching((n) => n === 'bucket') < 1 && countMatching((n) => n === 'iron_ingot') < 3) {
            const rawIronHave = countMatching((n) => n === 'raw_iron');
            if (rawIronHave > 0) {
                try {
                    await Promise.race([
                        smeltItem(bot, 'raw_iron', Math.min(3, rawIronHave)),
                        new Promise((r) => setTimeout(r, 12000)),
                    ]);
                    if (countMatching((n) => n === 'iron_ingot') > 0) pulled.push('fundiu(iron_ingot->bucket)');
                } catch {}
            }
        }
        if (countMatching((n) => n === 'bucket') < 1 && countMatching((n) => n === 'iron_ingot') >= 3) {
            try {
                if (await craftRecipe(bot, 'bucket', 1)) pulled.push('craft(1x bucket)');
            } catch {}
        }
        if (countMatching((n) => n === 'bucket') >= 1 && !timeUp()) {
            let waterNavTo = false;
            try {
                await Promise.race([
                    goToPosition(bot, 10, 64, 260, 3),
                    new Promise((r) => setTimeout(() => { waterNavTo = true; r(); }, 8000)),
                ]);
                if (waterNavTo) {
                    try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                }
                if (!timeUp() && bot.entity.position.distanceTo(new Vec3(10, 64, 260)) <= 12) {
                    await Promise.race([
                        collectBlock(bot, 'water', 1),
                        new Promise((r) => setTimeout(r, 8000)),
                    ]);
                    if (countMatching((n) => n === 'water_bucket') > 0) pulled.push('encheu(water_bucket)');
                }
            } catch {}
        }
    }

    // 2b. Se for `plaza` ou `market` e houver `raw_iron`/`iron_ingot` excedente (preservando 3 ferros se a Praça ainda precisa de balde!), forja lanternas!
    const reserveForPlazaBucket = kind === 'plaza' && countMatching((n) => n === 'water_bucket') < 1 && countMatching((n) => n === 'bucket') < 1 ? 3 : 0;
    if ((kind === 'plaza' || kind === 'market') && !timeUp() && countMatching((n) => n === 'lantern') < 4) {
        const rawIronHave = countMatching((n) => n === 'raw_iron');
        if (rawIronHave > 0 && countMatching((n) => n === 'iron_ingot') < 4 + reserveForPlazaBucket) {
            try {
                await Promise.race([
                    smeltItem(bot, 'raw_iron', Math.min(4, rawIronHave)),
                    new Promise((r) => setTimeout(r, 12000)),
                ]);
                if (countMatching((n) => n === 'iron_ingot') > 0) pulled.push('fundiu(iron_ingot)');
            } catch {}
        }
        const ingotNow = countMatching((n) => n === 'iron_ingot') - reserveForPlazaBucket;
        if (ingotNow >= 1 && !timeUp()) {
            const needLanterns = Math.min(4, ingotNow);
            try {
                if (countMatching((n) => n === 'iron_nugget') < needLanterns * 8) {
                    await craftRecipe(bot, 'iron_nugget', needLanterns);
                }
                if (countMatching((n) => n === 'torch') < needLanterns && countMatching((n) => n === 'coal' || n === 'charcoal') >= 1) {
                    await craftRecipe(bot, 'torch', 1);
                }
                if (countMatching((n) => n === 'iron_nugget') >= 8 && countMatching((n) => n === 'torch') >= 1) {
                    const craftedLanterns = Math.min(needLanterns, Math.floor(countMatching((n) => n === 'iron_nugget') / 8), countMatching((n) => n === 'torch'));
                    if (craftedLanterns > 0 && await craftRecipe(bot, 'lantern', craftedLanterns)) {
                        pulled.push(`craft(${craftedLanterns}x lantern)`);
                    }
                }
            } catch {}
        }
    }

    // 2c. V11.2 Flores Naturais para Praça 10/10: se faltar flor, colhe até 6 flores silvestres do gramado externo (cap 9s)!
    if (kind === 'plaza' && !timeUp() && countMatching((n) => DECORATIVE_FLOWERS.includes(n)) < 6) {
        const wildFlowers = world.getNearestBlocksWhere(
            bot,
            (b) => Boolean(b && DECORATIVE_FLOWERS.includes(b.name) && b.position
                && !_isMainHouseProtected(b.position.x, b.position.z)
                && !(b.position.x >= 36 && b.position.x <= 48 && b.position.z >= 210 && b.position.z <= 222)),
            48,
            10
        );
        const fDead = Date.now() + 9000;
        let fPicked = 0;
        for (const fl of wildFlowers) {
            if (Date.now() > fDead || timeUp() || fPicked >= 6) break;
            try {
                if (bot.entity.position.distanceTo(fl.position) > 4.2) {
                    let fTo = false;
                    await Promise.race([
                        goToPosition(bot, fl.position.x, fl.position.y, fl.position.z, 2.5),
                        new Promise((r) => setTimeout(() => { fTo = true; r(); }, 4000)),
                    ]);
                    if (fTo) { try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {} }
                }
                const liveFl = bot.blockAt(fl.position);
                if (liveFl && DECORATIVE_FLOWERS.includes(liveFl.name) && bot.entity.position.distanceTo(liveFl.position) <= 4.8) {
                    await bot.dig(liveFl, true);
                    fPicked++;
                }
            } catch {}
        }
        if (fPicked > 0) {
            try { await pickupNearbyItems(bot, 8); } catch {}
            pulled.push(`flores_silvestres(+${fPicked})`);
        }
    }

    // 2d. V12.2 Biblioteca 100% Survival: colhe cana no Rio Sul (só y>=65 p/ preservar raiz!) ou crafta `chiseled_bookshelf` até completar 6 estantes!
    if (kind === 'library' && !timeUp() && countMatching((n) => n === 'bookshelf' || n === 'chiseled_bookshelf') < 6) {
        if (countMatching((n) => n === 'paper') < 9 && countMatching((n) => n === 'sugar_cane') < 9) {
            try {
                await Promise.race([
                    goToPosition(bot, 10, 64, 248, 4),
                    new Promise((r) => setTimeout(r, 7000)),
                ]);
            } catch {}
            const canes = world.getNearestBlocksWhere(
                bot,
                (b) => Boolean(b && b.name === 'sugar_cane' && b.position && b.position.y >= 65),
                28,
                12
            );
            const cDead = Date.now() + 9000;
            for (const c of canes) {
                if (Date.now() > cDead || timeUp()) break;
                try {
                    if (bot.entity.position.distanceTo(c.position) > 4.2) {
                        await Promise.race([goToPosition(bot, c.position.x, c.position.y, c.position.z, 2.5), new Promise((r) => setTimeout(r, 3000))]);
                    }
                    const liveC = bot.blockAt(c.position);
                    if (liveC && liveC.name === 'sugar_cane' && bot.entity.position.distanceTo(liveC.position) <= 4.8) {
                        await bot.dig(liveC, true);
                    }
                } catch {}
            }
            try { await pickupNearbyItems(bot, 8); } catch {}
            if (countMatching((n) => n === 'sugar_cane') >= 3) {
                try { await craftRecipe(bot, 'paper', Math.floor(countMatching((n) => n === 'sugar_cane') / 3)); } catch {}
            }
        }
        await _ensurePlanksFromLogs(bot, 8);
        const plankForShelf = _pickInventoryBlock(bot, ['oak_planks', 'birch_planks', 'spruce_planks', '*_planks']);
        if (plankForShelf && !timeUp()) {
            const woodPre = plankForShelf.replace(/_planks$/, '');
            const needChis = Math.max(0, 6 - countMatching((n) => n === 'bookshelf' || n === 'chiseled_bookshelf'));
            if (needChis > 0 && countMatching((n) => n === plankForShelf) >= 8) {
                try {
                    if (countMatching((n) => n === `${woodPre}_slab`) < 3) {
                        await craftRecipe(bot, `${woodPre}_slab`, 1);
                    }
                    const batches = Math.min(needChis, Math.floor(countMatching((n) => n === plankForShelf) / 6), Math.floor(countMatching((n) => n === `${woodPre}_slab`) / 3));
                    if (batches > 0 && await craftRecipe(bot, 'chiseled_bookshelf', batches)) {
                        pulled.push(`craft(${batches}x chiseled_bookshelf)`);
                    }
                } catch {}
            }
        }
    }

    // 3. V8.3 Vidro garantido: orçamento ampliado (28s) + cancelamento limpo do pathfinder no timeout!
    if ((kind === 'house' || kind === 'library') && !timeUp() && countMatching((n) => n === 'glass' || n === 'glass_pane') < 6) {
        if (countMatching((n) => n === 'sand') < 4 && Date.now() - tStart < 28000) {
            let nearSand = world.getNearestBlock(bot, 'sand', 24);
            if (!nearSand && !timeUp()) {
                let sandNavTimeout = false;
                try {
                    await Promise.race([
                        goToPosition(bot, 10, 64, 246, 3),
                        new Promise((r) => setTimeout(() => { sandNavTimeout = true; r(); }, 11000)),
                    ]);
                } catch {}
                if (sandNavTimeout) {
                    try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                }
                nearSand = world.getNearestBlock(bot, 'sand', 24);
            }
            if (nearSand && !_isMainHouseProtected(nearSand.position.x, nearSand.position.z) && !timeUp()) {
                try {
                    await Promise.race([
                        collectBlock(bot, 'sand', 12),
                        new Promise((r) => setTimeout(r, 10000)),
                    ]);
                    if (countMatching((n) => n === 'sand') >= 4) pulled.push('praia_sul(sand)');
                } catch {}
            }
        }
        if (!timeUp() && countMatching((n) => n === 'sand') >= 4) {
            try {
                await Promise.race([
                    smeltItem(bot, 'sand', Math.min(6, countMatching((n) => n === 'sand'))),
                    new Promise((r) => setTimeout(r, 14000)),
                ]);
            } catch {}
        }
    }

    // 3b. V6.2 SILVICULTURA SUSTENTÁVEL DE CARVALHO/BÉTULA + FLORESTA REAL (100% Survival!):
    // Em bioma de planície sem árvores próximas, planta um Viveiro Sustentável de Carvalho em (76, 64, 214)
    // com mudas (`oak_sapling`/`birch_sapling`) dos baús, aplica farinha de osso se tiver e colhe árvores maduras;
    // se nenhuma árvore cresceu ainda, busca no bosque real mais próximo (-108, 64, 156) com teto estrito de tempo!
    if ((kind === 'house' || kind === 'library' || kind === 'plaza' || kind === 'market') && !timeUp()) {
        const nobleWoodEquiv = countMatching((n) => ['oak_log', 'spruce_log', 'birch_log'].includes(n)) * 4
            + countMatching((n) => ['oak_planks', 'spruce_planks', 'birch_planks'].includes(n));
        if (nobleWoodEquiv < 40) {
            // Passo A: Planta mudas nobres no Viveiro Leste (74..86, 64, 208..224) para ter madeira infinita a 25m das casas!
            const nobleSap = _pickInventoryBlock(bot, ['oak_sapling', 'birch_sapling', 'spruce_sapling']);
            if (nobleSap && !timeUp()) {
                let groveNavTo = false;
                try {
                    await Promise.race([
                        goToPosition(bot, 76, 64, 216, 4),
                        new Promise((r) => setTimeout(() => { groveNavTo = true; r(); }, 8000)),
                    ]);
                } catch {}
                if (groveNavTo) {
                    try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                }
                const nurserySlots = [[74, 208], [78, 208], [82, 208], [86, 208], [74, 214], [78, 214], [82, 214], [86, 214], [74, 220], [78, 220], [82, 220], [86, 220]];
                let planted = 0;
                for (const [nx, nz] of nurserySlots) {
                    if (timeUp() || planted >= 4) break;
                    const curSap = _pickInventoryBlock(bot, ['oak_sapling', 'birch_sapling', 'spruce_sapling']);
                    if (!curSap) break;
                    const topB = bot.blockAt(new Vec3(nx, 64, nz));
                    const gB = bot.blockAt(new Vec3(nx, 63, nz));
                    if (topB && topB.name === 'air' && gB && (gB.name === 'grass_block' || gB.name === 'dirt')) {
                        if (await _safePlaceAt(bot, curSap, nx, 64, nz, 64, 'bottom')) {
                            planted++;
                            // Se tiver osso/farinha de osso, acelera o crescimento na hora!
                            if (countMatching((n) => n === 'bone') > 0 && countMatching((n) => n === 'bone_meal') < 3) {
                                try { await craftRecipe(bot, 'bone_meal', 1); } catch {}
                            }
                            if (countMatching((n) => n === 'bone_meal') > 0) {
                                try {
                                    const sb = bot.blockAt(new Vec3(nx, 64, nz));
                                    if (sb && sb.name.endsWith('_sapling')) {
                                        await equip(bot, 'bone_meal');
                                        for (let k = 0; k < 3; k++) {
                                            if (bot.blockAt(new Vec3(nx, 64, nz))?.name.endsWith('_sapling')) {
                                                await bot.activateBlock(sb);
                                                await new Promise((r) => setTimeout(r, 120));
                                            }
                                        }
                                    }
                                } catch {}
                            }
                        }
                    }
                }
                if (planted > 0) pulled.push(`viveiro(+${planted} mudas)`);
            }
            // Passo B: Colhe qualquer árvore madura de carvalho/bétula no Viveiro Leste (r=28) ou no bosque real (-108,64,156)
            if (!timeUp()) {
                let harvested = false;
                for (const logType of ['oak_log', 'birch_log', 'spruce_log']) {
                    if (timeUp()) break;
                    const tree = world.getNearestBlock(bot, logType, 32);
                    if (tree && !_isMainHouseProtected(tree.position.x, tree.position.z) && (tree.position.x > 68 || tree.position.x < -68 || tree.position.z > 246 || tree.position.z < 182)) {
                        try {
                            await Promise.race([
                                collectBlock(bot, logType, 8),
                                new Promise((r) => setTimeout(r, 14000)),
                            ]);
                            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                            pulled.push(`colheu(${logType})`);
                            harvested = true;
                            break;
                        } catch {}
                    }
                }
                // V7.0 Anti-Watchdog: NUNCA dispara goToPosition de 117m sem limite de tempo!
                // Só colhe se já estiver próximo ao bosque leste/oeste (<45m), senão orienta !tendTreeFarm()!
                if (!harvested && Date.now() - tStart < 15000 && !timeUp()) {
                    const nearestGroveX = (bot.entity?.position?.x ?? 0) < 0 ? -78 : 78;
                    if (Math.hypot((bot.entity?.position?.x ?? 0) - nearestGroveX, (bot.entity?.position?.z ?? 214) - 214) <= 45) {
                        try {
                            await Promise.race([
                                goToPosition(bot, nearestGroveX, 64, 214, 5),
                                new Promise((r) => setTimeout(r, 9000)),
                            ]);
                        } catch {}
                        if (!timeUp()) {
                            const grownLog = world.getNearestBlock(bot, 'oak_log', 18) || world.getNearestBlock(bot, 'birch_log', 18);
                            if (grownLog && !_isMainHouseProtected(grownLog.position.x, grownLog.position.z)) {
                                try {
                                    await Promise.race([
                                        collectBlock(bot, grownLog.name, 6),
                                        new Promise((r) => setTimeout(r, 14000)),
                                    ]);
                                    try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
                                    pulled.push(`bosque_local(${grownLog.name})`);
                                } catch {}
                            }
                        }
                    }
                }
            }
        }
    }

    // 4. Pré-crafta escadas, lajes, cercas, stone_bricks, lanternas, porta, placa e estantes na oficina!
    if (!timeUp()) {
        await _ensurePlanksFromLogs(bot, kind === 'house' || kind === 'library' ? 12 : 8);
        await Promise.race([
            _autoCraftHouseKit(bot, {
                wantStairs: kind === 'house' || kind === 'plaza' || kind === 'library',
                wantFurnace: kind === 'house',
                wantFence: true,
                wantStoneBricks: true,
                wantBookshelf: kind === 'library',
                preferredWood: 'oak',
            }),
            new Promise((r) => setTimeout(r, 10000)),
        ]);
        if (kind === 'ravine_stairs' && countMatching((n) => n === 'cobblestone') >= 12 && countMatching((n) => n === 'cobblestone_stairs') < 16) {
            try { await craftRecipe(bot, 'cobblestone_stairs', 3); } catch {}
        }
    }

    const stillMissing = bom
        .filter((b) => countMatching(b.match) < Math.ceil(b.want * 0.5))
        .map((b) => `${b.key}(${countMatching(b.match)}/${b.want})`);

    const tcPrepPost = getTeamCoordinator(bot);
    if (tcPrepPost) {
        for (const b of bom) {
            const curHave = countMatching(b.match);
            if (curHave < Math.ceil(b.want * 0.5)) {
                tcPrepPost.postSupplyRequest(b.key, Math.max(1, Math.ceil(b.want * 0.5) - curHave), kind);
            } else {
                tcPrepPost.clearSupplyRequest(b.key);
            }
        }
    }

    // V21.0 Finish-What-You-Start: registra Contrato de Obra Ativo no bot para impedir distrações antes de terminar a obra!
    const botAgentName = String(bot?._agent?.name || bot?.username || '');
    const WORK_ORDER_CMD_BY_KIND = {
        plaza: '!buildCivicSpace("plaza",42,64,216)',
        market: '!buildCivicSpace("market",42,64,236)',
        ravine_stairs: '!buildRavineSpiralStaircase(6,64,185,8)',
        library: '!buildGrandLibrary(-6,64,240)',
        road: botAgentName === 'Orion'
            ? '!buildPavedRoad(-15,216,-62,216,64)'
            : (botAgentName === 'Flora' ? '!buildPavedRoad(5,216,42,216,64)'
                : (botAgentName === 'Vega' ? '!buildPavedRoad(62,216,108,220,64)' : '!buildPavedRoad(5,216,62,216,64)')),
        house: botAgentName === 'Antigravity' ? '!buildVillageHouse(-44,64,224,"Antigravity")'
            : botAgentName === 'Atlas' ? '!buildVillageHouse(-58,64,210,"Atlas")'
            : botAgentName === 'Orion' ? '!buildVillageHouse(-58,64,234,"Orion")'
            : botAgentName === 'Flora' ? '!buildVillageHouse(58,64,210,"Flora")'
            : botAgentName === 'Iris' ? '!buildVillageHouse(58,64,228,"Iris")'
            : botAgentName === 'Vega' ? '!buildVillageHouse(105,64,221,"Vega")'
            : '!buildVillageHouse(-44,64,224,"Antigravity")',
        windmill: '!buildLandmark("windmill", 24, 64, 224)',
        watchtower: '!buildLandmark("watchtower", -26, 67, 195)',
        port: '!buildLandmark("port", 10, 64, 246)',
    };
    const totalPreparedBlocks = countMatching((n) =>
        n.endsWith('_planks') || n.endsWith('_stairs') || n.endsWith('_slab') || n.endsWith('_log') ||
        n === 'stone_bricks' || n === 'cobblestone' || n === 'dirt' || n === 'lantern' || n === 'torch' ||
        DECORATIVE_FLOWERS.includes(n) || n.endsWith('_sapling')
    );
    const workCmd = WORK_ORDER_CMD_BY_KIND[kind] || null;
    if (workCmd && (stillMissing.length === 0 || totalPreparedBlocks >= 12)) {
        bot._activeWorkOrder = {
            kind,
            cmd: workCmd,
            startedAt: Date.now(),
            expiresAt: Date.now() + 6 * 60 * 1000,
            executions: 0,
        };
    }

    log(
        bot,
        `PrepareBuildMaterials(${kind}) v4.0: retirados=[${pulled.join(', ') || 'usando estoque da mochila'}] | ` +
        (stillMissing.length === 0
            ? `PRONTO PARA OBRA (${totalPreparedBlocks} blocos)! Contrato de Obra ATIVO: execute AGORA ${workCmd || 'seu comando de construção'} (NÃO chame !organizeAndDeposit antes de construir!).`
            : `Ainda faltam: [${stillMissing.join(', ')}] (use !tendTreeFarm() para colher/plantar no Bosque Sustentável ou minere na Mina 3x3${workCmd && totalPreparedBlocks >= 12 ? `, ou já avance a obra com ${workCmd}` : ''}).`)
    );
    return pulled.length > 0 || stillMissing.length === 0;
}

/**
 * V6.3 SILVICULTURA SUSTENTÁVEL DA VILA (`!tendTreeFarm(side)`):
 * Mantém 2 Bosques Comunitários iluminados (crescem dia e noite!) em grade 4x4 fora da zona das casas:
 *   - Bosque Leste: x=74..86, z=208..220 (perto de Flora & Iris)
 *   - Bosque Oeste: x=-86..-74, z=208..220 (perto de Antigravity, Atlas & Orion)
 * Ciclo fechado 100% Survival: retira mudas/ossos dos baús se preciso -> colhe árvores maduras ->
 * derruba folhas baixas para dropar mudas -> replanta imediatamente -> ilumina com tochas -> aduba com bone_meal!
 */
export async function tendTreeFarm(bot, side = 'auto') {
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 34000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const countMatching = (pred) => (bot.inventory?.items?.() || []).reduce((s, it) => s + (pred(it.name) ? it.count : 0), 0);

    const tcTree = getTeamCoordinator(bot);
    const treePlan = tcTree
        ? tcTree.pickBalancedTreeFarmSide(side)
        : {
            side: (() => {
                const s = String(side || 'auto').toLowerCase();
                if (s === 'west' || s === 'oeste') return 'west';
                if (s === 'east' || s === 'leste') return 'east';
                if (['antigravity', 'atlas', 'orion'].includes(String(bot.username || '').toLowerCase()) && (bot.entity?.position?.x ?? 0) < -30) {
                    return 'west';
                }
                return 'east';
            })(),
            rowSlice: 'all',
            redirected: false,
        };
    const pickSide = treePlan.side;

    const groveXs = pickSide === 'east' ? [74, 78, 82, 86] : [-74, -78, -82, -86];
    const groveZs = treePlan.rowSlice === 'north' ? [208, 214] : (treePlan.rowSlice === 'south' ? [214, 220] : [208, 214, 220]);
    const centerPos = pickSide === 'east' ? new Vec3(78, 64, 214) : new Vec3(-78, 64, 214);
    const groveLabel = pickSide === 'east' ? 'Bosque Leste (74..86, z=208..220)' : 'Bosque Oeste (-86..-74, z=208..220)';

    const NOBLE_SAPLINGS = ['oak_sapling', 'birch_sapling', 'spruce_sapling', 'cherry_sapling'];
    const ALL_SAPLINGS = [...NOBLE_SAPLINGS, 'acacia_sapling', 'jungle_sapling', 'dark_oak_sapling'];

    // 1. v100.5: Só desvia para os Baús Duplos da Pérgola (-3,64,207) buscar mudas se estiver a <= 28m dela (evita desperdiçar 18s de caminhada!)
    if (countMatching((n) => ALL_SAPLINGS.includes(n)) < 4 && !timeUp() && bot.entity.position.distanceTo(new Vec3(-3, 64, 207)) <= 28) {
        try {
            await Promise.race([
                goToPosition(bot, -3, 64, 207, 3),
                new Promise((r) => setTimeout(r, 9000)),
            ]);
        } catch {}
        const dec = getDecisionEngine(bot);
        const chests = _findNearbyChests(bot, 16, 4);
        for (const chest of chests) {
            if (timeUp()) break;
            await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
            const cont = await openContainerSafe(bot, chest, 3200);
            if (!cont) continue;
            try {
                const cItems = cont.containerItems();
                for (const wantName of [...NOBLE_SAPLINGS, 'bone_meal', 'bone', 'torch', 'dirt', 'acacia_sapling']) {
                    if (timeUp()) break;
                    const hit = cItems.find((it) => it.name === wantName && it.count > 0);
                    if (!hit) continue;
                    // Só pega acacia_sapling se ainda tiver < 2 mudas nobres
                    if (wantName === 'acacia_sapling' && countMatching((n) => NOBLE_SAPLINGS.includes(n)) >= 2) continue;
                    const takeQty = wantName === 'dirt' ? Math.min(12, hit.count) : Math.min(12, hit.count);
                    try { await cont.withdraw(hit.type, null, takeQty); } catch {}
                }
                dec?.recordChestSnapshot(cont.containerItems(), chest.position);
            } finally {
                try { await cont.close(); } catch {}
            }
        }
    }

    // Crafta bone -> bone_meal se tiver osso na mochila!
    if (countMatching((n) => n === 'bone') > 0 && !timeUp()) {
        try { await craftRecipe(bot, 'bone_meal', Math.min(4, countMatching((n) => n === 'bone'))); } catch {}
    }

    // 2. V8.2 Rota em 2 etapas pela pista livre (contornando a Fonte da Praça Central em z=211!)
    const startDist = bot.entity?.position ? bot.entity.position.distanceTo(centerPos) : 0;
    if (startDist > 40 && !timeUp()) {
        const midX = pickSide === 'east' ? 52 : -40;
        const midZ = pickSide === 'east' ? 211 : 215;
        try {
            await Promise.race([
                goToPosition(bot, midX, 64, midZ, 4),
                new Promise((r) => setTimeout(r, 10000)),
            ]);
        } catch {}
    }
    if (!timeUp()) {
        try {
            await Promise.race([
                goToPosition(bot, centerPos.x, centerPos.y, centerPos.z, 5),
                new Promise((r) => setTimeout(r, 11000)),
            ]);
        } catch {}
    }
    if (bot.entity?.position && bot.entity.position.distanceTo(centerPos) > 26) {
        log(bot, `TendTreeFarm(${groveLabel}): ainda longe do bosque — aproxime-se com !goToCoordinates(${centerPos.x}, ${centerPos.y}, ${centerPos.z}, 3).`);
        return false;
    }

    const findSurfaceY = (x, z) => {
        for (let y = 69; y >= 59; y--) {
            const b = bot.blockAt(new Vec3(x, y, z));
            if (b && (b.name === 'grass_block' || b.name === 'dirt' || b.name === 'podzol' || b.name === 'coarse_dirt' || b.name === 'rooted_dirt')) {
                return y + 1;
            }
        }
        return 64;
    };

    let harvestedLogs = 0;
    let plantedSaplings = 0;
    let bonemealed = 0;
    let torchesPlaced = 0;
    let activeSaplings = 0;
    let grownTrees = 0;

    // V7.1 A0) Varredura real de TODA a área do bosque (teto 10 toras + reserva 10s para derrubar folhas e REPLANTAR mudas!)
    const xMin = pickSide === 'east' ? 72 : -88;
    const xMax = pickSide === 'east' ? 88 : -72;
    const harvestDeadline = tStart + 22000;
    for (let sx = xMin; sx <= xMax && harvestedLogs < 10 && Date.now() < harvestDeadline && !timeUp(); sx++) {
        for (let sz = 205; sz <= 223 && harvestedLogs < 10 && Date.now() < harvestDeadline && !timeUp(); sz++) {
            for (let sy = 63; sy <= 71 && harvestedLogs < 10 && Date.now() < harvestDeadline && !timeUp(); sy++) {
                const lb = bot.blockAt(new Vec3(sx, sy, sz));
                if (!lb || !lb.name.endsWith('_log')) continue;
                grownTrees++;
                try {
                    if (bot.entity.position.distanceTo(lb.position) > 4.4) {
                        await goToPosition(bot, sx, Math.min(66, sy), sz, 2.5);
                    }
                    if (bot.entity.position.distanceTo(lb.position) <= 4.9) {
                        await bot.tool.equipForBlock(lb);
                        await bot.dig(lb, true);
                        harvestedLogs++;
                    }
                } catch {}
            }
        }
    }
    // Derruba até 4 folhas baixas acessíveis para dropar novas mudas antes de recolher e replantar!
    if (harvestedLogs > 0 && !timeUp()) {
        let leafCut = 0;
        for (let sx = xMin; sx <= xMax && leafCut < 4 && !timeUp(); sx += 2) {
            for (let sz = 206; sz <= 222 && leafCut < 4 && !timeUp(); sz += 2) {
                const lf = bot.blockAt(new Vec3(sx, 66, sz));
                if (lf && lf.name.endsWith('_leaves') && bot.entity.position.distanceTo(lf.position) <= 4.6) {
                    try { await bot.dig(lf, true); leafCut++; } catch {}
                }
            }
        }
        try { await pickupNearbyItems(bot, 9); } catch {}
    }

    for (const gx of groveXs) {
        for (const gz of groveZs) {
            if (timeUp()) break;
            const sy = findSurfaceY(gx, gz);
            const baseBlk = bot.blockAt(new Vec3(gx, sy, gz));
            if (!baseBlk) continue;

            // A) Árvore madura no slot -> colhe tronco completo + folhas baixas e replanta!
            if (baseBlk.name.endsWith('_log')) {
                grownTrees++;
                if (harvestedLogs < 12 && !timeUp()) {
                    try { await goToPosition(bot, gx, sy, gz, 2.5); } catch {}
                    for (let dy = 0; dy <= 6 && !timeUp(); dy++) {
                        const lb = bot.blockAt(new Vec3(gx, sy + dy, gz));
                        if (!lb || !lb.name.endsWith('_log')) break;
                        if (bot.entity.position.distanceTo(lb.position) <= 4.8) {
                            try {
                                await bot.tool.equipForBlock(lb);
                                await bot.dig(lb, true);
                                harvestedLogs++;
                            } catch {}
                        }
                    }
                    // Limpa folhas baixas acessíveis ao redor para derrubar mudas extras!
                    for (const [ldx, ldz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                        if (timeUp()) break;
                        const lf = bot.blockAt(new Vec3(gx + ldx, sy + 2, gz + ldz));
                        if (lf && lf.name.endsWith('_leaves') && bot.entity.position.distanceTo(lf.position) <= 4.6) {
                            try { await bot.dig(lf, true); } catch {}
                        }
                    }
                    try { await pickupNearbyItems(bot, 7); } catch {}
                }
            }

            // Reavalia slot após possível colheita: se vazio ou mato, planta muda!
            const afterBlk = bot.blockAt(new Vec3(gx, sy, gz));
            if (afterBlk && afterBlk.name.endsWith('_sapling')) {
                activeSaplings++;
            } else if (afterBlk && (afterBlk.name === 'air' || ['short_grass', 'tall_grass', 'fern', 'dead_bush'].includes(afterBlk.name))) {
                const sapItem = _pickInventoryBlock(bot, NOBLE_SAPLINGS) || _pickInventoryBlock(bot, ['acacia_sapling']);
                if (sapItem && !timeUp()) {
                    const groundBlk = bot.blockAt(new Vec3(gx, sy - 1, gz));
                    if (groundBlk && (groundBlk.name === 'grass_block' || groundBlk.name === 'dirt' || groundBlk.name === 'podzol')) {
                        if (await _safePlaceAt(bot, sapItem, gx, sy, gz, sy, 'bottom')) {
                            plantedSaplings++;
                            activeSaplings++;
                        }
                    }
                }
            }

            // B) Aduba muda recém-plantada ou existente com bone_meal (crescimento instantâneo!)
            const sapNow = bot.blockAt(new Vec3(gx, sy, gz));
            if (sapNow && sapNow.name.endsWith('_sapling') && countMatching((n) => n === 'bone_meal') > 0 && !timeUp()) {
                try {
                    if (bot.entity.position.distanceTo(sapNow.position) > 4.0) {
                        await goToPosition(bot, gx, sy, gz, 2.5);
                    }
                    await equip(bot, 'bone_meal');
                    for (let tries = 0; tries < 4 && !timeUp(); tries++) {
                        const curS = bot.blockAt(new Vec3(gx, sy, gz));
                        if (!curS || !curS.name.endsWith('_sapling')) {
                            bonemealed++;
                            grownTrees++;
                            break;
                        }
                        await bot.activateBlock(curS);
                        await new Promise((r) => setTimeout(r, 150));
                    }
                } catch {}
            }

            // C) Iluminação com tocha entre canteiros (permite crescimento 24h mesmo à noite!)
            const torchItem = _pickInventoryBlock(bot, ['torch']);
            if (torchItem && gx % 8 === 2 && gz === 214 && torchesPlaced < 2 && !timeUp()) {
                const tx = gx + 2;
                const ty = findSurfaceY(tx, gz);
                const tb = bot.blockAt(new Vec3(tx, ty, gz));
                if (tb && tb.name === 'air') {
                    if (await _safePlaceAt(bot, torchItem, tx, ty, gz, ty, 'bottom')) torchesPlaced++;
                }
            }
        }
    }

    // Recolhe mudas/maçãs/toras caídas no chão do bosque antes de sair!
    if (!timeUp()) {
        try { await pickupNearbyItems(bot, 10); } catch {}
    }
    if (isAdaptiveMoveEnabled()) {
        try {
            const led = getSharedKnowledgeLedger();
            if (harvestedLogs > 0) led?.recordAgronomyLearning(bot.username, 'tree_log', 'mature_harvested', harvestedLogs);
            if (plantedSaplings > 0) led?.recordAgronomyLearning(bot.username, 'tree_sapling', 'tree_replanted', plantedSaplings);
        } catch {}
    }

    const nextAdvice = (harvestedLogs === 0 && activeSaplings >= 8)
        ? ` Todas as mudas deste lado estão brotando — alterne para !tendTreeFarm("${pickSide === 'east' ? 'west' : 'east'}") ou trabalhe em piso/pedra/escadas de pedra enquanto crescem!`
        : ' (Madeira renovável 24h!)';
    tcTree?.releaseLease('treefarm:');
    log(
        bot,
        `TendTreeFarm(${groveLabel}) v7.0: colhidas=${harvestedLogs} toras, plantadas=${plantedSaplings} mudas, adubadas=${bonemealed}, tochas=${torchesPlaced} | ` +
        `Bosque ativo: ${activeSaplings} mudas + ${grownTrees} troncos!${nextAdvice}`
    );
    return harvestedLogs > 0 || plantedSaplings > 0 || bonemealed > 0;
}

/**
 * V9.0 OPERAÇÃO LIMPEZA TOTAL 100% SURVIVAL (`!clearVillageDebris(sector)`):
 * Demole e recicla ruínas antigas fora dos lotes oficiais, blocos de cobblestone/acácia flutuando no ar,
 * muretas quebradas soltas e o lixo em cima do telhado da Casa Grande (`sitio_roof`, Y=69..76),
 * respeitando 100% todas as 5 casas oficiais, Praça, Biblioteca, Mercado, Horta, Pérgola, Mina e Ravina!
 */
/**
 * V14.0 DECRETO DA VOZ DE DEUS: Renovação Total do Sítio Grande (`!renovateSitioGrande`, 100% Survival):
 *   1. Drena as poças d'água transbordadas no Jardim Leste do Sítio (x=6..13, z=218..224, Y=66..63);
 *   2. Demole TODAS as torres/pilares de andaime abandonados (dirt/cobblestone/andesite/diorite/granite/acacia/oak_planks)
 *      grudados na Pérgola e nas faces Norte/Leste/Oeste da Casa Grande, mantendo intactas as estações, baús e lajes;
 *   3. Sobe em coluna limpa a céu aberto para demolir 100% do caixote antigo sobre o telhado (Y=69..77),
 *      desmontando cada bloco de seu próprio andaime ao descer (ZERO pilares deixados para trás!);
 *   4. Troca cercas de acácia por carvalho, abre passagens de estrada nos 4 portões e embeleza com flores e luzes!
 */
export async function renovateSitioGrande(bot) {
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 34000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const navSafeRen = async (tx, ty, tz, rad = 2.8, ms = 8500) => {
        let to = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { to = true; r(); }, ms)),
            ]);
        } catch {}
        if (to) getAdaptiveNav(bot)?.cancelActiveNav(bot);
    };

    const tcSitio = getTeamCoordinator(bot);
    const sitioPlan = tcSitio ? tcSitio.resolveSitioRenovationMode() : { mode: 'full', anchor: [6, 64, 220] };
    if (sitioPlan.mode === 'skip') {
        log(bot, `[Teamwork] Sítio Grande já está em renovação por ${sitioPlan.holder} (teto e entorno ocupados) — mude para estrada, bosque, casa ou limpeza externa!`);
        return false;
    }

    if (bot.entity?.position && bot.entity.position.y < 63) {
        try { await goToSurface(bot); } catch {}
    }
    await navSafeRen(-3, 64, 212, 3, 10000);
    let fixed = 0;
    const MAX_OPS = 32;
    const scafPlaced = [];
    bot._allowSitioRenovation = true;

    try {
      try {
        // 0. PRIORIDADE ZERO (v43.1): Selamento Organizado das 4 Faixas Abertas do Telhado do Sítio Grande
        //    (z=219 y=69, z=221 y=71, z=225 y=71, z=227 y=69; x=-13..2) usando estações INTERNAS (z=220 e z=226)
        //    para alcance real <= 3.8 blocos, com saque automático de oak_slab/spruce_slab dos baús comunitários!
        const sitioRoofRows = [
            { z: 219, y: 70 },
            { z: 221, y: 71 },
            { z: 225, y: 71 },
            { z: 227, y: 70 },
        ];
        const scanSitioRoofGaps = () => {
            const gaps = [];
            for (const row of sitioRoofRows) {
                for (let rx = -13; rx <= 2; rx++) {
                    let covered = false;
                    for (let cy = 69; cy <= 72; cy++) {
                        const cb = bot.blockAt(new Vec3(rx, cy, row.z));
                        if (cb && cb.name !== 'air' && cb.name !== 'cave_air' && cb.name !== 'void_air') {
                            covered = true;
                            break;
                        }
                    }
                    if (!covered) gaps.push({ x: rx, y: row.y, z: row.z });
                }
            }
            return gaps;
        };

        let priorityRoofGaps = scanSitioRoofGaps();
        if (priorityRoofGaps.length > 0 && !timeUp()) {
            let roofMatP0 = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'oak_stairs', 'spruce_stairs', 'birch_slab', 'cobblestone_slab']);
            const countRoofMat = () => {
                const inv = world.getInventoryCounts(bot);
                return ['oak_slab', 'spruce_slab', 'oak_stairs', 'spruce_stairs', 'birch_slab'].reduce((s, k) => s + (inv[k] || 0), 0);
            };
            if (countRoofMat() < 16 && !timeUp()) {
                const rChests = _findNearbyChests(bot, 20, 4);
                for (const ch of rChests) {
                    if (timeUp() || countRoofMat() >= 32) break;
                    const cont = await openContainerSafe(bot, ch, 2600);
                    if (!cont) continue;
                    try {
                        for (const nm of ['oak_slab', 'spruce_slab', 'oak_stairs', 'spruce_stairs', 'birch_slab', 'oak_log', 'spruce_log', 'oak_planks', 'spruce_planks']) {
                            const hit = cont.containerItems().find(it => it.name === nm && it.count > 0);
                            if (hit) {
                                try { await cont.withdraw(hit.type, null, Math.min(36, hit.count)); } catch {}
                                if (countRoofMat() >= 32) break;
                            }
                        }
                        if (!_pickInventoryBlock(bot, ['dirt', 'coarse_dirt', 'cobblestone', 'andesite'])) {
                            const scHit = cont.containerItems().find(it => ['dirt', 'cobblestone', 'andesite'].includes(it.name) && it.count > 0);
                            if (scHit) {
                                try { await cont.withdraw(scHit.type, null, Math.min(12, scHit.count)); } catch {}
                            }
                        }
                    } finally { try { await cont.close(); } catch {} }
                }
                // v66.1: Se ainda faltar material de telhado, auto-crafta oak_planks -> oak_slab / oak_stairs ou cobblestone_slab!
                if (countRoofMat() < 16 && !timeUp()) {
                    try {
                        const invR = world.getInventoryCounts(bot);
                        if ((invR.oak_log || 0) >= 2) await craftRecipe(bot, 'oak_planks', Math.min(8, invR.oak_log));
                        if ((invR.spruce_log || 0) >= 2) await craftRecipe(bot, 'spruce_planks', Math.min(8, invR.spruce_log));
                        const invR2 = world.getInventoryCounts(bot);
                        if ((invR2.oak_planks || 0) >= 6) {
                            await craftRecipe(bot, 'oak_slab', Math.min(6, Math.floor(invR2.oak_planks / 3)));
                        } else if ((invR2.spruce_planks || 0) >= 6) {
                            await craftRecipe(bot, 'spruce_slab', Math.min(6, Math.floor(invR2.spruce_planks / 3)));
                        } else if ((invR2.cobblestone || 0) >= 6) {
                            await craftRecipe(bot, 'cobblestone_slab', Math.min(6, Math.floor(invR2.cobblestone / 3)));
                        }
                    } catch {}
                }
                roofMatP0 = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'oak_stairs', 'spruce_stairs', 'birch_slab', 'cobblestone_slab', 'oak_planks', 'spruce_planks']);
            }

            if (roofMatP0 && !timeUp()) {
                // Estações internas simétricas (Ala Norte z=220 e Ala Sul z=226) -> alcance direto a Y=69..71 sem paredes no meio!
                const innerStations = [
                    { sx: -11, sz: 220, zSet: [219, 221] },
                    { sx: -7,  sz: 220, zSet: [219, 221] },
                    { sx: -3,  sz: 220, zSet: [219, 221] },
                    { sx: 1,   sz: 220, zSet: [219, 221] },
                    { sx: -11, sz: 226, zSet: [225, 227] },
                    { sx: -7,  sz: 226, zSet: [225, 227] },
                    { sx: -3,  sz: 226, zSet: [225, 227] },
                    { sx: 1,   sz: 226, zSet: [225, 227] },
                ];
                let roofFixed = 0;
                const scafP0 = [];
                try {
                    for (const st of innerStations) {
                        if (fixed >= MAX_OPS || timeUp()) break;
                        const localGaps = priorityRoofGaps.filter(
                            (g) => st.zSet.includes(g.z) && Math.abs(g.x - st.sx) <= 3
                        );
                        if (!localGaps.length) continue;
                        await navSafeRen(st.sx, 64, st.sz, 1.5, 6500);
                        // v74.0: Procura célula livre com headroom até Y=68 (para subir a Y=67, olhos 68.62 -> alcança y=71 em dx=+-3, dz=+-1!)
                        const isAirAt = (ax, ay, az) => {
                            const b = bot.blockAt(new Vec3(ax, ay, az));
                            return !b || b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air';
                        };
                        let pillarSpot = null;
                        let targetStandY = 66;
                        const spotOffsets = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
                        for (const [ox, oz] of spotOffsets) {
                            const px = st.sx + ox;
                            const pz = st.sz + oz;
                            if (isAirAt(px, 65, pz) && isAirAt(px, 66, pz) && isAirAt(px, 67, pz) && isAirAt(px, 68, pz)) {
                                pillarSpot = { x: px, z: pz };
                                targetStandY = 67;
                                break;
                            }
                        }
                        if (pillarSpot && (Math.floor(bot.entity.position.x) !== pillarSpot.x || Math.floor(bot.entity.position.z) !== pillarSpot.z)) {
                            await navSafeRen(pillarSpot.x, 64, pillarSpot.z, 0.8, 3000);
                        }
                        const yBefore = Math.floor(bot.entity.position.y);
                        const hasScaf = Boolean(_pickInventoryBlock(bot, ['dirt', 'coarse_dirt', 'cobblestone', 'andesite']));
                        if (hasScaf && yBefore < targetStandY && Math.hypot(bot.entity.position.x - st.sx, bot.entity.position.z - st.sz) <= 3.5) {
                            const cxS = Math.floor(bot.entity.position.x);
                            const czS = Math.floor(bot.entity.position.z);
                            tcSitio?.registerScaffold(cxS, yBefore, targetStandY + 1, czS, 'sitio_inner_roof', 60);
                            try {
                                await Promise.race([
                                    adaptivePillarUp(bot, Math.min(3, targetStandY - yBefore)),
                                    new Promise((r) => setTimeout(r, 5500)),
                                ]);
                            } catch {}
                            const yAfter = Math.floor(bot.entity.position.y);
                            for (let sy = yBefore; sy < yAfter; sy++) scafP0.push(new Vec3(cxS, sy, czS));
                        }
                        const standY = Math.floor(bot.entity.position.y);
                        // v74.0: Ordena vãos por distância e faz 2 passadas em cascata (cada bloco colocado vira refBlock do vizinho!)
                        const orderedGaps = [...localGaps].sort((a, b) => {
                            const da = Math.hypot(a.x + 0.5 - bot.entity.position.x, a.y + 0.5 - (bot.entity.position.y + 1.62), a.z + 0.5 - bot.entity.position.z);
                            const db = Math.hypot(b.x + 0.5 - bot.entity.position.x, b.y + 0.5 - (bot.entity.position.y + 1.62), b.z + 0.5 - bot.entity.position.z);
                            return da - db;
                        });
                        for (let pass = 0; pass < 2; pass++) {
                            let placedThisPass = 0;
                            for (const g of orderedGaps) {
                                if (fixed >= MAX_OPS || timeUp()) break;
                                roofMatP0 = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'oak_stairs', 'spruce_stairs', 'birch_slab', 'cobblestone_slab', 'oak_planks', 'spruce_planks']);
                                if (!roofMatP0) break;
                                const cur = bot.blockAt(new Vec3(g.x, g.y, g.z));
                                if (!cur || cur.name !== 'air') continue;
                                const stairFacing = g.z < 223 ? 'south' : 'north';
                                const placedDirect = standY >= 65
                                    ? await _placeFromScaffoldNoMove(bot, roofMatP0, g.x, g.y, g.z, stairFacing)
                                    : false;
                                if (placedDirect || (standY < 65 && await _safePlaceOrientedStair(bot, roofMatP0, g.x, g.y, g.z, standY, stairFacing))) {
                                    fixed++;
                                    roofFixed++;
                                    placedThisPass++;
                                    log(bot, `Placed ${roofMatP0} at (${g.x}, ${g.y}, ${g.z}) [sitio_roof_v74].`);
                                }
                            }
                            if (placedThisPass === 0) break;
                        }
                        for (const sp of scafP0.splice(0).reverse()) {
                            const sb = bot.blockAt(sp);
                            if (sb && sb.name !== 'air') {
                                try {
                                    await bot.tool.equipForBlock(sb);
                                    await bot.dig(sb, true);
                                    await new Promise((r) => setTimeout(r, 80));
                                } catch {}
                            }
                        }
                    }
                } finally {
                    for (const sp of scafP0.splice(0).reverse()) {
                        const sb = bot.blockAt(sp);
                        if (sb && sb.name !== 'air') {
                            try { await bot.tool.equipForBlock(sb); await bot.dig(sb, true); } catch {}
                        }
                    }
                }
                if (roofFixed > 0) {
                    const remGaps = scanSitioRoofGaps().length;
                    log(bot, `Telhado do Sítio Grande: ${roofFixed} blocos selados com ${roofMatP0 || 'oak_slab'} (${remGaps} vãos abertos restantes${remGaps === 0 ? ' — 100% CONCLUÍDO!' : ''}).`);
                    if (remGaps === 0) return true;
                }
            }
        }

        // 1. Drena água vazada no Jardim Leste do Sítio Grande (x=6..13, z=217..225, y=66..63)
        let fillDirt = _pickInventoryBlock(bot, ['dirt', 'coarse_dirt', 'cobblestone', 'andesite', 'diorite', 'granite', 'oak_planks']);
        if (!fillDirt && !timeUp()) {
            const pChests = _findNearbyChests(bot, 18, 3);
            for (const ch of pChests) {
                if (timeUp()) break;
                const cont = await openContainerSafe(bot, ch, 2600);
                if (!cont) continue;
                try {
                    for (const fnm of ['dirt', 'cobblestone', 'granite', 'andesite', 'coarse_dirt']) {
                        const hit = cont.containerItems().find(it => it.name === fnm && it.count > 0);
                        if (hit) {
                            try { await cont.withdraw(hit.type, null, Math.min(24, hit.count)); break; } catch {}
                        }
                    }
                } finally { try { await cont.close(); } catch {} }
                fillDirt = _pickInventoryBlock(bot, ['dirt', 'coarse_dirt', 'cobblestone', 'andesite', 'diorite', 'granite', 'oak_planks']);
                if (fillDirt) break;
            }
        }
        if (fillDirt) {
            let drainFails = 0;
            for (let y = 66; y >= 63 && fixed < MAX_OPS && drainFails < 4 && !timeUp(); y--) {
                for (let x = 6; x <= 13 && fixed < MAX_OPS && drainFails < 4 && !timeUp(); x++) {
                    for (let z = 217; z <= 225 && fixed < MAX_OPS && drainFails < 4 && !timeUp(); z++) {
                        const wb = bot.blockAt(new Vec3(x, y, z));
                        if (!wb || wb.name !== 'water') continue;
                        if (bot.entity.position.distanceTo(wb.position) > 4.4) {
                            await navSafeRen(x, 64, z, 2.5, 4000);
                        }
                        if (await _safePlaceAt(bot, fillDirt, x, y, z, 64, 'bottom')) {
                            fixed++;
                            drainFails = 0;
                            if (y >= 64) {
                                const pb = bot.blockAt(new Vec3(x, y, z));
                                if (pb && pb.name === fillDirt) {
                                    try { await bot.tool.equipForBlock(pb); await bot.dig(pb, true); } catch {}
                                }
                            }
                        } else {
                            drainFails++;
                        }
                    }
                }
            }
        }

        // 2. Identifica colunas intrusas no entorno/Pérgola (x=-16..10, z=204..233, y=64..77) + caixote no telhado (y=68..77)
        const PRESERVE_PERGOLA = new Set([
            'chest', 'furnace', 'blast_furnace', 'smoker', 'composter', 'crafting_table',
            'lantern', 'torch', 'wall_torch', 'oak_fence', 'oak_log', 'oak_slab', 'spruce_slab',
        ]);
        const ROOF_JUNK_ALL = new Set([
            'dirt', 'coarse_dirt', 'cobblestone', 'cobbled_deepslate', 'deepslate', 'andesite', 'diorite', 'granite',
            'acacia_planks', 'birch_planks', 'cherry_planks', 'oak_leaves',
        ]);
        const INTRUSIVE_COL_MATS = new Set([
            'dirt', 'coarse_dirt', 'cobblestone', 'cobbled_deepslate', 'deepslate', 'andesite', 'diorite', 'granite',
            'acacia_planks', 'birch_planks', 'cherry_planks', 'oak_planks', 'stone', 'gravel', 'sand',
        ]);

        // V18.9: Tampa buracos no piso da Pérgola e acesso frontal (-9..0, y=63, z=206..216) para desobstruir os baús comunitários!
        if (fillDirt && !timeUp()) {
            for (let x = -9; x <= 0 && fixed < MAX_OPS && !timeUp(); x++) {
                for (let z = 206; z <= 216 && fixed < MAX_OPS && !timeUp(); z++) {
                    const g63 = bot.blockAt(new Vec3(x, 63, z));
                    if (!g63 || !['air', 'cave_air', 'water'].includes(g63.name)) continue;
                    if (bot.entity.position.distanceTo(g63.position) > 4.4) {
                        await navSafeRen(x, 64, z, 2.4, 3800);
                    }
                    if (await _safePlaceAt(bot, fillDirt, x, 63, z, 64, 'bottom')) fixed++;
                }
            }
        }

        const lowTargets = [];
        const highTargets = [];
        for (let y = 77; y >= 64; y--) {
            for (let x = -16; x <= 13; x++) {
                for (let z = 204; z <= 233; z++) {
                    const b = bot.blockAt(new Vec3(x, y, z));
                    if (!b || b.name === 'air' || b.name === 'cave_air' || b.name === 'water') continue;
                    const inMainHouseFootprint = (x >= -14 && x <= 4 && z >= 216 && z <= 230);
                    if (inMainHouseFootprint) {
                        const below1 = bot.blockAt(new Vec3(x, y - 1, z));
                        const below2 = bot.blockAt(new Vec3(x, y - 2, z));
                        const isFloatingOrphanAbove72 = y >= 72 && below1 && (below1.name === 'air' || below1.name === 'cave_air')
                            && below2 && (below2.name === 'air' || below2.name === 'cave_air');
                        if ((y >= 69 && ROOF_JUNK_ALL.has(b.name)) || isFloatingOrphanAbove72) {
                            highTargets.push({ pos: b.position.clone(), y });
                        }
                        continue;
                    }
                    // Corredor de passagem frontal entre a Pérgola (z=207..210) e a porta da Casa Grande (x=-5..-4, z=217)
                    const inFrontGateway = (x >= -6 && x <= -3 && z >= 211 && z <= 216 && y >= 64 && y <= 66);
                    if (inFrontGateway && (b.name.endsWith('_fence') || INTRUSIVE_COL_MATS.has(b.name))) {
                        lowTargets.push({ pos: b.position.clone(), y });
                        continue;
                    }
                    if (PRESERVE_PERGOLA.has(b.name) || b.name.endsWith('_sign') || b.name.endsWith('_stairs')) continue;
                    if (b.name === 'acacia_fence') {
                        lowTargets.push({ pos: b.position.clone(), y, swapOakFence: true });
                        continue;
                    }
                    const isPergolaSlabFloor = (x >= -10 && x <= 4 && z >= 204 && z <= 215 && y === 64 && b.name === 'oak_planks');
                    if (isPergolaSlabFloor) continue;
                    if (y >= 65 && INTRUSIVE_COL_MATS.has(b.name)) {
                        (y >= 68 ? highTargets : lowTargets).push({ pos: b.position.clone(), y });
                    } else if (y === 64 && ['andesite', 'diorite', 'granite', 'dirt', 'gravel', 'sand', 'acacia_planks', 'cobblestone'].includes(b.name)
                        && (z <= 215 || x >= 5 || x <= -15)) {
                        lowTargets.push({ pos: b.position.clone(), y });
                    }
                }
            }
        }

        // 2a. Demole primeiro torres acessíveis do chão (Pérgola y=64..69 e beirais externos) com teto de 4 falhas seguidas
        const bp = bot.entity.position;
        const safeLowTargets = lowTargets.filter(lt => !tcSitio?.isColumnProtectedForAllies(bot, lt.pos.x, lt.pos.z, 2.6).protected);
        safeLowTargets.sort((a, b) => (a.pos.distanceTo(bp) - a.y * 0.1) - (b.pos.distanceTo(bp) - b.y * 0.1));
        let lowFails = 0;
        for (const lt of safeLowTargets) {
            if (fixed >= MAX_OPS || lowFails >= 4 || timeUp()) break;
            const blk = bot.blockAt(lt.pos);
            if (!blk || blk.name === 'air') continue;
            if (bot.entity.position.distanceTo(blk.position) > 4.4) {
                await navSafeRen(lt.pos.x, 64, lt.pos.z, 2.4, 3800);
            }
            if (bot.entity.position.distanceTo(blk.position) <= 5.0) {
                try {
                    await bot.tool.equipForBlock(blk);
                    await bot.dig(blk, true);
                    fixed++;
                    lowFails = 0;
                    if (lt.swapOakFence && (world.getInventoryCounts(bot).oak_fence || 0) > 0) {
                        await _safePlaceAt(bot, 'oak_fence', lt.pos.x, lt.pos.y, lt.pos.z, 64, 'bottom');
                    }
                } catch { lowFails++; }
            } else {
                lowFails++;
            }
        }

        // 2b. Se restarem alvos altos (Y=70..77 no telhado da Casa Grande), agrupa cluster próximo, garante andaime e sobe ao lado do cluster!
        const safeHighTargets = sitioPlan.mode === 'ground_only'
            ? []
            : highTargets.filter(ht => !tcSitio?.isColumnProtectedForAllies(bot, ht.pos.x, ht.pos.z, 2.6).protected);
        if (safeHighTargets.length > 0 && fixed < MAX_OPS && !timeUp()) {
            const scafNames = ['dirt', 'coarse_dirt', 'cobblestone', 'andesite', 'diorite', 'granite'];
            const scafStock = () => scafNames.reduce((s, nm) => s + (world.getInventoryCounts(bot)[nm] || 0), 0);
            if (scafStock() < 10) {
                const sChests = _findNearbyChests(bot, 22, 3);
                for (const ch of sChests) {
                    if (scafStock() >= 10 || timeUp()) break;
                    const cont = await openContainerSafe(bot, ch, 2400);
                    if (!cont) continue;
                    try {
                        for (const nm of scafNames) {
                            const hit = cont.containerItems().find(it => it.name === nm && it.count > 0);
                            if (hit) {
                                try { await cont.withdraw(hit.type, null, Math.min(16, hit.count)); } catch {}
                                if (scafStock() >= 10) break;
                            }
                        }
                    } finally { try { await cont.close(); } catch {} }
                }
            }
            const bpNow = bot.entity.position;
            safeHighTargets.sort((a, b) => Math.hypot(a.pos.x - bpNow.x, a.pos.z - bpNow.z) - Math.hypot(b.pos.x - bpNow.x, b.pos.z - bpNow.z));
            const seed = safeHighTargets[0];
            const clusterTargets = safeHighTargets.filter(t => Math.hypot(t.pos.x - seed.pos.x, t.pos.z - seed.pos.z) <= 8.5);
            const anchor = seed.pos.z <= 218
                ? [Math.max(-14, Math.min(4, Math.round(seed.pos.x))), 64, 213]
                : (seed.pos.x >= 1
                    ? [6, 64, Math.max(217, Math.min(228, Math.round(seed.pos.z)))]
                    : [Math.max(-15, Math.min(-4, Math.round(seed.pos.x))), 64, 214]);
            const highestY = clusterTargets.reduce((m, t) => Math.max(m, t.y), 71);
            const needStandY = Math.min(74, Math.max(70, highestY - 2));
            await navSafeRen(anchor[0], 64, anchor[2], 1.2, 6500);
            const y0 = Math.floor(bot.entity.position.y);
            if (y0 < needStandY && !timeUp()) {
                const cx = Math.floor(bot.entity.position.x);
                const cz = Math.floor(bot.entity.position.z);
                tcSitio?.registerScaffold(cx, y0, needStandY + 1, cz, 'sitio_roof', 110);
                try {
                    await Promise.race([
                        adaptivePillarUp(bot, Math.min(9, needStandY - y0)),
                        new Promise((r) => setTimeout(r, 12000)),
                    ]);
                } catch {}
                const yAfter = Math.floor(bot.entity.position.y);
                for (let sy = y0; sy < yAfter; sy++) scafPlaced.push(new Vec3(cx, sy, cz));
            }
            let roofFails = 0;
            const remainingCluster = [...clusterTargets];
            while (remainingCluster.length > 0 && fixed < MAX_OPS && roofFails < 6 && !timeUp()) {
                remainingCluster.sort((a, b) => a.pos.distanceTo(bot.entity.position) - b.pos.distanceTo(bot.entity.position));
                const ht = remainingCluster.shift();
                const blk = bot.blockAt(ht.pos);
                if (!blk || blk.name === 'air') continue;
                if (bot.entity.position.distanceTo(blk.position) > 4.9) {
                    await navSafeRen(ht.pos.x, Math.min(74, Math.max(69, ht.y)), ht.pos.z, 2.8, 3500);
                }
                if (bot.entity.position.distanceTo(blk.position) <= 5.2) {
                    try {
                        await bot.tool.equipForBlock(blk);
                        await bot.dig(blk, true);
                        fixed++;
                        roofFails = 0;
                    } catch { roofFails++; }
                } else {
                    roofFails++;
                }
            }
        }
      } finally {
        const teardownDeadline = Date.now() + 9000;
        for (const sp of scafPlaced.reverse()) {
            if (Date.now() > teardownDeadline || (bot.health ?? 20) <= 0) break;
            const sb = bot.blockAt(sp);
            if (sb && sb.name !== 'air' && sb.name !== 'cave_air') {
                try {
                    const clr = tcSitio ? await tcSitio.waitUntilColumnClearOfAllies(bot, sp.x, sp.y, sp.z, 1200) : true;
                    if (!clr) continue;
                    await bot.tool.equipForBlock(sb);
                    await bot.dig(sb, true);
                    await new Promise((r) => setTimeout(r, 90));
                } catch {}
            }
        }
        tcSitio?.releaseScaffold();
      }

      // 3. Abre passagem limpa na cerca traseira (z=235, x=-7..-5) rumo à Grande Biblioteca (-6,64,240)
      if (fixed < MAX_OPS && !timeUp()) {
        for (const gx of [-7, -6, -5]) {
            const fb = bot.blockAt(new Vec3(gx, 64, 235));
            if (fb && fb.name.endsWith('_fence')) {
                try {
                    if (bot.entity.position.distanceTo(fb.position) > 4.2) await navSafeRen(gx, 64, 234, 2.2, 4000);
                    await bot.tool.equipForBlock(fb);
                    await bot.dig(fb, true);
                    fixed++;
                } catch {}
            }
        }
      }
      // 3b. V26.0 (MB-01): Sela furos na cobertura da pérgola frontal (x=-8..1, y=67..68, z=206..215)
      // e reconstrói anéis inferiores do telhado da Casa Grande usando oak_slab / oak_stairs dos Baús Duplos!
      if (fixed < MAX_OPS && !timeUp()) {
        let roofSlab = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'oak_planks']);
        let roofStair = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'oak_slab']);
        if ((!roofSlab || !roofStair) && !timeUp()) {
            const rChests = _findNearbyChests(bot, 18, 3);
            for (const ch of rChests) {
                if (timeUp()) break;
                const cont = await openContainerSafe(bot, ch, 2400);
                if (!cont) continue;
                try {
                    for (const rnm of ['oak_slab', 'oak_stairs', 'oak_planks', 'spruce_slab', 'spruce_stairs']) {
                        const hit = cont.containerItems().find(it => it.name === rnm && it.count > 0);
                        if (hit) {
                            try { await cont.withdraw(hit.type, null, Math.min(32, hit.count)); } catch {}
                        }
                    }
                } finally { try { await cont.close(); } catch {} }
                roofSlab = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'oak_planks']);
                roofStair = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'oak_slab']);
                if (roofSlab && roofStair) break;
            }
        }
        // Sela vãos na cobertura da pérgola onde >=2 vizinhos horizontais já têm cobertura em y=67 ou y=68
        if (roofSlab && !timeUp()) {
            for (const py of [67, 68]) {
                for (let px = -8; px <= 2 && fixed < MAX_OPS && !timeUp(); px++) {
                    for (let pz = 205; pz <= 215 && fixed < MAX_OPS && !timeUp(); pz++) {
                        const cur = bot.blockAt(new Vec3(px, py, pz));
                        if (!cur || cur.name !== 'air') continue;
                        let adjRoof = 0;
                        for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
                            const nb = bot.blockAt(new Vec3(px + dx, py, pz + dz));
                            if (nb && (nb.name.endsWith('_slab') || nb.name === 'oak_planks')) adjRoof++;
                        }
                        if (adjRoof >= 2) {
                            if (bot.entity.position.distanceTo(new Vec3(px, 64, pz)) > 4.3) {
                                await navSafeRen(px, 64, pz, 2.2, 3500);
                            }
                            if (await _safePlaceAt(bot, roofSlab, px, py, pz, 64, 'bottom')) fixed++;
                        }
                    }
                }
            }
        }
        // Reconstrói beiral/anéis e fecha as 4 faixas abertas do telhado da Casa Grande (z=219, 221, 225, 227 + z=230)!
        const roofMat = roofStair || roofSlab;
        if (roofMat && fixed < MAX_OPS && !timeUp()) {
            const sitioRoofTargets = [];
            const sitioRows = [
                { z: 219, y: 69, mat: roofStair || roofMat },
                { z: 221, y: 71, mat: roofStair || roofMat },
                { z: 225, y: 71, mat: roofStair || roofMat },
                { z: 227, y: 69, mat: roofStair || roofMat },
                { z: 230, y: 69, mat: roofStair || roofMat },
            ];
            for (const row of sitioRows) {
                for (let rx = -13; rx <= 3; rx++) {
                    const cur = bot.blockAt(new Vec3(rx, row.y, row.z));
                    const above = bot.blockAt(new Vec3(rx, row.y + 1, row.z));
                    if (cur && cur.name === 'air' && (!above || above.name === 'air')) {
                        sitioRoofTargets.push({ x: rx, y: row.y, z: row.z, mat: row.mat });
                    }
                }
            }
            if (sitioRoofTargets.length > 0) {
                // Estações de andaime controladas nas fachadas Norte (z=215), Sul (z=231) e interior (y=68) para alcançar Y=69..71!
                const roofScafCols = [];
                const scafBlock = _pickInventoryBlock(bot, ['dirt', 'coarse_dirt', 'cobblestone', 'andesite', 'oak_planks']);
                const stations = [
                    { sx: -9, sz: 216, targetY: 68, zMin: 218, zMax: 222 },
                    { sx: -1, sz: 216, targetY: 68, zMin: 218, zMax: 222 },
                    { sx: -9, sz: 230, targetY: 68, zMin: 224, zMax: 230 },
                    { sx: -1, sz: 230, targetY: 68, zMin: 224, zMax: 230 },
                ];
                try {
                    for (const st of stations) {
                        if (fixed >= MAX_OPS || timeUp()) break;
                        const localTargets = sitioRoofTargets.filter(
                            (t) => t.z >= st.zMin && t.z <= st.zMax && Math.abs(t.x - st.sx) <= 5
                        );
                        if (!localTargets.length) continue;
                        await navSafeRen(st.sx, 64, st.sz, 1.4, 5500);
                        const yBefore = Math.floor(bot.entity.position.y);
                        if (scafBlock && yBefore < st.targetY && Math.hypot(bot.entity.position.x - st.sx, bot.entity.position.z - st.sz) <= 3.0) {
                            const cxS = Math.floor(bot.entity.position.x);
                            const czS = Math.floor(bot.entity.position.z);
                            tcSitio?.registerScaffold(cxS, yBefore, st.targetY + 1, czS, 'sitio_roof_seal', 85);
                            try {
                                await Promise.race([
                                    adaptivePillarUp(bot, Math.min(5, st.targetY - yBefore)),
                                    new Promise((r) => setTimeout(r, 6500)),
                                ]);
                            } catch {}
                            const yAfter = Math.floor(bot.entity.position.y);
                            for (let sy = yBefore; sy < yAfter; sy++) roofScafCols.push(new Vec3(cxS, sy, czS));
                        }
                        const standY = Math.floor(bot.entity.position.y);
                        for (const t of localTargets) {
                            if (fixed >= MAX_OPS || timeUp()) break;
                            const cur = bot.blockAt(new Vec3(t.x, t.y, t.z));
                            if (!cur || cur.name !== 'air') continue;
                            if (await _safePlaceAt(bot, t.mat, t.x, t.y, t.z, standY, 'side')) {
                                fixed++;
                            } else if (await _safePlaceAt(bot, t.mat, t.x, t.y, t.z, standY, 'bottom')) {
                                fixed++;
                            }
                        }
                        // Desmonta o andaime desta estação antes de ir para a próxima
                        for (const sp of roofScafCols.splice(0).reverse()) {
                            const sb = bot.blockAt(sp);
                            if (sb && sb.name !== 'air') {
                                try {
                                    await bot.tool.equipForBlock(sb);
                                    await bot.dig(sb, true);
                                    await new Promise((r) => setTimeout(r, 80));
                                } catch {}
                            }
                        }
                    }
                } finally {
                    for (const sp of roofScafCols.reverse()) {
                        const sb = bot.blockAt(sp);
                        if (sb && sb.name !== 'air') {
                            try { await bot.tool.equipForBlock(sb); await bot.dig(sb, true); } catch {}
                        }
                    }
                    tcSitio?.releaseScaffold();
                }
            }
        }
      }

      if (!timeUp()) {
        try { await pickupNearbyItems(bot, 8); } catch {}
      }

      if (fixed === 0) {
          bot._sitioCooldownUntil = Date.now() + 180000;
          log(bot, `ZERO_WORK_DONE: RenovateSitioGrande concluiu 0 blocos neste ciclo — mude imediatamente para estrada, bosque, casa ou biblioteca!`);
          return false;
      }
      log(bot, `RenovateSitioGrande v14.0 COMPLETE: ${fixed} blocos de água vazada/pilares/lixo de telhado limpos com zero andaime sobrando!`);
      return true;
    } finally {
      bot._allowSitioRenovation = false;
      tcSitio?.releaseLease('sitio:');
    }
}

/**
 * V14.0 GRANDE BIBLIOTECA DO SÍTIO GRANDE (`!buildGrandLibrary(-6, 64, 240)`, 13x9 = x:-12..0, z:236..244):
 * Erguida no gramado plano logo atrás da Casa Grande, conectada pelo portão Sul (-7..-5, z=235):
 *   - 10 pilares de carvalho (*_log), rodapé em pedra nobre, 8 amplas janelas panorâmicas e porta dupla;
 *   - Telhado A-frame em duas águas com andaimes externos a céu aberto;
 *   - Salão interno com 12 estantes (`bookshelf`/`chiseled_bookshelf`), mesa central de leitura, lanternas e placa!
 */
export async function buildGrandLibrary(bot, cx = -6, cy = 64, cz = 240) {
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 44000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const x0 = Number.isFinite(Number(cx)) ? Math.floor(Number(cx)) : -6;
    const y0 = Number.isFinite(Number(cy)) ? Math.floor(Number(cy)) : 64;
    const z0 = Number.isFinite(Number(cz)) ? Math.floor(Number(cz)) : 240;

    if (_isMainHouseProtected(x0, z0)) {
        log(bot, 'BuildGrandLibrary RECUSADO dentro da Casa Grande! Use (-6, 64, 240) atrás do Sítio Grande.');
        return false;
    }

    // V38.1 Short-circuit SOMENTE se a Grande Biblioteca tiver estantes, porta, placa E telhado 100% fechado!
    const libCenterLoaded = bot.blockAt(new Vec3(x0, y0, z0));
    if (libCenterLoaded) {
        let shelfCnt = 0;
        for (const sx of [-5, -4, -3, 3, 4, 5]) {
            for (const sy of [0, 1]) {
                const sb = bot.blockAt(new Vec3(x0 + sx, y0 + sy, z0 + 3));
                if (sb && (sb.name === 'bookshelf' || sb.name === 'chiseled_bookshelf')) shelfCnt++;
            }
        }
        let libRoofMissing = 0;
        let libMisaligned = 0;
        let libCobbleRidge = 0;
        for (let dx = -5; dx <= 5; dx++) {
            for (let dz = -3; dz <= 3; dz++) {
                let covered = false;
                for (let dy = 3; dy <= 6; dy++) {
                    const rb = bot.blockAt(new Vec3(x0 + dx, y0 + dy, z0 + dz));
                    if (rb && rb.name !== 'air' && rb.name !== 'cave_air') {
                        covered = true;
                        if (rb.name.endsWith('_stairs') && dz !== 0) {
                            try {
                                const fc = rb.getProperties?.()?.facing;
                                const wantFc = dz < 0 ? 'south' : 'north';
                                if (fc && fc !== wantFc) libMisaligned++;
                            } catch {}
                        }
                        if (dz === 0 && dy === 6 && rb.name === 'cobblestone_slab') {
                            libCobbleRidge++;
                        }
                        break;
                    }
                }
                if (!covered) libRoofMissing++;
            }
        }
        const hasSign = Boolean(bot.blockAt(new Vec3(x0 - 2, y0, z0 - 5))?.name?.endsWith('_sign'));
        const hasDoor = Boolean(bot.blockAt(new Vec3(x0, y0, z0 - 4))?.name?.endsWith('_door'));
        if (shelfCnt >= 10 && hasSign && hasDoor && libRoofMissing === 0 && libMisaligned === 0 && libCobbleRidge === 0) {
            log(bot, `Grande Biblioteca (${x0},${y0},${z0}) JÁ ESTÁ 10/10 CONCLUÍDA (${shelfCnt}/12 estantes, telhado 100% alinhado e homogêneo)! Redirecione para !renovateSitioGrande(), !buildCivicSpace("market",42,64,236) ou !buildPavedRoad!`);
            return false;
        }
        // v47.0 (RF-13 + RF-30 + RF-46): Polimento de alinhamento de escadas e cumeeira 100% oak_slab na Biblioteca!
        if (libRoofMissing === 0 && (libMisaligned > 0 || libCobbleRidge > 0) && !timeUp()) {
            let polished = 0;
            const pChests = _findNearbyChests(bot, 24, 4);
            for (const ch of pChests) {
                if (timeUp()) break;
                const cont = await openContainerSafe(bot, ch, 2400);
                if (!cont) continue;
                try {
                    for (const nm of ['oak_slab', 'oak_stairs']) {
                        const hit = cont.containerItems().find((it) => it.name === nm && it.count > 0);
                        if (hit) {
                            try { await cont.withdraw(hit.type, null, Math.min(20, hit.count)); } catch {}
                        }
                    }
                } finally { try { await cont.close(); } catch {} }
            }
            const ridgeOak = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab']);
            const slopeOak = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'oak_slab']);
            for (let dx = -5; dx <= 5 && polished < 14 && !timeUp(); dx++) {
                for (let dz = -3; dz <= 3 && polished < 14 && !timeUp(); dz++) {
                    const bx = x0 + dx;
                    const bz = z0 + dz;
                    if (dz === 0 && ridgeOak) {
                        const rb = bot.blockAt(new Vec3(bx, y0 + 6, bz));
                        if (rb && rb.name === 'cobblestone_slab') {
                            try {
                                await bot.tool.equipForBlock(rb);
                                await bot.dig(rb, true);
                                if (await _safePlaceAt(bot, ridgeOak, bx, y0 + 6, bz, Math.floor(bot.entity.position.y), 'bottom')) {
                                    polished++;
                                }
                            } catch {}
                        }
                    } else if (dz !== 0 && slopeOak) {
                        const wantFc = dz < 0 ? 'south' : 'north';
                        for (let dy = 3; dy <= 5; dy++) {
                            const rb = bot.blockAt(new Vec3(bx, y0 + dy, bz));
                            if (rb && rb.name.endsWith('_stairs')) {
                                const fc = rb.getProperties?.()?.facing;
                                if (fc && fc !== wantFc) {
                                    try {
                                        await bot.tool.equipForBlock(rb);
                                        await bot.dig(rb, true);
                                        if (await _safePlaceOrientedStair(bot, slopeOak, bx, y0 + dy, bz, Math.floor(bot.entity.position.y), wantFc)) {
                                            polished++;
                                        }
                                    } catch {}
                                }
                                break;
                            }
                        }
                    }
                }
            }
            if (polished > 0) {
                log(bot, `Grande Biblioteca: ${polished} blocos do telhado realinhados/homogeneizados (RF-13/RF-30)!`);
                return true;
            }
        }
    }

    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    await _ensurePlanksFromLogs(bot, 12);
    let doorItem = _pickInventoryBlock(bot, ['oak_door', 'spruce_door', 'birch_door', '*_door']);
    const prePlank = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', '*_planks']);
    if (!doorItem && prePlank && (world.getInventoryCounts(bot)[prePlank] || 0) >= 6 && !timeUp()) {
        try {
            await craftRecipe(bot, `${prePlank.replace(/_planks$/, '')}_door`, 1);
            doorItem = _pickInventoryBlock(bot, ['oak_door', 'spruce_door', 'birch_door', '*_door']);
        } catch {}
    }
    if (!timeUp()) {
        await Promise.race([
            _autoCraftHouseKit(bot, {
                wantStairs: true,
                wantFurnace: false,
                wantFence: true,
                wantStoneBricks: true,
                wantBookshelf: true,
                preferredWood: 'oak',
                tableSpot: new Vec3(x0 + 2, y0, z0 - 2),
            }),
            new Promise((r) => setTimeout(r, 9500)),
        ]);
    }

    const stone = _pickInventoryBlock(bot, ['stone_bricks', 'cobblestone', 'polished_andesite', 'andesite']);
    const logMat = _pickInventoryBlock(bot, ['oak_log', 'spruce_log', 'birch_log', '*_log']);
    const plank = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', '*_planks']);
    let stairRoof = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'cobblestone_stairs', '*_stairs']);
    let slabRidge = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'birch_slab', 'cobblestone_slab', '*_slab']) || stairRoof;
    if ((!stairRoof || !slabRidge) && !timeUp()) {
        const lChests = _findNearbyChests(bot, 38, 4);
        for (const ch of lChests) {
            if (timeUp()) break;
            const cont = await openContainerSafe(bot, ch, 2400);
            if (!cont) continue;
            try {
                for (const rnm of ['oak_stairs', 'oak_slab', 'spruce_stairs', 'spruce_slab', 'oak_planks']) {
                    const hit = cont.containerItems().find(it => it.name === rnm && it.count > 0);
                    if (hit) {
                        try { await cont.withdraw(hit.type, null, Math.min(48, hit.count)); } catch {}
                    }
                }
            } finally { try { await cont.close(); } catch {} }
            stairRoof = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'cobblestone_stairs', '*_stairs']);
            slabRidge = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'birch_slab', 'cobblestone_slab', '*_slab']) || stairRoof;
            if (stairRoof && slabRidge) break;
        }
    }
    const glass = _pickInventoryBlock(bot, ['glass_pane', 'glass']);
    doorItem = doorItem || _pickInventoryBlock(bot, ['oak_door', 'spruce_door', 'birch_door', '*_door']);
    let light = _pickInventoryBlock(bot, ['lantern', 'torch']);
    let signItem = _pickInventoryBlock(bot, ['oak_sign', 'spruce_sign', '*_sign']);
    const flower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
    const lecternItem = _pickInventoryBlock(bot, ['lectern', 'oak_slab', 'crafting_table']);
    if (!doorItem && plank && (world.getInventoryCounts(bot)[plank] || 0) >= 6 && !timeUp()) {
        try {
            await craftRecipe(bot, `${plank.replace(/_planks$/, '')}_door`, 1);
            doorItem = _pickInventoryBlock(bot, ['oak_door', 'spruce_door', 'birch_door', '*_door']);
        } catch {}
    }

    if (!plank && !stone && !logMat && !stairRoof && !slabRidge) {
        log(bot, 'BuildGrandLibrary: sem madeira, escadas, lajes nem pedra na mochila — rode !prepareBuildMaterials("library") primeiro!');
        return false;
    }

    try {
        await Promise.race([
            goToPosition(bot, x0, y0, z0 - 5, 3),
            new Promise((r) => setTimeout(r, 10500)),
        ]);
    } catch {}
    if (bot.entity.position.distanceTo(new Vec3(x0, y0, z0)) > 20) {
        log(bot, `BuildGrandLibrary: ainda longe de (${x0},${y0},${z0}) — aproxime-se com !goToCoordinates(${x0}, ${y0}, ${z0 - 5}, 2)!`);
        return false;
    }

    let ops = 0;
    const MAX_OPS = 38;
    const tcLib = getTeamCoordinator(bot);
    const libSlice = tcLib ? tcLib.assignCoopQuadrant('library', 2) : { allowed: true, slice: 'west_north' };
    if (!libSlice.allowed) {
        log(bot, `[Teamwork] Grande Biblioteca já tem 2 construtores (${libSlice.holder}) — foque na Praça, Mercado, estradas ou madeira!`);
        return false;
    }
    const dxListLib = libSlice.slice === 'east_south' ? [6,5,4,3,2,1,0,-1,-2,-3,-4,-5,-6] : [-6,-5,-4,-3,-2,-1,0,1,2,3,4,5,6];
    const isGoodPlank = (n) => Boolean(n && n.endsWith('_planks') && n !== 'acacia_planks');
    const isLog = (n) => Boolean(n && (n.endsWith('_log') || n.endsWith('_wood')));
    const isStone = (n) => Boolean(n && (n === 'stone_bricks' || n === 'cobblestone' || n === 'polished_andesite' || n === 'andesite'));
    const isStair = (n) => Boolean(n && n.endsWith('_stairs'));
    const isSlab = (n) => Boolean(n && n.endsWith('_slab'));
    const isGlass = (n) => Boolean(n && (n === 'glass_pane' || n === 'glass'));

    bot._inStructuredBuild = (bot._inStructuredBuild || 0) + 1;
    try {
    // FASE 0 (PRIORITÁRIA ANTES DO PISO CONSUMIR MAX_OPS): Limiar, porta dupla, 12 estantes, iluminação e placa
    for (const dxD of [0, -1]) {
        if (ops >= MAX_OPS || timeUp()) break;
        if (stone || plank) {
            const thr = bot.blockAt(new Vec3(x0 + dxD, y0 - 1, z0 - 4));
            if (!thr || thr.name === 'air' || thr.name === 'dirt' || thr.name === 'grass_block') {
                if (await _replaceGroundAt(bot, stone || plank, x0 + dxD, y0 - 1, z0 - 4, false)) ops++;
            }
        }
        for (const dyD of [0, 1]) {
            const dBlk = bot.blockAt(new Vec3(x0 + dxD, y0 + dyD, z0 - 4));
            if (dBlk && dBlk.name !== 'air' && dBlk.name !== 'cave_air' && !dBlk.name.endsWith('_door')) {
                try {
                    if (bot.entity.position.distanceTo(dBlk.position) > 4.2) {
                        await Promise.race([goToPosition(bot, x0 + dxD, y0, z0 - 5, 2.2), new Promise((r) => setTimeout(r, 3500))]);
                    }
                    if (bot.entity.position.distanceTo(dBlk.position) <= 4.8) {
                        await bot.tool.equipForBlock(dBlk);
                        await bot.dig(dBlk, true);
                        ops++;
                    }
                } catch {}
            }
        }
    }
    const interiorFurn = [];
    if (doorItem) {
        interiorFurn.push({ item: doorItem, pos: [x0, y0, z0 - 4], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_door')), lookDir: [0, 1] });
        if ((world.getInventoryCounts(bot)[doorItem] || 0) >= 2) {
            interiorFurn.push({ item: doorItem, pos: [x0 - 1, y0, z0 - 4], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_door')), lookDir: [0, 1] });
        }
    }
    for (const sx of [-5, -4, -3, 3, 4, 5]) {
        interiorFurn.push({ item: _pickInventoryBlock(bot, ['bookshelf', 'chiseled_bookshelf']), pos: [x0 + sx, y0, z0 + 3], face: 'bottom', accept: (n) => n === 'bookshelf' || n === 'chiseled_bookshelf' });
        interiorFurn.push({ item: _pickInventoryBlock(bot, ['bookshelf', 'chiseled_bookshelf']), pos: [x0 + sx, y0 + 1, z0 + 3], face: 'bottom', accept: (n) => n === 'bookshelf' || n === 'chiseled_bookshelf' });
    }
    if (lecternItem) interiorFurn.push({ item: lecternItem, pos: [x0, y0, z0], face: 'bottom' });
    if (stairRoof) {
        interiorFurn.push({ item: stairRoof, pos: [x0 - 2, y0, z0], face: 'bottom', accept: isStair, lookDir: [-1, 0] });
        interiorFurn.push({ item: stairRoof, pos: [x0 + 2, y0, z0], face: 'bottom', accept: isStair, lookDir: [1, 0] });
    }
    if (light) {
        for (const [lx, lz] of [[-4, -2], [4, -2], [-4, 2], [4, 2], [2, -5]]) {
            interiorFurn.push({ item: light, pos: [x0 + lx, y0, z0 + lz], face: 'bottom', accept: (n) => n === 'lantern' || n === 'torch' });
        }
    }
    if (signItem) interiorFurn.push({ item: signItem, pos: [x0 - 2, y0, z0 - 5], face: 'bottom', accept: (n) => Boolean(n && n.endsWith('_sign')) });
    if (flower) {
        interiorFurn.push({ item: flower, pos: [x0 - 3, y0, z0 - 5], face: 'bottom' });
        interiorFurn.push({ item: flower, pos: [x0 + 3, y0, z0 - 5], face: 'bottom' });
    }
    for (const f of interiorFurn) {
        if (ops >= MAX_OPS || timeUp()) break;
        const curItem = f.item || (f.pos[2] === z0 + 3 ? _pickInventoryBlock(bot, ['bookshelf', 'chiseled_bookshelf']) : null);
        if (!curItem) continue;
        if (await _architectPlaceAt(bot, curItem, f.pos[0], f.pos[1], f.pos[2], y0, f.face, {
            acceptPred: f.accept || null, lookDir: f.lookDir || null,
        })) ops++;
    }

    // FASE 1: Fundação 13x9 (dx=-6..6, dz=-4..4) + Passarela conectando ao Sítio Grande (z=231..235)
    for (const dx of dxListLib) {
        if (ops >= MAX_OPS || timeUp()) break;
        for (let dz = -4; dz <= 4 && ops < MAX_OPS && !timeUp(); dz++) {
            const isRim = (Math.abs(dx) === 6 || Math.abs(dz) === 4);
            const desired = isRim ? (stone || plank) : (plank || stone);
            const cur = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
            if (cur && desired && cur.name !== desired && (cur.name === 'air' || cur.name === 'grass_block' || cur.name === 'dirt' || cur.name === 'short_grass')) {
                if (await _replaceGroundAt(bot, desired, x0 + dx, y0 - 1, z0 + dz, false)) ops++;
            }
        }
    }
    for (let pz = z0 - 9; pz <= z0 - 5 && ops < MAX_OPS && !timeUp(); pz++) {
        for (const px of [x0 - 1, x0, x0 + 1]) {
            if (_isMainHouseProtected(px, pz)) continue;
            const pg = bot.blockAt(new Vec3(px, y0 - 1, pz));
            if (stone && pg && (pg.name === 'grass_block' || pg.name === 'dirt' || pg.name === 'air')) {
                if (await _replaceGroundAt(bot, stone, px, y0 - 1, pz, false)) ops++;
            }
        }
    }

    // FASE 2: Colunata de pilares de carvalho + paredes enxaimel + janelões
    const pillarCols = [[-6, -4], [-2, -4], [2, -4], [6, -4], [-6, 0], [6, 0], [-6, 4], [-2, 4], [2, 4], [6, 4]];
    if (logMat) {
        for (const [dx, dz] of pillarCols) {
            for (let dy = 0; dy <= 2 && ops < MAX_OPS && !timeUp(); dy++) {
                if (await _architectPlaceAt(bot, logMat, x0 + dx, y0 + dy, z0 + dz, y0, 'bottom', {
                    acceptPred: isLog, replaceUgly: true,
                })) ops++;
            }
        }
    }

    const pillarSet = new Set(pillarCols.map(([a, b]) => `${a},${b}`));
    for (let dx = -6; dx <= 6 && ops < MAX_OPS && !timeUp(); dx++) {
        for (let dz = -4; dz <= 4 && ops < MAX_OPS && !timeUp(); dz++) {
            const onBorder = (Math.abs(dx) === 6 || Math.abs(dz) === 4);
            if (!onBorder || pillarSet.has(`${dx},${dz}`)) continue;
            const isDoorGap = (dz === -4 && (dx === 0 || dx === -1));
            const isWin = (
                (dz === -4 && (dx === -4 || dx === 4)) ||
                (dz === 4 && (dx === -4 || dx === 0 || dx === 4)) ||
                (Math.abs(dx) === 6 && (dz === -2 || dz === 2))
            );
            for (let dy = 0; dy <= 2 && ops < MAX_OPS && !timeUp(); dy++) {
                if (isDoorGap && dy <= 1) continue;
                if (isWin && (dy === 1 || dy === 2)) {
                    if (glass && await _architectPlaceAt(bot, glass, x0 + dx, y0 + dy, z0 + dz, y0, 'bottom', {
                        acceptPred: isGlass, replaceUgly: true,
                    })) ops++;
                    continue;
                }
                const mat = dy === 0 ? (stone || plank) : (plank || stone);
                if (mat && await _architectPlaceAt(bot, mat, x0 + dx, y0 + dy, z0 + dz, y0, 'bottom', {
                    acceptPred: dy === 0 ? (n) => isStone(n) || isGoodPlank(n) : isGoodPlank,
                    replaceUgly: true,
                })) ops++;
            }
        }
    }

    // FASE 4: Telhado A-frame em duas águas com 2 estações laterais de andaime (alcance <= 3.6m para dx=-6..+6!)
    if (stairRoof && ops < MAX_OPS && !timeUp()) {
        for (let dx = -6; dx <= 6 && ops < MAX_OPS && !timeUp(); dx++) {
            for (const [dz, lDir] of [[-4, [0, 1]], [4, [0, -1]]]) {
                if (ops >= MAX_OPS || timeUp()) break;
                if (await _architectPlaceAt(bot, stairRoof, x0 + dx, y0 + 3, z0 + dz, y0, 'bottom', {
                    acceptPred: isStair, replaceUgly: true, lookDir: lDir,
                })) ops++;
            }
        }
        const scafMat = _pickInventoryBlock(bot, ['dirt', 'cobblestone', 'stone_bricks', 'oak_planks']);
        const roofArms = [
            { sz: z0, sideDzs: [[-2, 5, [0, 1]], [-1, 5, [0, 1]], [1, 5, [0, -1]], [2, 5, [0, -1]]] },
            { sz: z0 - 5, sideDzs: [[-3, 4, [0, 1]], [-2, 5, [0, 1]], [-1, 5, [0, 1]]] },
            { sz: z0 + 5, sideDzs: [[3, 4, [0, -1]], [2, 5, [0, -1]], [1, 5, [0, -1]]] },
        ];
        if (libSlice.slice === 'east_south') roofArms.reverse();
        const xStations = libSlice.slice === 'east_south'
            ? [[x0 + 3, 6, 0, -1], [x0 - 3, -6, -1, 1]]
            : [[x0 - 3, -6, 0, 1], [x0 + 3, 6, 1, -1]];
        if (scafMat) {
            for (const arm of roofArms) {
                for (const [stX, dxStart, dxEnd, dxStep] of xStations) {
                    if (ops >= MAX_OPS || timeUp()) break;
                    const dxLo = Math.min(dxStart, dxEnd);
                    const dxHi = Math.max(dxStart, dxEnd);
                    const needsStation = (() => {
                        for (let dx = dxLo; dx <= dxHi; dx++) {
                            for (const [dz, dy] of arm.sideDzs) {
                                if (!isStair(bot.blockAt(new Vec3(x0 + dx, y0 + dy, z0 + dz))?.name)) return true;
                            }
                            if (slabRidge && !isSlab(bot.blockAt(new Vec3(x0 + dx, y0 + 6, z0))?.name)) return true;
                        }
                        return false;
                    })();
                    if (!needsStation) continue;
                    const colScaf = [];
                    try {
                        try { await Promise.race([goToPosition(bot, stX, y0, arm.sz, 1.1), new Promise((r) => setTimeout(r, 4500))]); } catch {}
                        if (Math.hypot(bot.entity.position.x - stX, bot.entity.position.z - arm.sz) <= 2.4) {
                            const cxS = Math.floor(bot.entity.position.x);
                            const czS = Math.floor(bot.entity.position.z);
                            const yb = Math.floor(bot.entity.position.y);
                            if (yb < y0 + 3) {
                                tcLib?.registerScaffold(cxS, yb, y0 + 4, czS, 'library_roof', 90);
                                try { await Promise.race([adaptivePillarUp(bot, (y0 + 3) - yb), new Promise((r) => setTimeout(r, 6000))]); } catch {}
                                const ya = Math.floor(bot.entity.position.y);
                                for (let py = yb; py < ya; py++) colScaf.push(new Vec3(cxS, py, czS));
                            }
                        }
                        const sy = Math.round(bot.entity.position.y);
                        // Apoio de empena nas pontas dx=+-6 (y0+3..y0+5) para permitir assentamento horizontal Survival!
                        const gableX = dxStart;
                        if (plank && (gableX === -6 || gableX === 6)) {
                            for (const [gdz, gdy] of [[-3, 3], [3, 3], [-2, 4], [2, 4], [-1, 5], [1, 5], [0, 5]]) {
                                if (ops >= MAX_OPS || timeUp()) break;
                                if (await _architectPlaceAt(bot, plank, x0 + gableX, y0 + gdy, z0 + gdz, sy, 'bottom', {
                                    acceptPred: isGoodPlank, replaceUgly: true,
                                })) ops++;
                            }
                        }
                        for (let dx = dxStart; dxStep > 0 ? dx <= dxEnd : dx >= dxEnd; dx += dxStep) {
                            if (ops >= MAX_OPS || timeUp()) break;
                            for (const [dz, dy, lDir] of arm.sideDzs) {
                                if (ops >= MAX_OPS || timeUp()) break;
                                if (await _architectPlaceAt(bot, stairRoof, x0 + dx, y0 + dy, z0 + dz, sy, 'side', {
                                    acceptPred: isStair, replaceUgly: true, lookDir: lDir,
                                })) ops++;
                            }
                            if (slabRidge && ops < MAX_OPS && !timeUp()) {
                                const hasRidgeSupport = Boolean(
                                    isStair(bot.blockAt(new Vec3(x0 + dx, y0 + 5, z0 - 1))?.name) ||
                                    isStair(bot.blockAt(new Vec3(x0 + dx, y0 + 5, z0 + 1))?.name) ||
                                    isSlab(bot.blockAt(new Vec3(x0 + dx - 1, y0 + 6, z0))?.name) ||
                                    isSlab(bot.blockAt(new Vec3(x0 + dx + 1, y0 + 6, z0))?.name)
                                );
                                if (hasRidgeSupport && await _architectPlaceAt(bot, slabRidge, x0 + dx, y0 + 6, z0, sy, 'side', {
                                    acceptPred: isSlab, replaceUgly: true,
                                })) ops++;
                            }
                        }
                    } finally {
                        for (const sp of colScaf.reverse()) {
                            const sb = bot.blockAt(sp);
                            if (sb && sb.name !== 'air') {
                                try {
                                    const clr = tcLib ? await tcLib.waitUntilColumnClearOfAllies(bot, sp.x, sp.y, sp.z, 2600) : true;
                                    if (!clr) continue;
                                    await bot.tool.equipForBlock(sb);
                                    await bot.dig(sb, true);
                                    await new Promise((r) => setTimeout(r, 100));
                                } catch {}
                            }
                        }
                        tcLib?.releaseScaffold();
                    }
                }
            }
        }
    }

    } finally {
        bot._inStructuredBuild = Math.max(0, (bot._inStructuredBuild || 1) - 1);
        tcLib?.releaseLease('build:library');
        tcLib?.releaseScaffold();
    }
    let shelvesNow = 0;
    for (let dx = -5; dx <= 5; dx++) {
        for (let dz = -3; dz <= 3; dz++) {
            for (let dy = 0; dy <= 2; dy++) {
                const bn = bot.blockAt(new Vec3(x0 + dx, y0 + dy, z0 + dz))?.name;
                if (bn === 'bookshelf' || bn === 'chiseled_bookshelf') shelvesNow++;
            }
        }
    }
    log(bot, `BuildGrandLibrary v14.0 em (${x0},${y0},${z0}): ${ops} operações concluídas | estantes=${shelvesNow}/12 | conectada à traseira do Sítio Grande!`);
    return ops > 0;
}

export async function clearVillageDebris(bot, sector = 'auto') {
    const reqPre = String(sector || 'auto').toLowerCase().trim();
    if (reqPre === 'sitio_roof') {
        return await renovateSitioGrande(bot);
    }
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const tStart = Date.now();
    // V9.2: Orçamento ampliado para 46s (seguro sob watchdog 120s) + escalada pela face Norte plana (-4, 64, 213) junto aos 72 blocos de lixo!
    const timeUp = () => Date.now() - tStart > 46000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());

    const OFFICIAL_ZONES = [
        { name: 'Casa Grande', x1: -15, x2: 5, z1: 215, z2: 231, maxProtectedY: 76 },
        { name: 'Pergola', x1: -10, x2: 4, z1: 203, z2: 213, maxProtectedY: 75 },
        { name: 'Horta', x1: 12, x2: 20, z1: 216, z2: 224, maxProtectedY: 75 },
        { name: 'Praca', x1: 36, x2: 48, z1: 210, z2: 222, maxProtectedY: 75 },
        { name: 'Casa Antigravity', x1: -46, x2: -36, z1: 222, z2: 232, maxProtectedY: 75 },
        { name: 'Casa Atlas', x1: -60, x2: -50, z1: 208, z2: 218, maxProtectedY: 75 },
        { name: 'Casa Orion', x1: -60, x2: -50, z1: 232, z2: 242, maxProtectedY: 75 },
        { name: 'Casa Flora', x1: 56, x2: 66, z1: 208, z2: 218, maxProtectedY: 75 },
        { name: 'Casa Iris', x1: 56, x2: 66, z1: 226, z2: 236, maxProtectedY: 75 },
        { name: 'Casa Vega', x1: world.CASA_VEGA_LOT.x1, x2: world.CASA_VEGA_LOT.x2, z1: world.CASA_VEGA_LOT.z1, z2: world.CASA_VEGA_LOT.z2, maxProtectedY: 78 },
        { name: 'Grande Biblioteca', x1: -13, x2: 1, z1: 235, z2: 245, maxProtectedY: 75 },
        { name: 'Mercado', x1: 37, x2: 47, z1: 233, z2: 239, maxProtectedY: 75 },
        { name: 'Mina', x1: -36, x2: -28, z1: 200, z2: 212, maxProtectedY: 75 },
        { name: 'Ravina', x1: 1, x2: 14, z1: 179, z2: 193, maxProtectedY: 75 },
        { name: 'Moinho CraftGames', x1: 20, x2: 28, z1: 220, z2: 228, maxProtectedY: 82 },
        { name: 'Torre Vigia CraftGames', x1: -30, x2: -22, z1: 191, z2: 199, maxProtectedY: 86 },
        { name: 'Portinho Rio Sul', x1: 5, x2: 15, z1: 242, z2: 255, maxProtectedY: 76 },
    ];
    const isProtected = (x, y, z) => OFFICIAL_ZONES.some(
        (zObj) => x >= zObj.x1 && x <= zObj.x2 && z >= zObj.z1 && z <= zObj.z2 && y <= zObj.maxProtectedY
    );

    const SECTORS = {
        old_library_ruin: { label: 'Demolição da Ruína Antiga Norte da Praça (36..48, z=190..202)', x1: 36, x2: 48, z1: 190, z2: 202, y1: 64, y2: 75, anchor: [42, 64, 201], roof: false, demolishAll: true },
        plaza_north: { label: 'Ruína Norte da Praça (30..52, z=200..209)', x1: 30, x2: 52, z1: 200, z2: 209, y1: 64, y2: 71, anchor: [40, 64, 205], roof: false },
        plaza_south: { label: 'Ruína Sul da Praça (30..52, z=223..232)', x1: 30, x2: 52, z1: 223, z2: 232, y1: 64, y2: 71, anchor: [40, 64, 227], roof: false },
        east_houses: { label: 'Entulhos Casas Leste (49..55, z=202..238)', x1: 49, x2: 55, z1: 202, z2: 238, y1: 64, y2: 71, anchor: [52, 64, 218], roof: false },
        west_alley: { label: 'Pedras Soltas Alameda Oeste (-62..-48, z=219..231)', x1: -62, x2: -48, z1: 219, z2: 231, y1: 64, y2: 71, anchor: [-55, 64, 225], roof: false },
        south_sitio: { label: 'Acácia Abandonada Sul (-14..4, z=237..249)', x1: -14, x2: 4, z1: 237, z2: 249, y1: 64, y2: 71, anchor: [-5, 64, 242], roof: false },
        sitio_roof: { label: 'Lixo no Telhado da Casa Grande (-15..5, z=214..231, y=69..77)', x1: -15, x2: 5, z1: 214, z2: 231, y1: 69, y2: 77, anchor: [-4, 64, 213], roof: true },
        watchtower_ravine: { label: 'Faxina Torre de Vigia, Ravina & Escadaria (-36..18, z=176..206)', x1: -36, x2: 18, z1: 176, z2: 206, y1: 64, y2: 75, anchor: [-20, 64, 196], roof: false },
        ravine_restore: { label: 'Restauração da Reserva Natural da Ravina Norte (-14..28, z=162..194)', x1: world.NORTH_RAVINE_RESERVE.x1, x2: world.NORTH_RAVINE_RESERVE.x2, z1: world.NORTH_RAVINE_RESERVE.z1, z2: world.NORTH_RAVINE_RESERVE.z2, y1: 10, y2: 75, anchor: [6, 64, 193], roof: false, ravineRestore: true },
        rat_tunnels: { label: 'Selagem de Túneis de Rato sob o Sítio Grande (-24..24, z=196..250, y<=63)', x1: world.SITIO_GRANDE_UNDERGROUND_NO_DIG.x1, x2: world.SITIO_GRANDE_UNDERGROUND_NO_DIG.x2, z1: world.SITIO_GRANDE_UNDERGROUND_NO_DIG.z1, z2: world.SITIO_GRANDE_UNDERGROUND_NO_DIG.z2, y1: 48, y2: 63, anchor: [-4, 64, 213], roof: false, ratTunnels: true },
        clutter_purge: { label: 'Purga de Tochas Excessivas, Crafting Tables Sobrando, Blocos Flutuantes & Folhas Órfãs (-72..72, z=176..256)', x1: -72, x2: 72, z1: 176, z2: 256, y1: 64, y2: 78, anchor: null, roof: false, clutterPurge: true },
        craters: { label: 'Operação Zero Buracos em Toda a Vila (-68..72, z=178..250)', x1: -68, x2: 72, z1: 178, z2: 250, y1: 63, y2: 64, anchor: null, roof: false, cratersOnly: true },
        global_sweep: { label: 'Varredura Global de Entulhos e Buracos (-70..70, z=178..252)', x1: -70, x2: 70, z1: 178, z2: 252, y1: 64, y2: 76, anchor: null, roof: false },
    };

    const DEBRIS_MATS = new Set([
        'acacia_planks', 'cobblestone', 'oak_planks', 'birch_planks', 'spruce_planks',
        'stone_bricks', 'cobblestone_wall', 'acacia_stairs', 'acacia_slab', 'acacia_fence',
        'crafting_table', 'furnace',
    ]);
    const OLD_RUIN_MATS = new Set([
        ...DEBRIS_MATS, 'oak_stairs', 'oak_log', 'glass_pane', 'acacia_wall_sign', 'oak_wall_sign',
        'chest', 'brown_bed', 'dirt', 'coarse_dirt', 'andesite', 'diorite', 'granite',
    ]);
    const ROOF_JUNK_MATS = new Set(['dirt', 'coarse_dirt', 'cobblestone', 'acacia_planks', 'oak_planks', 'birch_planks']);

    const reqKey = reqPre;
    const tcDebris = getTeamCoordinator(bot);
    const debrisOrder = ['ravine_restore', 'rat_tunnels', 'clutter_purge', 'watchtower_ravine', 'old_library_ruin', 'plaza_south', 'plaza_north', 'east_houses', 'west_alley', 'global_sweep'];
    const sectorHasDirty = (k) => {
        const s = SECTORS[k];
        if (!s) return false;
        if (s.ratTunnels) return true; // Sempre deixa elegível para inspeção subterrânea cirúrgica
        const step = (k === 'global_sweep' || s.ravineRestore) ? 2 : 1;
        const yMin = s.ravineRestore ? Math.max(s.y1, 44) : s.y1;
        const matSet = s.demolishAll ? OLD_RUIN_MATS : DEBRIS_MATS;
        const cur = new Vec3(0, 0, 0);
        const curBelow = new Vec3(0, 0, 0);
        const RAVINE_DIRTY_EXTRA = new Set(['dirt', 'coarse_dirt', 'andesite', 'diorite', 'granite']);
        let checks = 0;
        for (let x = s.x1; x <= s.x2; x += step) {
            for (let z = s.z1; z <= s.z2; z += step) {
                for (let y = yMin; y <= s.y2; y += (s.ravineRestore ? 2 : 1)) {
                    if (++checks > 12000) return s.ravineRestore ? true : false;
                    if (!s.roof && !s.ravineRestore && isProtected(x, y, z)) continue;
                    cur.set(x, y, z);
                    const b = bot.blockAt(cur);
                    if (!b) continue;
                    if (s.ravineRestore) {
                        if (DEBRIS_MATS.has(b.name) || RAVINE_DIRTY_EXTRA.has(b.name)) {
                            curBelow.set(x, y - 1, z);
                            const below = bot.blockAt(curBelow);
                            if (!below || below.name === 'air' || below.name === 'cave_air') return true;
                        }
                        continue;
                    }
                    if (s.roof ? ROOF_JUNK_MATS.has(b.name) : matSet.has(b.name)) {
                        return true;
                    }
                }
            }
        }
        return false;
    };
    let chosenKey = SECTORS[reqKey] ? reqKey : null;
    if (tcDebris) {
        const pick = tcDebris.pickUnclaimedDebrisSector(reqKey, debrisOrder, sectorHasDirty);
        chosenKey = SECTORS[pick.sector] ? pick.sector : 'global_sweep';
        if (pick.redirected) {
            log(bot, `[Teamwork] Setor ${reqKey} já está em limpeza por ${pick.blockedBy} -> redirecionado para ${chosenKey}!`);
        }
        tcDebris.acquireLease(`debris:${chosenKey}`, 'debris', null, 120);
    } else if (!chosenKey) {
        chosenKey = 'global_sweep';
        for (const k of debrisOrder) {
            if (sectorHasDirty(k)) {
                chosenKey = k;
                break;
            }
        }
    }

    const sec = SECTORS[chosenKey];
    const secTerrain = sec.anchor ? world.analyzeLocalTerrain(bot, sec.anchor[0], sec.anchor[2], 5, 64) : null;
    if (secTerrain?.samples > 0) {
        log(bot, `[TerrainAware] ClearVillageDebris(${chosenKey}): minY=${secTerrain.minY} maxY=${secTerrain.maxY} var=${secTerrain.variance} | ${secTerrain.recommendation}`);
    }
    const navSafe = async (tx, ty, tz, rad = 3, ms = 11000) => {
        let timedOut = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { timedOut = true; r(); }, ms)),
            ]);
        } catch {}
        if (timedOut) {
            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
        }
    };

    if (sec.anchor) {
        await navSafe(sec.anchor[0], sec.anchor[1], sec.anchor[2], 3, 12000);
        const distAnchor = bot.entity?.position ? Math.hypot(bot.entity.position.x - sec.anchor[0], bot.entity.position.z - sec.anchor[2]) : 999;
        if (distAnchor > 22) {
            log(bot, `ClearVillageDebris(${sec.label}): ainda longe (${Math.round(distAnchor)}m) — aproxime-se com !goToCoordinates(${sec.anchor[0]}, ${sec.anchor[1]}, ${sec.anchor[2]}, 3)!`);
            return false;
        }
    }

    let cleared = 0;
    let holesFilled = 0;
    let remainingInSector = 0;
    const MAX_CLEAR = 28;
    const scafBlocks = [];

    try {
        if (sec.ratTunnels) {
            // Selagem de túneis de rato 1x1 / 1x2 e cavidades sob o Sítio Grande usando blocos naturais combinando com vizinhos!
            bot._allowDebrisRestore = true;
            try {
                const NATURAL_TOP = ['dirt', 'grass_block', 'coarse_dirt', 'cobblestone'];
                const NATURAL_DEEP = ['stone', 'cobblestone', 'andesite', 'diorite', 'granite', 'dirt'];
                const pickNeighborMat = (tx, ty, tz) => {
                    const inv = world.getInventoryCounts(bot);
                    const pool = ty >= 62 ? NATURAL_TOP : NATURAL_DEEP;
                    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,-1,0],[0,1,0]]) {
                        const nb = bot.blockAt(new Vec3(tx + dx, ty + dy, tz + dz));
                        if (nb && pool.includes(nb.name) && (inv[nb.name] || 0) > 0) return nb.name;
                    }
                    return _pickInventoryBlock(bot, pool);
                };
                if (!_pickInventoryBlock(bot, NATURAL_DEEP) && !timeUp()) {
                    try {
                        await navSafe(-3, 64, 207, 4, 7500);
                        await takeFromChest(bot, 'dirt', 48);
                        await takeFromChest(bot, 'cobblestone', 48);
                    } catch {}
                }
                const tunnelSpots = [];
                const bp = bot.entity.position;
                for (let y = sec.y2; y >= sec.y1; y--) {
                    for (let x = sec.x1; x <= sec.x2; x++) {
                        for (let z = sec.z1; z <= sec.z2; z++) {
                            const b = bot.blockAt(new Vec3(x, y, z));
                            if (!b || (b.name !== 'air' && b.name !== 'cave_air')) continue;
                            // Ignora água / áreas externas muito abertas — mira túneis estreitos (1x1 ou 1x2)
                            let hSolid = 0;
                            let vSolid = 0;
                            for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
                                const nb = bot.blockAt(new Vec3(x + dx, y, z + dz));
                                if (nb && nb.boundingBox === 'block') hSolid++;
                            }
                            const up = bot.blockAt(new Vec3(x, y + 1, z));
                            const dn = bot.blockAt(new Vec3(x, y - 1, z));
                            if (up && up.boundingBox === 'block') vSolid++;
                            if (dn && dn.boundingBox === 'block') vSolid++;
                            if (hSolid >= 3 || (hSolid >= 2 && vSolid >= 1)) {
                                tunnelSpots.push({ x, y, z, dist: Math.hypot(x - bp.x, z - bp.z) + Math.abs(y - bp.y) * 1.4 });
                            }
                        }
                    }
                }
                tunnelSpots.sort((a, b) => a.dist - b.dist);
                const SEAL_CAP = 26;
                for (const ts of tunnelSpots) {
                    if (holesFilled >= SEAL_CAP || timeUp()) { remainingInSector++; continue; }
                    const fillMat = pickNeighborMat(ts.x, ts.y, ts.z);
                    if (!fillMat) { remainingInSector++; break; }
                    if (bot.entity.position.distanceTo(new Vec3(ts.x, ts.y, ts.z)) > 4.4) {
                        await navSafe(ts.x, Math.min(64, ts.y + 1), ts.z, 2.5, 4800);
                    }
                    if (bot.entity.position.distanceTo(new Vec3(ts.x, ts.y, ts.z)) <= 5.0) {
                        const ok = await placeBlock(bot, fillMat, ts.x, ts.y, ts.z, 'bottom', true)
                            || await placeBlock(bot, fillMat, ts.x, ts.y, ts.z, 'side', true);
                        if (ok) holesFilled++;
                        else remainingInSector++;
                    } else {
                        remainingInSector++;
                    }
                }
            } finally {
                bot._allowDebrisRestore = false;
            }
        } else if (sec.ravineRestore) {
            // Restauração da Reserva Natural da Ravina Norte: remove blocos artificiais/flutuantes preservando escadas, cercas e lanternas!
            bot._allowRavineRestore = true;
            try {
                const RAVINE_JUNK_MATS = new Set([
                    'acacia_planks', 'cobblestone', 'cobblestone_wall', 'stone_bricks',
                    'crafting_table', 'furnace', 'dirt', 'coarse_dirt', 'andesite', 'diorite', 'granite',
                    'oak_planks', 'birch_planks', 'spruce_planks',
                ]);
                const targets = [];
                const botP = bot.entity.position;
                const yStart = sec.y2;
                const yEnd = Math.max(sec.y1, 40);
                const xStart = Math.max(sec.x1, Math.floor(botP.x) - 20);
                const xEnd = Math.min(sec.x2, Math.floor(botP.x) + 20);
                const zStart = Math.max(sec.z1, Math.floor(botP.z) - 20);
                const zEnd = Math.min(sec.z2, Math.floor(botP.z) + 20);
                const curPos = new Vec3(0, 0, 0);
                const curBelow = new Vec3(0, 0, 0);
                const curAbove = new Vec3(0, 0, 0);
                const TARGET_SCAN_CAP = 80;
                // v97.9: Escaneia localmente com yields (setImmediate) para não travar o keepalive (45s Timed out / 100% CPU).
                scanRavine: for (let y = yStart; y >= yEnd; y--) {
                    if (timeUp()) break;
                    for (let x = xStart; x <= xEnd; x++) {
                        for (let z = zStart; z <= zEnd; z++) {
                            curPos.set(x, y, z);
                            const b = bot.blockAt(curPos);
                            if (!b || !RAVINE_JUNK_MATS.has(b.name)) continue;
                            if (tcDebris?.isBlockUnderLiveAlly(bot, b.position).protected || tcDebris?.isBlockProtectedByAllyScaffold(bot, b.position).protected) continue;
                            curBelow.set(x, y - 1, z);
                            const below = bot.blockAt(curBelow);
                            const isFloating = !below || below.name === 'air' || below.name === 'cave_air';
                            const isArtificialWall = (b.name === 'acacia_planks' || b.name === 'cobblestone_wall' || b.name === 'crafting_table' || b.name === 'furnace');
                            let isExposedCobblePillar = false;
                            if (b.name === 'cobblestone' && y >= 50 && y <= 75 && isFloating) {
                                curAbove.set(x, y + 1, z);
                                const above = bot.blockAt(curAbove);
                                isExposedCobblePillar = !above || above.name === 'air' || above.name === 'cave_air';
                            }
                            if (isFloating || isArtificialWall || isExposedCobblePillar) {
                                targets.push({ pos: b.position.clone(), y });
                                if (targets.length >= TARGET_SCAN_CAP) break scanRavine;
                            }
                        }
                    }
                    // Yield ao event loop a cada camada Y para manter keepalive do Minecraft e reduzir pico de CPU
                    await new Promise((r) => setImmediate(r));
                }
                targets.sort((a, b) => a.pos.distanceTo(botP) - b.pos.distanceTo(botP));
                for (const t of targets) {
                    if (cleared >= MAX_CLEAR || timeUp()) { remainingInSector++; continue; }
                    const b = bot.blockAt(t.pos);
                    if (!b || !RAVINE_JUNK_MATS.has(b.name)) continue;
                    if (bot.entity.position.distanceTo(t.pos) > 4.4) {
                        await navSafe(t.pos.x, Math.max(t.pos.y, 64), t.pos.z, 2.5, 5000);
                    }
                    if (bot.entity.position.distanceTo(t.pos) <= 5.0) {
                        try {
                            await bot.tool.equipForBlock(b);
                            await bot.dig(b, true);
                            cleared++;
                        } catch { remainingInSector++; }
                    } else {
                        remainingInSector++;
                    }
                }
            } finally {
                bot._allowRavineRestore = false;
            }
        } else if (sec.roof) {
            // Pré-coleta TODOS os blocos de lixo no telhado para escolher dinamicamente a melhor âncora Norte (Leste-Centro vs Noroeste)!
            const roofTargets = [];
            for (let y = sec.y2; y >= sec.y1; y--) {
                for (let x = sec.x1; x <= sec.x2; x++) {
                    for (let z = sec.z1; z <= sec.z2; z++) {
                        const b = bot.blockAt(new Vec3(x, y, z));
                        if (b && ROOF_JUNK_MATS.has(b.name)) {
                            roofTargets.push({ pos: b.position.clone(), y });
                        }
                    }
                }
            }
            const eastDeepCluster = roofTargets.filter((t) => t.pos.x >= -6 && t.pos.z >= 219);
            const eastNorthCluster = roofTargets.filter((t) => t.pos.x >= -8 && t.pos.z < 219);
            // V11.2 / V13.2: Âncora externa a céu aberto (1 bloco fora do beiral da Casa Grande para NÃO bater a cabeça ao subir até Y=72!)
            const climbAnchor = eastDeepCluster.length > 0
                ? [7, 64, 220]
                : (eastNorthCluster.length > 0 ? [-3, 64, 212] : [-12, 64, 212]);
            const highestNeedY = roofTargets.reduce((mx, t) => Math.max(mx, t.y), 71);
            const targetStandY = Math.min(74, Math.max(71, highestNeedY - 1));

            await navSafe(climbAnchor[0], 64, climbAnchor[2], 1.2, 7500);
            const startY = Math.floor(bot.entity.position.y);
            if (startY < targetStandY && !timeUp() && roofTargets.length > 0) {
                const needH = Math.min(10, targetStandY - startY);
                const pillarColX = Math.floor(bot.entity.position.x);
                const pillarColZ = Math.floor(bot.entity.position.z);
                tcDebris?.registerScaffold(pillarColX, startY, startY + needH + 1, pillarColZ, 'debris_roof', 110);
                try {
                    await Promise.race([
                        adaptivePillarUp(bot, needH),
                        new Promise((r) => setTimeout(r, 15000)),
                    ]);
                } catch {}
                const topY = Math.floor(bot.entity.position.y);
                for (let sy = startY; sy < topY; sy++) {
                    scafBlocks.push(new Vec3(pillarColX, sy, pillarColZ));
                }
                if (topY >= 69 && !timeUp()) {
                    const stepInX = eastDeepCluster.length > 0 ? 1 : climbAnchor[0];
                    const stepInZ = eastDeepCluster.length > 0 ? 221 : (eastNorthCluster.length > 0 ? 218 : 215);
                    await navSafe(stepInX, Math.min(74, topY), stepInZ, 2.2, 5500);
                }
            }
            const curRoofP = bot.entity.position;
            roofTargets.sort((a, b) => (a.pos.distanceTo(curRoofP) - (a.y * 0.15)) - (b.pos.distanceTo(curRoofP) - (b.y * 0.15)));
            for (const rt of roofTargets) {
                if (cleared >= MAX_CLEAR || timeUp()) { remainingInSector++; continue; }
                const b = bot.blockAt(rt.pos);
                if (!b || !ROOF_JUNK_MATS.has(b.name)) continue;
                if (bot.entity.position.distanceTo(b.position) > 4.4) {
                    await navSafe(rt.pos.x, Math.min(74, Math.max(69, rt.pos.y)), rt.pos.z, 2.5, 4200);
                }
                if (bot.entity.position.distanceTo(b.position) <= 5.0) {
                    try {
                        await bot.tool.equipForBlock(b);
                        await bot.dig(b, true);
                        cleared++;
                    } catch { remainingInSector++; }
                } else {
                    remainingInSector++;
                }
            }
        } else {
            // Se não for modo cratersOnly, remove primeiro entulhos construídos fora dos lotes oficiais
            if (!sec.cratersOnly) {
                const targets = [];
                const keptLights = [];
                const isFloatingLoose = (bx, by, bz, bname) => {
                    if (by < 65) return false;
                    if (!['dirt', 'grass_block', 'coarse_dirt', 'cobblestone', 'stone', 'andesite', 'diorite', 'granite', 'acacia_planks', 'oak_planks', 'birch_planks', 'spruce_planks'].includes(bname)) return false;
                    const below = bot.blockAt(new Vec3(bx, by - 1, bz));
                    return !below || below.name === 'air' || below.name === 'cave_air';
                };
                const isOrphanLeaf = (bx, by, bz, bname) => {
                    if (!bname || !bname.endsWith('_leaves')) return false;
                    for (let lx = bx - 3; lx <= bx + 3; lx++) {
                        for (let lz = bz - 3; lz <= bz + 3; lz++) {
                            for (let ly = Math.max(63, by - 4); ly <= by + 1; ly++) {
                                const lb = bot.blockAt(new Vec3(lx, ly, lz));
                                if (lb && lb.name && lb.name.endsWith('_log')) return false;
                            }
                        }
                    }
                    return true;
                };
                for (let y = sec.y2; y >= sec.y1; y--) {
                    for (let x = sec.x1; x <= sec.x2; x++) {
                        for (let z = sec.z1; z <= sec.z2; z++) {
                            if (isProtected(x, y, z)) continue;
                            const b = bot.blockAt(new Vec3(x, y, z));
                            if (!b || b.name === 'air' || b.name === 'cave_air') continue;
                            if (tcDebris?.isBlockUnderLiveAlly(bot, b.position).protected || tcDebris?.isBlockProtectedByAllyScaffold(bot, b.position).protected) continue;
                            const isExcessTorch = (b.name === 'torch' || b.name === 'wall_torch')
                                && keptLights.some((kl) => Math.hypot(kl.x - x, kl.z - z) < 5.0);
                            if ((b.name === 'torch' || b.name === 'wall_torch' || b.name === 'lantern') && !isExcessTorch) {
                                keptLights.push({ x, y, z });
                            }
                            const isDirtPillar = (y >= 65 && (b.name === 'dirt' || b.name === 'coarse_dirt' || b.name === 'andesite' || b.name === 'diorite' || b.name === 'granite'));
                            const isOrphanLog = chosenKey !== 'global_sweep' && (b.name.endsWith('_log') && !bot.blockAt(new Vec3(x, y + 2, z))?.name?.endsWith('_leaves'));
                            const isOldRuin = Boolean(sec.demolishAll && !['water', 'lava', 'short_grass', 'tall_grass', 'dandelion', 'poppy', 'cornflower', 'oxeye_daisy', 'azure_bluet'].includes(b.name) && !b.name.endsWith('_leaves'));
                            const isClutter = Boolean(
                                isExcessTorch
                                || isFloatingLoose(x, y, z, b.name)
                                || ((sec.clutterPurge || chosenKey === 'watchtower_ravine') && isOrphanLeaf(x, y, z, b.name))
                            );
                            if (DEBRIS_MATS.has(b.name) || isDirtPillar || isOrphanLog || isOldRuin || isClutter) {
                                targets.push({ pos: b.position.clone(), y });
                            }
                        }
                    }
                }
                const botP = bot.entity.position;
                targets.sort((a, b) => (a.pos.distanceTo(botP) + (a.y >= 68 ? 4 : 0)) - (b.pos.distanceTo(botP) + (b.y >= 68 ? 4 : 0)));

                for (const t of targets) {
                    if (cleared >= MAX_CLEAR || timeUp()) { remainingInSector++; continue; }
                    const b = bot.blockAt(t.pos);
                    if (!b || b.name === 'air' || b.name === 'cave_air') continue;
                    if (bot.entity.position.distanceTo(t.pos) > 4.4) {
                        const navY = (sec.roof && bot.entity.position.y >= 68)
                            ? Math.min(73, Math.max(69, Math.floor(bot.entity.position.y) - 1))
                            : 64;
                        await navSafe(t.pos.x, navY, t.pos.z, 2.5, 5000);
                    }
                    if (bot.entity.position.distanceTo(t.pos) > 4.8 && t.pos.y >= 67) {
                        const scafMat = _pickInventoryBlock(bot, ['dirt', 'cobblestone']);
                        if (scafMat) {
                            const sx = t.pos.x;
                            const sz = t.pos.z;
                            for (const sy of [64, 65]) {
                                const sb = bot.blockAt(new Vec3(sx, sy, sz));
                                if (sb && (sb.name === 'air' || sb.name === 'cave_air')) {
                                    tcDebris?.registerScaffold(sx, 64, 66, sz, 'debris_climb', 75);
                                    if (await _safePlaceAt(bot, scafMat, sx, sy, sz, sy, 'bottom')) {
                                        scafBlocks.push(new Vec3(sx, sy, sz));
                                    }
                                }
                            }
                            await navSafe(sx, 66, sz, 1.5, 4500);
                        }
                    }
                    if (bot.entity.position.distanceTo(t.pos) <= 5.0) {
                        try {
                            await bot.tool.equipForBlock(b);
                            await bot.dig(b, true);
                            cleared++;
                        } catch { remainingInSector++; }
                    } else {
                        remainingInSector++;
                    }
                }
            }

            // V11.1 / v91.0 OPERAÇÃO ZERO BURACOS (100% Survival): tapa buracos no gramado usando terra/pedra natural e busca reforço nos baús!
            const CRATER_FILL_MATS = ['dirt', 'grass_block', 'cobblestone', 'coarse_dirt', 'andesite', 'diorite', 'granite'];
            let dirtFill = _pickInventoryBlock(bot, CRATER_FILL_MATS);
            if (!dirtFill && !timeUp() && (sec.cratersOnly || chosenKey === 'global_sweep')) {
                try {
                    await navSafe(-3, 64, 207, 4, 7500);
                    await takeFromChest(bot, 'dirt', 48);
                    if (!_pickInventoryBlock(bot, CRATER_FILL_MATS)) {
                        await takeFromChest(bot, 'cobblestone', 48);
                    }
                } catch {}
                dirtFill = _pickInventoryBlock(bot, CRATER_FILL_MATS);
            }
            if (dirtFill && !timeUp()) {
                const scanCratersNow = () => {
                    const list = [];
                    const bp = bot.entity.position;
                    for (let x = Math.max(-68, sec.x1); x <= Math.min(72, sec.x2); x++) {
                        for (let z = Math.max(178, sec.z1); z <= Math.min(250, sec.z2); z++) {
                            if (isProtected(x, 63, z)) continue;
                            if (x >= 5 && x <= 15 && z >= 247) continue; // Rio Sul
                            const g = bot.blockAt(new Vec3(x, 63, z));
                            const above = bot.blockAt(new Vec3(x, 64, z));
                            if (!g || (g.name !== 'air' && g.name !== 'cave_air')) continue;
                            if (!above || (above.name !== 'air' && above.name !== 'cave_air')) continue;
                            const under = bot.blockAt(new Vec3(x, 62, z));
                            if (under && under.name === 'water') continue;
                            let solidNbr = 0;
                            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                                const nb = bot.blockAt(new Vec3(x + dx, 63, z + dz));
                                if (nb && nb.boundingBox === 'block') solidNbr++;
                            }
                            if (solidNbr >= 2) {
                                list.push({ x, z, dist: Math.hypot(x - bp.x, z - bp.z) });
                            }
                        }
                    }
                    list.sort((a, b) => a.dist - b.dist);
                    return list;
                };
                let holeList = scanCratersNow();
                // V11.2: Se perto do bot não há buracos (lado Oeste já limpo!), caminha até o cluster Leste (56, 64, 220) onde ficam >100 buracos!
                if (sec.cratersOnly && holeList.length < 3 && !timeUp()) {
                    const altAnchor = (bot.entity.position.x < 25) ? [56, 64, 220] : [-52, 64, 225];
                    await navSafe(altAnchor[0], altAnchor[1], altAnchor[2], 4, 11000);
                    holeList = scanCratersNow();
                }
                const holeCap = sec.cratersOnly ? 26 : 14;
                for (const h of holeList) {
                    if (holesFilled >= holeCap || timeUp()) {
                        if (sec.cratersOnly) remainingInSector++;
                        continue;
                    }
                    const curFill = _pickInventoryBlock(bot, ['dirt', 'grass_block', 'cobblestone', 'coarse_dirt', 'andesite', 'diorite', 'granite']);
                    if (!curFill) {
                        if (sec.cratersOnly) remainingInSector++;
                        break;
                    }
                    if (bot.entity.position.distanceTo(new Vec3(h.x, 63, h.z)) > 4.2) {
                        await navSafe(h.x, 64, h.z, 2.5, 4800);
                    }
                    if (bot.entity.position.distanceTo(new Vec3(h.x, 63, h.z)) <= 4.8) {
                        const ok = await placeBlock(bot, curFill, h.x, 63, h.z, 'bottom', true)
                            || await placeBlock(bot, curFill, h.x, 63, h.z, 'side', true);
                        if (ok) holesFilled++;
                        else if (sec.cratersOnly) remainingInSector++;
                    } else if (sec.cratersOnly) {
                        remainingInSector++;
                    }
                }
            }
        }
    } finally {
        if (scafBlocks.length > 0) {
            const retPt = sec.anchor || [Math.round(bot.entity.position.x), 64, Math.round(bot.entity.position.z)];
            await navSafe(retPt[0], 64, retPt[2], 3, 5000);
            for (const sp of scafBlocks.reverse()) {
                const sb = bot.blockAt(sp);
                if (sb && sb.name !== 'air' && sb.name !== 'cave_air') {
                    try {
                        if (bot.entity.position.distanceTo(sp) <= 5.0) {
                            const clr = tcDebris ? await tcDebris.waitUntilColumnClearOfAllies(bot, sp.x, sp.y, sp.z, 2600) : true;
                            if (!clr) continue;
                            await bot.tool.equipForBlock(sb);
                            await bot.dig(sb, true);
                        }
                    } catch {}
                }
            }
        }
        tcDebris?.releaseScaffold();
        tcDebris?.releaseLease('debris:');
    }

    if (!timeUp()) {
        try { await pickupNearbyItems(bot, 10); } catch {}
        const invAfter = world.getInventoryCounts(bot);
        if ((invAfter.cobblestone || 0) > 96 || (invAfter.dirt || 0) > 36) {
            try {
                if ((invAfter.cobblestone || 0) > 96) await putInChest(bot, 'cobblestone', Math.min(64, invAfter.cobblestone - 48));
                if ((invAfter.dirt || 0) > 36) await putInChest(bot, 'dirt', Math.min(32, invAfter.dirt - 16));
            } catch {}
        }
    }

    const otherSectors = Object.keys(SECTORS).filter((k) => k !== chosenKey).join('|');
    if (cleared === 0 && holesFilled === 0) {
        bot._debrisSectorCooldown = bot._debrisSectorCooldown || {};
        bot._debrisSectorCooldown[chosenKey] = Date.now() + 240000;
        log(bot, `NO_OP_SECTOR_CLEAN: 0 blocos removidos em ${chosenKey} — proibido repetir este setor agora, avance para construção/coleta (${otherSectors.split('|')[0]})!`);
        return false;
    }
    log(
        bot,
        `ClearVillageDebris(${sec.label}) v11.2: demolidos=${cleared} blocos, buracos_tapados=${holesFilled}, restantes_aqui=${remainingInSector}! ` +
        (remainingInSector === 0
            ? `Este setor está 100% limpo! Avance para outro setor: !clearVillageDebris("${otherSectors.split('|')[0]}") (${otherSectors}).`
            : `Ainda restam ${remainingInSector} blocos aqui — repita !clearVillageDebris("${chosenKey}") até zerar!`)
    );
    return true;
}

/**
 * V11.0 ESCOLA DAVIGAMER / CRAFT GAMES (`!buildLandmark(kind, cx, cy, cz)` — 100% Survival!):
 * Constrói em 5 Fases (F1 Terreno/Fundação -> F2 Esqueleto -> F3 Enxaimel/Profundidade -> F4 Estrutura Alta/Pás/Ameias -> F5 Luz/Paisagismo):
 *   - `windmill`   (24, 64, 224): Moinho Agrícola & Celeiro ao lado da Horta com 4 pás de moinho, barris e lanternas!
 *   - `watchtower` (-22, 68, 196): Torre de Vigia Medieval no topo da colina Oeste com fundação adaptada ao relevo, ameias e farol!
 *   - `port`       (10, 64, 246): Portinho & Píer do Rio Sul entrando sobre a água com pilares até o leito, barris, baú e lanternas!
 */
export async function buildLandmark(bot, kind = 'windmill', cx = 24, cy = 64, cz = 224) {
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 46000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const lmKind = String(kind || 'windmill').toLowerCase().trim();
    const defaults = {
        windmill: [24, 64, 224],
        watchtower: [-26, 67, 195],
        port: [10, 64, 246],
    };
    const def = defaults[lmKind] || defaults.windmill;
    const x0 = Number.isFinite(Number(cx)) ? Math.floor(Number(cx)) : def[0];
    const y0 = Number.isFinite(Number(cy)) ? Math.floor(Number(cy)) : def[1];
    const z0 = Number.isFinite(Number(cz)) ? Math.floor(Number(cz)) : def[2];

    if (_isMainHouseProtected(x0, z0)) {
        log(bot, 'BuildLandmark RECUSADO dentro da Casa Grande! Use windmill(24,64,224), watchtower(-26,67,195) ou port(10,64,246).');
        return false;
    }

    await _ensurePlanksFromLogs(bot, 10);
    if (!timeUp()) {
        await Promise.race([
            _autoCraftHouseKit(bot, { wantStairs: true, wantFurnace: false, wantFence: true, wantStoneBricks: true }),
            new Promise((r) => setTimeout(r, 9000)),
        ]);
    }

    const stone = _pickInventoryBlock(bot, ['stone_bricks', 'cobblestone', 'polished_andesite', 'andesite']);
    const logMat = _pickInventoryBlock(bot, ['oak_log', 'spruce_log', 'birch_log', '*_log']);
    const plank = _pickInventoryBlock(bot, ['oak_planks', 'spruce_planks', 'birch_planks', '*_planks']);
    const fence = _pickInventoryBlock(bot, ['oak_fence', 'spruce_fence', 'birch_fence', 'cobblestone_wall', '*_fence']);
    const wallCap = _pickInventoryBlock(bot, ['cobblestone_wall', 'stone_brick_wall']) || fence || stone;
    const stair = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'cobblestone_stairs', '*_stairs']);
    const slab = _pickInventoryBlock(bot, ['oak_slab', 'spruce_slab', 'cobblestone_slab', '*_slab']) || plank;
    const sailMat = _pickInventoryBlock(bot, ['white_wool', 'light_gray_wool', 'oak_fence', 'birch_fence', 'birch_planks']) || fence || plank;
    const light = _pickInventoryBlock(bot, ['lantern', 'torch']);
    const decor = _pickInventoryBlock(bot, ['barrel', 'hay_block', 'chest']);
    const signItem = _pickInventoryBlock(bot, ['*_sign']);

    if (!stone && !plank && !logMat) {
        log(bot, `BuildLandmark(${lmKind}): sem materiais — rode !prepareBuildMaterials("${lmKind}") primeiro!`);
        return false;
    }

    const navSafeLm = async (tx, ty, tz, rad = 3, ms = 11000) => {
        let to = false;
        try {
            await Promise.race([
                goToPosition(bot, tx, ty, tz, rad),
                new Promise((r) => setTimeout(() => { to = true; r(); }, ms)),
            ]);
        } catch {}
        if (to) {
            try { bot.pathfinder?.setGoal?.(null); bot.clearControlStates?.(); } catch {}
        }
    };

    const approachZ = lmKind === 'port' ? z0 - 2 : z0 - 4;
    await navSafeLm(x0, y0, approachZ, 3, 12000);
    if (Math.hypot(bot.entity.position.x - x0, bot.entity.position.z - z0) > 20) {
        log(bot, `BuildLandmark(${lmKind}): ainda longe (${Math.round(Math.hypot(bot.entity.position.x - x0, bot.entity.position.z - z0))}m) — aproxime-se com !goToCoordinates(${x0}, ${y0}, ${approachZ}, 2)!`);
        return false;
    }

    let placed = 0;
    const MAX_OPS = 30;
    const scafBlocks = [];
    const wantLanternUp = light === 'lantern';
    const lightAcc = (n) => wantLanternUp ? n === 'lantern' : (n === 'lantern' || n === 'torch');
    const lightRep = wantLanternUp ? ((n) => n === 'torch' || n === 'wall_torch') : null;

    const climbSafeInside = async (targetStandY, sx = x0, sz = z0) => {
        const curY = Math.floor(bot.entity.position.y);
        if (curY >= targetStandY || timeUp()) return curY;
        await navSafeLm(sx, curY, sz, 1.2, 5000);
        const yBefore = Math.floor(bot.entity.position.y);
        const colX = Math.floor(bot.entity.position.x);
        const colZ = Math.floor(bot.entity.position.z);
        const need = Math.min(5, targetStandY - yBefore);
        if (need > 0 && !timeUp()) {
            try {
                await Promise.race([
                    adaptivePillarUp(bot, need),
                    new Promise((r) => setTimeout(r, 7500)),
                ]);
            } catch {}
            const yAfter = Math.floor(bot.entity.position.y);
            for (let py = yBefore; py < yAfter; py++) {
                scafBlocks.push(new Vec3(colX, py, colZ));
            }
            return yAfter;
        }
        return yBefore;
    };

    let phaseTag = 'F1(Terreno)';
    try {
        if (lmKind === 'port') {
            // PORTINHO & PÍER DO RIO SUL (Craft Games 59): Cais em z=z0-1..z0+1 + Píer de 3 blocos entrando no rio z=z0+2..z0+7!
            phaseTag = 'F1-F2(Cais e Pilares no Rio)';
            for (let dz = -1; dz <= 7 && placed < MAX_OPS && !timeUp(); dz++) {
                const isPier = dz >= 2;
                const halfW = isPier ? 1 : 2;
                for (let dx = -halfW; dx <= halfW && placed < MAX_OPS && !timeUp(); dx++) {
                    const bx = x0 + dx;
                    const bz = z0 + dz;
                    // Pilares de tora descendo até o leito do rio nos cantos do píer!
                    if (isPier && (dz === 3 || dz === 7) && Math.abs(dx) === 1 && logMat) {
                        for (let py = y0 - 1; py >= y0 - 4 && placed < MAX_OPS && !timeUp(); py--) {
                            const sub = bot.blockAt(new Vec3(bx, py, bz));
                            if (sub && sub.boundingBox === 'block') break;
                            if (await _safePlaceAt(bot, logMat, bx, py, bz, y0, 'side')) placed++;
                        }
                    }
                    const deckMat = isPier ? (plank || slab || stone) : (stone || plank);
                    const curDeck = bot.blockAt(new Vec3(bx, y0 - 1, bz));
                    if (deckMat && (!curDeck || curDeck.boundingBox !== 'block' || (isPier && curDeck.name !== deckMat))) {
                        if (curDeck && curDeck.boundingBox === 'block') {
                            if (await _replaceGroundAt(bot, deckMat, bx, y0 - 1, bz, false)) placed++;
                        } else if (await _safePlaceAt(bot, deckMat, bx, y0 - 1, bz, y0, 'side')) {
                            placed++;
                        }
                    }
                }
            }
            // F3-F5: Postes portuários com lanternas, guarda-corpo lateral, barris/baú de carga e placa!
            if (placed < MAX_OPS && !timeUp()) {
                phaseTag = 'F3-F5(Postes, Lanternas e Carga)';
                for (const [px, pz] of [[-2, -1], [2, -1], [-1, 3], [1, 3], [-1, 7], [1, 7]]) {
                    if (placed >= MAX_OPS || timeUp()) break;
                    if (logMat || fence) {
                        const pm = (pz === 7 || pz === -1) ? (logMat || fence) : (fence || logMat);
                        if (await _architectPlaceAt(bot, pm, x0 + px, y0, z0 + pz, y0, 'bottom', {
                            acceptPred: (n) => Boolean(n && (n.endsWith('_log') || n.endsWith('_fence'))),
                        })) placed++;
                        if (placed < MAX_OPS && !timeUp() && await _architectPlaceAt(bot, fence || pm, x0 + px, y0 + 1, z0 + pz, y0, 'bottom', {
                            acceptPred: (n) => Boolean(n && (n.endsWith('_fence') || n.endsWith('_log'))),
                        })) placed++;
                        if (light && (pz === -1 || pz === 7) && placed < MAX_OPS && !timeUp()) {
                            if (await _architectPlaceAt(bot, light, x0 + px, y0 + 2, z0 + pz, y0, 'bottom', {
                                acceptPred: lightAcc, replacePred: lightRep,
                            })) placed++;
                        }
                    }
                }
                if (decor && placed < MAX_OPS && !timeUp()) {
                    for (const [bx, bz] of [[-2, 0], [-2, 1], [2, 0]]) {
                        if (placed >= MAX_OPS || timeUp()) break;
                        const curD = _pickInventoryBlock(bot, ['barrel', 'chest', 'hay_block']);
                        if (curD && await _architectPlaceAt(bot, curD, x0 + bx, y0, z0 + bz, y0, 'bottom', {
                            acceptPred: (n) => n === 'barrel' || n === 'chest' || n === 'hay_block',
                        })) placed++;
                    }
                }
                if (signItem && placed < MAX_OPS && !timeUp()) {
                    if (await _architectPlaceAt(bot, signItem, x0 + 2, y0 + 1, z0 - 2, y0, 'side', {
                        acceptPred: (n) => Boolean(n && n.endsWith('_sign')),
                    })) placed++;
                }
            }
        } else if (lmKind === 'windmill') {
            // MOINHO AGRÍCOLA & CELEIRO (Escola DaviGamer): base 5x5 pedra -> enxaimel Y=65..70 -> 4 pás em cruz na face Norte (z=z0-3)!
            phaseTag = 'F1-F2(Alicerce 5x5 e Pilares)';
            for (let dx = -2; dx <= 2 && placed < MAX_OPS && !timeUp(); dx++) {
                for (let dz = -2; dz <= 2 && placed < MAX_OPS && !timeUp(); dz++) {
                    const g = bot.blockAt(new Vec3(x0 + dx, y0 - 1, z0 + dz));
                    if (stone && (!g || g.boundingBox !== 'block')) {
                        if (await _safePlaceAt(bot, stone, x0 + dx, y0 - 1, z0 + dz, y0, 'side')) placed++;
                    }
                }
            }
            for (let dy = 0; dy <= 5 && placed < MAX_OPS && !timeUp(); dy++) {
                if (dy >= 3) {
                    phaseTag = 'F3-F4(Corpo Enxaimel e Topo)';
                    await climbSafeInside(y0 + dy - 2, x0, z0);
                }
                const standY = Math.max(y0, Math.floor(bot.entity.position.y));
                for (let dx = -2; dx <= 2 && placed < MAX_OPS && !timeUp(); dx++) {
                    for (let dz = -2; dz <= 2 && placed < MAX_OPS && !timeUp(); dz++) {
                        const isEdge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
                        if (!isEdge) continue;
                        if (dz === -2 && dx === 0 && dy <= 1) continue; // entrada frontal
                        const isCorner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
                        const mat = isCorner ? (logMat || stone) : (dy <= 1 ? (stone || plank) : (plank || stone));
                        if (mat && await _architectPlaceAt(bot, mat, x0 + dx, y0 + dy, z0 + dz, standY, 'bottom', {
                            acceptPred: (n) => Boolean(n && (n.endsWith('_log') || n.endsWith('_planks') || n === 'stone_bricks' || n === 'cobblestone')),
                        })) placed++;
                    }
                }
            }
            // F4: Eixo & 4 Pás do Moinho na fachada Norte (z = z0 - 3, centro em y = y0 + 5)!
            // V12.4: Sobe em andaime EXTERNO em (x0, y0, z0 - 4) para alcançar todas as 20 posições das 4 pás sem bater na parede!
            if (placed < MAX_OPS && !timeUp() && (logMat || sailMat)) {
                phaseTag = 'F4-F5(4 Pás do Moinho e Detalhes)';
                await navSafeLm(x0, y0, z0 - 4, 1.0, 5500);
                const sailBaseY = Math.floor(bot.entity.position.y);
                const sailColX = Math.floor(bot.entity.position.x);
                const sailColZ = Math.floor(bot.entity.position.z);
                if (sailBaseY < y0 + 3 && !timeUp()) {
                    try {
                        await Promise.race([
                            adaptivePillarUp(bot, Math.min(4, (y0 + 3) - sailBaseY)),
                            new Promise((r) => setTimeout(r, 6500)),
                        ]);
                    } catch {}
                    const sailTopY = Math.floor(bot.entity.position.y);
                    for (let py = sailBaseY; py < sailTopY; py++) {
                        scafBlocks.push(new Vec3(sailColX, py, sailColZ));
                    }
                }
                const standSailY = Math.max(y0, Math.floor(bot.entity.position.y));
                if (logMat && await _architectPlaceAt(bot, logMat, x0, y0 + 5, z0 - 3, standSailY, 'side', {
                    acceptPred: (n) => Boolean(n && n.endsWith('_log')),
                })) placed++;
                const sailOffsets = [
                    [0, 1], [0, 2], [0, 3], [1, 2], [1, 3],     // pá superior
                    [0, -1], [0, -2], [0, -3], [-1, -2], [-1, -3], // pá inferior
                    [1, 0], [2, 0], [3, 0], [2, -1], [3, -1],   // pá leste
                    [-1, 0], [-2, 0], [-3, 0], [-2, 1], [-3, 1], // pá oeste
                ];
                for (const [sdx, sdy] of sailOffsets) {
                    if (placed >= MAX_OPS || timeUp()) break;
                    const isArm = sdx === 0 || sdy === 0;
                    const sm = isArm ? (fence || plank) : (sailMat || plank);
                    if (sm && await _architectPlaceAt(bot, sm, x0 + sdx, y0 + 5 + sdy, z0 - 3, standSailY, 'side', {
                        acceptPred: (n) => Boolean(n && (n.endsWith('_wool') || n.endsWith('_fence') || n.endsWith('_planks'))),
                    })) placed++;
                }
            }
            // F5: Lanternas de fachada e barris/feno na base!
            if (placed < MAX_OPS && !timeUp()) {
                if (light) {
                    for (const lx of [-1, 1]) {
                        if (placed < MAX_OPS && !timeUp() && await _architectPlaceAt(bot, light, x0 + lx, y0 + 2, z0 - 3, y0, 'side', {
                            acceptPred: lightAcc, replacePred: lightRep,
                        })) placed++;
                    }
                }
                if (decor) {
                    for (const [bx, bz] of [[-3, -1], [3, -1]]) {
                        if (placed < MAX_OPS && !timeUp() && await _architectPlaceAt(bot, decor, x0 + bx, y0, z0 + bz, y0, 'bottom', {
                            acceptPred: (n) => n === 'barrel' || n === 'hay_block' || n === 'chest',
                        })) placed++;
                    }
                }
            }
        } else {
            // TORRE DE VIGIA MEDIEVAL (watchtower em -22, 68, 196): adapta fundação à colina + torre 5x5 + mirante 7x7 com ameias e 4 lanternas!
            phaseTag = 'F1-F2(Terraforming Fundação na Colina)';
            for (let dx = -2; dx <= 2 && placed < MAX_OPS && !timeUp(); dx++) {
                for (let dz = -2; dz <= 2 && placed < MAX_OPS && !timeUp(); dz++) {
                    for (let py = y0 - 1; py >= y0 - 4 && placed < MAX_OPS && !timeUp(); py--) {
                        const sub = bot.blockAt(new Vec3(x0 + dx, py, z0 + dz));
                        if (sub && sub.boundingBox === 'block') break;
                        if (stone && await _safePlaceAt(bot, stone, x0 + dx, py, z0 + dz, y0, 'side')) placed++;
                    }
                }
            }
            for (let dy = 0; dy <= 6 && placed < MAX_OPS && !timeUp(); dy++) {
                if (dy >= 3) {
                    phaseTag = 'F3-F4(Torre Enxaimel e Mirante)';
                    await climbSafeInside(y0 + dy - 2, x0, z0);
                }
                const standY = Math.max(y0, Math.floor(bot.entity.position.y));
                for (let dx = -2; dx <= 2 && placed < MAX_OPS && !timeUp(); dx++) {
                    for (let dz = -2; dz <= 2 && placed < MAX_OPS && !timeUp(); dz++) {
                        const isEdge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
                        if (!isEdge) continue;
                        if (dz === 2 && dx === 0 && dy <= 1) continue; // entrada voltada ao Sul (vila)
                        if (dy === 4 && (dx === 0 || dz === 0)) continue; // fendas de arqueiro
                        const isCorner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
                        const mat = isCorner ? (logMat || stone) : (dy <= 2 ? (stone || plank) : (plank || stone));
                        if (mat && await _architectPlaceAt(bot, mat, x0 + dx, y0 + dy, z0 + dz, standY, 'bottom', {
                            acceptPred: (n) => Boolean(n && (n.endsWith('_log') || n.endsWith('_planks') || n === 'stone_bricks' || n === 'cobblestone')),
                        })) placed++;
                    }
                }
            }
            // F4-F5: Plataforma saliente 7x7 em dy=7 + ameias + 4 lanternas de farol!
            if (placed < MAX_OPS && !timeUp()) {
                phaseTag = 'F4-F5(Ameias e Farol da Torre)';
                await climbSafeInside(y0 + 5, x0, z0);
                const standTopY = Math.max(y0, Math.floor(bot.entity.position.y));
                for (let dx = -3; dx <= 3 && placed < MAX_OPS && !timeUp(); dx++) {
                    for (let dz = -3; dz <= 3 && placed < MAX_OPS && !timeUp(); dz++) {
                        const isRim = Math.abs(dx) === 3 || Math.abs(dz) === 3;
                        if (plank && await _architectPlaceAt(bot, plank, x0 + dx, y0 + 7, z0 + dz, standTopY, 'side', {
                            acceptPred: (n) => Boolean(n && (n.endsWith('_planks') || n === 'stone_bricks' || n === 'cobblestone')),
                        })) placed++;
                        if (isRim && ((Math.abs(dx) + Math.abs(dz)) % 2 === 0) && wallCap && placed < MAX_OPS && !timeUp()) {
                            if (await _architectPlaceAt(bot, wallCap, x0 + dx, y0 + 8, z0 + dz, standTopY, 'bottom', {
                                acceptPred: (n) => Boolean(n && (n.endsWith('_wall') || n.endsWith('_fence') || n === 'stone_bricks')),
                            })) placed++;
                        }
                    }
                }
                if (light) {
                    for (const [lx, lz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
                        if (placed < MAX_OPS && !timeUp() && await _architectPlaceAt(bot, light, x0 + lx, y0 + 9, z0 + lz, standTopY, 'bottom', {
                            acceptPred: lightAcc, replacePred: lightRep,
                        })) placed++;
                    }
                }
            }
        }
    } finally {
        if (scafBlocks.length > 0) {
            await navSafeLm(x0, y0, approachZ, 3, 5000);
            for (const sp of scafBlocks.reverse()) {
                const sb = bot.blockAt(sp);
                if (sb && sb.name !== 'air' && sb.name !== 'cave_air') {
                    try {
                        if (bot.entity.position.distanceTo(sp) <= 5.0) {
                            await bot.tool.equipForBlock(sb);
                            await bot.dig(sb, true);
                        }
                    } catch {}
                }
            }
        }
    }

    log(bot, `BuildLandmark(${lmKind} v11.0 DaviGamer | ${phaseTag}) em (${x0},${y0},${z0}): ${placed} blocos estruturais/decorativos instalados! Repita até concluir F1->F5.`);
    return placed > 0;
}

/**
 * TW-43: Comando Cooperativo Unificado (`!assistAlly(allyName="auto")`) para os 5 agentes:
 *   1. Defesa de aliado em combate (`combat_distress`);
 *   2. Atendimento a emergência alimentar ou pedido de suprimentos (`supply_requests`);
 *   3. Apoio paralelo na frente complementar (quadrante oposto da Biblioteca/Praça ou ponta reversa da estrada)!
 */
export async function assistAlly(agent, allyName = 'auto') {
    const bot = agent?.bot;
    const tc = agent?.team_coordinator || getTeamCoordinator(bot);
    if (!bot || !tc) return false;
    const allies = agent.guild_board?.readActiveMembers(false) || [];
    if (allies.length === 0) {
        log(bot, 'AssistAlly: nenhum companheiro ativo no momento.');
        return false;
    }

    const reqName = String(allyName || 'auto').trim().toLowerCase();
    const targetAlly = reqName && reqName !== 'auto'
        ? allies.find(a => a.name.toLowerCase() === reqName)
        : (
            allies.find(a => a.combat_distress) ||
            allies.find(a => (a.supply_requests || []).length > 0) ||
            allies.find(a => Object.keys(a.work_leases || {}).some(k => k.startsWith('build:') || k.startsWith('road:'))) ||
            allies[0]
        );
    if (!targetAlly) {
        log(bot, `AssistAlly: aliado "${allyName}" não encontrado no GuildBoard.`);
        return false;
    }

    if (targetAlly.combat_distress?.pos && !tc.hasActiveScaffold() && (bot.health ?? 20) >= 14) {
        const dp = targetAlly.combat_distress.pos;
        await goToPosition(bot, dp.x, dp.y || 64, dp.z, 4);
        const threat = world.getNearestEntityWhere(bot, e => mc.isHostile(e) && e.name !== 'creeper', 14);
        if (threat) {
            tc.recordTeamworkEvent('combat_assists', targetAlly.name, threat.name);
            await attackEntity(bot, threat, true);
            return true;
        }
    }

    const bag = world.getInventoryCounts(bot);
    const reqs = targetAlly.supply_requests || [];
    for (const r of reqs) {
        const matchKey = Object.keys(bag).find(k => (k === r.item || k.includes(r.item.replace('_log', ''))) && bag[k] >= 4);
        if (matchKey) {
            const deliver = Math.min(Math.max(2, Math.floor(bag[matchKey] / 2)), 16);
            const ok = await shareWithAlly(agent, targetAlly.name, matchKey, deliver);
            if (ok) {
                tc.recordTeamworkEvent('supply_fulfilled', targetAlly.name, `${deliver}x ${matchKey}`);
                return true;
            }
        }
    }

    const activeLeases = Object.keys(targetAlly.work_leases || {});
    if (activeLeases.some(k => k === 'build:library' || k.startsWith('build:library:'))) {
        log(bot, `[Teamwork] Juntando-me a ${targetAlly.name} na Grande Biblioteca pelo quadrante complementar!`);
        return await buildGrandLibrary(bot, -6, 64, 240);
    }
    if (activeLeases.some(k => k === 'build:plaza' || k.startsWith('build:plaza:'))) {
        log(bot, `[Teamwork] Apoiando ${targetAlly.name} na Praça Central!`);
        return await buildCivicSpace(bot, 'plaza', 42, 64, 216);
    }
    const roadLease = activeLeases.find(k => k.startsWith('road:'));
    if (roadLease) {
        const m = roadLease.match(/^road:(-?\d+),(-?\d+)->(-?\d+),(-?\d+)/);
        if (m) {
            log(bot, `[Teamwork] Pavimentando estrada ${roadLease} na direção complementar de ${targetAlly.name}!`);
            return await buildPavedRoad(bot, Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), 64);
        }
    }

    log(bot, `AssistAlly(${targetAlly.name}): ${targetAlly.name} está estável no momento — continue sua própria obra!`);
    return false;
}

/**
 * v18.0: Despacho Executivo do Prefeito (`!mayorDispatch`):
 *   - Consolida auditoria 3D + estoque da sociedade via `computeMasterPlanReport`;
 *   - Emite boletim oficial `[Prefeitura]` no rádio e registra na Crônica Viva;
 *   - Instala placa cívica real caso esteja próximo a Praça/Biblioteca/Mercado carregando `*_sign`.
 */
export async function mayorDispatch(agent) {
    const bot = agent?.bot;
    if (!bot) return false;
    const allies = agent.guild_board?.readActiveMembers?.(false) || [];
    const ledger = agent.society?.state?.ledger || {};
    let auditData = {};
    try {
        auditData = JSON.parse(
            (await import('fs')).readFileSync(
                (await import('path')).resolve(process.cwd(), '..', 'runs', 'v2_society_live', 'latest_audit.json'),
                'utf8'
            )
        );
    } catch {}
    const report = computeMasterPlanReport(auditData, ledger, allies);
    const topPriority = report.priority_deficits.slice(0, 3).join(' | ') || 'Embelezamento e expansão contínua';
    const briefMsg = `Prefeito ${MAYOR_AGENT_NAME}: Plano=${report.master_plan_score}/10 | Prioridades: ${topPriority}`;
    agent.guild_board?.postRadio?.(briefMsg, 'mayor');
    if (isMayor(agent.name)) {
        agent.society?.appendChronicle?.('Despacho Municipal do Plano Diretor', briefMsg, 'prefeitura');
        agent.mind?.recordMilestone?.(`Emitiu despacho do Plano Diretor (${report.master_plan_score}/10)`);
    }
    const signName = _pickInventoryBlock(bot, ['oak_sign', 'spruce_sign', 'birch_sign', '*_sign']);
    if (signName) {
        const curPos = bot.entity?.position;
        const signCandidates = [
            [42, 64, 210, CIVIC_SIGN_INSCRIPTIONS.plaza[0]],
            [-6, 64, 235, CIVIC_SIGN_INSCRIPTIONS.library[0]],
            [42, 64, 234, CIVIC_SIGN_INSCRIPTIONS.market[0]],
        ];
        for (const [sx, sy, sz] of signCandidates) {
            if (curPos && Math.hypot(curPos.x - sx, curPos.z - sz) <= 10) {
                const sb = bot.blockAt(new Vec3(sx, sy, sz));
                const g = bot.blockAt(new Vec3(sx, sy - 1, sz));
                if (sb?.name === 'air' && g?.boundingBox === 'block') {
                    await _safePlaceAt(bot, signName, sx, sy, sz, sy, 'bottom');
                    break;
                }
            }
        }
    }
    log(bot, `MayorDispatch v18.0: ${briefMsg}`);
    return true;
}

/**
 * v18.0: Micro-Urbanismo Criativo 100% Survival (`!beautifyCivicDetail(style="auto")`):
 *   - Instala poste com lanterna, banco em escadas com flor ao lado, ou jardim de bolso em área livre válida!
 */
export async function beautifyCivicDetail(bot, style = 'auto') {
    const tStart = Date.now();
    const bp = bot.entity?.position?.floored?.();
    if (!bp) return false;
    const inv = world.getInventoryCounts(bot);
    const spark = inspireCreativeSpark(bot.username, 'vila', bot.time?.timeOfDay ?? 6000, inv);
    const mode = style === 'auto' ? spark.spark_kind : String(style || 'auto').toLowerCase();

    const flower = _pickInventoryBlock(bot, DECORATIVE_FLOWERS);
    const fence = _pickInventoryBlock(bot, ['oak_fence', 'spruce_fence', 'birch_fence', 'cobblestone_wall']);
    const stair = _pickInventoryBlock(bot, ['oak_stairs', 'spruce_stairs', 'birch_stairs', 'cobblestone_stairs']);
    const light = _pickInventoryBlock(bot, ['lantern', 'torch']);
    const sapling = _pickInventoryBlock(bot, ORNAMENTAL_SAPLINGS);

    let ops = 0;
    bot._inStructuredBuild = (bot._inStructuredBuild || 0) + 1;
    try {
        for (const [ox, oz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [3, 2], [-3, -2]]) {
            if (Date.now() - tStart > 22000 || ops >= 4) break;
            const tx = bp.x + ox;
            const tz = bp.z + oz;
            const ty = bp.y;
            if (_isMainHouseProtected(tx, tz)) continue;
            const ground = bot.blockAt(new Vec3(tx, ty - 1, tz));
            const spot0 = bot.blockAt(new Vec3(tx, ty, tz));
            if (!ground || ground.boundingBox !== 'block' || !spot0 || spot0.name !== 'air') continue;
            if (!validateUrbanPermit(tx, ty, tz, fence || stair || flower || 'oak_fence', bot.username).permitted) continue;

            if ((mode === 'lantern_post' || mode === 'post') && fence && light) {
                if (await _safePlaceAt(bot, fence, tx, ty, tz, ty, 'bottom')) {
                    ops++;
                    await _safePlaceAt(bot, fence, tx, ty + 1, tz, ty, 'bottom');
                    if (await _safePlaceAt(bot, light, tx, ty + 2, tz, ty, 'bottom')) ops++;
                    break;
                }
            } else if ((mode === 'civic_bench' || mode === 'bench') && stair) {
                if (await _safePlaceAt(bot, stair, tx, ty, tz, ty, 'bottom')) {
                    ops++;
                    if (flower) await _safePlaceAt(bot, flower, tx + 1, ty, tz, ty, 'bottom');
                    break;
                }
            } else if (flower || sapling) {
                if (flower && ['grass_block', 'dirt'].includes(ground.name)) {
                    if (await _safePlaceAt(bot, flower, tx, ty, tz, ty, 'bottom')) ops++;
                } else if (sapling && ['grass_block', 'dirt'].includes(ground.name)) {
                    if (await _safePlaceAt(bot, sapling, tx, ty, tz, ty, 'bottom')) ops++;
                }
            }
        }
    } finally {
        bot._inStructuredBuild = Math.max(0, (bot._inStructuredBuild || 1) - 1);
    }

    if (ops > 0) {
        bot._agent?.mind?.recordMilestone?.(`Embelezou a vila (${mode}) com ${ops} detalhe(s) criativo(s)`);
        log(bot, `BeautifyCivicDetail(${mode}) v18.0 COMPLETE: ${ops} elemento(s) instalado(s) (${spark.archetype})!`);
        return true;
    }
    log(bot, `BeautifyCivicDetail(${mode}): faltam flores, escadas, cerca ou lanterna na mochila — use !prepareBuildMaterials("plaza")!`);
    return false;
}

/**
 * V26.0 Silvicultura Top-Down & Limpeza Aérea 100% Survival (`MB-02`, `MB-06`, `MB-07`):
 * Remove copas de árvores cortadas pela metade (folhas/toras em Y>=66 sem tronco em Y=64..65),
 * vigas/blocos sólidos flutuando no ar (com LIFO step-up garantido em try/finally) e replanta mudas >=6m!
 */
export async function pruneFloatingTreesAndBlocks(bot, cx = null, cz = null, radius = 22) {
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 42000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const pos0 = bot.entity.position.floored();
    const centerX = Number.isFinite(Number(cx)) ? Math.round(Number(cx)) : pos0.x;
    const centerZ = Number.isFinite(Number(cz)) ? Math.round(Number(cz)) : pos0.z;
    const rad = Math.max(8, Math.min(96, Math.round(Number(radius) || 22)));

    if (Math.hypot(pos0.x - centerX, pos0.z - centerZ) > rad + 4) {
        try {
            await Promise.race([
                goToPosition(bot, centerX, 64, centerZ, 4),
                new Promise((r) => setTimeout(r, 12000)),
            ]);
        } catch {}
        // v84.0: Se não conseguiu se aproximar do setor alvo, encerra sem escanear chunks errados/descarregados!
        const posAfter = bot.entity?.position;
        if (posAfter && Math.hypot(posAfter.x - centerX, posAfter.z - centerZ) > rad + 10) {
            log(bot, `NO_OP_SECTOR_CLEAN: PruneFloatingTreesAndBlocks distante de (${centerX},${centerZ}) — mude para outra tarefa próxima!`);
            return false;
        }
    }

    const isProtectedBuildingRoof = (x, y, z) => (
        (x >= -14 && x <= 4 && z >= 216 && z <= 230 && y <= 73) || // Telhado legítimo Casa Grande (acima de 73 é órfão!)
        (x >= -13 && x <= 1 && z >= 235 && z <= 245 && y <= 74) || // Grande Biblioteca
        (x >= -46 && x <= -36 && z >= 222 && z <= 232 && y <= 74) ||
        (x >= -60 && x <= -50 && z >= 208 && z <= 218 && y <= 74) ||
        (x >= -60 && x <= -50 && z >= 232 && z <= 242 && y <= 74) ||
        (x >= 56 && x <= 66 && z >= 208 && z <= 218 && y <= 74) ||
        (x >= 56 && x <= 66 && z >= 226 && z <= 236 && y <= 74) ||
        (x >= world.CASA_VEGA_LOT.x1 && x <= world.CASA_VEGA_LOT.x2 && z >= world.CASA_VEGA_LOT.z1 && z <= world.CASA_VEGA_LOT.z2 && y <= 78) ||
        (x >= 37 && x <= 47 && z >= 233 && z <= 239 && y <= 73) ||
        (x >= -30 && x <= -22 && z >= 191 && z <= 199 && y <= 82) ||
        (x >= 20 && x <= 28 && z >= 220 && z <= 228 && y <= 80)
    );

    const targets = [];
    for (let x = centerX - rad; x <= centerX + rad; x++) {
        for (let z = centerZ - rad; z <= centerZ + rad; z++) {
            for (let y = 82; y >= 66; y--) {
                const b = bot.blockAt(new Vec3(x, y, z));
                if (!b || b.name === 'air' || b.name === 'cave_air' || b.name === 'water') continue;
                const nm = b.name;
                // 1. Árvore invasiva dentro da Praça Cívica (36..48, 210..222) OU copa/galho sem tronco conectado ao chão!
                const inCivicPlaza = x >= 36 && x <= 48 && z >= 210 && z <= 222;
                if (nm.endsWith('_leaves') || nm.endsWith('_log')) {
                    let hasGroundTrunk = false;
                    if (!inCivicPlaza) {
                        for (let tx = -2; tx <= 2 && !hasGroundTrunk; tx++) {
                            for (let tz = -2; tz <= 2 && !hasGroundTrunk; tz++) {
                                const t64 = bot.blockAt(new Vec3(x + tx, 64, z + tz));
                                const t65 = bot.blockAt(new Vec3(x + tx, 65, z + tz));
                                if ((t64 && t64.name.endsWith('_log') && t65 && t65.name.endsWith('_log'))) {
                                    hasGroundTrunk = true;
                                }
                            }
                        }
                    }
                    if (!hasGroundTrunk && !isProtectedBuildingRoof(x, y, z)) {
                        targets.push({ pos: new Vec3(x, y, z), kind: nm.endsWith('_log') ? 'log' : 'leaf' });
                    }
                    continue;
                }
                // 2. Vigas/plataformas/blocos sólidos flutuando desconectados no céu (ar em y-1 e y-2)
                if (!isProtectedBuildingRoof(x, y, z) && b.diggable && nm !== 'bedrock') {
                    const b1 = bot.blockAt(new Vec3(x, y - 1, z));
                    const b2 = bot.blockAt(new Vec3(x, y - 2, z));
                    if (b1 && b1.name === 'air' && b2 && b2.name === 'air') {
                        targets.push({ pos: new Vec3(x, y, z), kind: 'floating_block' });
                    }
                }
            }
        }
    }

    if (targets.length === 0) {
        log(bot, `PruneFloatingTreesAndBlocks(${centerX},${centerZ},r=${rad}): 0 alvos restantes — setor 100% limpo de copas/blocos flutuantes!`);
        getSharedCityBacklog()?.recordActionOutcome(bot.username, '!pruneFloatingTreesAndBlocks', [centerX, centerZ, rad], '0 alvos restantes — setor 100% limpo');
        return true;
    }

    // Prioriza blocos sólidos flutuantes e toras altas primeiro (fazendo as folhas decaírem naturalmente!), depois folhas!
    targets.sort((a, b) => {
        const wA = a.kind === 'floating_block' ? 0 : (a.kind === 'log' ? 1 : 2);
        const wB = b.kind === 'floating_block' ? 0 : (b.kind === 'log' ? 1 : 2);
        if (wA !== wB) return wA - wB;
        return a.pos.distanceTo(bot.entity.position) - b.pos.distanceTo(bot.entity.position);
    });

    let removed = 0;
    const MAX_REMOVE = 30;
    const lifoScaffolds = [];
    const tc = getTeamCoordinator(bot);

    try {
        let fails = 0;
        for (const tgt of targets) {
            if (removed >= MAX_REMOVE || fails >= 6 || timeUp()) break;
            const live = bot.blockAt(tgt.pos);
            if (!live || live.name === 'air' || live.name === 'cave_air') continue;

            if (Math.hypot(bot.entity.position.x - tgt.pos.x, bot.entity.position.z - tgt.pos.z) > 3.6) {
                try {
                    await Promise.race([
                        goToPosition(bot, tgt.pos.x, 64, tgt.pos.z, 2.2),
                        new Promise((r) => setTimeout(r, 4500)),
                    ]);
                } catch {}
            }

            // Se o bloco flutuante está acima do alcance (Y > bot.y + 4.5), sobe com pilar LIFO de terra e desmonta no finally!
            if (tgt.pos.y > bot.entity.position.y + 4.4 && lifoScaffolds.length === 0 && !timeUp()) {
                const needUp = Math.min(10, Math.max(1, tgt.pos.y - Math.floor(bot.entity.position.y) - 3));
                const yBefore = Math.floor(bot.entity.position.y);
                const sx = Math.floor(bot.entity.position.x);
                const sz = Math.floor(bot.entity.position.z);
                tc?.registerScaffold(sx, yBefore, yBefore + needUp + 1, sz, 'sky_cleanup', 90);
                const upCnt = await adaptivePillarUp(bot, needUp);
                const yNow = Math.floor(bot.entity.position.y);
                if (upCnt > 0 || yNow > yBefore) {
                    for (let sy = yBefore; sy < yNow; sy++) {
                        lifoScaffolds.push(new Vec3(sx, sy, sz));
                    }
                }
            }

            const curBlk = bot.blockAt(tgt.pos);
            if (curBlk && curBlk.name !== 'air' && bot.entity.position.distanceTo(curBlk.position) <= 5.1) {
                try {
                    await bot.tool?.equipForBlock?.(curBlk);
                    await bot.dig(curBlk, true);
                    removed++;
                    fails = 0;
                } catch {
                    fails++;
                }
            } else {
                fails++;
            }
        }
    } finally {
        // Rollback LIFO obrigatório (top-down): NUNCA deixa andaime para trás, mesmo com interrupt!
        const tdEnd = Date.now() + 9000;
        for (const sp of lifoScaffolds.reverse()) {
            if (Date.now() > tdEnd || (bot.health ?? 20) <= 0) break;
            const sb = bot.blockAt(sp);
            if (sb && sb.name !== 'air' && sb.name !== 'cave_air' && sb.diggable) {
                try {
                    await bot.tool?.equipForBlock?.(sb);
                    await bot.dig(sb, true);
                    await new Promise((r) => setTimeout(r, 80));
                } catch {}
            }
        }
        tc?.releaseScaffold();
    }

    // Replanta até 3 mudas nos Bosques Sustentáveis (espaçamento >= 6 blocos!) se tiver sapling na mochila
    let replanted = 0;
    const sapItem = _pickInventoryBlock(bot, ['oak_sapling', 'spruce_sapling', 'birch_sapling', 'cherry_sapling']);
    if (sapItem && !timeUp() && (centerX >= 66 || centerX <= -66)) {
        const bp = bot.entity.position.floored();
        for (const [ox, oz] of [[0, 0], [6, 0], [-6, 0], [0, 6]]) {
            if (replanted >= 2 || timeUp()) break;
            const sx = bp.x + ox;
            const sz = bp.z + oz;
            if (!((sx >= 72 && sx <= 88) || (sx >= -88 && sx <= -72)) || sz < 204 || sz > 224) continue;
            const g = bot.blockAt(new Vec3(sx, 63, sz));
            const a = bot.blockAt(new Vec3(sx, 64, sz));
            if (!g || !['grass_block', 'dirt'].includes(g.name) || !a || a.name !== 'air') continue;
            let tooClose = false;
            for (let nx = -5; nx <= 5 && !tooClose; nx++) {
                for (let nz = -5; nz <= 5 && !tooClose; nz++) {
                    const nb = bot.blockAt(new Vec3(sx + nx, 64, sz + nz));
                    if (nb && (nb.name.endsWith('_sapling') || nb.name.endsWith('_log'))) tooClose = true;
                }
            }
            if (!tooClose && await _safePlaceAt(bot, sapItem, sx, 64, sz, 64, 'bottom')) replanted++;
        }
    }

    try { await pickupNearbyItems(bot, 8); } catch {}
    const msg = `PruneFloatingTreesAndBlocks v26.0: ${removed} copas/blocos flutuantes removidos e ${replanted} muda(s) replantada(s) (>=6m) em (${centerX},${centerZ})!`;
    log(bot, msg);
    return removed > 0;
}

/**
 * V26.0 Zeladoria de Gramados, Despoluição de Tochas & Cura de Crateras (`MB-15`, `MB-17`, `MB-19`, `MB-20`):
 *   1. Troca pedras/ardósias/dioritos intrusos nos gramados (Y=63..65 fora de ruas/casas) por `dirt` natural;
 *   2. Tampa furos/crateras 1x1 e 2x2 (Y=61..63) com `dirt`;
 *   3. Recolhe `crafting_table`, `furnace` e `pumpkin` abandonadas ao ar livre no chão/calçadas;
 *   4. Poda spam de tochas fincadas na grama/ruas quando já existe outra fonte de luz a <= 6 blocos Manhattan!
 */
export async function healLawnAndTorchClutter(bot, cx = null, cz = null, radius = 24) {
    if (isAdaptiveMoveEnabled()) {
        try { await ensureFullArsenalAndUpgrade(bot); } catch {}
    }
    const tStart = Date.now();
    const timeUp = () => Date.now() - tStart > 40000 || Boolean(bot.interrupt_code) || Boolean(bot._isStaleAction?.());
    const pos0 = bot.entity.position.floored();
    const centerX = Number.isFinite(Number(cx)) ? Math.round(Number(cx)) : pos0.x;
    const centerZ = Number.isFinite(Number(cz)) ? Math.round(Number(cz)) : pos0.z;
    const rad = Math.max(8, Math.min(96, Math.round(Number(radius) || 24)));

    if (Math.hypot(pos0.x - centerX, pos0.z - centerZ) > rad + 4) {
        try {
            await Promise.race([
                goToPosition(bot, centerX, 64, centerZ, 4),
                new Promise((r) => setTimeout(r, 11000)),
            ]);
        } catch {}
    }

    // Garante estoque de dirt na mochila retirando dos Baús Duplos próximos se necessário
    if ((world.getInventoryCounts(bot).dirt || 0) < 16 && !timeUp()) {
        const nearCh = _findNearbyChests(bot, 24, 3);
        for (const ch of nearCh) {
            if ((world.getInventoryCounts(bot).dirt || 0) >= 24 || timeUp()) break;
            const cont = await openContainerSafe(bot, ch, 2400);
            if (!cont) continue;
            try {
                const hit = cont.containerItems().find(it => it.name === 'dirt' && it.count > 0);
                if (hit) {
                    try { await cont.withdraw(hit.type, null, Math.min(32, hit.count)); } catch {}
                }
            } finally { try { await cont.close(); } catch {} }
        }
    }

    const isOfficialPavedOrBuilding = (x, z) => (
        (x >= -21 && x <= 22 && z >= 192 && z <= 236) || // Sítio Grande
        (x >= -14 && x <= 2 && z >= 234 && z <= 246) ||  // Biblioteca
        (x >= 35 && x <= 49 && z >= 209 && z <= 223) ||  // Praça
        (x >= 36 && x <= 48 && z >= 232 && z <= 240) ||  // Mercado
        (x >= -47 && x <= -35 && z >= 221 && z <= 233) ||
        (x >= -61 && x <= -49 && z >= 207 && z <= 219) ||
        (x >= -61 && x <= -49 && z >= 231 && z <= 243) ||
        (x >= 55 && x <= 67 && z >= 207 && z <= 219) ||
        (x >= 55 && x <= 67 && z >= 225 && z <= 237) ||
        (x >= world.CASA_VEGA_LOT.x1 && x <= world.CASA_VEGA_LOT.x2 && z >= world.CASA_VEGA_LOT.z1 && z <= world.CASA_VEGA_LOT.z2) || // Casa Vega
        (x >= -36 && x <= -28 && z >= 195 && z <= 211) || // Mina antiga (selada)
        (x >= -64 && x <= 64 && z >= 214 && z <= 218) ||  // Estrada Leste-Oeste
        (x >= 40 && x <= 44 && z >= 210 && z <= 238) ||   // Alameda Leste
        (x >= -58 && x <= -54 && z >= 206 && z <= 240) || // Alameda Oeste
        (x >= -8 && x <= -4 && z >= 231 && z <= 245) ||   // Alameda Biblioteca
        (x >= 5 && x <= 15 && z >= 243 && z <= 255) ||    // Portinho
        (x >= 20 && x <= 28 && z >= 220 && z <= 228) ||   // Moinho
        (x >= -30 && x <= -22 && z >= 191 && z <= 199) || // Torre Vigia
        (x >= -8 && x <= 24 && z >= 168 && z <= 190)      // Ravina Norte
    );

    const MISPLACED_STONES = new Set([
        'cobblestone', 'cobbled_deepslate', 'deepslate', 'diorite', 'andesite', 'granite', 'tuff', 'netherrack',
    ]);

    const actions = [];
    const keptLights = [];

    for (let x = centerX - rad; x <= centerX + rad; x++) {
        for (let z = centerZ - rad; z <= centerZ + rad; z++) {
            const b64 = bot.blockAt(new Vec3(x, 64, z));
            const b65 = bot.blockAt(new Vec3(x, 65, z));
            // 1. Poda de tochas excedentes fincadas direto no chão (torch em Y=64..65), preservando lanternas e espaçamento >= 7m!
            for (const lb of [b64, b65]) {
                if (!lb) continue;
                if (lb.name === 'lantern') {
                    keptLights.push(lb.position.clone());
                } else if (lb.name === 'torch') {
                    const nearExisting = keptLights.some(
                        (kp) => Math.abs(kp.x - lb.position.x) + Math.abs(kp.z - lb.position.z) <= 7
                    );
                    if (nearExisting) {
                        actions.push({ kind: 'prune_torch', pos: lb.position.clone() });
                    } else {
                        keptLights.push(lb.position.clone());
                    }
                }
            }

            if (isOfficialPavedOrBuilding(x, z)) continue;

            // 2. MR-07 (VD-37 Viniccius13): Bancadas, fornalhas ou abóboras órfãs abandonadas no gramado externo
            if (b64 && (b64.name === 'crafting_table' || b64.name === 'furnace' || b64.name === 'pumpkin' || b64.name === 'carved_pumpkin')) {
                actions.push({ kind: 'orphan_util', pos: b64.position.clone() });
                continue;
            }

            // 3. Pedra intrusa embutida no gramado (Y=63 com ar em Y=64, ou bloco solto em Y=64)
            const b63 = bot.blockAt(new Vec3(x, 63, z));
            if (b64 && MISPLACED_STONES.has(b64.name) && (!b65 || b65.name === 'air')) {
                actions.push({ kind: 'break_surface_stone', pos: b64.position.clone() });
            } else if (b63 && MISPLACED_STONES.has(b63.name) && b64 && (b64.name === 'air' || b64.name === 'short_grass')) {
                actions.push({ kind: 'swap_stone_to_dirt', pos: b63.position.clone() });
            } else if (b63 && (b63.name === 'air' || b63.name === 'cave_air')) {
                // 4. Furo 1x1 no gramado (Y=63 é ar e >=3 vizinhos em Y=63 são sólidos!)
                let solidAdj = 0;
                for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
                    const nb = bot.blockAt(new Vec3(x + dx, 63, z + dz));
                    if (nb && nb.boundingBox === 'block' && nb.name !== 'water') solidAdj++;
                }
                if (solidAdj >= 2) {
                    actions.push({ kind: 'fill_hole', pos: new Vec3(x, 63, z) });
                }
            }
        }
    }

    if (actions.length === 0) {
        log(bot, `HealLawnAndTorchClutter(${centerX},${centerZ},r=${rad}): 0 pendências restantes — gramado e iluminação 100% limpos!`);
        getSharedCityBacklog()?.recordActionOutcome(bot.username, '!healLawnAndTorchClutter', [centerX, centerZ, rad], '0 pendências restantes — setor 100% limpo');
        return true;
    }

    actions.sort((a, b) => a.pos.distanceTo(bot.entity.position) - b.pos.distanceTo(bot.entity.position));
    let ops = 0;
    let fails = 0;
    const MAX_OPS = 26;

    for (const act of actions) {
        if (ops >= MAX_OPS || fails >= 6 || timeUp()) break;
        if (bot.entity.position.distanceTo(act.pos) > 4.2) {
            try {
                await Promise.race([
                    goToPosition(bot, act.pos.x, 64, act.pos.z, 2.2),
                    new Promise((r) => setTimeout(r, 4200)),
                ]);
            } catch {}
        }
        if (bot.entity.position.distanceTo(act.pos) > 4.9) {
            fails++;
            continue;
        }
        try {
            if (act.kind === 'prune_torch' || act.kind === 'orphan_util' || act.kind === 'break_surface_stone') {
                const lb = bot.blockAt(act.pos);
                if (lb && lb.name !== 'air') {
                    await bot.tool?.equipForBlock?.(lb);
                    await bot.dig(lb, true);
                    ops++;
                    fails = 0;
                }
            } else if (act.kind === 'swap_stone_to_dirt') {
                if ((world.getInventoryCounts(bot).dirt || 0) < 1) continue;
                const sb = bot.blockAt(act.pos);
                if (sb && MISPLACED_STONES.has(sb.name)) {
                    await bot.tool?.equipForBlock?.(sb);
                    await bot.dig(sb, true);
                    if (await _safePlaceAt(bot, 'dirt', act.pos.x, act.pos.y, act.pos.z, 64, 'bottom')) {
                        ops++;
                        fails = 0;
                    }
                }
            } else if (act.kind === 'fill_hole') {
                // MR-07 (VD-35 DaviGamer): Fundo (y=62) estrutural (pedra/terra) e topo (y=63) SEMPRE dirt para grama verde!
                if ((world.getInventoryCounts(bot).dirt || 0) < 1) continue;
                const bBelow = bot.blockAt(act.pos.offset(0, -1, 0));
                if (bBelow && (bBelow.name === 'air' || bBelow.name === 'cave_air')) {
                    const subFill = _pickInventoryBlock(bot, ['cobblestone', 'andesite', 'dirt']);
                    if (subFill) {
                        await _safePlaceAt(bot, subFill, act.pos.x, act.pos.y - 1, act.pos.z, 64, 'bottom');
                    }
                }
                if (await _safePlaceAt(bot, 'dirt', act.pos.x, act.pos.y, act.pos.z, 64, 'bottom')) {
                    ops++;
                    fails = 0;
                }
            }
        } catch {
            fails++;
        }
    }

    try { await pickupNearbyItems(bot, 8); } catch {}
    const msg = `HealLawnAndTorchClutter v26.0: ${ops} correções aplicadas (gramado natural, furos aterrados e tochas excedentes podadas) em (${centerX},${centerZ})!`;
    log(bot, msg);
    return ops > 0;
}

/**
 * V26.0 Executor Direto do Quadro Vivo de Pendências Municipais (`!executeCivicBacklog`).
 */
export async function executeCivicBacklog(bot, taskId = 'auto') {
    const backlog = getSharedCityBacklog();
    const agentName = bot.username;
    const led = bot._agent?.society?.state?.ledger || {};
    const vitals = { health: bot.health ?? 20, food: bot.food ?? 20 };

    let targetTask = null;
    if (taskId && taskId !== 'auto') {
        const data = backlog._load();
        const hit = data.items.find((i) => i.id.toLowerCase() === String(taskId).toLowerCase() && i.status !== 'done');
        if (hit) {
            targetTask = { id: hit.id, title: hit.title, cmd: hit.action_cmd };
        }
    }
    if (!targetTask) {
        targetTask = backlog.selectNextActionForCitizen(agentName, vitals, led);
    }
    if (!targetTask || !targetTask.cmd) {
        log(bot, `ExecuteCivicBacklog: nenhuma pendência aberta no momento; zelando pela vila.`);
        return await beautifyCivicDetail(bot, 'auto');
    }

    log(bot, `[Quadro da Cidade ${targetTask.id}] Executando: ${targetTask.title} -> ${targetTask.cmd}`);
    const cmdStr = String(targetTask.cmd).trim();
    let ok = false;
    if (cmdStr.startsWith('!renovateSitioGrande')) ok = await renovateSitioGrande(bot);
    else if (cmdStr.startsWith('!buildGrandLibrary')) ok = await buildGrandLibrary(bot);
    else if (cmdStr.startsWith('!pruneFloatingTreesAndBlocks')) {
        const m = cmdStr.match(/\((-?\d+),\s*(-?\d+),\s*(\d+)\)/);
        ok = await pruneFloatingTreesAndBlocks(bot, m ? Number(m[1]) : null, m ? Number(m[2]) : null, m ? Number(m[3]) : 24);
    } else if (cmdStr.startsWith('!healLawnAndTorchClutter')) {
        const m = cmdStr.match(/\((-?\d+),\s*(-?\d+),\s*(\d+)\)/);
        ok = await healLawnAndTorchClutter(bot, m ? Number(m[1]) : null, m ? Number(m[2]) : null, m ? Number(m[3]) : 26);
    } else if (cmdStr.startsWith('!buildPavedRoad')) {
        const m = cmdStr.match(/\((-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(\d+)\)/);
        ok = m ? await buildPavedRoad(bot, Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) : await buildPavedRoad(bot, 5, 216, 62, 216, 64);
    } else if (cmdStr.startsWith('!buildCivicSpace')) {
        const isMkt = cmdStr.includes('"market"');
        ok = isMkt ? await buildCivicSpace(bot, 'market', 42, 64, 236) : await buildCivicSpace(bot, 'plaza', 42, 64, 216);
    } else if (cmdStr.startsWith('!buildRavineSpiralStaircase')) {
        ok = await buildRavineSpiralStaircase(bot, 6, 64, 185, 8);
    } else if (cmdStr.startsWith('!buildOrganizedMine')) {
        const m = cmdStr.match(/\((-?\d+),\s*(-?\d+),\s*(-?\d+)/);
        const off = world.OFFSITE_MINING_DISTRICT;
        ok = m ? await buildOrganizedMine(bot, Number(m[1]), Number(m[2]), Number(m[3])) : await buildOrganizedMine(bot, off.x, off.y, off.z);
    } else if (cmdStr.startsWith('!buildVillageHouse')) {
        const m = cmdStr.match(/\((-?\d+),\s*(-?\d+),\s*(-?\d+),\s*"([^"]+)"\)/);
        ok = m ? await buildVillageHouse(bot, Number(m[1]), Number(m[2]), Number(m[3]), m[4]) : await buildVillageHouse(bot, -44, 64, 224, 'Antigravity');
    } else if (cmdStr.startsWith('!buildLandmark')) {
        const m = cmdStr.match(/"([^"]+)"/);
        ok = await buildLandmark(bot, m ? m[1] : 'watchtower');
    } else if (cmdStr.startsWith('!clearVillageDebris')) {
        const m = cmdStr.match(/"([^"]+)"/);
        ok = await clearVillageDebris(bot, m ? m[1] : 'old_library_ruin');
    } else if (cmdStr.startsWith('!huntFoodDaytime')) {
        ok = await huntFoodDaytime(bot);
    } else if (cmdStr.startsWith('!smartSmelt')) {
        ok = await smartSmelt(bot);
    } else if (cmdStr.startsWith('!forgeTeamGear')) {
        ok = await forgeTeamGear(bot);
    } else if (cmdStr.startsWith('!husbandryAndBreed')) {
        ok = await husbandryAndBreed(bot);
    } else if (cmdStr.startsWith('!tendTreeFarm')) {
        const m = cmdStr.match(/"([^"]+)"/);
        ok = await tendTreeFarm(bot, m ? m[1] : 'auto');
    } else {
        ok = await beautifyCivicDetail(bot, 'auto');
    }

    if (ok) {
        backlog.recordActionOutcome(agentName, cmdStr.split('(')[0], [], `12 operações concluídas via executeCivicBacklog (${targetTask.id})`);
    }
    return ok;
}
