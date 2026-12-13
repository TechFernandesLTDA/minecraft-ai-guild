import { getBlockId, getItemId } from "../../utils/mcdata.js";
import { actionsList } from './actions.js';
import { queryList } from './queries.js';
import { getDecisionEngine } from '../decision_engine.js';
import { getAdaptiveNav, isAdaptiveMoveEnabled } from '../adaptive_nav.js';
import { resolveItemAlias } from '../crafting_encyclopedia.js';
import settings from '../settings.js';
import * as world from '../library/world.js';
import * as skills from '../library/skills.js';

let suppressNoDomainWarning = true;

const commandList = queryList.concat(actionsList);
const commandMap = {};
for (let command of commandList) {
    commandMap[command.name] = command;
}

export function getCommand(name) {
    return commandMap[name];
}

export function blacklistCommands(commands) {
    const unblockable = ['!stop', '!stats', '!inventory', '!goal'];
    for (let command_name of commands) {
        if (unblockable.includes(command_name)){
            console.warn(`Command ${command_name} is unblockable`);
            continue;
        }
        delete commandMap[command_name];
        delete commandList.find(command => command.name === command_name);
    }
}

const commandRegexLegacy = /!(\w+)(?:\(((?:-?\d+(?:\.\d+)?|true|false|"[^"]*")(?:\s*,\s*(?:-?\d+(?:\.\d+)?|true|false|"[^"]*"))*)\))?/;
const argRegexLegacy = /-?\d+(?:\.\d+)?|true|false|"[^"]*"/g;

