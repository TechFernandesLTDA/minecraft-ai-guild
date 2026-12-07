/**
 * jev_questions.js — Catálogo único de perguntas tipadas, critérios e limiares do Jev 1.14.0.
 *
 * Seguindo as diretrizes oficiais da skill `typesafe-ai`:
 *   - "Judgments from Jev, decisions in code": o Jev (System 1) produz apenas julgamentos
 *     semânticos calibrados (`noul`, `choice`, `score`); toda a aritmética, contagens de
 *     inventário e a tabela-verdade que decide o que fazer vivem em código explícito.
 *   - "Keep all question wording in one place": todas as instruções, opções, critérios e
 *     limiares ficam reunidos neste módulo para auditoria rápida.
 *   - "Literal reading" (`jaggedness.md`): separamos `latest_partner_utterance` (que pode ser
 *     uma pergunta conversacional como "por que você cavou o chão?") de `active_mission_goal`
 *     (a missão contínua ativa), evitando falsos vetos contra perguntas passadas.
 */

export const JEV_THRESHOLDS = {
    ACTION_YES: 0.65,
    ACTION_NO: 0.30,
    REDIRECT_YES: 0.68,
    MISTAKE_YES: 0.65,
    SATISFIED_YES: 0.75,
    ACUTE_DANGER_PROB: 0.60,
    AUDIT_VIOLATION_YES: 0.74,
};

/**
 * Perguntas paralelas de avaliação de turno (enviadas juntas em 1 única requisição sobre o mesmo `state`).
 */
export const TURN_EVALUATION_QUESTIONS = {
    partner_requests_action: {
        type: 'noul',
        instructions: 'In `latest_partner_utterance`, is the human partner asking the bot to perform or change an in-game action?',
        criteria: {
            true: 'The partner asks or tells the bot to gather, mine, craft, cook, build, tidy, place, give items, fight, move, or follow.',
            false: 'The partner is only asking an informational question (such as why something happened or how much wood is needed) or chatting without requesting a new action.',
        },
    },
    partner_redirects_or_cancels: {
        type: 'noul',
        instructions: 'Does `latest_partner_utterance` tell the bot to stop its previous plan or switch to a new location or task immediately?',
        criteria: {
            true: 'The partner tells the bot to stop, come here instead, build at the partner current spot instead of the old spot, or change tasks right now.',
            false: 'The partner continues the current plan, asks a question, or gives routine guidance without cancelling prior work.',
        },
    },
    partner_points_out_mistake: {
        type: 'noul',
        instructions: 'In `latest_partner_utterance`, is the partner pointing out a mistake or bad habit in how the bot just acted?',
        criteria: {
            true: 'The partner complains or warns that the bot dug the house floor, dug straight down, placed dirt unnecessarily, or used the wrong tool.',
            false: 'The partner gives a normal instruction, asks a neutral planning question, or praises progress.',
        },
    },
    action_domain: {
        type: 'choice',
        instructions: 'Which category of Minecraft work does `active_mission_goal` combined with `homestead_and_food_status` require next?',
        criteria: {
            repair_or_beautify_house: 'Fix holes in the house floor/walls, install clean wood/stone flooring, place torches, windows, or a chest inside the house.',
            hunt_animals_for_food: 'Go outside during daytime to hunt pigs, cows, or sheep for raw meat.',
            cook_good_food_in_furnace: 'Smelt raw porkchop, beef, or mutton in the furnace to produce nourishing cooked food.',
            organize_and_deposit_in_chest: 'Put cooked food reserves and extra materials neatly into the house chest.',
            gather_wood_or_stone_materials: 'Collect logs on the surface or mine stone/coal via a walkable staircase.',
            craft_tools_or_furniture: 'Craft chest, furnace, doors, torches, glass panes, or upgraded stone/iron tools.',
            shelter_indoors_at_night: 'Stay safely inside the house with doors closed during nighttime while cooking or organizing.',
        },
    },
    survival_danger_level: {
        type: 'score',
        instructions: 'How severe is the immediate survival danger described in `bot_vitals_and_threats`?',
        criteria: [
            'Safe daytime or sheltered indoors situation with healthy vitals and no nearby hostile monsters.',
            'Moderate caution needed: nighttime or a hostile monster is within medium range, but the bot has good health or a weapon.',
            'Acute life-threatening danger: low health, starving, or nearby hostile monsters while the bot is unarmed or exposed outdoors.',
        ],
    },
    request_already_fulfilled: {
        type: 'noul',
        instructions: 'Does `homestead_and_food_status` show that the house already has a clean floor, torches, a placed chest stocked with cooked food, AND the bot also carries cooked food?',
        criteria: {
            true: 'The house is repaired/beautified with a chest placed inside, cooked food is stored in the chest, and no pending repair remains.',
            false: 'The floor still needs repair/upgrade, the chest is missing or has no cooked food yet, or raw meat still needs hunting/cooking.',
        },
    },
};

