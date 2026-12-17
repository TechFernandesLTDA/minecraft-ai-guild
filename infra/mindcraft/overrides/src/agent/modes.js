import * as skills from './library/skills.js';
import * as world from './library/world.js';
import * as mc from '../utils/mcdata.js';
import settings from './settings.js'
import convoManager from './conversation.js';
import { getAdaptiveNav, getGearTierScore, isAdaptiveMoveEnabled, swimShoreEscape } from './adaptive_nav.js';
import { getDecisionEngine } from './decision_engine.js';
import { getTeamCoordinator } from './team_coordinator.js';

async function say(agent, message) {
    agent.bot.modes.behavior_log += message + '\n';
    // V23.0 Modo Silencioso: em modo cooperativo adaptativo, modos reflexivos (Picking up item, Fighting, Destravando...)
    // NÃO poluem o chat público do Minecraft — ficam apenas no behavior_log interno!
    if (isAdaptiveMoveEnabled()) return;
    if (agent.shut_up || !settings.narrate_behavior) return;
    agent.openChat(message);
}

// a mode is a function that is called every tick to respond immediately to the world
// it has the following fields:
// on: whether 'update' is called every tick
// active: whether an action has been triggered by the mode and hasn't yet finished
// paused: whether the mode is paused by another action that overrides the behavior (eg followplayer implements its own self defense)
// update: the function that is called every tick (if on is true)
// when a mode is active, it will trigger an action to be performed but won't wait for it to return output