// Em modo adaptativo aceita também strings com aspas simples e kwargs nomeados (`x=10,y=64`)
const commandRegexAdaptive = /!(\w+)(?:\(((?:\s*(?:[a-zA-Z_][a-zA-Z0-9_]*\s*=\s*)?(?:-?\d+(?:\.\d+)?|true|false|"[^"]*"|'[^']*'))(?:\s*,\s*(?:[a-zA-Z_][a-zA-Z0-9_]*\s*=\s*)?(?:-?\d+(?:\.\d+)?|true|false|"[^"]*"|'[^']*'))*\s*)\))?/;
const argRegexAdaptive = /-?\d+(?:\.\d+)?|true|false|"[^"]*"|'[^']*'/g;

function activeCommandRegex() {
    return isAdaptiveMoveEnabled() ? commandRegexAdaptive : commandRegexLegacy;
}

function activeArgRegex() {
    return isAdaptiveMoveEnabled() ? argRegexAdaptive : argRegexLegacy;
}

export function containsCommand(message) {
    const commandMatch = message.match(activeCommandRegex());
    if (commandMatch)
        return "!" + commandMatch[1];
    return null;
}

export function commandExists(commandName) {
    if (!commandName.startsWith("!"))
        commandName = "!" + commandName;
    return commandMap[commandName] !== undefined;
}

function parseBoolean(input) {
    switch(input.toLowerCase()) {
        case 'false':
        case 'f':
        case '0':
        case 'off':
            return false;
        case 'true':
        case 't':
        case '1':
        case 'on':
            return true;
        default:
            return null;
    }
}

function checkInInterval(number, lowerBound, upperBound, endpointType) {
    switch (endpointType) {
        case '[)':
            return lowerBound <= number && number < upperBound;
        case '()':
            return lowerBound < number && number < upperBound;
        case '(]':
            return lowerBound < number && number <= upperBound;
        case '[]':
            return lowerBound <= number && number <= upperBound;
        default:
            throw new Error('Unknown endpoint type:', endpointType)
    }
}

export function parseCommandMessage(message) {
    const commandMatch = message.match(activeCommandRegex());
    if (!commandMatch) return `Command is incorrectly formatted`;

    const commandName = "!"+commandMatch[1];

    let args;
    if (commandMatch[2]) {
        const cleanedArgStr = isAdaptiveMoveEnabled()
            ? commandMatch[2].replace(/(^|,)\s*[a-zA-Z_][a-zA-Z0-9_]*\s*=\s*/g, '$1 ')
            : commandMatch[2];
        args = cleanedArgStr.match(activeArgRegex()) || [];
    } else args = [];

    const command = getCommand(commandName);
    if(!command) return `${commandName} is not a command.`

    const params = commandParams(command);
    const paramNames = commandParamNames(command);
    
    const DEFAULT_FALLBACK_ARGS = {
        '!mineResourcesExpedition': ['10'],
        '!cleanFloatingCanopiesAndTerrain': ['40'],
        '!craftGuildComfortAndBeds': ['6'],
        '!huntFoodDaytime': ['4'],
        '!buildCommunityFarm': ['14', '64', '218'],
        '!buildOrganizedMine': ['-32', '64', '206'],
        '!buildRavineSpiralStaircase': ['6', '64', '185', '8'],
        '!prepareBuildMaterials': ['house'],
        '!clearVillageDebris': ['auto'],
        '!searchRecipes': ['categorias'],
        '!getCraftingPlan': ['lantern', '1'],
        '!assistAlly': ['auto'],
        '!consultMasterPlan': ['diagnostico'],
        '!beautifyCivicDetail': ['auto'],
    };
    if (args.length === 0 && isAdaptiveMoveEnabled() && command.name === '!runPlan') {
        args = ['__AUTO_WORK_ORDER__'];
    } else if (args.length === 0 && DEFAULT_FALLBACK_ARGS[command.name]) {
        args = DEFAULT_FALLBACK_ARGS[command.name].slice();
    } else if (command.name === '!goToCoordinates' && args.length === 3) {
        args = [...args, '2'];
    } else if (command.name === '!getCraftingPlan' && args.length === 1) {
        args = [...args, '1'];
    }

    if (args.length !== params.length)
        return `Command ${command.name} was given ${args.length} args, but requires ${params.length} args.`;

    
    for (let i = 0; i < args.length; i++) {
        const param = params[i];
        let arg = args[i].trim();
        if ((arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))) {
            arg = arg.substring(1, arg.length-1);
        }
        
        switch(param.type) {
            case 'int':
                arg = Number.parseInt(arg); break;
            case 'float':
                arg = Number.parseFloat(arg); break;
            case 'boolean':
                arg = parseBoolean(arg); break;
            case 'BlockName':
            case 'BlockOrItemName':
            case 'ItemName':
                if (arg.endsWith('plank') || arg.endsWith('seed'))
                    arg += 's';
                if (isAdaptiveMoveEnabled() && param.type === 'ItemName' && getItemId(arg) == null) {
                    const aliased = resolveItemAlias(arg);
                    if (aliased && getItemId(aliased) != null) arg = aliased;
                }
            case 'string':
                break;
            default:
                throw new Error(`Command '${commandName}' parameter '${paramNames[i]}' has an unknown type: ${param.type}`);
        }
        if(arg === null || Number.isNaN(arg))
            return `Error: Param '${paramNames[i]}' must be of type ${param.type}.`

        if(typeof arg === 'number') {
            const domain = param.domain;
            if(domain) {
                if (!domain[2]) domain[2] = '[)';
                if(!checkInInterval(arg, ...domain)) {
                    return `Error: Param '${paramNames[i]}' must be an element of ${domain[2][0]}${domain[0]}, ${domain[1]}${domain[2][1]}.`;
                }
            } else if (!suppressNoDomainWarning) {
                console.warn(`Command '${commandName}' parameter '${paramNames[i]}' has no domain set. Expect any value [-Infinity, Infinity].`)
                suppressNoDomainWarning = true;
            }
        } else if(param.type === 'BlockName') {
            if(getBlockId(arg) == null) return `Invalid block type: ${arg}.`
        } else if(param.type === 'ItemName') {
            if(getItemId(arg) == null) return `Invalid item type: ${arg}.`
        } else if(param.type === 'BlockOrItemName') {
            if(getBlockId(arg) == null && getItemId(arg) == null) return `Invalid block or item type: ${arg}.`
        }
        args[i] = arg;
    }
    
    return { commandName, args };
}

export function truncCommandMessage(message) {
    const commandMatch = message.match(activeCommandRegex());
    if (commandMatch) {
        return message.substring(0, commandMatch.index + commandMatch[0].length);
    }
    return message;
}

export function isAction(name) {
    return actionsList.find(action => action.name === name) !== undefined;
}

function commandParams(command) {
    if (!command.params)
        return [];
    return Object.values(command.params);
}

function commandParamNames(command) {
    if (!command.params)
        return [];
    return Object.keys(command.params);
}

function numParams(command) {
    return commandParams(command).length;
}

export async function executeCommand(agent, message) {
    let parsed = parseCommandMessage(message);
    if (typeof parsed === 'string')
        return parsed;

    console.log('parsed command:', parsed);
    const command = getCommand(parsed.commandName);
    let numArgs = parsed.args ? parsed.args.length : 0;
    if (isAdaptiveMoveEnabled()) {
        if (parsed.commandName === '!assistAlly' && numArgs === 0) {
            parsed.args = ['auto'];
            numArgs = 1;
        } else if (parsed.commandName === '!runPlan' && (numArgs === 0 || parsed.args?.[0] === '__AUTO_WORK_ORDER__' || !String(parsed.args?.[0] || '').trim())) {
            const invItems = agent?.bot?.inventory?.items?.()?.length || 0;
            const recCmd = agent?.society?.getRecommendedWorkOrder?.(Math.min(1, invItems / 36))?.cmd || '!tendTreeFarm("auto")';
            parsed.args = [recCmd];
            numArgs = 1;
        }
    }
    if (numArgs !== numParams(command))
        return `Command ${command.name} was given ${numArgs} args, but requires ${numParams(command)} args.`;

    const engine = getDecisionEngine(agent);
    let finalArgs = parsed.args;
    let guardNotes = [];
    let preSnapshot = null;
    if (engine && isAction(parsed.commandName) && parsed.commandName !== '!runPlan') {
        const pre = await engine.evaluatePreAction(parsed.commandName, parsed.args, {
            getInvCounts: world.getInventoryCounts,
            consumeFn: skills.consume,
        });
        if (pre.blocked) {
            console.warn('[DecisionGuard] Ação bloqueada:', pre.reason);
            return `Action output:\n${pre.reason}`;
        }
        finalArgs = pre.args;
        guardNotes = pre.notes || [];
        preSnapshot = pre.preSnapshot || null;
    }

    const t0 = performance.now();
    const result = await command.perform(agent, ...finalArgs);
    const dtMs = performance.now() - t0;

    if (getAdaptiveNav(agent.bot) && isAction(parsed.commandName)) {
        try { await skills.purgeInferiorAndEquipBestGear(agent.bot); } catch {}
    }

    if (engine && isAction(parsed.commandName) && parsed.commandName !== '!runPlan') {
        const post = engine.recordPostAction(parsed.commandName, finalArgs, result || '', dtMs, preSnapshot);
        if (post?.extraNotes?.length > 0) {
            guardNotes.push(...post.extraNotes);
        }
    }
    if (guardNotes.length > 0 && typeof result === 'string') {
        return `${guardNotes.join('\n')}\n${result}`;
    }
    return result;
}

const COMPACT_GUILD_DOCS = [
    ['!prepareBuildMaterials', '(project:str)', 'retira materiais nos baús e pré-crafta (house|plaza|ravine_stairs|library|market|heal_terrain|windmill|watchtower|port)'],
    ['!tendTreeFarm', '(side:str)', 'planta mudas, aduba e colhe madeira renovável no Bosque Leste/Oeste ("east"|"west"|"auto")'],
    ['!buildVillageHouse', '(x:int,y:int,z:int,owner:str)', 'casa A-frame v11.0 (Escola Davi) c/ contrafortes, jardineiras, barris, beiral, varanda, venezianas e chaminé'],
    ['!buildCivicSpace', '(kind:str,x:int,y:int,z:int)', 'plaza|market|grand_library|mirante v14.0'],
    ['!buildGrandLibrary', '(x:int,y:int,z:int)', 'Grande Biblioteca 13x9 atrás do Sítio (-6,64,240) c/ estantes e passarela'],
    ['!renovateSitioGrande', '()', 'drena água leste, limpa telhado e remove pilares no Sítio Grande'],
    ['!buildLandmark', '(kind:str,x:int,y:int,z:int)', 'marco Craft Games v11.0: windmill(24,64,224) | watchtower(-26,67,195) | port(10,64,246)'],
    ['!buildRavineSpiralStaircase', '(x:int,topY:int,z:int,botY:int)', 'escadaria circular na Ravina Norte (6,64,185,8)'],
    ['!buildFootbridge', '(x1:int,z1:int,x2:int,z2:int,y:int)', 'ponte peatonal 3 blocos c/ pilares, guarda-corpo e lanternas'],
    ['!buildOrganizedMine', '(x:int,y:int,z:int)', 'mina larga 3x3 oficial (-32,64,206)'],
    ['!buildPavedRoad', '(x1:int,z1:int,x2:int,z2:int,y:int)', 'estrada larga 5 blocos (pedra e terra/cascalho) c/ postes e flores'],
    ['!healSitioPerimeter', '()', 'demole acácia ilegal, fecha buracos do Sítio e limpa folhas'],
    ['!clearVillageDebris', '(sector:str)', 'demole ruínas, pedras soltas, lixo e tapa buracos (old_library_ruin|global_sweep|craters|sitio_roof|plaza_north|plaza_south|east_houses|west_alley|south_sitio|auto)'],
    ['!goToBed', '()', 'dorme na SUA cama individual à noite'],
    ['!goToCoordinates', '(x:num,y:num,z:num,closeness:num)', 'ir às coords'],
    ['!goToSurface', '()', 'subir à superfície'],
    ['!moveAway', '(dist:num)', 'explorar setor virgem'],
    ['!collectBlocks', '(type:str,num:int)', 'coletar blocos (nunca pedra/terra na vila)'],
    ['!craftRecipe', '(name:str,num:int)', 'crafta QUALQUER das 803+ receitas (AutoCraft DAG multi-etapas automático!)'],
    ['!searchRecipes', '(query:str)', 'busca em TODAS as 803+ receitas + fundições (PT-BR/EN, categoria ou ingrediente)'],
    ['!getCraftingPlan', '(item:str,qty:int)', 'plano completo passo-a-passo de qualquer receita (com estoque dos baús e fornalha)'],
    ['!craftable', '()', 'lista todos os itens craftáveis agora (direto e multi-etapas)'],
    ['!smeltItem', '(item:str,num:int)', 'fundir na fornalha'],
    ['!smartSmelt', '()', 'fundição em lote (minério/carne/areia)'],
    ['!placeBlockAt', '(type:str,x:int,y:int,z:int)', 'colocar 1 bloco'],
    ['!putInChest', '(item:str,num:int)', 'guardar no baú'],
    ['!takeFromChest', '(item:str,num:int)', 'pegar no baú'],
    ['!viewChest', '()', 'ver baús próximos'],
    ['!organizeAndDeposit', '()', 'limpar mochila e depositar'],
    ['!organizeGuildDoubleChests', '()', 'organizar 5 Baús Duplos'],
    ['!equipBestFromGuildChests', '()', 'vestir upgrades dos baús'],
    ['!forgeTeamGear', '()', 'forjar armaduras/ferramentas de ferro'],
    ['!mineResourcesExpedition', '(steps:int)', 'minerar pela Mina 3x3'],
    ['!buildCommunityFarm', '(x:int,y:int,z:int)', 'horta 2x fileiras alternadas, composteira bone_meal & cana (14,64,218)'],
    ['!husbandryAndBreed', '()', 'tosquiar ovelhas s/ matar e reproduzir vacas/porcos/ovelhas/galinhas'],
    ['!consultCodex', '(topic:str)', 'consultar sabedoria e aprendizado (biomas|materiais|animais|plantacoes|crescimento|aprendizado)'],
    ['!consultMasterPlan', '(topic:str)', 'consultar Plano Diretor 300m e secretarias (diagnostico|prefeito|distritos|eixos|topografia|codigo_obras)'],
    ['!mayorDispatch', '()', 'boletim executivo do Prefeito & placas cívicas'],
    ['!beautifyCivicDetail', '(style:str)', 'micro-urbanismo criativo: poste de lanterna, banco ou jardim (auto|lantern_post|civic_bench|pocket_garden)'],
    ['!huntFoodDaytime', '(meat:int)', 'caçar e assar comida de dia preservando casais reprodutores'],
    ['!gatherWoolAndSand', '(beds:int,sand:int)', 'coletar areia/lã externa'],
    ['!craftGuildComfortAndBeds', '(beds:int)', 'garantir 6 camas e vidro/livros'],
    ['!patrolAndLightPerimeter', '(x:int,y:int,z:int,r:int)', 'ronda externa anti-mobs'],
    ['!consume', '(item:str)', 'comer'],
    ['!attack', '(mob:str)', 'atacar mob hostil'],
    ['!shareWithAlly', '(ally:str,item:str,n:int)', 'entregar item a colega'],
    ['!assistAlly', '(ally:str)', 'ajudar colega (combate/suprimento/obra conjunta)'],
    ['!teamChat', '(msg:str)', 'rádio curto p/ equipe'],
    ['!runPlan', '(steps_pipe:str)', 'encadear 2-4 comandos separados por |'],
];

export function getCommandDocs(agent) {
    if (isAdaptiveMoveEnabled()) {
        // V4.1: Lista enxuta de comandos úteis (~1.350 chars = -83% tokens, 100% estável p/ prefix cache!)
        const lines = [
            '\n*COMANDOS (1 !cmd(...) por turno, aspas duplas em strings, sem markdown):',
        ];
        for (const [name, sig, desc] of COMPACT_GUILD_DOCS) {
            if (agent.blocked_actions.includes(name)) continue;
            lines.push(`${name}${sig}: ${desc}`);
        }
        return lines.join('\n') + '\n*\n';
    }
    const fullTypes = {
        'float':             'number',
        'int':               'number',
        'BlockName':         'string',
        'ItemName':          'string',
        'BlockOrItemName':   'string',
        'boolean':           'bool'
    };
    let docs = `\n*COMMAND DOCS\n You can use the following commands to perform actions and get information about the world. 
    Use the commands with the syntax: !commandName or !commandName("arg1", 1.2, ...) if the command takes arguments.\n
    Do not use codeblocks. Use double quotes for strings. Only use one command in each response, trailing commands and comments will be ignored.\n`;
    for (let command of commandList) {
        if (agent.blocked_actions.includes(command.name)) {
            continue;
        }
        docs += command.name + ': ' + command.description + '\n';
        if (command.params) {
            docs += 'Params:\n';
            for (let param in command.params) {
                docs += `${param}: (${fullTypes[command.params[param].type]??command.params[param].type}) ${command.params[param].description}\n`;
            }
        }
    }
    return docs + '*\n';
}
