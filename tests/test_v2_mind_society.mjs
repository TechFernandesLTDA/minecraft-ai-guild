import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeLocalModelResponse, computeDeterministicEmbedding } from '../mindcraft/src/models/ollama.js';
import { classifyDualFlashRoute } from '../mindcraft/src/models/openrouter.js';
import { compactMemoryLocally } from '../mindcraft/src/agent/history.js';
import { AgentMind, classifyThought } from '../mindcraft/src/agent/agent_mind.js';
import { SocietyEngine, TEN_COMMANDMENTS, THIRTY_GOOD_PRACTICES, DAVI_CRAFT_GAMES_PHASES, getZoneAt, isProtectedZone } from '../mindcraft/src/agent/society_engine.js';
import { TeamCoordinator } from '../mindcraft/src/agent/team_coordinator.js';
import { GuildBoard } from '../mindcraft/src/agent/guild_board.js';
import { MAYOR_AGENT_NAME, MASTER_PLAN_DISTRICTS, URBAN_IMPROVEMENTS_CATALOG_100, URBAN_STRUCTURAL_AXES, computeMasterPlanReport, isMayor, queryMasterPlan, validateUrbanPermit } from '../mindcraft/src/agent/urban_master_plan.js';
import { SFC_IMPROVEMENTS_CATALOG_100, TWELVE_LIVING_VIRTUES, computeCivicIndices, inspireCreativeSpark } from '../mindcraft/src/agent/civic_faith_creativity.js';
import { CityBacklogEngine, TEN_EVALUATION_IMPROVEMENT_ROUNDS_V39 } from '../mindcraft/src/agent/city_backlog.js';

// 1. Test V2-#02 & V2-#03: thought extraction + slash-command sanitization
{
    const raw = 'Pensamento: Preciso coletar madeira limpa para expandir a sociedade.\nVou buscar toras agora! `/collectBlocks("oak_log", 8)`';
    const { cleanText, thought } = sanitizeLocalModelResponse(raw);
    assert.equal(thought, 'Preciso coletar madeira limpa para expandir a sociedade.');
    assert.ok(cleanText.includes('!collectBlocks("oak_log", 8)'), `Expected !collectBlocks, got: ${cleanText}`);
    assert.ok(!cleanText.includes('/collectBlocks'), 'Should not retain leading slash');

    const raw2 = 'Hello world! Pensamento: Preciso ir até a cama azul agora. Vou descansar! !goToCoordinates(-12, 64, 224)';
    const res2 = sanitizeLocalModelResponse(raw2);
    assert.ok(res2.thought.includes('cama azul'), `Expected mid-text thought capture, got: ${res2.thought}`);
    assert.ok(!res2.cleanText.includes('Pensamento:'), `Thought leaked to chat: ${res2.cleanText}`);
    assert.ok(res2.cleanText.includes('!goToCoordinates(-12, 64, 224, 2)'), `Expected 4-arg goToCoordinates, got: ${res2.cleanText}`);

    const res3 = sanitizeLocalModelResponse('Vou minerar agora! !mineResourcesExpedition');
    assert.ok(res3.cleanText.includes('!mineResourcesExpedition(10)'), `Expected default arg 10, got: ${res3.cleanText}`);

    const res4 = sanitizeLocalModelResponse('Indo para o bosque! !move_to(-26, 64, 220)');
    assert.ok(res4.cleanText.includes('!goToCoordinates(-26, 64, 220, 2)'), `Expected move_to alias fix, got: ${res4.cleanText}`);

    const res5 = sanitizeLocalModelResponse('Coletando carvão! !collectBlock("coal_ore", 6)');
    assert.ok(res5.cleanText.includes('!collectBlocks("coal_ore", 6)'), `Expected singular collectBlock fix, got: ${res5.cleanText}`);
}

// 2. Test V2-#04: deterministic offline embedding
{
    const v1 = computeDeterministicEmbedding('construir sociedade organizada no minecraft');
    const v2 = computeDeterministicEmbedding('construir sociedade organizada no minecraft');
    const v3 = computeDeterministicEmbedding('minerar diamante profundo');
    assert.equal(v1.length, 64);
    assert.deepEqual(v1, v2);
    assert.notDeepEqual(v1, v3);
}

