import * as world from '../library/world.js';
import * as mc from '../../utils/mcdata.js';
import { getCommandDocs } from './index.js';
import convoManager from '../conversation.js';
import { checkLevelBlueprint, checkBlueprint } from '../tasks/construction_tasks.js';
import { load } from 'cheerio';
import { isAdaptiveMoveEnabled } from '../adaptive_nav.js';
import { getDecisionEngine } from '../decision_engine.js';
import {
    findCraftableNow,
    formatDetailedGuildCraftingPlan,
    getCraftingIndex,
    searchAllRecipes,
} from '../crafting_encyclopedia.js';
import { getSharedKnowledgeLedger } from '../ecology_codex.js';
import { queryMasterPlan } from '../urban_master_plan.js';
import { getSharedCityBacklog } from '../city_backlog.js';
import { getAgentBicameralBrain } from '../bicameral_brain.js';
import { existsSync, readFileSync } from 'fs';
import path from 'path';

const pad = (str) => {
    return '\n' + str + '\n';
}

// queries are commands that just return strings and don't affect anything in the world
export const queryList = [
    {
        name: "!stats",
        description: "Get your bot's location, health, hunger, and time of day.", 
        perform: function (agent) {
            let bot = agent.bot;
            let res = 'STATS';
            let pos = bot.entity.position;
            res += `\n- Position: x: ${pos.x.toFixed(2)}, y: ${pos.y.toFixed(2)}, z: ${pos.z.toFixed(2)}`;
            res += `\n- Gamemode: ${bot.game.gameMode}`;
            res += `\n- Health: ${Math.round(bot.health)} / 20`;
            res += `\n- Hunger: ${Math.round(bot.food)} / 20`;
            res += `\n- Biome: ${world.getBiomeName(bot)}`;
            let weather = "Clear";
            if (bot.rainState > 0)
                weather = "Rain";
            if (bot.thunderState > 0)
                weather = "Thunderstorm";
            res += `\n- Weather: ${weather}`;

            if (bot.time.timeOfDay < 6000) {
                res += '\n- Time: Morning';
            } else if (bot.time.timeOfDay < 12000) {
                res += '\n- Time: Afternoon';
            } else {
                res += '\n- Time: Night';
            }

            let action = agent.actions.currentActionLabel;
            if (agent.isIdle())
                action = 'Idle';
            res += `\- Current Action: ${action}`;

            let players = world.getNearbyPlayerNames(bot);
            let bots = convoManager.getInGameAgents().filter(b => b !== agent.name);
            players = players.filter(p => !bots.includes(p));

            res += '\n- Nearby Human Players: ' + (players.length > 0 ? players.join(', ') : 'None.');
            res += '\n- Nearby Bot Players: ' + (bots.length > 0 ? bots.join(', ') : 'None.');

            res += '\n' + agent.bot.modes.getMiniDocs() + '\n';
            return pad(res);
        }
    },
    {
        name: "!inventory",
        description: "Get your bot's inventory.",
        perform: function (agent) {
            let bot = agent.bot;
            let inventory = world.getInventoryCounts(bot);
            let res = 'INVENTORY';
            for (const item in inventory) {
                if (inventory[item] && inventory[item] > 0)
                    res += `\n- ${item}: ${inventory[item]}`;
            }
            if (res === 'INVENTORY') {
                res += ': Nothing';
            }
            else if (agent.bot.game.gameMode === 'creative') {
                res += '\n(You have infinite items in creative mode. You do not need to gather resources!!)';
            }

            let helmet = bot.inventory.slots[5];
            let chestplate = bot.inventory.slots[6];
            let leggings = bot.inventory.slots[7];
            let boots = bot.inventory.slots[8];
            res += '\nWEARING: ';
            if (helmet)
                res += `\nHead: ${helmet.name}`;
            if (chestplate)
                res += `\nTorso: ${chestplate.name}`;
            if (leggings)
                res += `\nLegs: ${leggings.name}`;
            if (boots)
                res += `\nFeet: ${boots.name}`;
            if (!helmet && !chestplate && !leggings && !boots)
                res += 'Nothing';

            return pad(res);
        }
    },
    {
        name: "!nearbyBlocks",
        description: "Get the blocks near the bot.",
        perform: function (agent) {
            let bot = agent.bot;
            let res = 'NEARBY_BLOCKS';
            let blocks = world.getNearestBlocks(bot);
            let block_details = new Set();
            
            for (let block of blocks) {
                let details = block.name;
                if (block.name === 'water' || block.name === 'lava') {
                    details += block.metadata === 0 ? ' (source)' : ' (flowing)';
                }
                block_details.add(details);
            }
            for (let details of block_details) {
                res += `\n- ${details}`;
            }
            if (block_details.size === 0) {
                res += ': none';
            } 
            else {
                res += '\n- ' + world.getSurroundingBlocks(bot).join('\n- ');
                res += `\n- First Solid Block Above Head: ${world.getFirstBlockAboveHead(bot, null, 32)}`;
            }
            return pad(res);
        }
    },
    {
        name: "!craftable",
        description: "Get the craftable items with the bot's inventory (direct and multi-step DAG in guild mode).",
        perform: function (agent) {
            if (isAdaptiveMoveEnabled()) {
                const bot = agent.bot;
                const inv = world.getInventoryCounts(bot);
                const dec = getDecisionEngine(bot);
                const chests = dec?.state?.home_chest_contents || {};
                const idx = getCraftingIndex(bot.version || null);
                const multi = findCraftableNow(inv, chests, { limit: 30, version: bot.version || null });
                const direct = world.getCraftableItems(bot) || [];
                const merged = [...new Set([...multi.map((m) => m.name), ...direct])];
                const lines = [
                    `CRAFTABLE_ITEMS (${merged.length} prontos agora | Enciclopédia: ${idx.totalCraftable} receitas + ${idx.totalSmeltable} fundições):`,
                ];
                if (merged.length === 0) {
                    lines.push('- nenhum com a mochila atual (retire recursos dos baús ou use !searchRecipes("categorias"))');
                } else {
                    const multiTag = new Set(multi.filter((m) => m.multiStep).map((m) => m.name));
                    for (const item of merged.slice(0, 35)) {
                        lines.push(`- ${item}${multiTag.has(item) ? ' [AutoCraft DAG]' : ''}`);
                    }
                }
                return pad(lines.join('\n'));
            }
            let craftable = world.getCraftableItems(agent.bot);
            let res = 'CRAFTABLE_ITEMS';
            for (const item of craftable) {
                res += `\n- ${item}`;
            }
            if (res == 'CRAFTABLE_ITEMS') {
                res += ': none';
            }
            return pad(res);
        }
    },
    {
        name: "!searchRecipes",
        description: "Search ALL 803+ Minecraft crafting and smelting recipes by item name (PT-BR or EN), category (iluminacao, decoracao, estacoes, construcao, ferramentas, combate, alimentos, redstone, transporte, armazenamento, corantes, categorias) or ingredient.",
        params: {
            query: {
                type: 'string',
                description: 'Item name (PT-BR/EN), category, or ingredient name (e.g. "lanterna", "decoracao", "iron_ingot", "categorias").'
            }
        },
        perform: function (agent, query = 'categorias') {
            const bot = agent.bot;
            const inv = world.getInventoryCounts(bot);
            const dec = getDecisionEngine(bot);
            const chests = dec?.state?.home_chest_contents || {};
            const out = searchAllRecipes(query, inv, chests, { limit: 15, version: bot.version || null });
            return pad(out);
        }
    },
    {
        name: "!entities",
        description: "Get the nearby players and entities.",
        perform: function (agent) {
            let bot = agent.bot;
            let res = 'NEARBY_ENTITIES';
            let players = world.getNearbyPlayerNames(bot);
            let bots = convoManager.getInGameAgents().filter(b => b !== agent.name);
            players = players.filter(p => !bots.includes(p));

            for (const player of players) {
                res += `\n- Human player: ${player}`;
            }
            for (const bot of bots) {
                res += `\n- Bot player: ${bot}`;
            }

            let nearbyEntities = world.getNearbyEntities(bot);
            let entityCounts = {};
            let villagerIds = [];
            let babyVillagerIds = [];
            let villagerDetails = [];
            
            for (const entity of nearbyEntities) {
                if (entity.type === 'player' || entity.name === 'item')
                    continue;
                    
                if (!entityCounts[entity.name]) {
                    entityCounts[entity.name] = 0;
                }
                entityCounts[entity.name]++;
                
                if (entity.name === 'villager') {
                    if (entity.metadata && entity.metadata[16] === 1) {
                        babyVillagerIds.push(entity.id);
                    } else {
                        const profession = world.getVillagerProfession(entity);
                        villagerIds.push(entity.id);
                        villagerDetails.push({
                            id: entity.id,
                            profession: profession
                        });
                    }
                }
            }
            
            for (const [entityType, count] of Object.entries(entityCounts)) {
                if (entityType === 'villager') {
                    let villagerInfo = `${count} ${entityType}(s)`;
                    if (villagerDetails.length > 0) {
                        const detailStrings = villagerDetails.map(v => `(${v.id}:${v.profession})`);
                        villagerInfo += ` - Adults: ${detailStrings.join(', ')}`;
                    }
                    if (babyVillagerIds.length > 0) {
                        villagerInfo += ` - Baby IDs: ${babyVillagerIds.join(', ')} (babies cannot trade)`;
                    }
                    res += `\n- entities: ${villagerInfo}`;
                } else {
                    res += `\n- entities: ${count} ${entityType}(s)`;
                }
            }
            
            if (res == 'NEARBY_ENTITIES') {
                res += ': none';
            }
            return pad(res);
        }
    },
    {
        name: "!modes",
        description: "Get all available modes and their docs and see which are on/off.",
        perform: function (agent) {
            return agent.bot.modes.getDocs();
        }
    },
    {
        name: '!savedPlaces',
        description: 'List all saved locations.',
        perform: async function (agent) {
            return "Saved place names: " + agent.memory_bank.getKeys();
        }
    }, 
    {
        name: '!checkBlueprintLevel',
        description: 'Check if the level is complete and what blocks still need to be placed for the blueprint',
        params: {
            'levelNum': { type: 'int', description: 'The level number to check.', domain: [0, Number.MAX_SAFE_INTEGER] }
        },
        perform: function (agent, levelNum) {
            let res = checkLevelBlueprint(agent, levelNum);
            console.log(res);
            return pad(res);
        }
    }, 
    {
        name: '!checkBlueprint',
        description: 'Check what blocks still need to be placed for the blueprint',
        perform: function (agent) {
            let res = checkBlueprint(agent);
            return pad(res);
        }
    }, 
    {
        name: '!getBlueprint',
        description: 'Get the blueprint for the building',
        perform: function (agent) {
            let res = agent.task.blueprint.explain();
            return pad(res);
        }
    }, 
    {
        name: '!getBlueprintLevel',
        description: 'Get the blueprint for the building',
        params: {
            'levelNum': { type: 'int', description: 'The level number to check.', domain: [0, Number.MAX_SAFE_INTEGER] }
        },
        perform: function (agent, levelNum) {
            let res = agent.task.blueprint.explainLevel(levelNum);
            console.log(res);
            return pad(res);
        }
    },
    {
        name: '!getCraftingPlan',
        description: "Provides a comprehensive crafting plan for a specified item. This includes a breakdown of required ingredients, the exact quantities needed, and an analysis of missing ingredients or extra items needed based on the bot's current inventory.",
        params: {
            targetItem: { 
                type: 'string', 
                description: 'The item that we are trying to craft' 
            },
            quantity: { 
                type: 'int',
                description: 'The quantity of the item that we are trying to craft',
                optional: true,
                domain: [1, Infinity, '[)'],
                default: 1
            }
        },
        perform: function (agent, targetItem, quantity = 1) {
            let bot = agent.bot;
            const curr_inventory = world.getInventoryCounts(bot);

            if (isAdaptiveMoveEnabled()) {
                const dec = getDecisionEngine(bot);
                const chests = dec?.state?.home_chest_contents || {};
                return pad(formatDetailedGuildCraftingPlan(targetItem, quantity, curr_inventory, chests, { version: bot.version || null }));
            }

            const target_item = targetItem;
            let existingCount = curr_inventory[target_item] || 0;
            let prefixMessage = '';
            if (existingCount > 0) {
                curr_inventory[target_item] -= existingCount;
                prefixMessage = `You already have ${existingCount} ${target_item} in your inventory. If you need to craft more,\n`;
            }

            try {
                let craftingPlan = mc.getDetailedCraftingPlan(target_item, quantity, curr_inventory);
                craftingPlan = prefixMessage + craftingPlan;
                return pad(craftingPlan);
            } catch (error) {
                console.error("Error generating crafting plan:", error);
                return `An error occurred while generating the crafting plan: ${error.message}`;
            }
        },
    },
    {
        name: '!searchWiki',
        description: 'Search the Minecraft Wiki for the given query.',
        params: {
            'query': { type: 'string', description: 'The query to search for.' }
        },
        perform: async function (agent, query) {
            const url = `https://minecraft.wiki/w/${query}`
            try {
                const response = await fetch(url);
                if (response.status === 404) {
                  return `${query} was not found on the Minecraft Wiki. Try adjusting your search term.`;
                }
                const html = await response.text();
                const $ = load(html);
            
                const parserOutput = $("div.mw-parser-output");
                
                parserOutput.find("table.navbox").remove();

                const divContent = parserOutput.text();
            
                return divContent.trim();
              } catch (error) {
                console.error("Error fetching or parsing HTML:", error);
                return `The following error occurred: ${error}`
              }
        }
    },
    {
        name: '!help',
        description: 'Lists all available commands and their descriptions.',
        perform: async function (agent) {
            return getCommandDocs(agent);
        }
    },
    ...(isAdaptiveMoveEnabled() ? [
        {
            name: '!consultCodex',
            description: 'Consult the Guild Ecological & Technical Codex (biomas, materiais, combustivel, animais, plantacoes, crescimento, aprendizado, or any specific item/biome/animal name).',
            params: {
                'topic': { type: 'string', description: 'Topic or item/biome/animal name (e.g. "biomas", "materiais", "animais", "plantacoes", "crescimento", "aprendizado", "sheep").' }
            },
            perform: function (agent, topic) {
                const ledger = getSharedKnowledgeLedger();
                if (!ledger) return 'Codex available only in adaptive mode.';
                return pad(ledger.queryCodex(topic, agent.name));
            }
        },
        {
            name: '!consultMasterPlan',
            description: 'Consult the 3x Expanded (270m radius, x=-275..265, z=-52..488) City Master Plan & Municipal Secretariats (prefeito, distritos, eixos, topografia, codigo_obras, diagnostico, or any district/6-citizen name incl. Vega).',
            params: {
                'topic': { type: 'string', description: 'Topic: "diagnostico", "prefeito", "distritos", "eixos", "topografia", "codigo_obras", or a district/citizen name.' }
            },
            perform: function (agent, topic) {
                let auditData = {};
                try {
                    const ap = path.resolve(process.cwd(), '..', 'runs', 'v2_society_live', 'latest_audit.json');
                    if (existsSync(ap)) auditData = JSON.parse(readFileSync(ap, 'utf8'));
                } catch {}
                return pad(queryMasterPlan(topic, agent.name, auditData, agent.society?.state?.ledger || {}));
            }
        },
        {
            name: '!inspectCivicBacklog',
            description: 'Inspect the live City Backlog v26.0 (open/completed/citizen-created pendências, your social charter, inner free-will initiatives, and priority urban repairs).',
            perform: function (agent) {
                return pad(getSharedCityBacklog().formatBacklogReport(agent.name));
            }
        },
        {
            name: '!inspectBrainAndDreams',
            description: 'Inspect your Bicameral Brain v27.0 (Rational vs Creative hemisphere weights, Wisdom Level, procedural mastery, latest REM dream, long-term memories, causal lessons, and collective wisdom).',
            perform: function (agent) {
                const brain = agent.bicameral_brain || getAgentBicameralBrain(agent.name);
                const st = brain.state;
                const skillsTxt = Object.values(st.procedural_skills || {})
                    .sort((a, b) => b.mastery - a.mastery)
                    .map((s) => `${s.domain}=${Math.round(s.mastery * 100)}% (${s.successes}/${s.attempts})`)
                    .join(', ') || 'iniciando jornada';
                const lastDream = st.active_dream_seed
                    ? `Sonho: "${st.active_dream_seed.narrative}" | Propósito do Dia: "${st.active_dream_seed.morning_aspiration}"`
                    : 'Ainda aguarda a primeira noite de sono para sonhar.';
                const mems = (st.long_term_memories || []).slice(-3).map((m) => `  - ${m.summary}`).join('\n') || '  - Em formação';
                const lessons = (st.causal_lessons || []).slice(-3).map((l) => `  - ${l.rule}`).join('\n') || '  - Observando causas e efeitos';
                const col = brain.getRelevantCollectiveKnowledge(3).map((c) => `  - ${c.insight}`).join('\n') || '  - Sabedoria coletiva nascendo';
                return pad(
                    `=== CÉREBRO BICAMERAL VIVO v27.0 (${agent.name} · ${st.archetype}) ===\n` +
                    `Nível de Sabedoria: ${st.wisdom_level} (${st.xp_total} XP) | Racional=${Math.round(st.hemispheres.rational_weight * 100)}% vs Criativo=${Math.round(st.hemispheres.creative_weight * 100)}% (${st.hemispheres.mode}, temp=${st.hemispheres.recommended_temperature})\n` +
                    `Síntese do Corpo Caloso: ${st.hemispheres.corpus_callosum_synthesis}\n` +
                    `Maestria Procedural: ${skillsTxt}\n` +
                    `Último Sonho REM: ${lastDream}\n` +
                    `Memórias Autobiográficas:\n${mems}\n` +
                    `Lições Causais Aprendidas:\n${lessons}\n` +
                    `Sabedoria Coletiva da Sociedade:\n${col}`
                );
            }
        }
    ] : []),
];
