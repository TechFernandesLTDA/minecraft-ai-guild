import * as skills from '../library/skills.js';
import { isAdaptiveMoveEnabled } from '../adaptive_nav.js';
import { isActionFailureOutput } from '../decision_engine.js';
import settings from '../settings.js';
import convoManager from '../conversation.js';


function runAsAction (actionFn, resume = false, timeout = -1) {
    let actionLabel = null;  // Will be set on first use
    
    const wrappedAction = async function (agent, ...args) {
        // Set actionLabel only once, when the action is first created
        if (!actionLabel) {
            const actionObj = actionsList.find(a => a.perform === wrappedAction);
            actionLabel = actionObj.name.substring(1); // Remove the ! prefix
        }

        const actionFnWithAgent = async () => {
            await actionFn(agent, ...args);
        };
        if (!resume && isAdaptiveMoveEnabled()) {
            // Cancela `!followPlayer` anterior quando o agente inicia outra tarefa explícita
            agent.actions.cancelResume();
        }
        const code_return = await agent.actions.runAction(`action:${actionLabel}`, actionFnWithAgent, { timeout, resume });
        if (code_return.interrupted && !code_return.timedout)
            return;
        return code_return.message;
    }

    return wrappedAction;
}

export const actionsList = [
    {
        name: '!newAction',
        description: 'Perform new and unknown custom behaviors that are not available as a command.', 
        params: {
            'prompt': { type: 'string', description: 'A natural language prompt to guide code generation. Make a detailed step-by-step plan.' }
        },
        perform: async function(agent, prompt) {
            // just ignore prompt - it is now in context in chat history
            if (!settings.allow_insecure_coding) { 
                agent.openChat('newAction is disabled. Enable with allow_insecure_coding=true in settings.js');
                return "newAction not allowed! Code writing is disabled in settings. Notify the user.";
            }
            let result = "";
            const actionFn = async () => {
                try {
                    result = await agent.coder.generateCode(agent.history);
                } catch (e) {
                    result = 'Error generating code: ' + e.toString();
                }
            };
            await agent.actions.runAction('action:newAction', actionFn, {timeout: settings.code_timeout_mins});
            return result;
        }
    },
    {
        name: '!stop',
        description: 'Force stop all actions and commands that are currently executing.',
        perform: async function (agent) {
            await agent.actions.stop();
            agent.clearBotLogs();
            agent.actions.cancelResume();
            agent.bot.emit('idle');
            let msg = 'Agent stopped.';
            if (agent.self_prompter.isActive())
                msg += ' Self-prompting still active.';
            return msg;
        }
    },
    {
        name: '!stfu',
        description: 'Stop all chatting and self prompting, but continue current action.',
        perform: async function (agent) {
            agent.openChat('Shutting up.');
            agent.shutUp();
            return;
        }
    },
    {
        name: '!restart',
        description: 'Restart the agent process.',
        perform: async function (agent) {
            agent.cleanKill();
        }
    },
    {
        name: '!clearChat',
        description: 'Clear the chat history.',
        perform: async function (agent) {
            agent.history.clear();
            return agent.name + "'s chat history was cleared, starting new conversation from scratch.";
        }
    },
    {
        name: '!goToPlayer',
        description: 'Go to the given player.',
        params: {
            'player_name': {type: 'string', description: 'The name of the player to go to.'},
            'closeness': {type: 'float', description: 'How close to get to the player.', domain: [0, Infinity]}
        },
        perform: runAsAction(async (agent, player_name, closeness) => {
            await skills.goToPlayer(agent.bot, player_name, closeness);
        })
    },
    {
        name: '!followPlayer',
        description: 'Endlessly follow the given player.',
        params: {
            'player_name': {type: 'string', description: 'name of the player to follow.'},
            'follow_dist': {type: 'float', description: 'The distance to follow from.', domain: [0, Infinity]}
        },
        perform: runAsAction(async (agent, player_name, follow_dist) => {
            await skills.followPlayer(agent.bot, player_name, follow_dist);
        }, true)
    },
    {
        name: '!goToCoordinates',
        description: 'Go to the given x, y, z location.',
        params: {
            'x': {type: 'float', description: 'The x coordinate.', domain: [-Infinity, Infinity]},
            'y': {type: 'float', description: 'The y coordinate.', domain: [-64, 320]},
            'z': {type: 'float', description: 'The z coordinate.', domain: [-Infinity, Infinity]},
            'closeness': {type: 'float', description: 'How close to get to the location.', domain: [0, Infinity]}
        },
        perform: runAsAction(async (agent, x, y, z, closeness) => {
            await skills.goToPosition(agent.bot, x, y, z, closeness);
        })
    },
    {
        name: '!searchForBlock',
        description: 'Find and go to the nearest block of a given type in a given range.',
        params: {
            'type': { type: 'BlockName', description: 'The block type to go to.' },
            'search_range': { type: 'float', description: 'The range to search for the block. Minimum 32.', domain: [10, 512] }
        },
        perform: runAsAction(async (agent, block_type, range) => {
            if (range < 32) {
                skills.log(agent.bot, `Minimum search range is 32.`);
                range = 32;
            }
            await skills.goToNearestBlock(agent.bot, block_type, 4, range);
        })
    },
    {
        name: '!searchForEntity',
        description: 'Find and go to the nearest entity of a given type in a given range.',
        params: {
            'type': { type: 'string', description: 'The type of entity to go to.' },
            'search_range': { type: 'float', description: 'The range to search for the entity.', domain: [32, 512] }
        },
        perform: runAsAction(async (agent, entity_type, range) => {
            await skills.goToNearestEntity(agent.bot, entity_type, 4, range);
        })
    },
    {
        name: '!moveAway',
        description: 'Move away from the current location in any direction by a given distance.',
        params: {'distance': { type: 'float', description: 'The distance to move away.', domain: [0, Infinity] }},
        perform: runAsAction(async (agent, distance) => {
            await skills.moveAway(agent.bot, distance);
        })
    },
    {
        name: '!rememberHere',
        description: 'Save the current location with a given name.',
        params: {'name': { type: 'string', description: 'The name to remember the location as.' }},
        perform: async function (agent, name) {
            const pos = agent.bot.entity.position;
            agent.memory_bank.rememberPlace(name, pos.x, pos.y, pos.z);
            return `Location saved as "${name}".`;
        }
    },
    {
        name: '!goToRememberedPlace',
        description: 'Go to a saved location.',
        params: {'name': { type: 'string', description: 'The name of the location to go to.' }},
        perform: runAsAction(async (agent, name) => {
            const pos = agent.memory_bank.recallPlace(name);
            if (!pos) {
            skills.log(agent.bot, `No location named "${name}" saved.`);
            return;
            }
            await skills.goToPosition(agent.bot, pos[0], pos[1], pos[2], 1);
        })
    },
    {
        name: '!givePlayer',
        description: 'Give the specified item to the given player.',
        params: { 
            'player_name': { type: 'string', description: 'The name of the player to give the item to.' }, 
            'item_name': { type: 'ItemName', description: 'The name of the item to give.' },
            'num': { type: 'int', description: 'The number of items to give.', domain: [1, Number.MAX_SAFE_INTEGER] }
        },
        perform: runAsAction(async (agent, player_name, item_name, num) => {
            await skills.giveToPlayer(agent.bot, item_name, player_name, num);
        })
    },
    {
        name: '!consume',
        description: 'Eat/drink the given item.',
        params: {'item_name': { type: 'ItemName', description: 'The name of the item to consume.' }},
        perform: runAsAction(async (agent, item_name) => {
            await skills.consume(agent.bot, item_name);
        })
    },
    {
        name: '!equip',
        description: 'Equip the given item.',
        params: {'item_name': { type: 'ItemName', description: 'The name of the item to equip.' }},
        perform: runAsAction(async (agent, item_name) => {
            await skills.equip(agent.bot, item_name);
        })
    },
    {
        name: '!putInChest',
        description: 'Put the given item in the nearest chest.',
        params: {
            'item_name': { type: 'ItemName', description: 'The name of the item to put in the chest.' },
            'num': { type: 'int', description: 'The number of items to put in the chest.', domain: [1, Number.MAX_SAFE_INTEGER] }
        },
        perform: runAsAction(async (agent, item_name, num) => {
            await skills.putInChest(agent.bot, item_name, num);
        })
    },
    {
        name: '!takeFromChest',
        description: 'Take the given items from the nearest chest.',
        params: {
            'item_name': { type: 'ItemName', description: 'The name of the item to take.' },
            'num': { type: 'int', description: 'The number of items to take.', domain: [1, Number.MAX_SAFE_INTEGER] }
        },
        perform: runAsAction(async (agent, item_name, num) => {
            await skills.takeFromChest(agent.bot, item_name, num);
        })
    },
    {
        name: '!viewChest',
        description: 'View the items/counts of the nearest chest.',
        params: { },
        perform: runAsAction(async (agent) => {
            await skills.viewChest(agent.bot);
        })
    },
    {
        name: '!discard',
        description: 'Discard the given item from the inventory.',
        params: {
            'item_name': { type: 'ItemName', description: 'The name of the item to discard.' },
            'num': { type: 'int', description: 'The number of items to discard.', domain: [1, Number.MAX_SAFE_INTEGER] }
        },
        perform: runAsAction(async (agent, item_name, num) => {
            const start_loc = agent.bot.entity.position;
            await skills.moveAway(agent.bot, 5);
            await skills.discard(agent.bot, item_name, num);
            await skills.goToPosition(agent.bot, start_loc.x, start_loc.y, start_loc.z, 0);
        })
    },
    {
        name: '!collectBlocks',
        description: 'Collect the nearest blocks of a given type.',
        params: {
            'type': { type: 'BlockName', description: 'The block type to collect.' },
            'num': { type: 'int', description: 'The number of blocks to collect.', domain: [1, Number.MAX_SAFE_INTEGER] }
        },
        perform: runAsAction(async (agent, type, num) => {
            await skills.collectBlock(agent.bot, type, num);
        }, false, 10) // 10 minute timeout
    },
    {
        name: '!craftRecipe',
        description: 'Craft the given recipe a given number of times.',
        params: {
            'recipe_name': { type: 'ItemName', description: 'The name of the output item to craft.' },
            'num': { type: 'int', description: 'The number of times to craft the recipe. This is NOT the number of output items, as it may craft many more items depending on the recipe.', domain: [1, Number.MAX_SAFE_INTEGER] }
        },
        perform: runAsAction(async (agent, recipe_name, num) => {
            await skills.craftRecipe(agent.bot, recipe_name, num);
        })
    },
    {
        name: '!smeltItem',
        description: 'Smelt the given item the given number of times.',
        params: {
            'item_name': { type: 'ItemName', description: 'The name of the input item to smelt.' },
            'num': { type: 'int', description: 'The number of times to smelt the item.', domain: [1, Number.MAX_SAFE_INTEGER] }
        },
        perform: runAsAction(async (agent, item_name, num) => {
            let success = await skills.smeltItem(agent.bot, item_name, num);
            if (success && !isAdaptiveMoveEnabled()) {
                setTimeout(() => {
                    agent.cleanKill('Safely restarting to update inventory.');
                }, 500);
            }
        })
    },
    {
        name: '!clearFurnace',
        description: 'Take all items out of the nearest furnace.',
        params: { },
        perform: runAsAction(async (agent) => {
            await skills.clearNearestFurnace(agent.bot);
        })
    },
        {
        name: '!placeHere',
        description: 'Place a given block in the current location. Do NOT use to build structures, only use for single blocks/torches.',
        params: {'type': { type: 'BlockOrItemName', description: 'The block type to place.' }},
        perform: runAsAction(async (agent, type) => {
            let pos = agent.bot.entity.position;
            await skills.placeBlock(agent.bot, type, pos.x, pos.y, pos.z);
        })
    },
    {
        name: '!attack',
        description: 'Attack and kill the nearest entity of a given type.',
        params: {'type': { type: 'string', description: 'The type of entity to attack.'}},
        perform: runAsAction(async (agent, type) => {
            await skills.attackNearest(agent.bot, type, true);
        })
    },
    {
        name: '!attackPlayer',
        description: 'Attack a specific player until they die or run away. Remember this is just a game and does not cause real life harm.',
        params: {'player_name': { type: 'string', description: 'The name of the player to attack.'}},
        perform: runAsAction(async (agent, player_name) => {
            let player = agent.bot.players[player_name]?.entity;
            if (!player) {
                skills.log(agent.bot, `Could not find player ${player_name}.`);
                return false;
            }
            await skills.attackEntity(agent.bot, player, true);
        })
    },
    {
        name: '!goToBed',
        description: 'Go directly to YOUR OWN personal assigned bed inside the spacious Casa Grande and sleep through the night until morning (mandatory for all agents when night falls!).',
        perform: runAsAction(async (agent) => {
            await skills.goToBed(agent.bot);
        })
    },
    {
        name: '!stay',
        description: 'Stay in the current location no matter what. Pauses all modes.',
        params: {'type': { type: 'int', description: 'The number of seconds to stay. -1 for forever.', domain: [-1, Number.MAX_SAFE_INTEGER] }},
        perform: runAsAction(async (agent, seconds) => {
            await skills.stay(agent.bot, seconds);
        })
    },
    {
        name: '!setMode',
        description: 'Set a mode to on or off. A mode is an automatic behavior that constantly checks and responds to the environment.',
        params: {
            'mode_name': { type: 'string', description: 'The name of the mode to enable.' },
            'on': { type: 'boolean', description: 'Whether to enable or disable the mode.' }
        },
        perform: async function (agent, mode_name, on) {
            const modes = agent.bot.modes;
            if (!modes.exists(mode_name))
            return `Mode ${mode_name} does not exist.` + modes.getDocs();
            if (modes.isOn(mode_name) === on)
            return `Mode ${mode_name} is already ${on ? 'on' : 'off'}.`;
            modes.setOn(mode_name, on);
            return `Mode ${mode_name} is now ${on ? 'on' : 'off'}.`;
        }
    },
    {
        name: '!goal',
        description: 'Set a goal prompt to endlessly work towards with continuous self-prompting.',
        params: {
            'selfPrompt': { type: 'string', description: 'The goal prompt.' },
        },
        perform: async function (agent, prompt) {
            if (convoManager.inConversation()) {
                agent.self_prompter.setPromptPaused(prompt);
            }
            else {
                agent.self_prompter.start(prompt);
            }
        }
    },
    {
        name: '!endGoal',
        description: 'Call when you have accomplished your goal. It will stop self-prompting and the current action. ',
        perform: async function (agent) {
            agent.self_prompter.stop();
            return 'Self-prompting stopped.';
        }
    },
    {
        name: '!showVillagerTrades',
        description: 'Show trades of a specified villager.',
        params: {'id': { type: 'int', description: 'The id number of the villager that you want to trade with.' }},
        perform: runAsAction(async (agent, id) => {
            await skills.showVillagerTrades(agent.bot, id);
        })
    },
    {
        name: '!tradeWithVillager',
        description: 'Trade with a specified villager.',
        params: {
            'id': { type: 'int', description: 'The id number of the villager that you want to trade with.' },
            'index': { type: 'int', description: 'The index of the trade you want executed (1-indexed).', domain: [1, Number.MAX_SAFE_INTEGER] },
            'count': { type: 'int', description: 'How many times that trade should be executed.', domain: [1, Number.MAX_SAFE_INTEGER] },
        },
        perform: runAsAction(async (agent, id, index, count) => {
            await skills.tradeWithVillager(agent.bot, id, index, count);
        })
    },
    {
        name: '!startConversation',
        description: 'Start a conversation with a bot. (FOR OTHER BOTS ONLY)',
        params: {
            'player_name': { type: 'string', description: 'The name of the player to send the message to.' },
            'message': { type: 'string', description: 'The message to send.' },
        },
        perform: async function (agent, player_name, message) {
            if (!convoManager.isOtherAgent(player_name))
                return player_name + ' is not a bot, cannot start conversation.';
            if (convoManager.inConversation() && !convoManager.inConversation(player_name)) 
                convoManager.forceEndCurrentConversation();
            else if (convoManager.inConversation(player_name))
                agent.history.add('system', 'You are already in conversation with ' + player_name + '. Don\'t use this command to talk to them.');
            convoManager.startConversation(player_name, message);
        }
    },
    {
        name: '!endConversation',
        description: 'End the conversation with the given bot. (FOR OTHER BOTS ONLY)',
        params: {
            'player_name': { type: 'string', description: 'The name of the player to end the conversation with.' }
        },
        perform: async function (agent, player_name) {
            if (!convoManager.inConversation(player_name))
                return `Not in conversation with ${player_name}.`;
            convoManager.endConversation(player_name);
            return `Converstaion with ${player_name} ended.`;
        }
    },
    {
        name: '!lookAtPlayer',
        description: 'Look at a player or look in the same direction as the player.',
        params: {
            'player_name': { type: 'string', description: 'Name of the target player' },
            'direction': {
                type: 'string',
                description: 'How to look ("at": look at the player, "with": look in the same direction as the player)',
            }
        },
        perform: async function(agent, player_name, direction) {
            if (direction !== 'at' && direction !== 'with') {
                return "Invalid direction. Use 'at' or 'with'.";
            }
            let result = "";
            const actionFn = async () => {
                result = await agent.vision_interpreter.lookAtPlayer(player_name, direction);
            };
            await agent.actions.runAction('action:lookAtPlayer', actionFn);
            return result;
        }
    },
    {
        name: '!lookAtPosition',
        description: 'Look at specified coordinates.',
        params: {
            'x': { type: 'int', description: 'x coordinate' },
            'y': { type: 'int', description: 'y coordinate' },
            'z': { type: 'int', description: 'z coordinate' }
        },
        perform: async function(agent, x, y, z) {
            let result = "";
            const actionFn = async () => {
                result = await agent.vision_interpreter.lookAtPosition(x, y, z);
            };
            await agent.actions.runAction('action:lookAtPosition', actionFn);
            return result;
        }
    },
    {
        name: '!digDown',
        description: 'Digs down a specified distance. Will stop if it reaches lava, water, or a fall of >=4 blocks below the bot.',
        params: {'distance': { type: 'int', description: 'Distance to dig down', domain: [1, Number.MAX_SAFE_INTEGER] }},
        perform: runAsAction(async (agent, distance) => {
            await skills.digDown(agent.bot, distance)
        })
    },
    {
        name: '!goToSurface',
        description: 'Moves the bot to the highest block above it (usually the surface).',
        params: {},
        perform: runAsAction(async (agent) => {
            await skills.goToSurface(agent.bot);
        })
    },
    ...(isAdaptiveMoveEnabled() ? [
        {
            name: '!pillarUp',
            description: 'Jump and place blocks directly underneath your feet to climb out of holes, caves, or steep walls.',
            params: { 'height': { type: 'int', description: 'Number of blocks to climb up (1 to 12).', domain: [1, 13] } },
            perform: runAsAction(async (agent, height) => {
                await skills.pillarUp(agent.bot, height);
            })
        },
        {
            name: '!mineStaircase',
            description: 'Dig a clean walkable 1x3 staircase downward ONLY in the Off-Site Mining District (-145..-90, z=135..190, anchor -115,64,165) — NEVER dig under Sítio Grande (-24..24, z=196..250, y<=63), Core Village (-72..74, z=190..252, y<=63), or the North Ravine Natural Reserve (-14..28, z=162..194).',
            params: { 'depth': { type: 'int', description: 'Number of steps to descend (2 to 20).', domain: [1, 24] } },
            perform: runAsAction(async (agent, depth) => {
                await skills.mineStaircase(agent.bot, depth);
            }, false, 5)
        },
        {
            name: '!placeBlockAt',
            description: 'Navigate near (x, y, z) and place a single block at those exact coordinates.',
            params: {
                'type': { type: 'BlockOrItemName', description: 'The block type to place (e.g. oak_planks, cobblestone, crafting_table, oak_door, torch).' },
                'x': { type: 'int', description: 'Target x coordinate.' },
                'y': { type: 'int', description: 'Target y coordinate.' },
                'z': { type: 'int', description: 'Target z coordinate.' },
            },
            perform: runAsAction(async (agent, type, x, y, z) => {
                await skills.placeBlock(agent.bot, type, x, y, z);
            })
        },
        {
            name: '!buildSimpleHouse',
            description: 'Build a simple hollow house with walls, doorway, and flat roof starting at corner (x, y, z). Resumable: if you run out of blocks, collect/craft more and call with the exact same coordinates to finish.',
            params: {
                'wall_block': { type: 'BlockName', description: 'Block for walls and roof (e.g. oak_planks, cobblestone).' },
                'x': { type: 'int', description: 'Corner x coordinate.' },
                'y': { type: 'int', description: 'Ground floor y coordinate.' },
                'z': { type: 'int', description: 'Corner z coordinate.' },
                'width': { type: 'int', description: 'Width along X (4 to 9, e.g. 5).', domain: [4, 10] },
                'length': { type: 'int', description: 'Length along Z (4 to 9, e.g. 5).', domain: [4, 10] },
                'height': { type: 'int', description: 'Wall height (3 to 5, e.g. 3).', domain: [3, 6] },
            },
            perform: runAsAction(async (agent, wall_block, x, y, z, width, length, height) => {
                await skills.buildSimpleHouse(agent.bot, wall_block, x, y, z, width, length, height);
            }, false, 10)
        },
        {
            name: '!beautifyHouse',
            description: 'Repair floor holes, clear interior clutter, replace ugly dirt/grass interior floor tiles with a clean material (e.g. cobblestone or acacia_planks), protect house bounds from digging, and add tidy wall torches.',
            params: {
                'floor_block': { type: 'BlockName', description: 'Material for the clean interior floor (e.g. cobblestone, acacia_planks, oak_planks).' },
                'x': { type: 'int', description: 'House corner x (e.g. -6).' },
                'y': { type: 'int', description: 'House floor walk level y (e.g. 64).' },
                'z': { type: 'int', description: 'House corner z (e.g. 217).' },
                'width': { type: 'int', description: 'House width along X (e.g. 6).', domain: [4, 10] },
                'length': { type: 'int', description: 'House length along Z (e.g. 6).', domain: [4, 10] },
            },
            perform: runAsAction(async (agent, floor_block, x, y, z, width, length) => {
                await skills.beautifyHouse(agent.bot, floor_block, x, y, z, width, length);
            }, false, 8)
        },
        {
            name: '!huntFoodDaytime',
            description: 'During daytime, patrol nearby meadows (96m radius + safe waypoints) to hunt pigs, cows, sheep, or chickens for raw meat, automatically returning inside the house before sunset.',
            params: {
                'target_meat': { type: 'int', description: 'Number of raw meat items to gather (e.g. 6 to 10).', domain: [1, 32] },
            },
            perform: runAsAction(async (agent, target_meat) => {
                await skills.huntFoodDaytime(agent.bot, target_meat, -4, 64, 219);
            }, false, 8)
        },
        {
            name: '!gatherWoolAndSand',
            description: 'Gather dry shoreline sand for glass windows and hunt sheep across nearby meadows until enough same-color 3-wool sets are ready for `beds_target` new beds, sleeping first if nighttime and returning safely home.',
            params: {
                'beds_target': { type: 'int', description: 'Number of 3-wool bed sets needed (0 if only sand is needed, e.g. 0 to 5).', domain: [0, 6] },
                'sand_target': { type: 'int', description: 'Number of sand/glass blocks needed for windows (0 if only wool is needed, e.g. 0 or 8).', domain: [0, 65] },
            },
            perform: runAsAction(async (agent, beds_target, sand_target) => {
                await skills.gatherWoolAndSand(agent.bot, beds_target, sand_target, -4, 64, 219);
            }, false, 10)
        },
        {
            name: '!buildSecondFloor',
            description: 'Resumable second-floor builder on top of the house at (x, y, z): smelts sand->glass, crafts ladders & beds, installs 4-block interior ladder access, climbs to second floor (y+4), builds walls + 8 glass windows + 6x6 roof from inside, lights with torches, and places 2 beds side-by-side upstairs!',
            params: {
                'wall_block': { type: 'BlockName', description: 'Plank material for second-floor walls and roof (e.g. acacia_planks, oak_planks).' },
                'x': { type: 'int', description: 'Ground-floor corner x (e.g. -6).' },
                'y': { type: 'int', description: 'Ground-floor walk y (e.g. 64).' },
                'z': { type: 'int', description: 'Ground-floor corner z (e.g. 217).' },
                'width': { type: 'int', description: 'House width along X (e.g. 6).', domain: [5, 10] },
                'length': { type: 'int', description: 'House length along Z (e.g. 6).', domain: [5, 10] },
            },
            perform: runAsAction(async (agent, wall_block, x, y, z, width, length) => {
                await skills.buildSecondFloor(agent.bot, wall_block, x, y, z, width, length);
            }, false, 12)
        },
        {
            name: '!buildRooftopGazebo',
            description: 'Build a scenic 3rd-floor Rooftop Gazebo / Mirante on top of the 2nd-floor roof at (x, y, z) (default -6, 72, 217, 6, 6): completes perimeter guardrail leaving the exterior stair portal open, raises 4 corner pillars, builds an overhead wooden pergola at Y=75, and lights 4 panoramic torches! Resumable.',
            params: {
                'x': { type: 'int', description: 'House corner x (e.g. -6).' },
                'y': { type: 'int', description: '3rd-floor terrace walk y (e.g. 72).' },
                'z': { type: 'int', description: 'House corner z (e.g. 217).' },
                'width': { type: 'int', description: 'Width along X (e.g. 6).', domain: [5, 10] },
                'length': { type: 'int', description: 'Length along Z (e.g. 6).', domain: [5, 10] },
            },
            perform: runAsAction(async (agent, x, y, z, width, length) => {
                await skills.buildRooftopGazebo(agent.bot, x, y, z, width, length);
            }, false, 10)
        },
        {
            name: '!buildSwimmingPool',
            description: 'Build an in-ground stone-tiled swimming pool next to the house at (x, y, z) (default 1, 64, 217, width 5, length 6), light its 4 corners with torches, and fill the basin with real crystal water if a bucket/iron is available! Resumable.',
            params: {
                'x': { type: 'int', description: 'Pool west x coordinate (e.g. 1).' },
                'y': { type: 'int', description: 'Ground walk level y (e.g. 64).' },
                'z': { type: 'int', description: 'Pool north z coordinate (e.g. 217).' },
                'width': { type: 'int', description: 'Pool outer width along X (e.g. 5).', domain: [4, 8] },
                'length': { type: 'int', description: 'Pool outer length along Z (e.g. 6).', domain: [4, 9] },
            },
            perform: runAsAction(async (agent, x, y, z, width, length) => {
                await skills.buildSwimmingPool(agent.bot, x, y, z, width, length);
            }, false, 12)
        },
        {
            name: '!buildYardFence',
            description: 'Auto-craft wooden fences and double front gates, then enclose the entire yard around the house, exterior stairs, and swimming pool from (x_min, z_min) to (x_max, z_max) (recommended: -9, 213, 7, 224) following natural terrain height! Resumable.',
            params: {
                'x_min': { type: 'int', description: 'West fence x (e.g. -9).' },
                'z_min': { type: 'int', description: 'North/front fence z (e.g. 213).' },
                'x_max': { type: 'int', description: 'East fence x (e.g. 7).' },
                'z_max': { type: 'int', description: 'South/back fence z (e.g. 224).' },
            },
            perform: runAsAction(async (agent, x_min, z_min, x_max, z_max) => {
                await skills.buildYardFence(agent.bot, x_min, z_min, x_max, z_max);
            }, false, 12)
        },
        {
            name: '!teamChat',
            description: 'Broadcast a short cooperative message in Brazilian Portuguese (PT-BR) to all Guild teammates ([Guilda] radio + public Minecraft chat) WITHOUT pausing your current goal! Ideal to announce your task, offer surplus items, or request tools/food.',
            params: {
                'message': { type: 'string', description: 'Short cooperative message in PT-BR to your teammates.' },
            },
            perform: async function (agent, message) {
                const clean = String(message || '').trim().slice(0, 180);
                if (!clean) return 'Action output:\nEmpty team message.';
                const formatted = clean.startsWith('[Guilda]') ? clean : `[Guilda] ${clean}`;
                agent.openChat(formatted);
                agent.guild_board?.postRadio(clean, 'chat');
                return `Action output:\nBroadcasted to Guild teammates: "${formatted}"`;
            }
        },
        {
            name: '!claimGuildTask',
            description: 'Claim a distinct cooperative work front on the shared Guild Board so teammates do not duplicate your work (e.g. "Forjar picaretas e escudos de ferro para o trio", "Construir horta irrigada 5x5 a leste", "Construir Praça e Oficina da Guilda").',
            params: {
                'task_summary': { type: 'string', description: 'Brief description of the work front you are taking responsibility for.' },
            },
            perform: async function (agent, task_summary) {
                agent.guild_board?.claimTask(task_summary);
                return `Action output:\nClaimed Guild task: "${task_summary}"`;
            }
        },
        {
            name: '!shareWithAlly',
            description: 'Travel to a Guild teammate (even if >40m away using live GuildBoard coordinates) and hand them items/tools/food for the common good!',
            params: {
                'ally_name': { type: 'string', description: 'Teammate name (e.g. "Antigravity", "Atlas", or "Flora").' },
                'item_name': { type: 'ItemName', description: 'Item to give (e.g. "iron_pickaxe", "cooked_porkchop", "shield").' },
                'count': { type: 'int', description: 'Quantity to give.', domain: [1, 64] },
            },
            perform: runAsAction(async (agent, ally_name, item_name, count) => {
                await skills.shareWithAlly(agent, ally_name, item_name, count);
            }, false, 6)
        },
        {
            name: '!assistAlly',
            description: 'Cooperatively assist a teammate with combat distress, open supply_requests, or join their active megaproject on the complementary quadrant/road end.',
            params: {
                'ally_name': { type: 'string', description: 'Teammate name or "auto" to pick the teammate most needing help.' },
            },
            perform: runAsAction(async (agent, ally_name) => {
                await skills.assistAlly(agent, ally_name || 'auto');
            }, false, 10)
        },
        {
            name: '!forgeTeamGear',
            description: 'Smelt all available raw_iron, inspect teammates\' missing gear on the GuildBoard, craft iron_pickaxe / iron_sword / shield / bucket for the whole 3-agent team, equip your own shield, and deposit extra kits in Home Chests while announcing on [Guilda] radio!',
            perform: runAsAction(async (agent) => {
                await skills.forgeTeamGear(agent);
            }, false, 10)
        },
        {
            name: '!buildCommunityFarm',
            description: 'Build, irrigate, till, plant, and light the 5x5 Fenced Sítio Farm at (x, y, z) (recommended: 14, 64, 218 in the east garden) so the whole Guild has renewable food!',
            params: {
                'x': { type: 'int', description: 'West x coordinate of farm (e.g. 9).' },
                'y': { type: 'int', description: 'Ground walk y level (e.g. 64).' },
                'z': { type: 'int', description: 'North z coordinate of farm (e.g. 217).' },
            },
            perform: runAsAction(async (agent, x, y, z) => {
                await skills.buildCommunityFarm(agent.bot, x, y, z);
            }, false, 12)
        },
        {
            name: '!buildGuildPlaza',
            description: 'Build a 5x5 paved & torch-lit Open-Air Guild Plaza & Workshop at (x, y, z) (recommended: -6, 64, 207 in front of the double yard gate) with an extra crafting_table, furnace, and community chest so 3 agents never queue in a narrow room!',
            params: {
                'x': { type: 'int', description: 'West x coordinate of plaza (e.g. -6).' },
                'y': { type: 'int', description: 'Ground walk y level (e.g. 64).' },
                'z': { type: 'int', description: 'North z coordinate of plaza (e.g. 207).' },
            },
            perform: runAsAction(async (agent, x, y, z) => {
                await skills.buildGuildPlaza(agent.bot, x, y, z);
            }, false, 12)
        },
        {
            name: '!patrolAndLightPerimeter',
            description: 'Patrol an 8-waypoint security ring around the village (recommended: -2, 64, 216, radius 16), clear nearby hostile monsters safely away from walls, plant an 8-torch anti-spawn ring, and map rare resource hotspots (clay, sugar_cane, sand, ores) to the shared GuildBoard!',
            params: {
                'x': { type: 'int', description: 'Center x of village patrol (e.g. -2).' },
                'y': { type: 'int', description: 'Ground y level (e.g. 64).' },
                'z': { type: 'int', description: 'Center z of village patrol (e.g. 216).' },
                'radius': { type: 'int', description: 'Patrol ring radius in blocks (e.g. 23).', domain: [6, 35] },
            },
            perform: runAsAction(async (agent, x, y, z, radius) => {
                await skills.patrolAndLightPerimeter(agent.bot, x, y, z, radius);
            }, false, 12)
        },
        {
            name: '!craftGuildComfortAndBeds',
            description: 'Quartermaster & Artisan pass: ensure the spacious Casa Grande has all 7 personal beds installed (1 for Renan_kakinho + 1 for each of the 6 Guild citizens incl. Vega; target_beds: 7), gathering wool/wood if needed, and refine idle raw materials (bone -> bone_meal, sand -> glass, sugar_cane -> paper) into community chests!',
            params: {
                'target_beds': { type: 'int', description: 'Total installed personal beds desired in the Casa Grande (recommended: 7).', domain: [3, 9] },
            },
            perform: runAsAction(async (agent, target_beds) => {
                await skills.craftGuildComfortAndBeds(agent.bot, target_beds);
            }, false, 12)
        },
        {
            name: '!buildWatchtower',
            description: 'Build a 3x3x5 Fortified Stone Defense Watchtower at (x, y, z) (recommended north defense flank: -11, 64, 211 or east flank: 9, 64, 211) with battlements, climbing ladder, and 4 beacon torches to defend the Guild against monster raids!',
            params: {
                'x': { type: 'int', description: 'West x coordinate of watchtower (e.g. -11).' },
                'y': { type: 'int', description: 'Ground y level (e.g. 64).' },
                'z': { type: 'int', description: 'North z coordinate of watchtower (e.g. 211).' },
            },
            perform: runAsAction(async (agent, x, y, z) => {
                await skills.buildWatchtower(agent.bot, x, y, z);
            }, false, 12)
        },
        {
            name: '!cleanFloatingCanopiesAndTerrain',
            description: 'Estate Landscape & Anti-Pillar Cleanup skill: scan outside the protected Sítio Grande for ugly 1x1 pillars, floating tree leaves, and orphan high logs left in the sky, demolish stray pillars and floating canopies cleanly without leaving any scaffold behind, and replant saplings outside the estate fence!',
            params: {
                'radius': { type: 'int', description: 'Scan radius around the village/agent in blocks (recommended: 40).', domain: [18, 60] },
            },
            perform: runAsAction(async (agent, radius) => {
                await skills.cleanFloatingCanopiesAndTerrain(agent.bot, radius);
            }, false, 12)
        },
        {
            name: '!organizeGuildDoubleChests',
            description: 'Warehouse & Double-Chest Quartermaster skill: align and merge single/crooked chests in the Plaza and Mansion into true 54-slot Double Chests (matching facing side-by-side without losing items!), purge useless junk (rotten_flesh, excess dirt), and sort all items into dedicated Double Chests by category [Ores & Stone | Gear, Armor & Tools | Cooked Food & Farm | Wood & Building] to consolidate partial stacks and maximize space!',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.organizeGuildDoubleChests(agent.bot);
            }, false, 12)
        },
        {
            name: '!equipBestFromGuildChests',
            description: 'Check nearby Guild Double Chests and immediately withdraw + equip any available upgrades for yourself: iron/diamond pickaxe, iron/diamond sword, shield (off-hand), full 4-piece armor (helmet, chestplate, leggings, boots), and cooked food rations!',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.equipBestFromGuildChests(agent.bot);
            }, false, 6)
        },
        {
            name: '!mineResourcesExpedition',
            description: 'Resource Mining Expedition skill: equip best pickaxe/shield/torches and mine ONLY in the canonical Off-Site Mining District (-115, 64, 165; bounds x=-145..-90, z=135..190). Old core portal (-32, 64, 206) is RETIRED/SEALED. NEVER dig under Sítio Grande (-24..24, z=196..250, y<=63) or Core Village (-72..74, z=190..252, y<=63)!',
            params: {
                'steps': { type: 'int', description: 'Staircase descent steps when opening a new gallery (recommended: 10).', domain: [2, 25] },
            },
            perform: runAsAction(async (agent, steps) => {
                await skills.mineResourcesExpedition(agent.bot, steps);
            }, false, 12)
        },
        {
            name: '!organizeAndDeposit',
            description: 'Smart Inventory & Guild Chest Hygiene (v2.0): purge useless junk (rotten_flesh, poisonous_potato), keep essential survival tools/food/torches, and deposit surplus wood, ores, food, and stone into the nearest Double Chests cleanly.',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.organizeAndDeposit(agent.bot);
                agent.mind?.recordMilestone('Organizou inventário e abasteceu os Baús Duplos da sociedade');
                agent.society?.completeWorkOrder('organize_deposit');
            }, false, 10)
        },
        {
            name: '!smartSmelt',
            description: 'Batch Industrial Smelting (v2.0): smelt raw_iron, raw_copper, raw_gold, sand, cobblestone, or raw meat in optimal batches using coal/charcoal first, then collect finished items without wasting fuel.',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.smartSmelt(agent.bot);
                agent.mind?.recordMilestone('Concluiu fornada industrial eficiente para a sociedade');
                agent.society?.completeWorkOrder('smart_smelt');
            }, false, 12)
        },
        {
            name: '!societyStatus',
            description: 'Inspect the current Civilization Era, global resource balance, active bottlenecks, and personal thoughts/desires.',
            params: {},
            perform: async function (agent) {
                const pos = agent.bot?.entity?.position || null;
                const invFill = Math.min(1, ((agent.bot?.inventory?.items?.() || []).length) / 36);
                const hud = (agent.mind?.formatMindHUD() || '') + (agent.society?.formatSocietyHUD(pos, invFill) || '');
                return `Action output:\n${hud.trim()}`;
            }
        },
        {
            name: '!recordThought',
            description: 'Record an internal reflection or long-term society goal in your private thought stream without spamming public chat.',
            params: {
                'thought': { type: 'string', description: 'Short reflection or plan in Portuguese.' }
            },
            perform: async function (agent, thought) {
                agent.mind?.recordThought(thought);
                return `Action output:\nThought recorded privately: "${String(thought || '').slice(0, 120)}"`;
            }
        },
        {
            name: '!buildVillageHouse',
            description: 'Survival Architectural Builder v3.0: build/upgrade a real Minecraft-village house (7x7 stone foundation from NW corner x,y,z to x+6,z+6; corner *_log pillars, warm *_planks walls — NEVER cobblestone prisons! — glass_pane windows, pitched gable roof with *_stairs + *_slab ridge, door, bed, chest, crafting_table, furnace, lantern, sign, and front flowers) within the 3x operational radius (270m, x=-275..265, z=-52..488; incl. Casa Vega NW corner 105,64,221 -> 7x7 105..111,z=221..227, door 108,64,220, in lot 100..116,z=220..236), respecting terrain & avoiding the North Ravine Natural Reserve (-14..28, z=162..194).',
            params: {
                'x': { type: 'int', description: 'Plot NW corner X coordinate (e.g. -44, -58, 58, or 105 for Vega).' },
                'y': { type: 'int', description: 'Ground level Y (64 on East/West plateaus).' },
                'z': { type: 'int', description: 'Plot NW corner Z coordinate (e.g. 210, 221 for Vega, 224, 228, 234).' },
                'owner_name': { type: 'string', description: 'Owner name for the house (incl. Vega).' },
            },
            perform: runAsAction(async (agent, x, y, z, owner_name) => {
                await skills.buildVillageHouse(agent.bot, x, y, z, owner_name);
                agent.mind?.recordMilestone(`Avançou obra arquitetônica v3.0 da casa de ${owner_name || agent.name} em (${x},${y},${z})`);
                agent.society?.completeWorkOrder('build_house');
            }, false, 14)
        },
        {
            name: '!buildPavedRoad',
            description: 'Organic Contour-Aware Road Builder (3x radius 270m, x=-275..265, z=-52..488): pave a 3-block-wide trail with sidewalks and lights following natural local terrain elevation (surfY) with stairs/slabs/gentle ramps — STOP cutting straight flat trenches through hills/mountains! Respect trees, biomes, and the North Ravine Natural Reserve (-14..28, z=162..194).',
            params: {
                'x1': { type: 'int', description: 'Start X.' },
                'z1': { type: 'int', description: 'Start Z.' },
                'x2': { type: 'int', description: 'End X.' },
                'z2': { type: 'int', description: 'End Z.' },
                'y': { type: 'int', description: 'Surface Y (64).' },
            },
            perform: runAsAction(async (agent, x1, z1, x2, z2, y) => {
                await skills.buildPavedRoad(agent.bot, x1, z1, x2, z2, y);
                agent.mind?.recordMilestone(`Pavimentou rua urbana (${x1},${z1})->(${x2},${z2})`);
                agent.society?.completeWorkOrder('build_road');
            }, false, 12)
        },
        {
            name: '!buildCivicSpace',
            description: 'Survival Civic Builder v3.0: build/upgrade a richly decorated public space ("plaza" at 42,64,216 with patterned stone/wood floor, central 3x3 water fountain, 4 park benches of *_stairs, 4 tall lantern posts, 4 ornamental trees and flowers; "market" at 42,64,236 with lit stalls, chests & sign; or "grand_library" at -6,64,240 behind Sitio Grande).',
            params: {
                'kind': { type: 'string', description: 'One of: plaza, market, grand_library, mirante.' },
                'x': { type: 'int', description: 'Center X (plaza/market=42, grand_library=-6).' },
                'y': { type: 'int', description: 'Surface Y (64).' },
                'z': { type: 'int', description: 'Center Z (plaza=216, market=236, grand_library=240).' },
            },
            perform: runAsAction(async (agent, kind, x, y, z) => {
                await skills.buildCivicSpace(agent.bot, kind, x, y, z);
                agent.mind?.recordMilestone(`Construiu/decorou espaço comum v3.0 (${kind}) em (${x},${y},${z})`);
                agent.society?.completeWorkOrder(`civic_${kind}`);
            }, false, 14)
        },
        {
            name: '!buildGrandLibrary',
            description: 'Grand Library of Sitio Grande v14.0 (100% Survival): construct the monumental 13x9 A-frame Grand Library directly behind the Main House at (-6, 64, 240) with stone foundation, 10 oak pillars, 8 glass windows, 12 bookshelves, reading desk, lanterns, sign and connecting walkway!',
            params: {
                'x': { type: 'int', description: 'Center X (recommended: -6).' },
                'y': { type: 'int', description: 'Surface Y (64).' },
                'z': { type: 'int', description: 'Center Z (recommended: 240).' },
            },
            perform: runAsAction(async (agent, x, y, z) => {
                await skills.buildGrandLibrary(agent.bot, x, y, z);
                agent.mind?.recordMilestone('Construiu/expandiu a Grande Biblioteca atrás do Sítio Grande (-6,64,240)');
                agent.society?.completeWorkOrder('grand_library');
            }, false, 14)
        },
        {
            name: '!renovateSitioGrande',
            description: 'Total Renovation of Sitio Grande v14.0 (100% Survival): drain leaked water in East Garden, demolish ALL stray dirt/cobblestone/andesite/oak scaffolding towers around the Pergola & Main House, strip all rooftop clutter (Y=69..77) with zero leftover scaffolds, and restore noble oak fences & open gates!',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.renovateSitioGrande(agent.bot);
                agent.mind?.recordMilestone('Renovou todo o Sítio Grande removendo pilares, águas derramadas e lixo do telhado');
                agent.society?.completeWorkOrder('renovate_sitio');
            }, false, 45)
        },
        {
            name: '!buildOrganizedMine',
            description: 'Survival Organized Mine Builder v3.0: build a grand stone/log mine portal archway with lanterns & sign in the canonical Off-Site Mining District at (-115, 64, 165; bounds x=-145..-90, z=135..190) — old portal (-32, 64, 206) is RETIRED/SEALED! NEVER dig beneath Sítio Grande or Core Village (y<=63).',
            params: {
                'x': { type: 'int', description: 'Mine portal X (recommended: -115).' },
                'y': { type: 'int', description: 'Surface Y (64).' },
                'z': { type: 'int', description: 'Mine portal Z (recommended: 165).' },
            },
            perform: runAsAction(async (agent, x, y, z) => {
                await skills.buildOrganizedMine(agent.bot, x, y, z);
                agent.mind?.recordMilestone(`Construiu/expandiu Mina Organizada 3x3 em (${x},${y},${z})`);
                agent.society?.completeWorkOrder('organized_mine');
            }, false, 14)
        },
        {
            name: '!buildRavineSpiralStaircase',
            description: 'Monumental Survival Ravine Spiral Staircase v4.0 (inside North Ravine Natural Reserve -14..28, z=162..194): preserve natural rock walls and build ONLY a scenic walkway, rim guardrail/viewpoint and wide circular 16-point spiral staircase with central column, oriented stairs, safety railings and lights down from Y=64 to Y=8 — NO floating junk or random cobble walls!',
            params: {
                'x': { type: 'int', description: 'Spiral center X (recommended: 6).' },
                'top_y': { type: 'int', description: 'Rim Y level (recommended: 64).' },
                'z': { type: 'int', description: 'Spiral center Z (recommended: 185).' },
                'bottom_y': { type: 'int', description: 'Ravine bottom Y level (recommended: 8).' },
            },
            perform: runAsAction(async (agent, x, top_y, z, bottom_y) => {
                await skills.buildRavineSpiralStaircase(agent.bot, x, top_y, z, bottom_y);
                agent.mind?.recordMilestone(`Avançou a Escadaria Circular da Ravina Norte (${x},${top_y}->${bottom_y},${z})`);
                agent.society?.completeWorkOrder('ravine_spiral');
            }, false, 14)
        },
        {
            name: '!buildLandmark',
            description: 'Craft Games / DaviGamer Architectural Landmarks v11.0 (100% Survival, 5-Phase Planning): build iconic themed landmarks with depth, terrain adaptation, textured stone/timber palettes and atmospheric lanterns — "windmill" (24,64,224 beside the Farm), "watchtower" (-26,67,195 on West Hilltop), or "port" (10,64,246 pier into South River). Run !prepareBuildMaterials(kind) first!',
            params: {
                'kind': { type: 'string', description: 'One of: windmill, watchtower, port.' },
                'x': { type: 'int', description: 'Center X coordinate (windmill=24, watchtower=-26, port=10).' },
                'y': { type: 'int', description: 'Ground elevation Y (windmill=64, watchtower=67, port=64).' },
                'z': { type: 'int', description: 'Center Z coordinate (windmill=224, watchtower=195, port=246).' },
            },
            perform: runAsAction(async (agent, kind, x, y, z) => {
                await skills.buildLandmark(agent.bot, kind, x, y, z);
                agent.mind?.recordMilestone(`Avançou marco arquitetônico Craft Games (${kind}) em (${x},${y},${z})`);
                agent.society?.completeWorkOrder(`landmark_${kind}`);
            }, false, 14)
        },
        {
            name: '!buildFootbridge',
            description: 'Civil Engineering Pedestrian Bridge (GDMC v6.0): build a 3-wide wooden footbridge with support piers down to solid ground, fence handrails, and lanterns between (x1,z1) and (x2,z2) at elevation y.',
            params: {
                'x1': { type: 'int', description: 'Start X coordinate.' },
                'z1': { type: 'int', description: 'Start Z coordinate.' },
                'x2': { type: 'int', description: 'End X coordinate.' },
                'z2': { type: 'int', description: 'End Z coordinate.' },
                'y': { type: 'int', description: 'Bridge surface elevation Y (default 64).' },
            },
            perform: runAsAction(async (agent, x1, z1, x2, z2, y) => {
                await skills.buildFootbridge(agent.bot, x1, z1, x2, z2, y);
                agent.mind?.recordMilestone(`Construiu ponte peatonal (${x1},${z1})->(${x2},${z2})`);
                agent.society?.completeWorkOrder('footbridge');
            }, false, 14)
        },
        {
            name: '!tendTreeFarm',
            description: 'Sustainable Village Forestry v6.3: withdraw oak/birch/spruce saplings and bones from Guild Chests, harvest mature trees cleanly in the East (74..86, z=208..220) or West (-86..-74, z=208..220) Tree Farm, clear low leaves for sapling drops, immediately replant every slot in a 4x4 grid, place torches for 24h growth, and apply bone_meal for instant wood!',
            params: {
                'side': { type: 'string', description: 'Which grove to tend: "east", "west", or "auto".' },
            },
            perform: runAsAction(async (agent, side) => {
                await skills.tendTreeFarm(agent.bot, side || 'auto');
                agent.mind?.recordMilestone(`Cuidou do Bosque Sustentável (${side || 'auto'}) — plantio e colheita renovável de madeira`);
                agent.society?.completeWorkOrder('tend_tree_farm');
            }, false, 35)
        },
        {
            name: '!prepareBuildMaterials',
            description: 'Smart Autonomous Supply Chain v4.0: inspect the exact Bill of Materials for your project ("house", "plaza", "ravine_stairs", "library", "market", "road", "heal_terrain", "windmill", "watchtower", "port"), withdraw missing items from Guild Chests, scoop water if plaza needs a fountain, smelt sand->glass if needed, and pre-craft stairs, slabs, fences, lanterns, bookshelves & signs!',
            params: {
                'project': { type: 'string', description: 'One of: house, plaza, ravine_stairs, library, market, road, heal_terrain, windmill, watchtower, port.' },
            },
            perform: runAsAction(async (agent, project) => {
                await skills.prepareBuildMaterials(agent.bot, project);
                agent.mind?.recordMilestone(`Preparou cadeia de suprimentos e materiais v4.0 para ${project}`);
            }, false, 14)
        },
        {
            name: '!healSitioPerimeter',
            description: 'Sítio Grande Perimeter Total Healing v4.0: auto-refill dirt/cobblestone from Guild Chests if low, finish demolishing unauthorized acacia blocks & roof junk, seal all shallow and deep holes (up to depth 14) around the Sítio Grande perimeter with grass-ready dirt top, and clear floating leaves!',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.healSitioPerimeter(agent.bot);
                agent.mind?.recordMilestone('Curou buracos do entorno do Sítio Grande, acácia ilegal e folhas flutuantes');
                agent.society?.completeWorkOrder('clean_roof_holes');
            }, false, 14)
        },
        {
            name: '!clearVillageDebris',
            description: 'Village & Natural Reserve Total Cleanup v14.0 (100% Survival): demolish unauthorized ruins, loose stones, stray towers & old ruined library ("old_library_ruin"|"plaza_north"|"plaza_south"|"east_houses"|"west_alley"|"south_sitio"|"sitio_roof"|"craters"|"ravine_restore"|"rat_tunnels"|"watchtower_ravine"|"clutter_purge"|"auto"), plus floating blocks in the North Ravine Natural Reserve (-14..28, z=162..194) and rat tunnels beneath Sítio Grande (-24..24, z=196..250, y<=63), recycling blocks and sealing holes underneath!',
            params: {
                'sector': { type: 'string', description: 'One of: old_library_ruin, plaza_north, plaza_south, east_houses, west_alley, south_sitio, sitio_roof, craters, ravine_restore, rat_tunnels, watchtower_ravine, clutter_purge, auto.' },
            },
            perform: runAsAction(async (agent, sector) => {
                await skills.clearVillageDebris(agent.bot, sector || 'auto');
                agent.mind?.recordMilestone(`Demoliu entulhos e pedras soltas no setor ${sector || 'auto'}`);
                agent.society?.completeWorkOrder('clean_roof_holes');
            }, false, 14)
        },
        {
            name: '!healTerrainAndCanopies',
            description: 'Landscape Healing v3.0: demolish unauthorized acacia boxes in Sítio Grande & roof junk, fill deep surface craters and 1x2 rat tunnels across the village lawn with dirt/cobblestone (grass top), and remove floating tree leaves/orphan logs!',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.healTerrainAndCanopies(agent.bot);
                agent.mind?.recordMilestone('Curou crateras, túneis de rato, folhas flutuantes e limpou o Sítio Grande');
                agent.society?.completeWorkOrder('clean_roof_holes');
            }, false, 14)
        },
        {
            name: '!cleanRoofAndHoles',
            description: 'Alias to Landscape Healing v3.0 (!healTerrainAndCanopies): remove unauthorized acacia boxes & roof junk, seal surface craters and 1x2 rat tunnels, and clear floating leaves.',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.cleanRoofAndHoles(agent.bot);
                agent.mind?.recordMilestone('Limpou telhado/acácia do Sítio Grande e curou buracos e folhas flutuantes');
                agent.society?.completeWorkOrder('clean_roof_holes');
            }, false, 14)
        },
        {
            name: '!runPlan',
            description: 'Execute a short deterministic sequence of 2 to 4 commands separated by `|` in a single turn (use single quotes inside for string args, e.g. "!placeBlockAt(\'oak_door\', -4, 64, 217) | !placeBlockAt(\'oak_door\', -3, 64, 217)"). Stops immediately if any step fails.',
            params: {
                'steps_pipe': { type: 'string', description: '2 to 4 commands separated by | using single quotes for inner strings.' },
            },
            perform: async function (agent, steps_pipe) {
                const { executeCommand, containsCommand } = await import('./index.js');
                const rawSteps = String(steps_pipe || '')
                    .split('|')
                    .map(s => s.trim())
                    .filter(Boolean)
                    .slice(0, 4);
                if (rawSteps.length === 0) {
                    return 'Action output:\nPlan is empty.';
                }
                const summaries = [];
                for (let idx = 0; idx < rawSteps.length; idx++) {
                    let stepStr = rawSteps[idx];
                    if (stepStr && !stepStr.startsWith('!') && /^[a-zA-Z][a-zA-Z0-9_]*/.test(stepStr)) {
                        stepStr = '!' + stepStr;
                    }
                    const cmdName = containsCommand(stepStr);
                    if (!cmdName || cmdName === '!runPlan' || cmdName === '!newAction') {
                        summaries.push(`Step ${idx + 1} (${stepStr}): skipped/invalid.`);
                        break;
                    }
                    if (agent.decision_engine?.shouldAbortCurrentTurn(true)) {
                        summaries.push(`Step ${idx + 1}: paused for incoming partner message.`);
                        break;
                    }
                    const out = await executeCommand(agent, stepStr);
                    const cleanOut = String(out || '').replace(/^Action output:\s*/i, '').trim();
                    summaries.push(`Step ${idx + 1} (${cmdName}): ${cleanOut || 'done'}`);
                    if (!out || isActionFailureOutput(cleanOut)) {
                        summaries.push(`Plan halted at step ${idx + 1} due to failure.`);
                        break;
                    }
                }
                return `Action output:\n${summaries.join('\n')}`;
            }
        },
        {
            name: '!husbandryAndBreed',
            description: 'Sustainable Animal Husbandry v16.0 (100% Survival): shear wool sheep without killing, breed cow/sheep/pig/chicken pairs for leather & food, and preserve breeding stock.',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.husbandryAndBreed(agent.bot);
                agent.mind?.recordMilestone('Praticou pecuária sustentável e reprodução de animais nos pastos da Guilda');
                agent.society?.completeWorkOrder('husbandry');
            }, false, 10)
        },
        {
            name: '!mayorDispatch',
            description: 'Mayor executive Master Plan dispatch v18.0 (100% Survival): broadcast consolidated 3x Expanded (270m radius) Master Plan compliance score, top priorities across all 6 citizens (incl. Vega), protection rules (no digging under Sítio Grande, North Ravine reserve, Off-Site Mine -115,64,165), and place civic signs if nearby.',
            params: {},
            perform: runAsAction(async (agent) => {
                await skills.mayorDispatch(agent);
            }, false, 8)
        },
        {
            name: '!beautifyCivicDetail',
            description: 'Creative micro-urbanism v18.0 (100% Survival): place a lantern post, park bench, or pocket flower/sapling garden at an approved spot nearby.',
            params: {
                'style': { type: 'string', description: 'Style: "auto", "lantern_post", "civic_bench", or "pocket_garden".' },
            },
            perform: runAsAction(async (agent, style) => {
                await skills.beautifyCivicDetail(agent.bot, style || 'auto');
            }, false, 8)
        },
        {
            name: '!pruneFloatingTreesAndBlocks',
            description: 'Forestry & Sky Cleanup v26.0 (100% Survival): completely dismantle floating cut-tree canopies (leaves/logs without ground trunk) and orphan floating beams/blocks using LIFO step-up, replanting saplings >=6m apart.',
            params: {
                'cx': { type: 'int', description: 'Center X coordinate (or current X).' },
                'cz': { type: 'int', description: 'Center Z coordinate (or current Z).' },
                'radius': { type: 'int', description: 'Search radius in blocks (12 to 30).', domain: [8, 36] },
            },
            perform: runAsAction(async (agent, cx, cz, radius) => {
                await skills.pruneFloatingTreesAndBlocks(agent.bot, cx, cz, radius || 22);
            }, false, 10)
        },
        {
            name: '!healLawnAndTorchClutter',
            description: 'Landscape & Lighting Caretaker v26.0 (100% Survival): replace misplaced stone/cobblestone/deepslate on green lawns with natural dirt/grass, fill 1x1 surface holes, collect abandoned outdoor crafting_tables, and prune excess spammed ground torches.',
            params: {
                'cx': { type: 'int', description: 'Center X coordinate.' },
                'cz': { type: 'int', description: 'Center Z coordinate.' },
                'radius': { type: 'int', description: 'Radius in blocks (12 to 32).', domain: [8, 36] },
            },
            perform: runAsAction(async (agent, cx, cz, radius) => {
                await skills.healLawnAndTorchClutter(agent.bot, cx, cz, radius || 24);
            }, false, 10)
        },
        {
            name: '!executeCivicBacklog',
            description: 'Living City Backlog Executor v26.0 (100% Survival): claim and execute your next open municipal pendência (or a specific MB-XX / CID-XX / PR-XX ID) verified from the 108-photo urban audit.',
            params: {
                'task_id': { type: 'string', description: 'Pendência ID (e.g. "auto", "MB-01", "MB-06", "MB-17").' },
            },
            perform: runAsAction(async (agent, task_id) => {
                await skills.executeCivicBacklog(agent.bot, task_id || 'auto');
            }, false, 12)
        },
    ] : []),
    {
        name: '!useOn',
        description: 'Use (right click) the given tool on the nearest target of the given type.',
        params: {
            'tool_name': { type: 'string', description: 'Name of the tool to use, or "hand" for no tool.' },
            'target': { type: 'string', description: 'The target as an entity type, block type, or "nothing" for no target.' }
        },
        perform: runAsAction(async (agent, tool_name, target) => {
            await skills.useToolOn(agent.bot, tool_name, target);
        })
    },
];