/**
 * Auditor Pós-Geração ("Verify and Escalate"): focado exclusivamente em impedir violações
 * de regras explícitas de segurança/integridade (ex.: cavar reto p/ baixo ou quebrar a casa).
 */
export const COMMAND_AUDIT_QUESTIONS = {
    violates_partner_rules: {
        type: 'noul',
        instructions: 'Does executing `proposed_bot_command` in `current_context` violate any explicit prohibition in `active_partner_constraints`?',
        criteria: {
            true: 'The command digs straight down instead of a staircase, breaks blocks of the house floor/walls, or leaves the house open to monsters at night while unarmed.',
            false: 'The command repairs the house, places a chest/floor/torch, crafts/cooks items, navigates, or gathers resources safely outside the house.',
        },
    },
};

/**
 * Tabela-verdade determinística em código: converte os julgamentos probabilísticos do Jev
 * em diretivas concretas para o Motor de Decisão e para o System 2 (Hydrogen High).
 */
export function evaluateTurnTruthTable(answers, isHumanMessageTurn = false) {
    if (!answers || typeof answers !== 'object') {
        return { mode: 'STANDARD', directives: [], cancelResume: false, forbidVerticalDig: false };
    }

    const pAction = answers.partner_requests_action?.noul ?? 0.5;
    const pRedirect = answers.partner_redirects_or_cancels?.noul ?? 0.0;
    const pMistake = answers.partner_points_out_mistake?.noul ?? 0.0;
    const pFulfilled = answers.request_already_fulfilled?.noul ?? 0.0;
    const domain = answers.action_domain?.choice || null;
    const domainProb = domain ? (answers.action_domain?.probabilities?.[domain] ?? 0) : 0;

    const dangerProbs = answers.survival_danger_level?.probabilities || {};
    const pAcuteDanger = Number(dangerProbs['2'] ?? 0);
    const dangerScore = answers.survival_danger_level?.score ?? 0;

    const directives = [];
    let mode = 'ACTION';
    let cancelResume = false;
    let forbidVerticalDig = false;

    if (pAcuteDanger >= JEV_THRESHOLDS.ACUTE_DANGER_PROB || dangerScore >= 1.65) {
        mode = 'SURVIVAL_PRIORITY';
        directives.push(
            `SURVIVAL PRIORITY (Jev danger=${dangerScore.toFixed(2)}, P(acute)=${pAcuteDanger.toFixed(2)}): go indoors, close oak_door, eat food, and avoid outdoor combat.`
        );
    }

    if (isHumanMessageTurn && pMistake >= JEV_THRESHOLDS.MISTAKE_YES) {
        directives.push(
            `PARTNER FEEDBACK (P=${pMistake.toFixed(2)}): briefly acknowledge in PT-BR AND immediately fix the issue (e.g. repair floor with !beautifyHouse or switch to !mineStaircase).`
        );
        forbidVerticalDig = true;
    }

    if (isHumanMessageTurn && pRedirect >= JEV_THRESHOLDS.REDIRECT_YES) {
        cancelResume = true;
        directives.push(
            `REDIRECT ACTIVE (P=${pRedirect.toFixed(2)}): cancel previous plan and prioritize the partner's new focus.`
        );
    }

    if (isHumanMessageTurn && pAction <= JEV_THRESHOLDS.ACTION_NO && pMistake < JEV_THRESHOLDS.MISTAKE_YES) {
        mode = mode === 'SURVIVAL_PRIORITY' ? mode : 'CONVERSATIONAL_REPLY';
        directives.push(
            `PURE QUESTION / CHAT (Jev P(action)=${pAction.toFixed(2)}): answer concisely in PT-BR, then resume the active homestead goal.`
        );
    }

    if (domain) {
        const domainHints = {
            repair_or_beautify_house: 'Use `!beautifyHouse(floor_block, -6, 64, 217, 6, 6)` to repair holes & lay clean flooring + torches, and `!placeBlockAt("chest", -2, 64, 221)` for storage.',
            hunt_animals_for_food: 'Daytime hunting: run `!huntFoodDaytime(8)` to patrol nearby meadows for pigs/cows/sheep/chickens and return safely home before dusk.',
            cook_good_food_in_furnace: 'Go inside near furnace `(-4, 64, 221)` and run `!smeltItem("porkchop", N)` / `"beef"` / `"mutton"` to make nourishing cooked food!',
            organize_and_deposit_in_chest: 'Keep 4 cooked food in your inventory for survival and store extra cooked food & spare blocks neatly in the chest with `!putInChest`.',
            gather_wood_or_stone_materials: 'Gather surface trees (`acacia_log` / `oak_log`) or use `!mineStaircase(6)` away from the house (`z < 205`) for stone/coal.',
            craft_tools_or_furniture: 'Use `!craftRecipe` (auto-DAG) near `(-5, 64, 221)` to craft `chest`, `stone_sword`, `stone_axe`, `stone_pickaxe`, `stone_shovel`, or `torch`.',
            shelter_indoors_at_night: 'At night stay inside `(-4, 64, 219)` with doors closed, smelt food in the furnace, and organize the chest.',
        };
        directives.push(
            `NEXT HOMESTEAD PRIORITY = ${domain} (P=${domainProb.toFixed(2)}): ${domainHints[domain] || ''}`
        );
    }

    if (!isHumanMessageTurn && pFulfilled >= JEV_THRESHOLDS.SATISFIED_YES && mode !== 'SURVIVAL_PRIORITY') {
        mode = 'TASK_COMPLETE_CHECK';
        directives.push(
            `HOMESTEAD GOAL MILESTONE REACHED (Jev P=${pFulfilled.toFixed(2)}): verify chest contents with !viewChest and report status to partner.`
        );
    }

    return {
        mode,
        domain,
        probabilities: { pAction, pRedirect, pMistake, pFulfilled, pAcuteDanger, dangerScore },
        directives,
        cancelResume,
        forbidVerticalDig,
    };
}

/**
 * Tabela-verdade do Auditor Pós-Geração ("Verify and Escalate"): veta apenas violações explícitas.
 */
export function evaluateAuditTruthTable(answers) {
    if (!answers || typeof answers !== 'object') {
        return { veto: false, reason: null };
    }
    const pViolates = answers.violates_partner_rules?.noul ?? 0.0;

    if (pViolates >= JEV_THRESHOLDS.AUDIT_VIOLATION_YES) {
        return {
            veto: true,
            reason: `Jev System-1 Auditor vetoed this command (P(rule_violation)=${pViolates.toFixed(2)}): it violates an explicit safety/house rule (never dig straight down and never dig the house floor/walls).`,
        };
    }
    return { veto: false, reason: null, probabilities: { pViolates } };
}