// the order of this list matters! first modes will be prioritized
// while update functions are async, they should *not* be awaited longer than ~100ms as it will block the update loop
// to perform longer actions, use the execute function which won't block the update loop
const modes_list = [
    {
        name: 'self_preservation',
        description: 'Respond to drowning, burning, and damage at low health. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        fall_blocks: ['sand', 'gravel', 'concrete_powder'], // includes matching substrings like 'sandstone' and 'red_sand'
        update: async function (agent) {
            const bot = agent.bot;
            const nav = getAdaptiveNav(bot);
            let block = bot.blockAt(bot.entity.position);
            let blockAbove = bot.blockAt(bot.entity.position.offset(0, 1, 0));
            if (!block) block = {name: 'air'}; // hacky fix when blocks are not loaded
            if (!blockAbove) blockAbove = {name: 'air'};
            const isFallingAbove = nav
                ? (blockAbove.name === 'sand' || blockAbove.name === 'red_sand' || blockAbove.name === 'gravel' || blockAbove.name.endsWith('concrete_powder'))
                : this.fall_blocks.some(name => blockAbove.name.includes(name));
            if (blockAbove.name === 'water') {
                if (nav && bot.oxygenLevel !== undefined && bot.oxygenLevel <= 11) {
                    nav.recordHazard(bot.entity.position, 'drown_risk', 50);
                    execute(this, agent, async () => {
                        say(agent, 'Preciso subir para respirar!');
                        await swimShoreEscape(bot, 4200);
                    });
                } else if (!bot.pathfinder.goal) {
                    bot.setControlState('jump', true);
                }
            }
            else if (isFallingAbove) {
                execute(this, agent, async () => {
                    // Melhoria #13b (Baritone Auto-Desenterramento Anti-Sufocamento apenas p/ blocos de gravidade):
                    // Se cascalho/areia caiu na cabeça do bot fora da zona protegida da casa, escava antes de andar!
                    const headNow = bot.blockAt(bot.entity.position.offset(0, 1, 0));
                    const headFalling = headNow && (
                        headNow.name === 'sand' || headNow.name === 'red_sand' ||
                        headNow.name === 'gravel' || headNow.name?.endsWith('concrete_powder')
                    );
                    if (getAdaptiveNav(bot) && headFalling && headNow.diggable && !nav?.isProtectedHomeBlock(headNow.position)) {
                        try {
                            bot.pathfinder?.stop?.();
                            await bot.tool.equipForBlock(headNow);
                            await bot.dig(headNow, true);
                        } catch {}
                    }
                    await skills.moveAway(bot, 3);
                });
            }
            else if (block.name === 'lava' || block.name === 'fire' ||
                blockAbove.name === 'lava' || blockAbove.name === 'fire') {
                say(agent, 'I\'m on fire!');
                // if you have a water bucket, use it
                let waterBucket = bot.inventory.findInventoryItem('water_bucket');
                if (waterBucket) {
                    execute(this, agent, async () => {
                        let success = await skills.placeBlock(bot, 'water_bucket', block.position.x, block.position.y, block.position.z);
                        if (success) say(agent, 'Placed some water, ahhhh that\'s better!');
                    });
                }
                else {
                    execute(this, agent, async () => {
                        let waterBucket = bot.inventory.findInventoryItem('water_bucket');
                        if (waterBucket) {
                            let success = await skills.placeBlock(bot, 'water_bucket', block.position.x, block.position.y, block.position.z);
                            if (success) say(agent, 'Placed some water, ahhhh that\'s better!');
                            return;
                        }
                        let nearestWater = world.getNearestBlock(bot, 'water', 20);
                        if (nearestWater) {
                            const pos = nearestWater.position;
                            let success = await skills.goToPosition(bot, pos.x, pos.y, pos.z, 0.2);
                            if (success) say(agent, 'Found some water, ahhhh that\'s better!');
                            return;
                        }
                        await skills.moveAway(bot, 5);
                    });
                }
            }
            else if (Date.now() - bot.lastDamageTime < 3000 && (bot.health < 5 || bot.lastDamageTaken >= bot.health)) {
                const nav = getAdaptiveNav(bot);
                const curActNow = String(agent.actions?.currentActionLabel || '');
                const closeHostileAny = world.getNearestEntityWhere(bot, e => mc.isHostile(e), 8);
                // V25.4: Jamais interromper craft de comida, consumo ou subida à superfície por tick de fome (sem monstro hostil perto)!
                if (nav && !closeHostileAny && /craftRecipe|consume|goToSurface|pillarUp|goToBed/i.test(curActNow)) {
                    return;
                }
                if (nav && !closeHostileAny && bot.food <= 6) {
                    const foods = ['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'bread', 'baked_potato', 'golden_carrot', 'carrot', 'apple'];
                    const food = bot.inventory.items().find(it => foods.includes(it.name));
                    const bagCounts = world.getInventoryCounts(bot);
                    if (food || ((bagCounts.wheat || 0) >= 3 && (bagCounts.crafting_table || 0) >= 1)) {
                        execute(this, agent, async () => {
                            if (food) {
                                try { await skills.consume(bot, food.name); } catch {}
                            } else {
                                try {
                                    if (await skills.craftRecipe(bot, 'bread', 1)) {
                                        await skills.consume(bot, 'bread');
                                    }
                                } catch {}
                            }
                        });
                        return;
                    }
                }
                if (nav && nav.isProtectedHomeBlock(bot.entity.position)) {
                    // Dentro de casa fechada, correr 20m bate na parede! Termina o combate se armado e come logo em seguida.
                    const hasWeapon = bot.inventory.items().some(
                        it => it.name.includes('sword') || (it.name.includes('axe') && !it.name.includes('pickaxe'))
                    );
                    const closeHostile = world.getNearestEntityWhere(bot, e => mc.isHostile(e), 5);
                    if (!closeHostile) {
                        const foods = ['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'bread', 'baked_potato', 'apple'];
                        const food = bot.inventory.items().find(it => foods.includes(it.name));
                        if (food && bot.food < 20) {
                            execute(this, agent, async () => {
                                try { await skills.consume(bot, food.name); } catch {}
                            });
                        }
                        return;
                    }
                    if (hasWeapon && closeHostile) {
                        if (agent.actions?.currentActionLabel === 'mode:self_defense') return;
                        execute(this, agent, async () => {
                            await skills.defendSelf(bot, 5);
                            const foods = ['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'bread', 'apple'];
                            const food = bot.inventory.items().find(it => foods.includes(it.name));
                            if (food && bot.food < 20) {
                                try { await skills.consume(bot, food.name); } catch {}
                            }
                        });
                        return;
                    }
                }
                say(agent, 'I\'m dying!');
                execute(this, agent, async () => {
                    await skills.moveAway(bot, 20);
                    if (nav && bot.food < 20) {
                        const foods = ['cooked_porkchop', 'cooked_beef', 'bread', 'cooked_mutton', 'cooked_chicken', 'apple', 'porkchop', 'beef', 'mutton'];
                        const food = bot.inventory.items().find(it => foods.includes(it.name));
                        if (food) {
                            try { await skills.consume(bot, food.name); } catch {}
                        }
                    }
                });
            }
            else if (nav && !bot.isSleeping && !bot._autoEatingNow && (Date.now() - (bot._lastAutoEatMs || 0) > 12000) && ((bot.food ?? 20) <= 14 || ((bot.health ?? 20) <= 15 && (bot.food ?? 20) < 20))) {
                const closeThreat = world.getNearestEntityWhere(bot, e => mc.isHostile(e) && e.position.distanceTo(bot.entity.position) < 4.5, 5);
                if (!closeThreat) {
                    const safeFoods = ['cooked_porkchop', 'cooked_beef', 'cooked_mutton', 'cooked_chicken', 'cooked_salmon', 'cooked_cod', 'bread', 'baked_potato', 'golden_carrot', 'apple', 'carrot', 'sweet_berries', 'melon_slice'];
                    const foodItem = safeFoods.map(nm => bot.inventory.items().find(it => it.name === nm)).find(Boolean);
                    if (foodItem) {
                        bot._autoEatingNow = true;
                        bot._lastAutoEatMs = Date.now();
                        execute(this, agent, async () => {
                            try {
                                await bot.equip(foodItem, 'hand');
                                await bot.consume();
                                say(agent, `Comi ${foodItem.name} preventivamente para recuperar energia!`);
                            } catch {} finally {
                                bot._autoEatingNow = false;
                            }
                        });
                        return;
                    }
                }
            }
            else if (agent.isIdle()) {
                bot.clearControlStates(); // clear jump if not in danger or doing anything else
            }
        }
    },
    {
        name: 'night_sleep',
        description: 'Mandatory Guild night curfew: when night falls, all agents go home and sleep in their own personal bed until morning.',
        interrupts: [
            'action:mineResourcesExpedition',
            'action:patrolAndLightPerimeter',
            'action:cleanFloatingCanopiesAndTerrain',
            'action:buildCommunityFarm',
            'action:huntFoodDaytime',
            'action:collectBlocks',
            'action:forgeTeamGear',
            'action:organizeGuildDoubleChests',
            'action:craftGuildComfortAndBeds',
        ],
        on: true,
        active: false,
        last_attempt: 0,
        update: async function (agent) {
            const bot = agent.bot;
            if (!getAdaptiveNav(bot)) return;
            const worldId = process.env.MINDCRAFT_WORLD_ID || '';
            const isSitioEstate = worldId === 'coop_26_3';
            if (!isSitioEstate && worldId !== 'portal_world') return;
            if (bot.isSleeping || getDecisionEngine(bot)?._turnBusy) return;
            const tc = getTeamCoordinator(bot);
            if (tc?.hasActiveScaffold() && (bot.time?.timeOfDay ?? 0) < 12900) {
                if (!this._scaffoldGraceStart) this._scaffoldGraceStart = Date.now();
                if (Date.now() - this._scaffoldGraceStart < 4500) return;
            } else {
                this._scaffoldGraceStart = 0;
            }
            const curAct = agent.actions?.currentActionLabel || '';
            if (/night_sleep|goToBed|runPlan|goToCoordinates|consume|self_preservation/i.test(curAct)) return;
            if (!skills.isSleepableNight(bot) && (bot.time?.timeOfDay ?? 0) < 12100) return;
            if (Date.now() - this.last_attempt < 34000) return;

            const closeGroundEnemy = world.getNearestEntityWhere(
                bot,
                e => mc.isHostile(e) && e.name !== 'phantom' && e.position.distanceTo(bot.entity.position) < 3.5,
                4
            );
            if (closeGroundEnemy && curAct === 'mode:self_defense') return;

            if (!isSitioEstate) {
                const nearBeds = bot.findBlocks({
                    matching: blk => Boolean(blk?.name?.includes('_bed')),
                    maxDistance: 36,
                    count: 1,
                });
                if (nearBeds.length === 0) return;
                this.last_attempt = Date.now();
                say(agent, 'Anoiteceu! Indo dormir na cama mais próxima até amanhecer.');
                execute(this, agent, async () => {
                    await skills.goToBed(bot);
                });
                return;
            }

            this.last_attempt = Date.now();
            const myBed = skills.getPersonalBedSpec(bot.username);
            say(agent, `Anoiteceu no sítio! Indo dormir na minha cama (${myBed.label}) na Casa Grande.`);
            execute(this, agent, async () => {
                await skills.sleepInPersonalBed(bot);
            });
        }
    },
    {
        name: 'unstuck',
        description: 'Attempt to get unstuck when in the same place for a while. Interrupts some actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        prev_location: null,
        distance: 2,
        stuck_time: 0,
        last_time: Date.now(),
        max_stuck_time: 20,
        prev_dig_block: null,
        update: async function (agent) {
            const nav = getAdaptiveNav(agent.bot);
            if (nav) {
                await nav.checkAndRecoverStuck(
                    agent,
                    (fn) => execute(this, agent, fn),
                    (msg) => say(agent, msg)
                );
                return;
            }
            if (agent.isIdle()) { 
                this.prev_location = null;
                this.stuck_time = 0;
                return; // don't get stuck when idle
            }
            const bot = agent.bot;
            const cur_dig_block = bot.targetDigBlock;
            if (cur_dig_block && !this.prev_dig_block) {
                this.prev_dig_block = cur_dig_block;
            }
            if (this.prev_location && this.prev_location.distanceTo(bot.entity.position) < this.distance && cur_dig_block == this.prev_dig_block) {
                this.stuck_time += (Date.now() - this.last_time) / 1000;
            }
            else {
                this.prev_location = bot.entity.position.clone();
                this.stuck_time = 0;
                this.prev_dig_block = null;
            }
            const max_stuck_time = cur_dig_block?.name === 'obsidian' ? this.max_stuck_time * 2 : this.max_stuck_time;
            if (this.stuck_time > max_stuck_time) {
                say(agent, 'I\'m stuck!');
                this.stuck_time = 0;
                execute(this, agent, async () => {
                    const crashTimeout = setTimeout(() => { agent.cleanKill("Got stuck and couldn't get unstuck") }, 10000);
                    await skills.moveAway(bot, 5);
                    clearTimeout(crashTimeout);
                    say(agent, 'I\'m free.');
                });
            }
            this.last_time = Date.now();
        },
        unpause: function () {
            this.prev_location = null;
            this.stuck_time = 0;
            this.prev_dig_block = null;
        }
    },
    {
        name: 'cowardice',
        description: 'Run away from enemies. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        update: async function (agent) {
            const enemy = world.getNearestEntityWhere(agent.bot, entity => mc.isHostile(entity), 16);
            if (enemy && await world.isClearPath(agent.bot, enemy)) {
                say(agent, `Aaa! A ${enemy.name.replace("_", " ")}!`);
                execute(this, agent, async () => {
                    await skills.avoidEnemies(agent.bot, 24);
                });
            }
        }
    },
    {
        name: 'self_defense',
        description: 'Attack nearby enemies. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        update: async function (agent) {
            if (getAdaptiveNav(agent.bot)) {
                // Melhoria #16b (Active Bodyguard Vetorial do Parceiro c/ Regra Blast-Safety Anti-Creeper):
                // Prioriza monstros atacando ou fechando distância sobre o parceiro humano!
                for (const [uname, pl] of Object.entries(agent.bot.players || {})) {
                    if (uname === agent.bot.username || !pl?.entity?.position) continue;
                    const partnerThreat = world.getNearestEntityWhere(
                        agent.bot,
                        ent => (
                            mc.isHostile(ent) &&
                            !(ent.name === 'phantom' && (ent.position.y - pl.entity.position.y) > 3.8) &&
                            ent.position.distanceTo(pl.entity.position) <= 9.5 &&
                            !(ent.name === 'creeper' && ent.position.distanceTo(pl.entity.position) <= 5.5)
                        ),
                        16
                    );
                    const hasWeapon = agent.bot.inventory.items().some(
                        it => it.name.includes('sword') || (it.name.includes('axe') && !it.name.includes('pickaxe'))
                    );
                    if (partnerThreat && hasWeapon && (agent.bot.health ?? 20) >= 8 && await world.isClearPath(agent.bot, partnerThreat)) {
                        say(agent, `Protegendo ${uname} contra ${partnerThreat.name}!`);
                        execute(this, agent, async () => {
                            await skills.attackEntity(agent.bot, partnerThreat, true);
                        });
                        return;
                    }
                }
            }
            const curAct = agent.actions?.currentActionLabel || '';
            if (agent.bot.isSleeping || curAct === 'mode:night_sleep' || curAct === 'action:goToBed') return;
            const inLogisticsTask = /organizeGuildDoubleChests|forgeTeamGear|craftGuildComfortAndBeds|smeltItem|craftRecipe/i.test(curAct);
            const defenseRadius = getAdaptiveNav(agent.bot) ? (inLogisticsTask ? 9 : 14) : 8;
            const tc = getTeamCoordinator(agent.bot);
            const enemy = world.getNearestEntityWhere(
                agent.bot,
                entity => mc.isHostile(entity) && !(getAdaptiveNav(agent.bot) && entity.name === 'phantom' && (entity.position.y - agent.bot.entity.position.y) > 3.8),
                defenseRadius
            );
            if (enemy && tc?.isAllyInLineOfFire(agent.bot, enemy)) {
                return;
            }
            if (!enemy && tc && !tc.hasActiveScaffold() && (agent.bot.health ?? 20) >= 15) {
                const distress = tc.getNearbyAllyDistress(agent.bot, 22);
                const hasWeapon = agent.bot.inventory.items().some(
                    it => it.name.includes('sword') || (it.name.includes('axe') && !it.name.includes('pickaxe'))
                );
                if (distress && hasWeapon) {
                    const allyThreat = world.getNearestEntityWhere(
                        agent.bot,
                        e => mc.isHostile(e) && e.name !== 'creeper' && distress.pos && Math.hypot(e.position.x - distress.pos.x, e.position.z - distress.pos.z) <= 8,
                        24
                    );
                    if (allyThreat && await world.isClearPath(agent.bot, allyThreat)) {
                        tc.recordTeamworkEvent('combat_assists', distress.allyName, distress.mob);
                        say(agent, `Socorrendo ${distress.allyName} contra ${allyThreat.name}!`);
                        execute(this, agent, async () => {
                            await skills.attackEntity(agent.bot, allyThreat, true);
                        });
                        return;
                    }
                }
            }
            if (enemy && await world.isClearPath(agent.bot, enemy)) {
                const nav = getAdaptiveNav(agent.bot);
                if (nav) {
                    const hasWeapon = agent.bot.inventory.items().some(
                        it => it.name.includes('sword') || (it.name.includes('axe') && !it.name.includes('pickaxe'))
                    );
                    const hasShield = agent.bot.inventory.slots?.[45]?.name === 'shield';
                    if (tc) {
                        const hostileCrowd = world.getNearbyEntities(agent.bot, 10).filter(e => mc.isHostile(e)).length;
                        if ((agent.bot.health ?? 20) <= 12 || hostileCrowd >= 2) {
                            tc.publishCombatDistress(agent.bot, enemy.name, hostileCrowd);
                        }
                    }
                    // Melhoria #15b: Kiting + Bloqueio de Escudo Off-hand caso Creeper acenda o pavio (metadata[17] === 1)
                    if (enemy.name === 'creeper') {
                        const dist = agent.bot.entity.position.distanceTo(enemy.position);
                        const fuseLit = (enemy.metadata?.[17] ?? -1) === 1;
                        const allyNearCreeper = Object.entries(agent.bot.players || {}).some(([uname, pl]) => {
                            if (!uname || uname === agent.bot.username || !pl?.entity?.position) return false;
                            return pl.entity.position.distanceTo(enemy.position) <= 6.0;
                        });
                        if (allyNearCreeper) {
                            say(agent, `Afastando creeper de aliado na área!`);
                            execute(this, agent, async () => {
                                await Promise.race([
                                    skills.avoidEnemies(agent.bot, 22),
                                    new Promise(r => setTimeout(() => {
                                        try { agent.bot.pvp?.stop?.(); agent.bot.pathfinder?.setGoal?.(null); agent.bot.clearControlStates?.(); } catch {}
                                        r();
                                    }, 16000)),
                                ]);
                            });
                            return;
                        }
                        if ((fuseLit || dist < 3.0) && hasShield) {
                            execute(this, agent, async () => {
                                agent.bot.pvp?.stop?.();
                                await agent.bot.lookAt(enemy.position.offset(0, 1.0, 0), true);
                                agent.bot.activateItem(true);
                                await new Promise(r => setTimeout(r, 1500));
                                agent.bot.deactivateItem();
                                await Promise.race([
                                    skills.avoidEnemies(agent.bot, 18),
                                    new Promise(r => setTimeout(() => {
                                        try { agent.bot.pathfinder?.setGoal?.(null); agent.bot.clearControlStates?.(); } catch {}
                                        r();
                                    }, 14000)),
                                ]);
                            });
                            return;
                        }
                    }
                    // Modo Guarda-Costas: nunca explode creeper perto da casa; se estiver armado,
                    // elimina zumbis/aranhas mesmo ferido (>= 5 HP) para proteger a casa e o parceiro!
                    const flee = !hasWeapon || enemy.name === 'creeper' || (enemy.name === 'skeleton' && agent.bot.health < 9 && !hasShield) || agent.bot.health < 5;
                    if (flee) {
                        say(agent, `Evitando ${enemy.name} (sem arma, creeper ou vida crítica)!`);
                        execute(this, agent, async () => {
                            await Promise.race([
                                skills.avoidEnemies(agent.bot, 22),
                                new Promise(r => setTimeout(() => {
                                    try { agent.bot.pvp?.stop?.(); agent.bot.pathfinder?.setGoal?.(null); agent.bot.clearControlStates?.(); } catch {}
                                    r();
                                }, 16000)),
                            ]);
                        });
                        return;
                    }
                }
                say(agent, `Fighting ${enemy.name}!`);
                execute(this, agent, async () => {
                    await Promise.race([
                        skills.defendSelf(agent.bot, defenseRadius),
                        new Promise(r => setTimeout(() => {
                            try { agent.bot.pvp?.stop?.(); agent.bot.pathfinder?.setGoal?.(null); agent.bot.clearControlStates?.(); } catch {}
                            r();
                        }, 18000)),
                    ]);
                });
            }
        }
    },
    {
        name: 'hunting',
        description: 'Hunt nearby animals when idle.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,
        update: async function (agent) {
            if (getDecisionEngine(agent.bot)?._turnBusy) return;
            const huntable = world.getNearestEntityWhere(agent.bot, entity => mc.isHuntable(entity), 8);
            if (huntable && await world.isClearPath(agent.bot, huntable)) {
                execute(this, agent, async () => {
                    say(agent, `Hunting ${huntable.name}!`);
                    await skills.attackEntity(agent.bot, huntable);
                });
            }
        }
    },
    {
        name: 'item_collecting',
        description: 'Collect nearby items when idle.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,

        wait: 2, // number of seconds to wait after noticing an item to pick it up
        prev_item: null,
        noticed_at: -1,
        update: async function (agent) {
            if (getDecisionEngine(agent.bot)?._turnBusy) return;
            if (getAdaptiveNav(agent.bot) && agent.bot._ignorePickupUntil && Date.now() < agent.bot._ignorePickupUntil) {
                this.noticed_at = -1;
                return;
            }
            let item = world.getNearestEntityWhere(agent.bot, entity => {
                if (entity.name !== 'item') return false;
                if (getAdaptiveNav(agent.bot)) {
                    const nearPartner = Object.values(agent.bot.entities || {}).some(
                        e => e.type === 'player' && e.username !== agent.bot.username && e.position.distanceTo(entity.position) < 2.3
                    );
                    if (nearPartner) return false;
                    // Nunca coleta do chão ferramentas/armaduras inferiores às já equipadas/guardadas ou descartadas recentemente!
                    try {
                        const dropped = typeof entity.getDroppedItem === 'function' ? entity.getDroppedItem() : null;
                        const dName = dropped?.name || '';
                        if (dName) {
                            if ((agent.bot._discardedInferiorUntil?.[dName] || 0) > Date.now()) return false;
                            const gearMatch = /_(pickaxe|axe|shovel|sword|hoe|helmet|chestplate|leggings|boots)$/.exec(dName);
                            if (gearMatch) {
                                const suffix = `_${gearMatch[1]}`;
                                const dScore = getGearTierScore(dName);
                                const slotMap = { _helmet: 5, _chestplate: 6, _leggings: 7, _boots: 8 };
                                let maxHeld = slotMap[suffix]
                                    ? getGearTierScore(agent.bot.inventory?.slots?.[slotMap[suffix]]?.name)
                                    : 0;
                                for (const it of (agent.bot.inventory?.items?.() || [])) {
                                    if (it?.name?.endsWith(suffix) && !(suffix === '_axe' && it.name.endsWith('_pickaxe'))) {
                                        maxHeld = Math.max(maxHeld, getGearTierScore(it.name));
                                    }
                                }
                                if (maxHeld > 0 && dScore <= maxHeld) return false;
                            }
                        }
                    } catch {}
                }
                return true;
            }, 8);
            let empty_inv_slots = agent.bot.inventory.emptySlotCount();
            if (item && item !== this.prev_item && await world.isClearPath(agent.bot, item) && empty_inv_slots > 1) {
                if (this.noticed_at === -1) {
                    this.noticed_at = Date.now();
                }
                if (Date.now() - this.noticed_at > this.wait * 1000) {
                    say(agent, `Picking up item!`);
                    this.prev_item = item;
                    execute(this, agent, async () => {
                        await skills.pickupNearbyItems(agent.bot);
                    });
                    this.noticed_at = -1;
                }
            }
            else {
                this.noticed_at = -1;
            }
        }
    },
    {
        name: 'torch_placing',
        description: 'Place torches when idle and there are no torches nearby.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,
        cooldown: 5,
        last_place: Date.now(),
        update: function (agent) {
            const adaptive = Boolean(getAdaptiveNav(agent.bot));
            if (adaptive) {
                // Nunca interrompe chamada ativa do LLM, nunca espalha tochas pelo gramado/casa do Sítio Grande, nem coloca em folhas/ar/água!
                if (getDecisionEngine(agent.bot)?._turnBusy || agent.bot.isSleeping) return;
                if (Date.now() - this.last_place < 25000) return;
                const p = agent.bot.entity?.position?.floored?.();
                // V26.0: Em toda a superfície urbana/rural (Y>=59), NUNCA espalha tochas aleatórias no chão/grama/ruas!
                // A iluminação da superfície usa exclusivamente postes padronizados a cada 8-10 blocos.
                if (p && process.env.MINDCRAFT_WORLD_ID === 'coop_26_3' && p.y >= 59) {
                    return;
                }
                const ground = p ? agent.bot.blockAt(p.offset(0, -1, 0)) : null;
                if (!ground || ground.boundingBox !== 'block' || ground.name.includes('leaves') || ground.name.includes('glass') || ground.name.includes('door') || ground.name === 'chest' || ground.name === 'furnace' || ground.name === 'crafting_table') {
                    return;
                }
            }
            if (world.shouldPlaceTorch(agent.bot)) {
                if (Date.now() - this.last_place < this.cooldown * 1000) return;
                // V2-#23: Higiene de iluminação — garante espaçamento mínimo de 7 blocos entre tochas
                const nearTorch = world.getNearestBlock(agent.bot, 'torch', 7) || world.getNearestBlock(agent.bot, 'wall_torch', 7);
                if (nearTorch) return;
                this.last_place = Date.now();
                execute(this, agent, async () => {
                    const pos = agent.bot.entity.position;
                    await skills.placeBlock(agent.bot, 'torch', pos.x, pos.y, pos.z, 'bottom', true);
                });
            }
        }
    },
    {
        name: 'elbow_room',
        description: 'Move away from nearby players when idle.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,
        distance: 0.5,
        update: async function (agent) {
            const player = world.getNearestEntityWhere(agent.bot, entity => entity.type === 'player', this.distance);
            if (player) {
                execute(this, agent, async () => {
                    // wait a random amount of time to avoid identical movements with other bots
                    const wait_time = Math.random() * 1000;
                    await new Promise(resolve => setTimeout(resolve, wait_time));
                    if (player.position.distanceTo(agent.bot.entity.position) < this.distance) {
                        await skills.moveAwayFromEntity(agent.bot, player, this.distance);
                    }
                });
            }
        }
    },
    {
        name: 'idle_staring',
        description: 'Animation to look around at entities when idle.',
        interrupts: [],
        on: true,
        active: false,

        staring: false,
        last_entity: null,
        next_change: 0,
        update: function (agent) {
            const entity = agent.bot.nearestEntity();
            let entity_in_view = entity && entity.position.distanceTo(agent.bot.entity.position) < 10 && entity.name !== 'enderman';
            if (entity_in_view && entity !== this.last_entity) {
                this.staring = true;
                this.last_entity = entity;
                this.next_change = Date.now() + Math.random() * 1000 + 4000;
            }
            if (entity_in_view && this.staring) {
                let isbaby = entity.type !== 'player' && entity.metadata[16];
                let height = isbaby ? entity.height/2 : entity.height;
                agent.bot.lookAt(entity.position.offset(0, height, 0));
            }
            if (!entity_in_view)
                this.last_entity = null;
            if (Date.now() > this.next_change) {
                // look in random direction
                this.staring = Math.random() < 0.3;
                if (!this.staring) {
                    const yaw = Math.random() * Math.PI * 2;
                    const pitch = (Math.random() * Math.PI/2) - Math.PI/4;
                    agent.bot.look(yaw, pitch, false);
                }
                this.next_change = Date.now() + Math.random() * 10000 + 2000;
            }
        }
    },
    {
        name: 'cheat',
        description: 'Use cheats to instantly place blocks and teleport.',
        interrupts: [],
        on: false,
        active: false,
        update: function (agent) { /* do nothing */ }
    }
];

async function execute(mode, agent, func, timeout=-1) {
    if (agent.self_prompter.isActive())
        agent.self_prompter.stopLoop();
    let interrupted_action = agent.actions.currentActionLabel;
    mode.active = true;
    let code_return = await agent.actions.runAction(`mode:${mode.name}`, async () => {
        await func();
    }, { timeout });
    mode.active = false;
    console.log(`Mode ${mode.name} finished executing, code_return: ${code_return.message}`);

    let should_reprompt = 
        interrupted_action && // it interrupted a previous action
        !agent.actions.resume_func && // there is no resume function
        !agent.self_prompter.isActive() && // self prompting is not on
        !code_return.interrupted; // this mode action was not interrupted by something else

    if (should_reprompt) {
        // auto prompt to respond to the interruption
        let role = convoManager.inConversation() ? agent.last_sender : 'system';
        let logs = agent.bot.modes.flushBehaviorLog();
        agent.handleMessage(role, `(AUTO MESSAGE)Your previous action '${interrupted_action}' was interrupted by ${mode.name}.
        Your behavior log: ${logs}\nRespond accordingly.`);
    }
}

let _agent = null;
const modes_map = {};
for (let mode of modes_list) {
    modes_map[mode.name] = mode;
}

class ModeController {
    /*
    SECURITY WARNING:
    ModesController must be reference isolated. Do not store references to external objects like `agent`.
    This object is accessible by LLM generated code, so any stored references are also accessible.
    This can be used to expose sensitive information by malicious prompters.
    */
    constructor() {
        this.behavior_log = '';
    }

    exists(mode_name) {
        return modes_map[mode_name] != null;
    }

    setOn(mode_name, on) {
        modes_map[mode_name].on = on;
    }

    isOn(mode_name) {
        return modes_map[mode_name].on;
    }

    pause(mode_name) {
        modes_map[mode_name].paused = true;
    }

    unpause(mode_name) {
        const mode = modes_map[mode_name];
        //if  unpause func is defined and mode is currently paused
        if (mode.unpause && mode.paused) {
            mode.unpause();
        }
        mode.paused = false;
    }

    unPauseAll() {
        for (let mode of modes_list) {
            if (mode.paused) console.log(`Unpausing mode ${mode.name}`);
            this.unpause(mode.name);
        }
    }

    getMiniDocs() { // no descriptions
        let res = 'Agent Modes:';
        for (let mode of modes_list) {
            let on = mode.on ? 'ON' : 'OFF';
            res += `\n- ${mode.name}(${on})`;
        }
        return res;
    }

    getDocs() {
        let res = 'Agent Modes:';
        for (let mode of modes_list) {
            let on = mode.on ? 'ON' : 'OFF';
            res += `\n- ${mode.name}(${on}): ${mode.description}`;
        }
        return res;
    }

    async update() {
        if (_agent.isIdle()) {
            this.unPauseAll();
        }
        for (let mode of modes_list) {
            let interruptible = mode.interrupts.some(i => i === 'all') || mode.interrupts.some(i => i === _agent.actions.currentActionLabel);
            if (mode.on && !mode.paused && !mode.active && (_agent.isIdle() || interruptible)) {
                await mode.update(_agent);
            }
            if (mode.active) break;
        }
    }

    flushBehaviorLog() {
        const log = this.behavior_log;
        this.behavior_log = '';
        return log;
    }

    getJson() {
        let res = {};
        for (let mode of modes_list) {
            res[mode.name] = mode.on;
        }
        return res;
    }

    loadJson(json) {
        for (let mode of modes_list) {
            if (json[mode.name] != undefined) {
                mode.on = json[mode.name];
            }
        }
    }
}

export function initModes(agent) {
    _agent = agent;
    // the mode controller is added to the bot object so it is accessible from anywhere the bot is used
    agent.bot.modes = new ModeController();
    if (agent.task) {
        agent.bot.restrict_to_inventory = agent.task.restrict_to_inventory;
    }
    let modes_json = agent.prompter.getInitModes();
    if (modes_json) {
        agent.bot.modes.loadJson(modes_json);
    }
}