// 3. Test V2-#07..#12: AgentMind (thoughts, vitals, desires, milestones, social graph, anti-spam)
const hadCwdBots = fs.existsSync(path.resolve('./bots'));
const tmpBots = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-v2-mind-'));
try {
    const mind = new AgentMind({ name: 'Antigravity' }, tmpBots);
    mind.updateFromWorld({ health: 6, food: 4, timeOfDay: 13000, day: 2, hostilesNearby: 2, inventoryFill: 0.85, clutterCount: 3 });
    assert.equal(mind.state.mood, 'sobrevivencia_critica');
    assert.ok(mind.state.desires.sobreviver > 0.7, 'Survival desire should spike at low HP/food/night');
    assert.ok(mind.state.desires.organizar_e_limpar > 0.6, 'Organize desire should rise with full inv & clutter');

    const t = mind.recordThought('Preciso forjar armadura de ferro para a equipe');
    assert.equal(t.category, 'craft');
    assert.equal(classifyThought('Dormir na minha cama antes dos phantoms'), 'sobrevivencia');

    mind.recordMilestone('Limpou 15 folhas flutuantes do Sítio');
    mind.recordSleep();
    mind.recordSocialInteraction('Atlas', 5);
    assert.equal(mind.state.nights_slept, 1);
    assert.equal(mind.state.social_graph.Atlas.affinity, 75);

    assert.equal(mind.shouldSuppressDuplicateChat('Indo organizar os baús agora!'), false);
    assert.equal(mind.shouldSuppressDuplicateChat('Indo organizar os baús agora!'), true);

    const hud = mind.formatMindHUD();
    assert.ok(hud.includes('[MENTE, VIDA & VONTADES — v2.0]'));

    // 4. Test V2-#13..#18: SocietyEngine (5 eras, ledger, zoning, work orders)
    assert.equal(isProtectedZone(-5, 222), true);
    assert.equal(getZoneAt(-5, 222).id, 'residencial_casa');
    assert.equal(isProtectedZone(-40, 212), false);

    fs.writeFileSync(
        path.join(tmpBots, 'guild_member_Atlas.json'),
        JSON.stringify({
            name: 'Atlas',
            ts: Math.floor(Date.now() / 1000),
            health: 20,
            food: 18,
            inventory: { cooked_food: 16, iron_ingot: 14, raw_iron: 4, coal: 20, logs: 18, pick: 'iron_pickaxe', has_shield: true },
            chests_by_pos: {
                '-6,64,209': { ts: Math.floor(Date.now() / 1000), items: { bread: 10, iron_ingot: 6, oak_log: 24 } },
            },
        }),
        'utf-8'
    );
    const soc = new SocietyEngine({ name: 'Antigravity' }, tmpBots);
    const st = soc.sync(1, 200);
    assert.ok(st.era_id >= 2, `Expected Era >= 2 with healthy ledger, got ${st.era_id}`);
    assert.equal(st.ledger.total_iron_ingot, 20);
    assert.equal(st.ledger.total_cooked_food, 26);
    assert.equal(st.ledger.chests_tracked, 1);
    const order = soc.getRecommendedWorkOrder(0.8);
    assert.equal(order.cmd, '!organizeAndDeposit()');
    assert.equal(TEN_COMMANDMENTS.length, 10);
    assert.equal(THIRTY_GOOD_PRACTICES.length, 30);
    assert.equal(DAVI_CRAFT_GAMES_PHASES.length, 5);
    assert.equal(getZoneAt(24, 224).id, 'moinho_agricola');
    assert.equal(getZoneAt(-26, 195).id, 'torre_vigia_oeste');
    assert.equal(getZoneAt(10, 246).id, 'portinho_rio_sul');
    const socHud = soc.formatSocietyHUD({ x: -5, z: 222 }, 0.3);
    assert.ok(socHud.includes('[SOCIEDADE AUTÔNOMA'));
    assert.ok(socHud.includes('livre-arbítrio'));

    // 5. Test V4.2 OpenRouter Optimization Rounds (Zero-LLM local memory + Dual-Flash routing)
    const compacted = compactMemoryLocally('Fato antigo relevante', [
        { role: 'user', content: 'Renan_kakinho: deixe a biblioteca iluminada com lanternas' },
        { role: 'assistant', content: 'Vou instalar lanternas agora! !buildCivicSpace("library", 42, 64, 196)' },
        { role: 'system', content: 'Action output: Placed lantern at (42, 66, 196).' },
    ]);
    assert.ok(compacted.includes('Renan_kakinho'), 'Zero-LLM compactor must keep human requests');
    assert.ok(compacted.includes('!buildCivicSpace'), 'Zero-LLM compactor must keep recent commands');
    assert.ok(compacted.length <= 380, 'Zero-LLM compactor must stay within 380 chars');

    const rRoutine = classifyDualFlashRoute(
        [{ role: 'system', content: 'Action output: Placed oak_planks at (58, 65, 228).' }],
        'TACTICAL HUD: DAY | Hostiles=none',
        2,
    );
    assert.equal(rRoutine.useFast, true);
    assert.equal(rRoutine.route, 'dual_flash_fast');

    const rHuman = classifyDualFlashRoute(
        [{ role: 'user', content: 'Renan_kakinho: Iris, como está a biblioteca?' }],
        'TACTICAL HUD: DAY | Hostiles=none',
        2,
    );
    assert.equal(rHuman.useFast, false);
    assert.equal(rHuman.reason, 'human_chat');

    const rErr = classifyDualFlashRoute(
        [{ role: 'system', content: 'Action output: Action interrupted/failed: WatchdogTimeout' }],
        'TACTICAL HUD: DAY | Hostiles=none',
        3,
    );
    assert.equal(rErr.useFast, false);
    assert.equal(rErr.reason, 'error_recovery');

    const rCheck = classifyDualFlashRoute(
        [{ role: 'system', content: 'Action output: ok' }],
        'TACTICAL HUD: DAY | Hostiles=none',
        5,
    );
    assert.equal(rCheck.useFast, false);
    assert.equal(rCheck.reason, 'periodic_checkpoint');

    const rArch = classifyDualFlashRoute(
        [{ role: 'system', content: 'Action output: BuildVillageHouse: Falta realmente na casa: [oak_stairs]' }],
        'TACTICAL HUD: DAY | Hostiles=none',
        2,
        'Iris',
    );
    assert.equal(rArch.useFast, false);
    assert.equal(rArch.reason, 'architectural_planning');
    assert.equal(rArch.route, 'ultra_complex');

    // 6. Test V6.0 — 15 Rounds (Stanford Memory Stream + Reflection Tree + Faith Rituals + Daily Agenda + Mutual Aid + GDMC Chronicle + 9 Urban Zones)
    assert.equal(classifyThought('Gratidão à Voz do Alto por este amanhecer'), 'fe');
    mind.addMemory('Renan_kakinho pediu telhados A-frame com beiral e venezianas', 9, 'estetica');
    mind.addMemory('Ajudei Flora a vedar a fonte da Praça Central', 8, 'social');
    mind.addMemory('Construí pilares de carvalho e chaminé de pedra', 8, 'estetica');
    const retrieved = mind.retrieveRelevantMemories('telhado beiral venezianas', 2);
    assert.ok(retrieved.length === 2, 'Stanford retrieval must return top-k memories');
    assert.ok(retrieved[0].text.includes('telhados A-frame'), 'Relevant high-importance memory must rank #1');
    assert.ok((mind.state.reflections || []).length >= 1, 'Reflection Tree must auto-synthesize when cumulative importance >= 24');
    const prayer = mind.performVoluntaryFaithRitual('dawn_gratitude');
    assert.ok(prayer.includes('Voz do Alto'), 'Voluntary faith ritual must reference Voz do Alto');
    mind.recordMutualAid('Flora', 'given', '4x cooked_beef');
    assert.ok(mind.state.social_graph.Flora.trust > 72, 'Mutual aid must increase social trust');
    assert.equal(mind.state.social_graph.Flora.favors_given, 1);
    mind.updateFromWorld({ health: 20, food: 20, timeOfDay: 6000, day: 5 });
    assert.equal(mind.state.daily_agenda.active_slot, 'midday');
    assert.ok(mind.formatMindHUD().includes('Virtude='), 'Compact Mind HUD must surface chosen virtue');
    assert.ok(mind.formatMindHUD().includes('Agenda='), 'Compact Mind HUD must surface daily agenda');

    // GDMC Urban Master Plan zones + Living Civilization Chronicle + Sustainable Tree Farms
    assert.equal(getZoneAt(42, 216).id, 'distrito_civico_leste');
    assert.equal(getZoneAt(6, 185).id, 'mirante_ravina_norte');
    assert.equal(getZoneAt(78, 214).id, 'bosque_leste');
    assert.equal(getZoneAt(-78, 214).id, 'bosque_oeste');
    assert.equal(isProtectedZone(42, 216), false);
    const chron = soc.appendChronicle('Reconstrução v6.0', 'Casas A-frame com beiral, varanda e fonte vedada na Praça', 'arquitetura');
    assert.ok(chron && fs.existsSync(path.join(tmpBots, 'city_chronicle.md')), 'Chronicle must persist to city_chronicle.md');

    // 7. V7.0 DeepSeek leaked special token sanitizer (<｜end▁of▁sentence｜>)
    const leaked = sanitizeLocalModelResponse('!buildVillageHouse(-44,64,224,"Antigravity")<｜end▁of▁sentence｜>');
    assert.strictEqual(leaked.cleanText, '!buildVillageHouse(-44,64,224,"Antigravity")', 'Must strip DeepSeek special tokens');

    // 8. V8.0 Universal Crafting Encyclopedia (ALL 800+ recipes + multi-step recursive DAG + PT-BR search)
    const enc = await import('../mindcraft/src/agent/crafting_encyclopedia.js');
    const cIdx = enc.getCraftingIndex('1.21.4');
    assert.ok(cIdx.totalCraftable >= 750, `Expected >=750 craftable recipes, got ${cIdx.totalCraftable}`);
    assert.ok(cIdx.totalVariants >= 1400, `Expected >=1400 recipe variants, got ${cIdx.totalVariants}`);
    assert.strictEqual(enc.resolveItemAlias('lanterna', '1.21.4'), 'lantern');
    assert.strictEqual(enc.resolveItemAlias('estante', '1.21.4'), 'bookshelf');
    assert.strictEqual(enc.resolveItemAlias('bigorna', '1.21.4'), 'anvil');

    const lanternPlan = enc.planRecursiveCraft('lantern', 2, { oak_log: 2, coal: 2, iron_ingot: 2 }, {}, { version: '1.21.4' });
    assert.strictEqual(lanternPlan.ok, true, 'Must resolve multi-step lantern craft from raw log + coal + iron_ingot');
    assert.ok(lanternPlan.steps.some((s) => s.item === 'iron_nugget'), 'Must include iron_nugget intermediate');
    assert.ok(lanternPlan.steps.some((s) => s.item === 'torch'), 'Must include torch intermediate');

    const shelfPlan = enc.planRecursiveCraft('bookshelf', 1, { oak_log: 2, sugar_cane: 9, leather: 3 }, {}, { version: '1.21.4' });
    assert.strictEqual(shelfPlan.ok, true, 'Must resolve sugar_cane -> paper -> book -> bookshelf');
    assert.ok(shelfPlan.steps.some((s) => s.item === 'paper') && shelfPlan.steps.some((s) => s.item === 'book'));

    const craftableNow = enc.findCraftableNow({ oak_log: 2, coal: 2, iron_ingot: 2 }, {}, { version: '1.21.4', limit: 25 });
    assert.ok(craftableNow.some((c) => c.name === 'lantern'), 'findCraftableNow must detect multi-step lantern');

    const ptSearch = enc.searchAllRecipes('lanterna', { oak_log: 2, coal: 2, iron_ingot: 2 }, {}, { version: '1.21.4' });
    assert.ok(ptSearch.includes('lantern') && ptSearch.includes('PRONTO'), 'PT-BR search must find lantern and show ready status');

    const planText = enc.formatDetailedGuildCraftingPlan('estante', 1, { oak_log: 2 }, { sugar_cane: 9, leather: 3 }, { version: '1.21.4' });
    assert.ok(planText.includes('BAÚ DA GUILDA TEM'), 'Detailed plan must surface missing materials available in guild chests');

    // 9. V12.1 Anti-Herd Emergency Rescuer Election (only 1 helper sees SOCORRO DESIGNADO, others stay on construction)
    const nowSec = Math.floor(Date.now() / 1000);
    fs.writeFileSync(path.join(tmpBots, 'guild_member_Iris.json'), JSON.stringify({
        name: 'Iris', updated_ts: nowSec, hp: 7, food: 9, pos: { x: 42, y: 64, z: 215 }, gear_and_bag: { cooked_food: 0 },
    }));
    fs.writeFileSync(path.join(tmpBots, 'guild_member_Flora.json'), JSON.stringify({
        name: 'Flora', updated_ts: nowSec, hp: 20, food: 20, pos: { x: 40, y: 64, z: 215 }, gear_and_bag: { cooked_food: 6 },
    }));
    fs.writeFileSync(path.join(tmpBots, 'guild_member_Orion.json'), JSON.stringify({
        name: 'Orion', updated_ts: nowSec, hp: 20, food: 20, pos: { x: 24, y: 64, z: 224 }, gear_and_bag: { cooked_food: 0 },
    }));
    const socFlora = new SocietyEngine({ name: 'Flora' }, tmpBots);
    const socOrion = new SocietyEngine({ name: 'Orion' }, tmpBots);
    const socIris = new SocietyEngine({ name: 'Iris' }, tmpBots);
    socFlora._lastSyncMs = 0;
    const synced = socFlora.sync(5, 6000);
    assert.strictEqual(synced.designated_rescuers?.Iris, 'Flora', 'Closest healthy agent with food must be the sole designated rescuer');
    socOrion._lastSyncMs = 0;
    socOrion.sync(5, 6000);
    socIris._lastSyncMs = 0;
    socIris.sync(5, 6000);
    assert.ok(socFlora.formatSocietyHUD().includes('SOCORRO DESIGNADO'), 'Designated rescuer must see rescue alert');
    assert.ok(socIris.formatSocietyHUD().includes('EMERGÊNCIA PESSOAL'), 'Injured agent must see personal emergency');
    assert.ok(!socOrion.formatSocietyHUD().includes('SOCORRO DESIGNADO') && !socOrion.formatSocietyHUD().includes('EMERGÊNCIA'), 'Non-designated builder must NOT be distracted by herd alert');

    // 10. V13.0 Double-Chest Pair Deduplication + Raw Produce & East Market Ledger Tracking
    const tmpDedup = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-v13-dedup-'));
    try {
        fs.writeFileSync(path.join(tmpDedup, 'guild_member_Iris.json'), JSON.stringify({
            name: 'Iris', updated_ts: nowSec, hp: 20, food: 20, pos: { x: 42, y: 64, z: 236 },
            gear_and_bag: { cooked_food: 0 },
            chests_by_pos: {
                '-6,64,209': { ts: nowSec - 5, items: { carrot: 100, potato: 50, bread: 4 } },
                '-6,64,210': { ts: nowSec, items: { carrot: 100, potato: 50, bread: 4 } },
                '39,64,236': { ts: nowSec, items: { baked_potato: 12, torch: 8 } },
            },
        }));
        fs.writeFileSync(path.join(tmpDedup, 'guild_member_Flora.json'), JSON.stringify({
            name: 'Flora', updated_ts: nowSec, hp: 20, food: 20, pos: { x: 40, y: 64, z: 215 }, gear_and_bag: { cooked_food: 2 },
        }));
        const socDedup = new SocietyEngine({ name: 'Flora' }, tmpDedup);
        socDedup._lastSyncMs = 0;
        const dedupState = socDedup.sync(6, 6000);
        assert.strictEqual(dedupState.ledger.total_raw_edible, 100, 'Double chest halves (-6,64,209 & -6,64,210) must NOT double-count carrots');
        assert.strictEqual(dedupState.ledger.total_smeltable_food, 50, 'Double chest halves must NOT double-count raw potatoes');
        assert.strictEqual(dedupState.ledger.total_market_stock, 20, 'East Market outpost chest stock must be tracked in ledger');
        assert.strictEqual(dedupState.ledger.total_cooked_food, 18, 'Cooked food must count Flora(2)+DoubleChestBread(4)+MarketBakedPotato(12)');
    } finally {
        fs.rmSync(tmpDedup, { recursive: true, force: true });
    }

    // 11. V17.0 Teamwork, Active Scaffold Leases, Radio Dedupe & SocietyEngine Synergy Telemetry
    const prevAdaptive = process.env.MINDCRAFT_ADAPTIVE_MOVE;
    process.env.MINDCRAFT_ADAPTIVE_MOVE = '1';
    const tmpTw = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-v17-tw-'));
    try {
        const agMock = {
            name: 'Antigravity',
            bot: {
                username: 'Antigravity',
                health: 20,
                food: 20,
                entity: { position: { x: 10, y: 69, z: 215 } },
                players: {},
                inventory: { items: () => [], slots: [] },
            },
            prompter: { profile: {} },
            decision_engine: { state: { chests_by_pos: {}, resource_hotspots: {} } },
            isIdle: () => true,
        };
        agMock.guild_board = new GuildBoard(agMock, tmpTw);
        agMock.team_coordinator = new TeamCoordinator(agMock);
        agMock.team_coordinator.attachBot(agMock.bot);

        // Testa deduplicação de rádio (45s) e export de snapshot com andaime + pedido
        agMock.guild_board.postRadio('Mesma mensagem de obra!', 'chat');
        agMock.guild_board.postRadio('Mesma mensagem de obra!', 'chat');
        assert.strictEqual(agMock.guild_board.readRecentRadio(5).length, 1, 'GuildBoard must deduplicate identical radio broadcasts within 45s');

        agMock.team_coordinator.registerScaffold(10, 64, 70, 215, 'sitio_roof', 110);
        agMock.team_coordinator.postSupplyRequest('oak_log', 16, 'library');
        agMock.team_coordinator.acquireLease('build:library', 'coop_build', { project: 'library' }, 120, 'west_north');
        agMock.guild_board.publishSnapshot(true);

        const orionMock = {
            name: 'Orion',
            bot: {
                username: 'Orion',
                health: 20,
                food: 20,
                entity: { position: { x: 10, y: 50, z: 215 } },
                players: {},
                inventory: { items: () => [], slots: [] },
            },
            prompter: { profile: {} },
            decision_engine: { state: { chests_by_pos: {}, resource_hotspots: {} } },
            isIdle: () => true,
        };
        orionMock.guild_board = new GuildBoard(orionMock, tmpTw);
        orionMock.team_coordinator = new TeamCoordinator(orionMock);
        orionMock.team_coordinator.attachBot(orionMock.bot);
        const teamHud = orionMock.team_coordinator.formatCompactTeamHUD();
        assert.ok(teamHud.includes('Antigravity[pilar@10,215]'), `Expected active scaffold in compact Team HUD, got: ${teamHud}`);
        assert.ok(teamHud.includes('16xoak_log'), `Expected supply request in compact Team HUD, got: ${teamHud}`);

        orionMock.team_coordinator.recordTeamworkEvent('pillar_saves', 'Antigravity', '10,64,215');
        orionMock.guild_board.publishSnapshot(true);

        const socTw = new SocietyEngine({ name: 'Antigravity' }, tmpTw);
        socTw._lastSyncMs = 0;
        const twState = socTw.sync(10, 6000);
        assert.strictEqual(twState.teamwork.active_scaffolds_count, 1);
        assert.ok(twState.teamwork.active_leases['build:library']);
        assert.ok(twState.teamwork.underground_miners.includes('Orion'));
        assert.strictEqual(twState.teamwork.total_pillar_saves, 1);
        assert.ok(twState.teamwork.synergy_score >= 30);

        // 12. v18.0/v20.1 Mayor Antigravity, Plano Diretor Metropolitano 5x (700m) & 200 Cataloged Improvements
        assert.strictEqual(URBAN_IMPROVEMENTS_CATALOG_100.length, 100);
        assert.strictEqual(SFC_IMPROVEMENTS_CATALOG_100.length, 100);
        assert.strictEqual(MASTER_PLAN_DISTRICTS.length, 27);
        assert.strictEqual(URBAN_STRUCTURAL_AXES.length, 8);
        assert.strictEqual(TWELVE_LIVING_VIRTUES.length, 12);
        assert.strictEqual(isMayor(MAYOR_AGENT_NAME), true);
        assert.strictEqual(isMayor('Orion'), false);
        assert.strictEqual(twState.mayor.name, 'Antigravity');
        assert.ok(twState.civic_indices && typeof twState.civic_indices.ordem_urbana === 'number');
        const permitBad = validateUrbanPermit(-58, 64, 210, 'acacia_planks', 'Atlas');
        const permitOk = validateUrbanPermit(-58, 64, 210, 'oak_planks', 'Atlas');
        assert.strictEqual(permitBad.permitted, false);
        assert.strictEqual(permitOk.permitted, true);
        const mpQ = queryMasterPlan('prefeito', 'Antigravity');
        assert.ok(mpQ.includes('PREFEITURA MUNICIPAL') && mpQ.includes('Antigravity'));
        const mpMet = queryMasterPlan('metropole', 'Antigravity');
        assert.ok(mpMet.includes('VISÃO METROPOLITANA 5X') && mpMet.includes('700m'));
        const rep = computeMasterPlanReport({ avg_city_score: 7.62, gdmc_scores: { overall: 7.29 }, landscape_defects: { surface_craters: 80 } }, twState.ledger, []);
        assert.ok(rep.dispatches_by_citizen.Antigravity && rep.dispatches_by_citizen.Iris);
        assert.ok(rep.metropolitan_vision && rep.metropolitan_vision.radius_blocks === 700 && rep.metropolitan_vision.area_multiplier >= 5);
        const spark = inspireCreativeSpark('Iris', 'biblioteca', 10000, { lantern: 2 });
        assert.strictEqual(spark.spark_kind, 'lantern_post');
        const mayorMind = new AgentMind({ name: 'Antigravity' }, tmpTw);
        const faithBefore = mayorMind.state.vitals.stress = 0.5;
        mayorMind.performVoluntaryFaithRitual('dawn_gratitude');
        assert.ok(mayorMind.state.vitals.stress < faithBefore, 'Faith ritual must lower stress');
        assert.ok(mayorMind.formatMindHUD().includes('[PREFEITO]'), 'Mayor Mind HUD must display [PREFEITO]');

        // V21.5 Work-Order Lock + Auto-Conclusão (Finish-What-You-Start)
        const { DecisionEngine } = await import('../mindcraft/src/agent/decision_engine.js');
        const workBot = {
            entity: { position: { x: 40, y: 64, z: 215 } },
            inventory: { items: () => [{ name: 'oak_planks', count: 32 }, { name: 'stone_bricks', count: 24 }, { name: 'water_bucket', count: 1 }] },
            _activeWorkOrder: {
                kind: 'plaza',
                cmd: '!buildCivicSpace("plaza",42,64,216)',
                startedAt: Date.now(),
                expiresAt: Date.now() + 60000,
                executions: 0,
            },
        };
        const deWork = new DecisionEngine({ name: 'Antigravity' });
        deWork.attachBot(workBot);
        const wDep = await deWork.evaluatePreAction('!organizeAndDeposit', []);
        const wShare = await deWork.evaluatePreAction('!shareWithAlly', ['Flora', 'oak_planks', 12]);
        const wGoto = await deWork.evaluatePreAction('!goToCoordinates', [42, 64, 216, 2]);
        const wBuild = await deWork.evaluatePreAction('!buildCivicSpace', ['plaza', 42, 64, 216]);
        assert.strictEqual(wDep.blocked, true, 'WorkOrderLock must block organizeAndDeposit');
        assert.strictEqual(wShare.blocked, true, 'WorkOrderLock must block sharing active build material');
        assert.strictEqual(wGoto.blocked, true, 'WorkOrderLock must block redundant goToCoordinates <=16m');
        assert.strictEqual(wBuild.blocked, false, 'WorkOrderLock must allow executing the active build command');
        deWork.recordPostAction('!buildCivicSpace', ['plaza', 42, 64, 216], 'Praça JÁ ESTÁ 10/10 CONCLUÍDA!', 1200, null);
        assert.strictEqual(workBot._activeWorkOrder, null, 'recordPostAction must release WorkOrderLock on completion');

        // V23.1 Hierarquia Funcional com Liberdade sob os 10 Mandamentos
        const { SOCIETY_HIERARCHY, ENGINEERING_BEST_PRACTICES } = await import('../mindcraft/src/agent/society_engine.js');
        assert.strictEqual(SOCIETY_HIERARCHY.roles.Antigravity.rank, 1);
        assert.strictEqual(SOCIETY_HIERARCHY.roles.Iris.rank, 2);
        assert.strictEqual(SOCIETY_HIERARCHY.roles.Orion.rank, 3);
        assert.strictEqual(SOCIETY_HIERARCHY.roles.Atlas.rank, 3);
        assert.strictEqual(SOCIETY_HIERARCHY.roles.Flora.rank, 3);
        assert.strictEqual(SOCIETY_HIERARCHY.roles.Vega.rank, 3);
        assert.ok(SOCIETY_HIERARCHY.freedom_clause.includes('10 Mandamentos'));
        assert.ok(Array.isArray(ENGINEERING_BEST_PRACTICES) && ENGINEERING_BEST_PRACTICES.length >= 6);

        // V24.0 Rodada 1: Conhecimento estrutural & kits de boas práticas
        const { getSharedKnowledgeLedger, STRUCTURAL_BEST_PRACTICES } = await import('../mindcraft/src/agent/ecology_codex.js');
        const { recommendStructuralKit } = await import('../mindcraft/src/agent/crafting_encyclopedia.js');
        assert.ok(STRUCTURAL_BEST_PRACTICES.charcoalBootstrap.includes('charcoal'));
        const codexRes = getSharedKnowledgeLedger(tmpTw).queryCodex('estrutura', 'Iris');
        assert.ok(codexRes.includes('BOAS PRÁTICAS SURVIVAL'));
        const kit = recommendStructuralKit('house', { oak_log: 30, cobblestone: 40, iron_ingot: 2, coal: 4, sand: 10 }, {});
        assert.strictEqual(kit.project, 'house');
        assert.ok(kit.craftableNow.length > 0 || kit.ready.length > 0);

        // V24.0 Rodada 2 & 3: Pre-gates preditivos, Macro-Skill Routing, Telemetria e Colaboração por Excedente
        const emptyBot = {
            entity: { position: { x: 0, y: 64, z: 215 } },
            inventory: { items: () => [] },
        };
        const deV24 = new DecisionEngine({ name: 'Atlas' });
        deV24.attachBot(emptyBot);
        const noPickMine = await deV24.evaluatePreAction('!mineResourcesExpedition', [10]);
        assert.strictEqual(noPickMine.blocked, true, 'Must block mining expedition without pickaxe or wood');

        // Macro-skill routing: 2x !collectBlocks("oak_log") -> redireciona para !tendTreeFarm("auto")
        const logBot = {
            entity: { position: { x: 10, y: 64, z: 215 } },
            inventory: { items: () => [{ name: 'stone_axe', count: 1 }] },
        };
        const deMacro = new DecisionEngine({ name: `OrionMacroTest_${process.pid}` });
        deMacro.attachBot(logBot);
        deMacro.recordPostAction('!collectBlocks', ['oak_log', 4], 'Collected 4 oak_log.', 1500, null);
        deMacro.recordPostAction('!collectBlocks', ['oak_log', 4], 'Collected 4 oak_log.', 1400, null);
        const macroRedir = await deMacro.evaluatePreAction('!collectBlocks', ['oak_log', 4]);
        assert.strictEqual(macroRedir.blocked, true);
        assert.ok(macroRedir.reason.includes('!tendTreeFarm("auto")'));
        const effRep = deMacro.getSkillEfficiencyReport();
        assert.strictEqual(effRep['!collectBlocks'].calls, 2);

        // Colaboração inteligente por excedente & auto-limpeza de supply_request satisfeito
        const allyAgent = { name: 'Orion', bot: { health: 5, food: 4, entity: { position: { x: 5, y: 64, z: 215 } }, inventory: { items: () => [] } } };
        const allyGb = new GuildBoard(allyAgent, tmpTw);
        const allyTc = new TeamCoordinator(allyAgent, tmpTw);
        allyAgent.guild_board = allyGb;
        allyAgent.team_coordinator = allyTc;
        allyTc.postSupplyRequest('oak_planks', 8, 'house');
        allyGb.publishSnapshot(true);

        const helperAgent = { name: 'Flora', bot: { health: 20, food: 20, entity: { position: { x: 8, y: 64, z: 216 } }, inventory: { items: () => [] } } };
        const helperGb = new GuildBoard(helperAgent, tmpTw);
        const helperTc = new TeamCoordinator(helperAgent, tmpTw);
        helperAgent.guild_board = helperGb;
        helperAgent.team_coordinator = helperTc;
        const rescueCollab = helperTc.findBestCollaborativeAction({ bread: 8 }, { x: 8, y: 64, z: 216 });
        assert.ok(rescueCollab && rescueCollab.kind === 'vital_food_rescue' && rescueCollab.ally === 'Orion');
        assert.strictEqual(allyTc.autoResolveSatisfiedSupplyRequests({ oak_planks: 12 }), 1);

        // V25.0: 310 Referenciais Web + 10 Rodadas Sociais (Grandes Objetivos) + 30 Rodadas de Construção & Física Manhattan de Tochas
        const {
            WEB_REFERENCE_CATALOG_300,
            queryReferenceCatalog,
            SOCIETY_ROUNDS_V25,
            GRAND_CIVILIZATION_GOALS,
            evaluateGrandCivilizationGoals,
            BUILDING_ROUNDS_V25,
            computeOptimalLightSpacing,
            computeZigZagLampOffset,
            isStaggeredDiamondGridNode,
            hasNearbyLightSourceManhattan,
        } = await import('../mindcraft/src/agent/civilization_architecture_v25.js');
        assert.ok(WEB_REFERENCE_CATALOG_300.length >= 300, `Expected >= 300 web references, got ${WEB_REFERENCE_CATALOG_300.length}`);
        assert.strictEqual(SOCIETY_ROUNDS_V25.length, 10, 'Expected 10 society rounds');
        assert.strictEqual(GRAND_CIVILIZATION_GOALS.length, 10, 'Expected 10 grand civilization goals');
        assert.strictEqual(BUILDING_ROUNDS_V25.length, 30, 'Expected 30 building/architecture/lighting rounds');
        assert.ok(queryReferenceCatalog('Grian', 4).includes('REF-'));
        const grandEval = evaluateGrandCivilizationGoals({ avg_city_score: 8.9, buildings: [{ name: 'Casa Antigravity', score: 10 }] }, { total_cooked_food: 10 }, 'Atlas');
        assert.ok(grandEval.active_goal && grandEval.active_goal.myContributionCmd);
        assert.strictEqual(computeOptimalLightSpacing('mine_3x3', 'torch'), 9);
        assert.strictEqual(computeOptimalLightSpacing('mine_3x3', 'lantern'), 10);
        assert.strictEqual(computeZigZagLampOffset(0), -2);
        assert.strictEqual(computeZigZagLampOffset(1), 2);
        assert.strictEqual(isStaggeredDiamondGridNode(0, 0, 10), true);
        const fakeLitBot = {
            findBlocks: () => [{ x: 4, y: 64, z: 3 }],
        };
        assert.strictEqual(hasNearbyLightSourceManhattan(fakeLitBot, { x: 0, y: 64, z: 0 }, 9), true);
        assert.strictEqual(hasNearbyLightSourceManhattan(fakeLitBot, { x: 0, y: 64, z: 0 }, 5), false);
        const roofCodex = getSharedKnowledgeLedger(tmpTw).queryCodex('telhados', 'Antigravity');
        const torchCodex = getSharedKnowledgeLedger(tmpTw).queryCodex('tochas', 'Orion');
        assert.ok(roofCodex.includes('ENGENHARIA DE TELHADOS V25.0'));
        assert.ok(torchCodex.includes('FÍSICA DE ILUMINAÇÃO & ESPAÇAMENTO MANHATTAN V25.0'));

        // V25.1 Anti-Deadlock Subterrâneo & Noturno: !goToSurface jamais é bloqueado abaixo de Y=60, nem !goToBed à noite
        const caveBot = {
            health: 2,
            food: 2,
            time: { timeOfDay: 14000 },
            entity: { position: { x: -12, y: 36, z: 226 } },
            inventory: { items: () => [] },
        };
        const deCave = new DecisionEngine({ name: 'Antigravity' });
        deCave.attachBot(caveBot);
        deCave.recordPostAction('!goToSurface', [], 'Could not reach the surface directly.', 5000, null);
        deCave.recordPostAction('!goToSurface', [], 'Could not reach the surface directly.', 5000, null);
        deCave.recordPostAction('!goToSurface', [], 'Could not reach the surface directly.', 5000, null);
        const surfAllowed = await deCave.evaluatePreAction('!goToSurface', []);
        assert.strictEqual(surfAllowed.blocked, false, '!goToSurface must never be blocked by LoopBreaker/OscillatoryLoop while underground');
        const bedAllowed = await deCave.evaluatePreAction('!goToBed', []);
        assert.strictEqual(bedAllowed.blocked, false, '!goToBed must never be blocked at night');
        const surfRedirect = await deCave.evaluatePreAction('!buildCivicSpace', ['plaza', 42, 64, 216]);
        assert.strictEqual(surfRedirect.blocked, true, 'Surface-only build commands must redirect underground bot to !goToSurface');
        assert.ok(surfRedirect.reason.includes('!goToSurface()'));

        // V26.0: Invisibilidade do Agente Espectador + Quadro Vivo de Pendências (Concluir & Criar + Vontade Própria)
        const { isSpectatorObserverUsername } = await import('../mindcraft/src/agent/library/world.js');
        assert.strictEqual(isSpectatorObserverUsername('Observador_AGY'), true);
        assert.strictEqual(isSpectatorObserverUsername('Renan_kakinho', { players: { Renan_kakinho: { gamemode: 0 } } }), false);
        assert.strictEqual(isSpectatorObserverUsername('QualquerCam', { players: { QualquerCam: { gamemode: 3 } } }), true);

        const { INITIAL_SPECTATOR_BACKLOG_22, CITIZEN_SOUL_CHARTERS_V26 } = await import('../mindcraft/src/agent/city_backlog.js');
        assert.strictEqual(INITIAL_SPECTATOR_BACKLOG_22.length, 22, 'Must seed all 22 Master Backlog items from the 108-photo audit');
        assert.strictEqual(Object.keys(CITIZEN_SOUL_CHARTERS_V26).length, 6, 'Must define deep soul charters for all 6 citizens');
        const cbEngine = new CityBacklogEngine(path.join(tmpTw, 'v26_backlog_iso'));
        const sum0 = cbEngine.getSummary('Orion');
        assert.strictEqual(sum0.open_count, 35);
        assert.ok(sum0.my_open_count >= 4, 'Orion must own forestry/sky/torch/lawn pendências');
        const nextOrion = cbEngine.selectNextActionForCitizen('Orion', { health: 20, food: 20 }, { total_cooked_food: 16 });
        assert.ok(nextOrion && (nextOrion.id.startsWith('MB-') || nextOrion.id.startsWith('REQ-')), 'Orion must claim highest priority MB/REQ task');
        // Conclui pendência via recordActionOutcome
        const doneRes = cbEngine.recordActionOutcome('Orion', '!pruneFloatingTreesAndBlocks', [-4, 218, 26], '0 alvos restantes — setor 100% limpo!');
        assert.ok(doneRes && doneRes.finishedNow === true, 'Must mark backlog item done when sector reports 100% clean');
        assert.strictEqual(cbEngine.getSummary('Orion').done_count, 1);

        // Criação dinâmica de nova pendência ao caminhar e detectar pedras no gramado / excesso de tochas
        const Vec3Fake = class {
            constructor(x, y, z) { this.x = x; this.y = y; this.z = z; }
            floored() { return new Vec3Fake(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)); }
        };
        const fakeScanBot = {
            entity: { position: new Vec3Fake(70, 64, 185) },
            blockAt: (v) => {
                if (v.y === 63) return { name: 'cobblestone', boundingBox: 'block' };
                if (v.y === 64) return { name: 'torch', boundingBox: 'empty' };
                return { name: 'air', boundingBox: 'empty' };
            },
        };
        const createdTask = cbEngine.scanAndCreateDynamicPendencias(fakeScanBot, 'Flora');
        assert.ok(createdTask && createdTask.id === 'CID-01', 'Walking citizen must dynamically create CID-01 pendência on perceiving stone/torch clutter');
        assert.strictEqual(cbEngine.getSummary().citizen_created_total, 1);

        // V27.0: Cérebro Bicameral (Racional + Criativo), Memórias, Sonhos REM, Aprendizado Causal & Roteador Free/DeepSeek
        const { BicameralBrain, AGENT_BICAMERAL_PROFILES } = await import('../mindcraft/src/agent/bicameral_brain.js');
        const { getOrderedFreeModelPool, selectHealthyFreeModel } = await import('../mindcraft/src/models/openrouter.js');
        assert.strictEqual(Object.keys(AGENT_BICAMERAL_PROFILES).length, 6);
        assert.ok(AGENT_BICAMERAL_PROFILES.Atlas.baseRational > AGENT_BICAMERAL_PROFILES.Flora.baseRational, 'Atlas must be more rational-weighted while Flora is more creative/empathetic');

        const irisBrain = new BicameralBrain('Iris', tmpTw);
        // 1. Modo sobrevivência aguda (HP baixo) deve elevar Hemisfério Racional >= 90%
        const survHemi = irisBrain.computeBicameralState({ health: 4, food: 5, hasHostileNearby: true });
        assert.ok(survHemi.rational_weight >= 0.90 && survHemi.recommended_temperature <= 0.25);

        // 2. Falha seguida de superação extrai regra causal aprendida e compartilha na Sabedoria Coletiva!
        irisBrain.recordExperience({ commandName: '!buildGrandLibrary', args: [], output: 'Could not place roof: missing stairs', failed: true, pos: { x: -6, y: 64, z: 240 }, mcDay: 10 });
        const exp2 = irisBrain.recordExperience({ commandName: '!prepareBuildMaterials', args: ['library'], output: 'CONCLUÍDA retirada de 32x oak_stairs!', failed: false, pos: { x: -6, y: 64, z: 240 }, mcDay: 10 });
        assert.ok(exp2.learnedRule && exp2.learnedRule.includes('!prepareBuildMaterials'), 'Must learn causal rule from failure -> recovery');
        assert.ok(irisBrain.getRelevantCollectiveKnowledge(2).length >= 1, 'Causal discovery must propagate to collective wisdom');

        // 3. Ciclo Noturno de Sonho REM ($0.00 Free generator) + Consolidação Autobiográfica + Fluxo Criativo Matinal
        irisBrain.attachFreeDreamGenerator(async () => 'SONHO: Vi a Grande Biblioteca coberta por um telhado dourado abrigando nossos livros.\nPROPÓSITO: Erguer o telhado completo da Biblioteca logo ao amanhecer.');
        const dream = await irisBrain.dreamAndConsolidateNight({ mcDay: 10, virtue: 'Sabedoria', socialFavorite: 'Antigravity' });
        assert.ok(dream && dream.narrative.includes('Grande Biblioteca') && dream.morning_aspiration.includes('telhado'));
        const flowHemi = irisBrain.computeBicameralState({ health: 20, food: 20, isNight: false });
        assert.strictEqual(flowHemi.mode, 'fluxo_criativo_e_prosperidade');
        assert.ok(irisBrain.formatBicameralHUD().includes('CÉREBRO BICAMERAL v27.0'));

        // 4. Roteador Inteligente Free + DeepSeek no OpenRouter
        const freePool = getOrderedFreeModelPool();
        assert.ok(freePool.includes('nvidia/nemotron-3.5-lightning:free') && freePool.includes('openrouter/free'));
        const pickedFree = selectHealthyFreeModel({ preferUltraCreative: true, maxRpm: 9 });
        assert.ok(pickedFree && (pickedFree.endsWith(':free') || pickedFree === 'openrouter/free'));

        // V32.0: 10 Rodadas Frostpunk 1 & 2 + Preservação Integral de Fé, Mandamentos, Assembleias e Sonhos REM
        const {
            FROSTPUNK_10_EVOLUTION_ROUNDS,
            VANILLA_MINECRAFT_ROUNDS_V46,
            BOOK_OF_LAWS,
            COUNCIL_FACTIONS_BY_AGENT,
            computeWeatherForecast,
            FrostpunkStewardshipEngine,
        } = await import('../mindcraft/src/agent/frostpunk_stewardship.js');
        assert.strictEqual(FROSTPUNK_10_EVOLUTION_ROUNDS.length, 10, 'Must expose all 10 Frostpunk 1 & 2 evolution rounds');
        assert.strictEqual(VANILLA_MINECRAFT_ROUNDS_V46.length, 10, 'Must expose all 10 Vanilla Minecraft v46.0 rounds (VN-R01..VN-R10)');
        assert.strictEqual(BOOK_OF_LAWS.length, 12, 'Must expose all 12 ethical laws under the 10 Commandments');
        assert.strictEqual(Object.keys(COUNCIL_FACTIONS_BY_AGENT).length, 5, 'Must map all 5 citizens to Council currents');

        // VN-R01: Clima 100% nativo do Minecraft Vanilla (zero nevasca sintética / temperatura negativa falsa)
        const clearVanilla = computeWeatherForecast(4, 6000);
        assert.strictEqual(clearVanilla.is_native_vanilla, true, 'Weather must be 100% native Vanilla Minecraft');
        assert.strictEqual(clearVanilla.is_cold, false, 'Must never invent artificial freezing weather on plains');
        assert.strictEqual(clearVanilla.is_storm, false, 'Clear Minecraft day must not trigger artificial storm');
        assert.strictEqual(clearVanilla.severity, 0);
        const thunderVanilla = computeWeatherForecast(4, 6000, { isRaining: true, isThundering: true });
        assert.strictEqual(thunderVanilla.is_storm, true, 'Real Minecraft thunderstorm must be detected natively');
        assert.strictEqual(thunderVanilla.severity, 2);

        const tmpFp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-v32-fp-'));
        try {
            fs.writeFileSync(
                path.join(tmpFp, 'guild_member_Atlas.json'),
                JSON.stringify({
                    name: 'Atlas',
                    ts: Math.floor(Date.now() / 1000),
                    health: 20,
                    food: 19,
                    inventory: { cooked_food: 18, iron_ingot: 12, coal: 24, logs: 20, pick: 'diamond_pickaxe', has_shield: true },
                }),
                'utf-8'
            );
            const fpEngine = new FrostpunkStewardshipEngine(tmpFp);
            assert.ok(fpEngine.getPublicSnapshot().enacted_laws.length >= 3);

            const fpSoc = new SocietyEngine({ name: 'Antigravity' }, tmpFp);
            const radioEvents = [];
            const fpState = fpSoc.sync(14, 500, (msg, ch) => radioEvents.push({ msg, ch }));
            assert.ok(fpState.frostpunk && fpState.frostpunk.generator.level >= 3, 'Healthy coal/logs must raise Central Hearth to Nv.3+');
            assert.strictEqual(fpState.frostpunk.districts.length, 6, 'Must evaluate all 6 Frostpunk 2 operational districts');
            assert.strictEqual(fpState.frostpunk.last_council_session.votes.length, 5, 'Council Hall must record 5/5 nominal citizen votes');
            assert.ok(fpState.frostpunk.active_promise && fpState.frostpunk.active_promise.title, 'Must maintain an active Steward Promise');
            assert.ok(radioEvents.some((e) => e.msg.includes('Salão do Conselho (5/5)')), 'Dawn Assembly must unite Mayor proclamation with Council 5/5 Law');

            // Invariante de Preservação 100%: Deus/Fé, 10 Mandamentos, 30 Boas Práticas, 12 Virtudes, Hierarquia e Sonhos REM intactos!
            assert.strictEqual(TEN_COMMANDMENTS.length, 10);
            assert.strictEqual(THIRTY_GOOD_PRACTICES.length, 30);
            assert.strictEqual(TWELVE_LIVING_VIRTUES.length, 12);
            const fpHud = fpSoc.formatSocietyHUD({ x: -4, y: 64, z: 211 }, 0.25);
            assert.ok(fpHud.includes('Hierarquia & Liberdade'), 'Must preserve functional hierarchy & freedom');
            assert.ok(fpHud.includes('Voz (livre-arbítrio)'), 'Must preserve God / Voz do Alto & free will');
            assert.ok(fpHud.includes('[STEWARDSHIP & CONSELHO · FROSTPUNK+FÉ v32.0]'), 'Must include Frostpunk Stewardship HUD');

            const stormHemi = irisBrain.computeBicameralState({ health: 20, food: 20, weatherSeverity: 4, tensionPct: 40 });
            assert.strictEqual(stormHemi.mode, 'vigilia_termica_e_protecao_fraterna', 'Whiteout storm must trigger thermal & fraternal vigil in BicameralBrain');
        } finally {
            fs.rmSync(tmpFp, { recursive: true, force: true });
        }

        // 17. v39.0: 10 Rodadas de Avaliação & Melhorias — Backlog Organizado pelo Prefeito, Multi-Pedidos REQ-xx & Auto-Sync 3D
        assert.strictEqual(TEN_EVALUATION_IMPROVEMENT_ROUNDS_V39.length, 10, 'Must expose all 10 v39.0 rounds (M10-R01..M10-R10)');
        assert.strictEqual(TEN_EVALUATION_IMPROVEMENT_ROUNDS_V39[0].id, 'M10-R01');
        assert.strictEqual(TEN_EVALUATION_IMPROVEMENT_ROUNDS_V39[9].id, 'M10-R10');

        const tmpMayor = fs.mkdtempSync(path.join(os.tmpdir(), 'v39_mayor_backlog_'));
        try {
            const mayorBacklog = new CityBacklogEngine(tmpMayor);

            // M10-R03: Pedido composto humano com múltiplos alvos cria/reconfirma sem sobrescrever pedidos anteriores
            const reqOut = mayorBacklog.queueHumanRequests(
                'Renan_kakinho',
                'façam o telhado do sitio grande, terminem o telhado da biblioteca, melhorem a praca e construam a torre do farol'
            );
            assert.ok((reqOut.queued.length + reqOut.reconfirmed.length) >= 3, 'Compound human request must queue/reconfirm multiple items');

            // Deduplicação: repetir o mesmo pedido não infla cards duplicados
            const beforeCount = mayorBacklog.getSummary().total;
            const reqDup = mayorBacklog.queueHumanRequests('Renan_kakinho', 'construam a torre do farol');
            assert.strictEqual(mayorBacklog.getSummary().total, beforeCount, 'Duplicate human request must deduplicate instead of inflating backlog');
            assert.ok(reqDup.reconfirmed.length >= 1, 'Duplicate open request must be reconfirmed at P0');

            // M10-R01 + M10-R02 + M10-R07: Triagem + Rebalanceamento + Auto-Sync 3D + Guardas Vitais
            const mgmt1 = mayorBacklog.triageAndRebalanceByMayor({
                auditRaw: {
                    defects: { sitio_roof_holes: 64, library_roof_holes: 45 },
                    buildings: [
                        { name: 'Grande Biblioteca Sítio (-6,64,240)', score: 8.6 },
                        { name: 'Mercado (42,64,236)', score: 7.5 },
                    ],
                },
                ledger: { total_cooked_food: 2, total_raw_edible: 1, total_coal: 4, total_logs: 2 },
                mcDay: 15,
            });
            assert.strictEqual(mgmt1.roof_status.sitio_roof_holes, 64);
            assert.strictEqual(mgmt1.roof_status.library_roof_holes, 45);
            assert.strictEqual(Object.keys(mgmt1.sprint_by_citizen).length, 6, 'Mayor sprint must coordinate all 6 citizens incl. Vega');
            assert.ok(mgmt1.sprint_by_citizen.Vega, 'Vega must receive a concrete sprint task');
            assert.ok(mgmt1.rebalanced_total >= 0, 'Mayor rebalance must succeed cleanly');
            const sprintTaskIds = Object.values(mgmt1.sprint_by_citizen).filter(Boolean).map((t) => t.id);
            assert.strictEqual(new Set(sprintTaskIds).size, sprintTaskIds.length, 'Mayor sprint assignments must be collision-free');

            // Auto-fechamento real quando a auditoria 3D confirma 0 vãos e estoques saudáveis
            const mgmt2 = mayorBacklog.triageAndRebalanceByMayor({
                auditRaw: {
                    defects: { sitio_roof_holes: 0, library_roof_holes: 0 },
                    buildings: [
                        { name: 'Grande Biblioteca Sítio (-6,64,240)', score: 10.0 },
                        { name: 'Mercado (42,64,236)', score: 9.8 },
                    ],
                },
                ledger: { total_cooked_food: 20, total_raw_edible: 8, total_coal: 30, total_logs: 20 },
                mcDay: 16,
            });
            assert.strictEqual(mgmt2.roof_status.sitio_roof_holes, 0);
            assert.strictEqual(mgmt2.roof_status.library_roof_holes, 0);
            assert.ok(mgmt2.auto_closed_last_run >= 3, 'Must auto-close roofs, audit cards and vital guards when verified healthy');
        } finally {
            fs.rmSync(tmpMayor, { recursive: true, force: true });
        }

        // 19. v47.0: Códice das 50 Evidências de Telhados (RF-01..RF-50) + Orientação Exata de Escadas
        const {
            ROOF_MASTERY_50_EVIDENCES_V47,
            getYawForStairFacing,
            buildCleanGableRoofBlueprint,
        } = await import('../mindcraft/src/agent/roof_architecture_codex.js');
        assert.strictEqual(ROOF_MASTERY_50_EVIDENCES_V47.length, 50, 'Must expose all 50 roof architecture evidences (RF-01..RF-50)');
        assert.strictEqual(ROOF_MASTERY_50_EVIDENCES_V47[0].id, 'RF-01');
        assert.strictEqual(ROOF_MASTERY_50_EVIDENCES_V47[49].id, 'RF-50');
        assert.strictEqual(getYawForStairFacing('north'), 0);
        assert.strictEqual(getYawForStairFacing('south'), Math.PI);
        const bp = buildCleanGableRoofBlueprint({ x1: -12, x2: 0, z1: 236, z2: 244, yEave: 67, mainMat: 'oak_stairs', ridgeMat: 'oak_slab' });
        assert.ok(bp.totalBlocks >= 117, 'Continuous gable roof blueprint must cover every (x, z) column with zero gaps');
        const northSlope = bp.steps.filter((s) => s.role === 'slope' && s.z < 240);
        const southSlope = bp.steps.filter((s) => s.role === 'slope' && s.z > 240);
        assert.ok(northSlope.every((s) => s.facing === 'south'), 'North slope stairs must all face south');
        assert.ok(southSlope.every((s) => s.facing === 'north'), 'South slope stairs must all face north');

        // 20. v99.0: 55 Práticas Viniccius13 & DaviGamer + 10 Refatoramentos Gigantes (MR-01..MR-10)
        const {
            VINICCIUS13_DAVIGAMER_55_PRACTICES,
            TEN_GIANT_REFACTORINGS_V99,
            DAVIGAMER_HOUSE_PALETTES,
            computeInventorySurplusSummary,
            getPlayerMindsetDirective,
        } = await import('../mindcraft/src/agent/viniccius_davi_codex.js');
        const { classifyStorageCategory } = await import('../mindcraft/src/agent/library/skills.js');
        const { planLotGradingAndFoundation, evaluateTorchGridSpacing } = await import('../mindcraft/src/agent/library/world.js');

        assert.strictEqual(TEN_GIANT_REFACTORINGS_V99.length, 10, 'Must expose all 10 giant refactorings (MR-01..MR-10)');
        assert.strictEqual(VINICCIUS13_DAVIGAMER_55_PRACTICES.length, 55, 'Must expose 55 practices (VD-01..VD-55)');
        const v13Count = VINICCIUS13_DAVIGAMER_55_PRACTICES.filter((p) => p.school === 'Viniccius13').length;
        const dgCount = VINICCIUS13_DAVIGAMER_55_PRACTICES.filter((p) => p.school === 'DaviGamer').length;
        assert.ok(v13Count >= 20, `Expected >=20 Viniccius13 practices, got ${v13Count}`);
        assert.ok(dgCount >= 20, `Expected >=20 DaviGamer practices, got ${dgCount}`);
        assert.strictEqual(new Set(VINICCIUS13_DAVIGAMER_55_PRACTICES.map((p) => p.refactoringId)).size, 10, 'All 10 refactorings must be covered');
        assert.strictEqual(Object.keys(DAVIGAMER_HOUSE_PALETTES).length, 6, 'All 6 citizens must have DaviGamer palettes');
        assert.ok(getPlayerMindsetDirective('Iris', 'arquitetura', 10).length <= 160);

        const cleanKit = computeInventorySurplusSummary([
            { name: 'iron_pickaxe', count: 1 },
            { name: 'cooked_beef', count: 8 },
            { name: 'torch', count: 16 },
            { name: 'oak_planks', count: 12 },
            { name: 'cobblestone', count: 20 },
        ], false);
        assert.strictEqual(cleanKit.shouldVisitChest, false, 'Clean starter kit must NOT trigger redundant chest trip');

        const dirtyKit = computeInventorySurplusSummary([
            { name: 'rotten_flesh', count: 4 },
            { name: 'cobblestone', count: 56 },
        ], false);
        assert.strictEqual(dirtyKit.shouldVisitChest, true, 'Junk/surplus inventory must trigger chest trip');

        assert.strictEqual(classifyStorageCategory('hopper'), 'ORES_AND_STONE');
        assert.strictEqual(classifyStorageCategory('composter'), 'FOOD_AND_FARM');

        const mockBot = {
            blockAt: (pos) => {
                if (pos.y <= 62) return { name: 'stone', boundingBox: 'block' };
                if (pos.y === 63) return { name: (pos.x === 10 && pos.z === 10) ? 'air' : 'grass_block', boundingBox: (pos.x === 10 && pos.z === 10) ? 'empty' : 'block' };
                if (pos.y === 64 && pos.x === 10 && pos.z === 12) return { name: 'torch', boundingBox: 'empty' };
                if (pos.y === 64 && pos.x === 12 && pos.z === 12) return { name: 'torch', boundingBox: 'empty' };
                return { name: 'air', boundingBox: 'empty' };
            },
        };
        const lotPlan = planLotGradingAndFoundation(mockBot, 10, 10, 16, 16, 64);
        assert.strictEqual(lotPlan.needsFoundationSkirt, true, 'Lot with missing corner must require foundation skirt');
        const torchGrid = evaluateTorchGridSpacing(mockBot, 12, 12, 8, 64);
        assert.ok(torchGrid.spamTorches.length >= 1, 'Close torches (2m) must be flagged as spam');

        const tmpTimber = fs.mkdtempSync(path.join(os.tmpdir(), 'v99_timber_'));
        try {
            const tb = new CityBacklogEngine(tmpTimber);
            tb.triageAndRebalanceByMayor({
                auditRaw: { defects: {}, buildings: [] },
                ledger: { active_agents: 6, total_cooked_food: 20, total_coal: 30, total_logs: 2 },
                mcDay: 1,
            });
            assert.ok(tb._load().items.some((i) => i.id === 'SYS-TIMBER' && i.status !== 'done'), 'SYS-TIMBER must open when total_logs < 8');
            tb.triageAndRebalanceByMayor({
                auditRaw: { defects: {}, buildings: [] },
                ledger: { active_agents: 6, total_cooked_food: 20, total_coal: 30, total_logs: 24 },
                mcDay: 2,
            });
            assert.ok(tb._load().items.some((i) => i.id === 'SYS-TIMBER' && i.status === 'done'), 'SYS-TIMBER must auto-close when total_logs >= 18');
        } finally {
            fs.rmSync(tmpTimber, { recursive: true, force: true });
        }
    } finally {
        if (prevAdaptive === undefined) delete process.env.MINDCRAFT_ADAPTIVE_MOVE;
        else process.env.MINDCRAFT_ADAPTIVE_MOVE = prevAdaptive;
        fs.rmSync(tmpTw, { recursive: true, force: true });
    }

    // ===== 21) v100.0: PIX QR Code Fixo (CPF 06875277913, mín. R$ 3,00) + Missão até 300 chars =====
    {
        const {
            PIX_CPF_KEY,
            MIN_PIX_AMOUNT_BRL,
            MAX_PATRON_MESSAGE_CHARS,
            crc16CcittFalse,
            buildPixBrCode,
            renderPixQrSvg,
            sanitizePatronSubmission,
        } = await import('../orchestrator/pix_brcode.mjs');

        assert.strictEqual(PIX_CPF_KEY, '06875277913', 'PIX key must be exact CPF 06875277913');
        assert.strictEqual(MIN_PIX_AMOUNT_BRL, 3.00, 'Minimum PIX contribution must be R$ 3.00');
        assert.strictEqual(MAX_PATRON_MESSAGE_CHARS, 300, 'Max patron message must be 300 chars');

        // Rejeita valores abaixo de R$ 3,00
        for (const bad of [0, -5, 1.5, 2.99, '2,99', 'abc']) {
            assert.throws(() => buildPixBrCode({ amountBrl: bad }), /mínimo|válido/i, `Must reject invalid/low amount: ${bad}`);
        }

        // Gera BR Code válido com CRC16-CCITT independente para R$ 3,00 e R$ 15,50
        for (const amt of [3.00, 15.50, 100.00]) {
            const brcode = buildPixBrCode({ amountBrl: amt });
            assert.ok(brcode.includes('br.gov.bcb.pix'), 'BR Code must include BCB PIX GUI');
            assert.ok(brcode.includes('011106875277913'), 'BR Code must encode CPF 06875277913 (len 11)');
            assert.ok(brcode.includes(`54${String(amt.toFixed(2).length).padStart(2, '0')}${amt.toFixed(2)}`), `BR Code must include exact amount ${amt}`);
            const body = brcode.slice(0, -4);
            const tailCrc = brcode.slice(-4);
            assert.strictEqual(tailCrc, crc16CcittFalse(body), 'BR Code CRC16-CCITT must match');
            const svg = renderPixQrSvg(brcode);
            assert.ok(svg.startsWith('<svg') && svg.includes('<path d="M'), 'QR SVG must be valid standalone inline SVG');
        }

        // Valida sanitização e limite de 300 caracteres
        assert.throws(() => sanitizePatronSubmission({ supporter: 'Ana', amountBrl: 2.5, message: 'oi' }), /mínimo/i);
        assert.throws(() => sanitizePatronSubmission({ supporter: 'Ana', amountBrl: 3, message: '   ' }), /Escreva uma mensagem/i);
        assert.throws(() => sanitizePatronSubmission({ supporter: 'Ana', amountBrl: 3, message: 'a'.repeat(301) }), /300/);
        const sanitized = sanitizePatronSubmission({
            supporter: '<Renan>{Test}',
            amountBrl: '5,50',
            message: '/fill 0 0 0 1 1 1 air !eval Façam um jardim florido lindo perto da biblioteca!',
        });
        assert.strictEqual(sanitized.amountBrl, 5.5);
        assert.ok(!sanitized.supporter.includes('<') && !sanitized.supporter.includes('{'), 'Supporter must strip HTML/braces');
        assert.ok(!/\/fill|!eval/i.test(sanitized.message), 'Patron message must strip RCON/eval syntax');
        assert.ok(sanitized.message.includes('jardim florido'), 'Safe natural message text must be preserved');

        // Roteamento universal no CityBacklogEngine (específico, citado e fallback livre) + conclusão PIX
        const tmpPix = fs.mkdtempSync(path.join(os.tmpdir(), 'v100_pix_'));
        try {
            const pb = new CityBacklogEngine(tmpPix);
            const mMine = pb.queuePatronPixRequest({ supporter: 'Lucas', amountBrl: 5, message: 'Minerem ferro e carvão para a vila!' });
            assert.strictEqual(mMine.id, 'PIX-01');
            assert.strictEqual(mMine.owner, 'Atlas');
            assert.strictEqual(mMine.priority, 0);
            assert.strictEqual(mMine.is_pix_patron, true);
            assert.strictEqual(mMine.action_cmd, '!mineResourcesExpedition(10)');

            const mFree = pb.queuePatronPixRequest({ supporter: 'Mari', amountBrl: 10, message: 'Mandem um abraço bem bonito e celebrem nossa vila querida com criatividade!' });
            assert.strictEqual(mFree.id, 'PIX-02');
            assert.strictEqual(mFree.is_pix_patron, true);
            assert.ok(mFree.owner && mFree.action_cmd, 'Unmatched free-form 300-char request must never be dropped');

            const mCited = pb.queuePatronPixRequest({ supporter: 'Pedro', amountBrl: 3, message: 'Vega, deixe esse cantinho ainda mais lindo hoje!' });
            assert.strictEqual(mCited.owner, 'Vega', 'Explicitly cited citizen name must be honored');

            // Não pode ser rebalanceado para fora do dono escolhido
            pb.triageAndRebalanceByMayor({ auditRaw: { defects: {}, buildings: [] }, ledger: {}, mcDay: 10 });
            const afterTriage = pb._load().items.find((i) => i.id === 'PIX-03');
            assert.strictEqual(afterTriage.owner, 'Vega', 'Mayor rebalance must preserve PIX patron owner');

            // Conclusão retorna metadados de agradecimento
            const outRes = pb.recordActionOutcome('Vega', '!beautifyCivicDetail', ['auto'], '6 blocos decorados com flores!');
            assert.ok(outRes && outRes.finishedNow === true, 'PIX mission must finish on first productive outcome');
            assert.strictEqual(outRes.isPixPatron, true);
            assert.strictEqual(outRes.patronSupporter, 'Pedro');
            assert.strictEqual(outRes.patronAmountBrl, 3);
        } finally {
            fs.rmSync(tmpPix, { recursive: true, force: true });
        }
    }

    console.log('ALL V2 MIND & SOCIETY JS TESTS PASSED!');
} finally {
    fs.rmSync(tmpBots, { recursive: true, force: true });
    if (!hadCwdBots) {
        fs.rmSync(path.resolve('./bots'), { recursive: true, force: true });
    }
}
