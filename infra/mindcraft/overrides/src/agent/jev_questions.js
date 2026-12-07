/**
 * jev_questions.js — Catálogo único de perguntas tipadas, critérios e limiares do Jev 1.14.0.
 *
 * Seguindo as diretrizes oficiais da skill `typesafe-ai`:
 *   - "Judgments from Jev, decisions in code": o Jev (System 1) produz apenas julgamentos
 *     semânticos calibrados (`noul`, `choice`, `score`); toda a aritmética, contagens de
 *     inventário e a tabela-verdade que decide o que fazer vivem em código explícito.
 *   - "Keep all question wording in one place": todas as instruções, opções, critérios e
 *     limiares ficam reunidos neste módulo para auditoria rápida.
 *   - "Ask about the null case separately": `action_domain` (`choice`) trabalha em par com
 *     `partner_requests_action` (`noul`) para separar perguntas conversacionais de ordens.
 */

export const JEV_THRESHOLDS = {
    // Limiares iniciais calibrados conforme recomendação 0.7 / 0.3 da skill typesafe-ai
    ACTION_YES: 0.65,
    ACTION_NO: 0.30,
    REDIRECT_YES: 0.68,
    MISTAKE_YES: 0.65,
    SATISFIED_YES: 0.72,
    ACUTE_DANGER_PROB: 0.60,
    AUDIT_VIOLATION_YES: 0.68,
    AUDIT_ALIGNMENT_NO: 0.28,
};

/**
 * Perguntas paralelas de avaliação de turno (enviadas juntas em 1 única requisição sobre o mesmo `state`).
 */
export const TURN_EVALUATION_QUESTIONS = {
    partner_requests_action: {
        type: 'noul',
        instructions: 'In `latest_partner_message`, is the human partner asking the bot to perform or change an in-game action?',
        criteria: {
            true: 'The partner asks or tells the bot to gather, mine, craft, build, place, give items, fight, move, or follow.',
            false: 'The partner is only asking an informational question (such as how much wood is needed or why something happened) or making a casual comment without requesting an action.',
        },
    },
    partner_redirects_or_cancels: {
        type: 'noul',
        instructions: 'Does `latest_partner_message` tell the bot to stop its previous plan or switch to a new location or task immediately?',
        criteria: {
            true: 'The partner tells the bot to stop, come here instead, build at the partner current spot instead of the old spot, or change tasks right now.',
            false: 'The partner continues the current plan, asks a question, or gives routine guidance without cancelling prior work.',
        },
    },
    partner_points_out_mistake: {
        type: 'noul',
        instructions: 'In `latest_partner_message`, is the partner pointing out a mistake or bad habit in how the bot just acted?',
        criteria: {
            true: 'The partner complains or warns that the bot dug straight down, placed dirt unnecessarily, used the wrong tool/material, or tried to hand an item across a wall.',
            false: 'The partner gives a normal instruction, asks a neutral planning question, or praises progress.',
        },
    },
    action_domain: {
        type: 'choice',
        instructions: 'Which category of Minecraft work does `latest_partner_message` primarily focus on?',
        criteria: {
            move_or_follow_partner: 'Come to the partner, follow the partner, or walk to specific coordinates.',
            gather_surface_wood_or_food: 'Chop trees for logs, collect surface plants/blocks, or hunt animals for food.',
            mine_staircase_underground: 'Dig underground in a staircase to obtain stone, cobblestone, coal, or iron ore.',
            craft_or_smelt_items: 'Craft tools, torches, planks, doors, crafting table, furnace, or smelt items.',
            build_or_place_structure: 'Build a house, walls, roof, or place functional blocks like doors, torches, or a crafting table at a spot.',
            give_items_to_partner: 'Hand over or drop tools, torches, food, or blocks directly to the partner.',
            combat_or_evade_hostiles: 'Attack hostile monsters or flee from skeletons, zombies, spiders, or creepers.',
        },
    },
    survival_danger_level: {
        type: 'score',
        instructions: 'How severe is the immediate survival danger described in `bot_vitals_and_threats`?',
        criteria: [
            'Safe daytime or sheltered situation with healthy vitals and no nearby hostile monsters.',
            'Moderate caution needed: nighttime or a hostile monster is within medium range, but the bot has good health or a weapon.',
            'Acute life-threatening danger: low health, starving, or nearby hostile monsters while the bot is unarmed or exposed.',
        ],
    },
    request_already_fulfilled: {
        type: 'noul',
        instructions: 'Does `last_action_result` show that the specific task requested in `latest_partner_message` has already been completely finished?',
        criteria: {
            true: 'The action output confirms the final item was delivered, the final structure/doors were placed, or all requested targets were completed.',
            false: 'Only an intermediate step finished, an error occurred, or more steps are still required to satisfy `latest_partner_message`.',
        },
    },
};

/**
 * Perguntas de auditoria pós-geração ("Verify and Escalate"): verificam se o comando escolhido
 * pelo modelo gerador (System 2) respeita as restrições explícitas do parceiro humano.
 */
export const COMMAND_AUDIT_QUESTIONS = {
    matches_partner_goal: {
        type: 'noul',
        instructions: 'Does `proposed_bot_command` directly advance or prepare a required prerequisite for `latest_partner_message`?',
        criteria: {
            true: 'The command gathers a needed material, crafts a needed item, moves to the needed spot, or performs the exact action requested.',
            false: 'The command is unrelated to `latest_partner_message` or wanders off on an unrequested task.',
        },
    },
    violates_partner_rules: {
        type: 'noul',
        instructions: 'Does `proposed_bot_command` violate any explicit rule stated in `active_partner_constraints`?',
        criteria: {
            true: 'The command digs straight down when vertical digging is forbidden, crafts wooden tools when stone is available and requested, or ignores a direct safety constraint.',
            false: 'The command respects all rules in `active_partner_constraints`.',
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

    // Linha 1 da tabela-verdade: risco agudo de morte domina qualquer tarefa não-emergencial
    if (pAcuteDanger >= JEV_THRESHOLDS.ACUTE_DANGER_PROB || dangerScore >= 1.65) {
        mode = 'SURVIVAL_PRIORITY';
        directives.push(
            `SURVIVAL PRIORITY (Jev danger=${dangerScore.toFixed(2)}, P(acute)=${pAcuteDanger.toFixed(2)}): retreat indoors, eat food, or equip/craft a weapon before exposed work.`
        );
    }

    // Linha 2: parceiro apontou erro comportamental -> registra correção imediata
    if (isHumanMessageTurn && pMistake >= JEV_THRESHOLDS.MISTAKE_YES) {
        directives.push(
            `PARTNER FEEDBACK DETECTED (P=${pMistake.toFixed(2)}): briefly acknowledge the mistake in PT-BR and immediately switch to the corrected method.`
        );
        if (domain === 'mine_staircase_underground') {
            forbidVerticalDig = true;
        }
    }

    // Linha 3: parceiro redirecionou/cancelou plano anterior -> cancela `followPlayer`/resume
    if (isHumanMessageTurn && pRedirect >= JEV_THRESHOLDS.REDIRECT_YES) {
        cancelResume = true;
        directives.push(
            `REDIRECT ACTIVE (P=${pRedirect.toFixed(2)}): abandon old coordinates/task and prioritize the partner's new request immediately.`
        );
    }

    // Linha 4: pergunta puramente conversacional (null case do Choice via companion Noul!)
    if (isHumanMessageTurn && pAction <= JEV_THRESHOLDS.ACTION_NO && pMistake < JEV_THRESHOLDS.MISTAKE_YES) {
        mode = mode === 'SURVIVAL_PRIORITY' ? mode : 'CONVERSATIONAL_REPLY';
        directives.push(
            `PURE QUESTION / CHAT (Jev P(action)=${pAction.toFixed(2)}): answer clearly and concisely in PT-BR; do NOT start an unnecessary destructive command unless needed.`
        );
    } else if (pAction >= JEV_THRESHOLDS.ACTION_YES && domain) {
        // Linha 5: pedido acionável claro -> roteia domínio tático
        const domainHints = {
            mine_staircase_underground: 'Use `!mineStaircase(depth)` to dig a walkable staircase; NEVER dig straight down.',
            build_or_place_structure: 'Use `!buildSimpleHouse` for houses or `!placeBlockAt` / `!runPlan` for doors, crafting_table, and torches.',
            craft_or_smelt_items: 'Use `!craftRecipe` directly for the final item (DAG auto-crafts planks/sticks/table) or `!smeltItem`.',
            give_items_to_partner: 'Use `!givePlayer(partner, item, count)` so line-of-sight and anti-pickup protection run.',
            gather_surface_wood_or_food: 'Use `!collectBlocks` on surface trees or `!attack` for food animals.',
            move_or_follow_partner: 'Use `!goToPlayer` or `!followPlayer` with adaptive pathfinding.',
            combat_or_evade_hostiles: 'Equip highest weapon via `!attack` or evade if unarmed/low HP.',
        };
        directives.push(
            `PRIMARY INTENT = ${domain} (P=${domainProb.toFixed(2)}): ${domainHints[domain] || ''}`
        );
        if (domain === 'mine_staircase_underground') {
            forbidVerticalDig = true;
        }
    }

    // Linha 6: em auto-turno pós-ação, verifica se a missão já terminou para evitar over-acting
    if (!isHumanMessageTurn && pFulfilled >= JEV_THRESHOLDS.SATISFIED_YES && mode !== 'SURVIVAL_PRIORITY') {
        mode = 'TASK_COMPLETE_CHECK';
        directives.push(
            `TASK LIKELY COMPLETE (Jev P=${pFulfilled.toFixed(2)}): if all parts of the partner's request are done, report completion in PT-BR without starting extra unrequested actions.`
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
 * Tabela-verdade do Auditor Pós-Geração ("Verify and Escalate").
 */
export function evaluateAuditTruthTable(answers) {
    if (!answers || typeof answers !== 'object') {
        return { veto: false, reason: null };
    }
    const pMatches = answers.matches_partner_goal?.noul ?? 0.5;
    const pViolates = answers.violates_partner_rules?.noul ?? 0.0;

    if (pViolates >= JEV_THRESHOLDS.AUDIT_VIOLATION_YES) {
        return {
            veto: true,
            reason: `Jev System-1 Auditor vetoed this command (P(rule_violation)=${pViolates.toFixed(2)}): it violates an explicit partner rule (e.g., no vertical digging or wrong tool tier). Pick a compliant command.`,
        };
    }
    if (pMatches <= JEV_THRESHOLDS.AUDIT_ALIGNMENT_NO) {
        return {
            veto: true,
            reason: `Jev System-1 Auditor flagged this command as off-target for the partner's request (P(matches_goal)=${pMatches.toFixed(2)}). Choose a command that directly serves the partner's goal or answer in chat.`,
        };
    }
    return { veto: false, reason: null, probabilities: { pMatches, pViolates } };
}
