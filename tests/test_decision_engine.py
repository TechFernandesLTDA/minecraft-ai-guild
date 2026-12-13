"""Testes automatizados do Motor de Decisão (`decision_engine.js`).

Verifica via Node 20:
  1. Isolamento estrito do protocolo congelado (`MINDCRAFT_ADAPTIVE_MOVE` desligado -> `null`);
  2. Auto-upgrade determinístico de ferramentas (`wooden_* -> stone_* -> iron_*`);
  3. `ActionPolicyGuard` (LoopBreaker após 2 falhas idênticas consecutivas + persistência de `action_stats`);
  4. `TurnArbitrator` (serialização sem corrida, preempção humana e coalescência de eventos `system`);
  5. `CraftPlannerDAG` (auto-resolução `oak_log -> oak_planks -> stick + crafting_table` em 1 turno).
"""
from __future__ import annotations

import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from orchestrator.toolchain import require_node_binary

ROOT = Path(__file__).resolve().parent.parent


def _node_bin() -> str:
    return str(require_node_binary())


class DecisionEngineTests(unittest.TestCase):
    def test_disabled_by_default_preserves_frozen_protocol(self) -> None:
        env = os.environ.copy()
        env.pop("MINDCRAFT_ADAPTIVE_MOVE", None)
        out = subprocess.check_output(
            [
                _node_bin(),
                "--input-type=module",
                "-e",
                "import { registerDecisionEngine } from './src/agent/decision_engine.js';"
                "console.log(JSON.stringify({ eng: registerDecisionEngine({ name: 'FrozenBot' }) }));",
            ],
            cwd=ROOT / "mindcraft",
            env=env,
            text=True,
        ).strip()
        self.assertIsNone(json.loads(out)["eng"])

    def test_tool_auto_upgrade_and_loop_breaker_guard(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ DecisionEngine, selectUpgradedToolTarget }} from '{(ROOT / "mindcraft/src/agent/decision_engine.js").as_posix()}';
            process.chdir({json.dumps(tmp)});

            const upStone = selectUpgradedToolTarget('wooden_pickaxe', {{ cobblestone: 4, oak_log: 2 }});
            const upIron = selectUpgradedToolTarget('wooden_pickaxe', {{ iron_ingot: 3, stick: 2, cobblestone: 10 }});
            const stayWood = selectUpgradedToolTarget('wooden_pickaxe', {{ oak_planks: 5 }});

            const eng = new DecisionEngine({{ name: 'UnitDecision' }});
            eng.bot = {{ health: 20, food: 20, inventory: {{ items: () => [] }} }};

            // 2 falhas consecutivas na mesma coordenada -> 3a tentativa deve ser bloqueada
            eng.recordPostAction('!goToCoordinates', [10, 64, 10, 2], 'Action output:\\nUnable to reach 10, 64, 10, you are 18 blocks away.', 800);
            eng.recordPostAction('!goToCoordinates', [10, 64, 10, 2], 'Action output:\\nUnable to reach 10, 64, 10, you are 18 blocks away.', 900);
            const preBlocked = await eng.evaluatePreAction('!goToCoordinates', [10, 64, 10, 2]);
            const preDifferent = await eng.evaluatePreAction('!goToCoordinates', [20, 64, 10, 2]);

            // Auto-upgrade via evaluatePreAction
            const preCraft = await eng.evaluatePreAction(
                '!craftRecipe',
                ['wooden_axe', 1],
                {{ getInvCounts: () => ({{ cobblestone: 5, stick: 2 }}) }}
            );
            eng.flushSync();

            console.log(JSON.stringify({{
                upStone, upIron, stayWood,
                blocked: preBlocked.blocked,
                diffBlocked: preDifferent.blocked,
                upgradedCraftArg: preCraft.args[0],
                callsRecorded: eng.state.action_stats['!goToCoordinates'].calls,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertEqual(res["upStone"], "stone_pickaxe")
        self.assertEqual(res["upIron"], "iron_pickaxe")
        self.assertEqual(res["stayWood"], "wooden_pickaxe")
        self.assertTrue(res["blocked"])
        self.assertFalse(res["diffBlocked"])
        self.assertEqual(res["upgradedCraftArg"], "stone_axe")
        self.assertEqual(res["callsRecorded"], 2)

    def test_turn_arbitrator_preempts_human_and_coalesces_system(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ DecisionEngine }} from '{(ROOT / "mindcraft/src/agent/decision_engine.js").as_posix()}';
            process.chdir({json.dumps(tmp)});
            const eng = new DecisionEngine({{ name: 'Antigravity' }});
            const order = [];
            let sawAbortDuringFirst = false;

            const handler = async (source, msg) => {{
                if (order.length === 0) {{
                    await new Promise(r => setTimeout(r, 40));
                    // Mesmo quando isSelfPrompt === false (turno multi-step anterior de humano),
                    // uma nova mensagem humana DEVE interromper o loop para ser lida imediatamente!
                    sawAbortDuringFirst = eng.shouldAbortCurrentTurn(true) && eng.shouldAbortCurrentTurn(false);
                }}
                order.push({{ source, msg }});
                return true;
            }};

            const p1 = eng.runSerializedTurn('system', 'auto-1', 1, handler);
            await new Promise(r => setTimeout(r, 5));
            const pSysA = eng.runSerializedTurn('system', 'sys-A', 1, handler);
            const pSysB = eng.runSerializedTurn('system', 'sys-B', 1, handler);
            const pHuman = eng.runSerializedTurn('Renan_kakinho', 'faca tochas', 1, handler);

            await Promise.all([p1, pSysA, pSysB, pHuman]);
            console.log(JSON.stringify({{ sawAbortDuringFirst, order, goals: eng.state.partner_goals.length }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertTrue(res["sawAbortDuringFirst"])
        # 1º: turno inicial; 2º: humano furou a fila; 3º: sys-A + sys-B coalescidos num único turno!
        self.assertEqual(len(res["order"]), 3)
        self.assertEqual(res["order"][1]["source"], "Renan_kakinho")
        self.assertIn("sys-A", res["order"][2]["msg"])
        self.assertIn("sys-B", res["order"][2]["msg"])
        self.assertEqual(res["goals"], 1)

    def test_craft_dag_auto_resolves_logs_to_planks_sticks_and_table(self) -> None:
        script = f"""
        import * as mc from '{(ROOT / "mindcraft/src/utils/mcdata.js").as_posix()}';
        import {{ autoResolveCraftPrerequisites }} from '{(ROOT / "mindcraft/src/agent/decision_engine.js").as_posix()}';

        // Inicializa registro mcdata 1.21.6
        mc.ensureMcData('1.21.6');
        const inv = {{ oak_log: 3, cobblestone: 3 }};
        const fakeBot = {{
            recipesFor(itemId, _meta, _min, craftingTable) {{
                const name = mc.getItemName(itemId);
                if (!craftingTable) {{
                    if (name === 'oak_planks' && (inv.oak_log || 0) >= 1) return [{{ out: 'oak_planks', yield: 4 }}];
                    if (name === 'stick' && (inv.oak_planks || 0) >= 2) return [{{ out: 'stick', yield: 4 }}];
                    if (name === 'crafting_table' && (inv.oak_planks || 0) >= 4) return [{{ out: 'crafting_table', yield: 1 }}];
                    return [];
                }}
                if (name === 'stone_pickaxe' && (inv.cobblestone || 0) >= 3 && (inv.stick || 0) >= 2) {{
                    return [{{ out: 'stone_pickaxe', yield: 1 }}];
                }}
                return [];
            }},
            async craft(rec, batches) {{
                if (rec.out === 'oak_planks') {{ inv.oak_log -= batches; inv.oak_planks = (inv.oak_planks || 0) + 4 * batches; }}
                if (rec.out === 'stick') {{ inv.oak_planks -= 2 * batches; inv.stick = (inv.stick || 0) + 4 * batches; }}
                if (rec.out === 'crafting_table') {{ inv.oak_planks -= 4 * batches; inv.crafting_table = (inv.crafting_table || 0) + batches; }}
            }},
            findBlock: () => null,
        }};
        const steps = await autoResolveCraftPrerequisites(fakeBot, 'stone_pickaxe', 1, () => ({{ ...inv }}));
        console.log(JSON.stringify({{ steps, inv }}));
        """
        out = subprocess.check_output(
            [_node_bin(), "--input-type=module", "-e", script],
            cwd=ROOT / "mindcraft",
            text=True,
        ).strip()
        res = json.loads(out)
        self.assertGreaterEqual(res["inv"].get("stick", 0), 2)
        self.assertGreaterEqual(res["inv"].get("crafting_table", 0), 1)
        self.assertGreaterEqual(len(res["steps"]), 3)

    def test_jev_truth_tables_separate_judgments_from_code_policy(self) -> None:
        script = f"""
        import {{
            evaluateTurnTruthTable,
            evaluateAuditTruthTable,
        }} from '{(ROOT / "mindcraft/src/agent/jev_questions.js").as_posix()}';

        const pureQuestion = evaluateTurnTruthTable({{
            partner_requests_action: {{ noul: 0.08 }},
            partner_redirects_or_cancels: {{ noul: 0.03 }},
            partner_points_out_mistake: {{ noul: 0.02 }},
            action_domain: {{ choice: 'build_or_place_structure', probabilities: {{ build_or_place_structure: 0.6 }} }},
            survival_danger_level: {{ score: 0.05, probabilities: {{ '0': 0.95, '1': 0.05, '2': 0.0 }} }},
            request_already_fulfilled: {{ noul: 0.1 }},
        }}, true);

        const acuteDangerAndRedirect = evaluateTurnTruthTable({{
            partner_requests_action: {{ noul: 0.92 }},
            partner_redirects_or_cancels: {{ noul: 0.89 }},
            partner_points_out_mistake: {{ noul: 0.81 }},
            action_domain: {{ choice: 'mine_staircase_underground', probabilities: {{ mine_staircase_underground: 0.91 }} }},
            survival_danger_level: {{ score: 1.85, probabilities: {{ '0': 0.02, '1': 0.11, '2': 0.87 }} }},
            request_already_fulfilled: {{ noul: 0.02 }},
        }}, true);

        const vetoVertical = evaluateAuditTruthTable({{
            matches_partner_goal: {{ noul: 0.55 }},
            violates_partner_rules: {{ noul: 0.93 }},
        }});

        const allowStaircase = evaluateAuditTruthTable({{
            matches_partner_goal: {{ noul: 0.82 }},
            violates_partner_rules: {{ noul: 0.09 }},
        }});

        console.log(JSON.stringify({{
            pureMode: pureQuestion.mode,
            dangerMode: acuteDangerAndRedirect.mode,
            cancelResume: acuteDangerAndRedirect.cancelResume,
            forbidVert: acuteDangerAndRedirect.forbidVerticalDig,
            vetoVertical: vetoVertical.veto,
            allowStaircase: !allowStaircase.veto,
        }}));
        """
        out = subprocess.check_output(
            [_node_bin(), "--input-type=module", "-e", script],
            cwd=ROOT / "mindcraft",
            text=True,
        ).strip()
        res = json.loads(out)
        self.assertEqual(res["pureMode"], "CONVERSATIONAL_REPLY")
        self.assertEqual(res["dangerMode"], "SURVIVAL_PRIORITY")
        self.assertTrue(res["cancelResume"])
        self.assertTrue(res["forbidVert"])
        self.assertTrue(res["vetoVertical"])
        self.assertTrue(res["allowStaircase"])

    def test_inventory_and_chest_pre_validation_and_snapshot(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ DecisionEngine }} from '{(ROOT / "mindcraft/src/agent/decision_engine.js").as_posix()}';
            process.chdir({json.dumps(tmp)});
            const eng = new DecisionEngine({{ name: 'UnitChestGuard' }});
            eng.bot = {{
                health: 20,
                food: 20,
                inventory: {{
                    items: () => [
                        {{ name: 'cooked_mutton', count: 3 }},
                        {{ name: 'stone_sword', count: 1 }},
                    ],
                }},
            }};

            // 1. Bloqueia putInChest de item ausente na mochila (caso real das 22:35:23: acacia_log=0)
            const missPut = await eng.evaluatePreAction('!putInChest', ['acacia_log', 1]);
            // 2. Faz clamp automático quando pede guardar 5 mas tem 3
            const clampPut = await eng.evaluatePreAction('!putInChest', ['cooked_mutton', 5]);
            // 3. Registra snapshot do baú e valida !takeFromChest
            eng.recordChestSnapshot([
                {{ name: 'brown_wool', count: 4 }},
                {{ name: 'cooked_chicken', count: 3 }},
            ]);
            const missTake = await eng.evaluatePreAction('!takeFromChest', ['diamond', 1]);
            const clampTake = await eng.evaluatePreAction('!takeFromChest', ['brown_wool', 6]);

            console.log(JSON.stringify({{
                missPutBlocked: missPut.blocked,
                clampPutBlocked: clampPut.blocked,
                clampPutCount: clampPut.args[1],
                missTakeBlocked: missTake.blocked,
                clampTakeBlocked: clampTake.blocked,
                clampTakeCount: clampTake.args[1],
                savedWool: eng.state.home_chest_contents.brown_wool,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertTrue(res["missPutBlocked"])
        self.assertFalse(res["clampPutBlocked"])
        self.assertEqual(res["clampPutCount"], 3)
        self.assertTrue(res["missTakeBlocked"])
        self.assertFalse(res["clampTakeBlocked"])
        self.assertEqual(res["clampTakeCount"], 4)
        self.assertEqual(res["savedWool"], 4)

    def test_carbon_16_iaus_goap_abab_multichest_voyager_and_deps(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import * as mc from '{(ROOT / "mindcraft/src/utils/mcdata.js").as_posix()}';
            import {{
                DecisionEngine,
                scoreIAUS,
                Curves,
            }} from '{(ROOT / "mindcraft/src/agent/decision_engine.js").as_posix()}';
            import {{ History }} from '{(ROOT / "mindcraft/src/agent/history.js").as_posix()}';

            mc.ensureMcData('1.21.6');
            process.chdir({json.dumps(tmp)});

            // 1. IAUS Compensation Factor (Dave Mark): 3 fatores 0.8 nao colapsam para 0.512!
            const rawProd = 0.8 * 0.8 * 0.8;
            const compScore = scoreIAUS([0.8, 0.8, 0.8], 1.0);
            const vetoZero = scoreIAUS([0.9, 0.0, 0.95], 1.0);

            const eng = new DecisionEngine({{ name: 'UnitCarbon16' }});
            let bagItems = [{{ name: 'wooden_pickaxe', count: 1 }}];
            eng.bot = {{
                username: 'Antigravity',
                health: 20,
                food: 20,
                time: {{ timeOfDay: 6000 }},
                entity: {{ position: {{ x: -4, y: 64, z: 219, distanceTo: () => 2 }} }},
                players: {{}},
                entities: {{}},
                inventory: {{
                    items: () => bagItems,
                    emptySlotCount: () => 18,
                }},
            }};

            // 2. Multi-baú indexado por posição (chests_by_pos) + deduplicação de baú duplo adjacente
            eng.recordChestSnapshot([{{ name: 'cobblestone', count: 20 }}, {{ name: 'raw_iron', count: 4 }}], {{ x: -2, y: 64, z: 221 }});
            eng.recordChestSnapshot([{{ name: 'acacia_planks', count: 32 }}], {{ x: -5, y: 68, z: 221 }});

            // 3. GOAP Precondition Gate: bloqueia minerar iron_ore com wooden_pickaxe e prescreve stone_pickaxe!
            const goapIron = await eng.evaluatePreAction('!collectBlocks', ['iron_ore', 3]);

            // 4. Anti-Oscilação A-B-A-B (_coarseSignature 4x4x4 / qty=*): falha intercalada A -> B -> A -> bloqueia 3o A!
            eng.recordPostAction('!collectBlocks', ['sand', 4], 'Action output:\\nNo sand nearby to collect.', 300);
            eng.recordPostAction('!goToCoordinates', [10, 64, 200, 2], 'Action output:\\nYou have reached 10, 64, 200.', 400);
            eng.recordPostAction('!collectBlocks', ['sand', 8], 'Action output:\\nNo sand nearby to collect.', 300);
            const ababBlocked = await eng.evaluatePreAction('!collectBlocks', ['sand', 2]);

            // 5. Voyager State-Delta Verifier + DEPS Failure Explainer
            const preSnap = eng.captureStateSnapshot();
            // craftRecipe que mente ter funcionado sem alterar inventario -> StateDelta detecta!
            const fakeCraftPost = eng.recordPostAction('!craftRecipe', ['bucket', 1], 'Action output:\\nCrafted bucket.', 100, preSnap);
            const depsChestHint = eng.explainFailureAndPrescribe('!craftRecipe', ['acacia_planks', 8], 'Failed to craft acacia_planks');

            // 6. History Zero-LLM v4.2 (compactação local em 0 tokens/0ms preservando mensagens de parceiros, sem chamar LLM!)
            let llmMemCalls = 0;
            const fakeAgent = {{
                name: 'HistTest',
                prompter: {{ promptMemSaving: async () => {{ llmMemCalls++; return ('Frase um completa. '.repeat(120)); }} }},
                npc: {{ data: {{}} }},
            }};
            const hist = new History(fakeAgent);
            hist.max_messages = 4;
            for (let i = 0; i < 6; i++) await hist.add('Renan', 'msg ' + i);

            console.log(JSON.stringify({{
                compGreaterThanProd: compScore > rawProd,
                vetoZero,
                totalChestsTracked: Object.keys(eng.state.chests_by_pos).length,
                mergedCobble: eng.state.home_chest_contents.cobblestone,
                mergedPlanks: eng.state.home_chest_contents.acacia_planks,
                goapBlocked: goapIron.blocked,
                goapMentionsStonePick: goapIron.reason.includes('stone_pickaxe'),
                ababBlocked: ababBlocked.blocked,
                fakeCraftFailed: fakeCraftPost.failed,
                depsMentionsChest: depsChestHint.includes('AVAILABLE_IN_CHEST'),
                memoryLen: hist.memory.length,
                llmMemCalls,
                memoryHasRenan: hist.memory.includes('Renan: msg'),
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertTrue(res["compGreaterThanProd"])
        self.assertEqual(res["vetoZero"], 0)
        self.assertEqual(res["totalChestsTracked"], 2)
        self.assertEqual(res["mergedCobble"], 20)
        self.assertEqual(res["mergedPlanks"], 32)
        self.assertTrue(res["goapBlocked"])
        self.assertTrue(res["goapMentionsStonePick"])
        self.assertTrue(res["ababBlocked"])
        self.assertTrue(res["fakeCraftFailed"])
        self.assertTrue(res["depsMentionsChest"])
        self.assertEqual(res["llmMemCalls"], 0)
        self.assertTrue(res["memoryHasRenan"])
        self.assertGreater(res["memoryLen"], 15)
        self.assertLessEqual(res["memoryLen"], 380)

    def test_cooperative_guild_board_syncs_allies_chests_hotspots_and_radio(self) -> None:
        for prof_name in ("antigravity.json", "atlas.json", "flora.json", "orion.json", "iris.json"):
            prof_path = ROOT / "profiles" / "guild" / prof_name
            self.assertTrue(prof_path.exists(), f"Perfil {prof_name} ausente em profiles/guild/")
            prof_data = json.loads(prof_path.read_text(encoding="utf-8"))
            self.assertIn("conversing", prof_data)
            self.assertIn("guild_role", prof_data)
            self.assertIn("autonomous_goal", prof_data)

        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ DecisionEngine }} from '{(ROOT / "mindcraft/src/agent/decision_engine.js").as_posix()}';
            import {{ GuildBoard }} from '{(ROOT / "mindcraft/src/agent/guild_board.js").as_posix()}';

            process.chdir({json.dumps(tmp)});

            const makeFakeAgent = (name, pos, items, role) => {{
                const ag = {{
                    name,
                    prompter: {{ profile: {{ guild_role: role }} }},
                    isIdle: () => false,
                    actions: {{ currentActionLabel: 'action:work' }},
                    bot: {{
                        username: name,
                        health: 20,
                        food: 15,
                        time: {{ timeOfDay: 4000 }},
                        entity: {{ position: {{ ...pos, distanceTo: (o) => Math.hypot(pos.x - o.x, pos.y - o.y, pos.z - o.z) }} }},
                        players: {{}},
                        entities: {{}},
                        inventory: {{
                            items: () => items,
                            slots: [],
                            emptySlotCount: () => 20,
                        }},
                    }},
                }};
                ag.decision_engine = new DecisionEngine(ag);
                ag.decision_engine.bot = ag.bot;
                ag.guild_board = new GuildBoard(ag);
                return ag;
            }};

            const agAnti = makeFakeAgent('Antigravity', {{ x: -5, y: 64, z: 210 }}, [{{ name: 'stone_pickaxe', count: 1 }}], 'Arquiteto');
            const agAtlas = makeFakeAgent('Atlas', {{ x: 15, y: 14, z: 198 }}, [{{ name: 'iron_pickaxe', count: 1 }}, {{ name: 'iron_ingot', count: 6 }}], 'Ferreiro');
            const agFlora = makeFakeAgent('Flora', {{ x: 10, y: 64, z: 218 }}, [{{ name: 'cooked_porkchop', count: 10 }}, {{ name: 'wheat_seeds', count: 8 }}], 'Agronoma');

            // Atlas descobre veio de ferro e deposita escudos no bau
            agAtlas.decision_engine.noteResourceHotspot('iron_ore', {{ x: 15, y: 14, z: 198 }}, 4);
            agAtlas.decision_engine.recordChestSnapshot([{{ name: 'shield', count: 2 }}, {{ name: 'iron_pickaxe', count: 2 }}], {{ x: -3, y: 64, z: 221 }});
            agAtlas.guild_board.claimTask('Forjar picaretas e escudos de ferro para o trio');
            agAtlas.guild_board.postRadio('Deixei 2 escudos e 2 picaretas de ferro no baú para vocês!');

            // Flora assume a horta comunitária
            agFlora.guild_board.claimTask('Construir horta irrigada 5x5 a leste');
            agFlora.guild_board.publishSnapshot(true);
            agAnti.guild_board.publishSnapshot(true);

            // Antigravity renderiza HUD -> deve enxergar Atlas + Flora, o rádio, o baú de Atlas e o hotspot de iron_ore!
            const hud = agAnti.decision_engine.formatTacticalHUD();

            console.log(JSON.stringify({{
                alliesSeenByAnti: agAnti.guild_board.readActiveMembers(false).map(m => m.name),
                syncedShieldInChest: agAnti.decision_engine.state.home_chest_contents.shield,
                syncedHotspotX: agAnti.decision_engine.state.resource_hotspots.iron_ore?.x,
                hudHasAtlas: hud.includes('Ally Atlas'),
                hudHasFlora: hud.includes('Ally Flora'),
                hudHasRadio: hud.includes('Deixei 2 escudos'),
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertEqual(res["alliesSeenByAnti"], ["Atlas", "Flora"])
        self.assertEqual(res["syncedShieldInChest"], 2)
        self.assertEqual(res["syncedHotspotX"], 15)
        self.assertTrue(res["hudHasAtlas"])
        self.assertTrue(res["hudHasFlora"])
        self.assertTrue(res["hudHasRadio"])

    def test_loop_breaker_catches_watchdog_zero_progress_liquid_dig_and_kwargs(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ isActionFailureOutput, DecisionEngine }} from '{(ROOT / "mindcraft/src/agent/decision_engine.js").as_posix()}';
            import {{ AdaptiveNavigator }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            import {{ parseCommandMessage }} from '{(ROOT / "mindcraft/src/agent/commands/index.js").as_posix()}';
            process.chdir({json.dumps(tmp)});

            const wdFail = isActionFailureOutput('You have reached at 42, 64, 212.\\nAction interrupted/failed: Error: ActionWatchdogTimeout(action:buildCivicSpace, 120s)');
            const zeroSitioFail = isActionFailureOutput('You have reached at -3, 64, 212.\\nZERO_WORK_DONE: RenovateSitioGrande concluiu 0 blocos');
            const zeroPlazaFail = isActionFailureOutput('You have reached at 42, 64, 212.\\nBuildCivicSpace(plaza v3.0) em (42,64,216): 0 elementos decorativos instalados');

            let liquidDigCalled = 0;
            const fakeBot = {{
                heldItem: null,
                once() {{}},
                on() {{}},
                inventory: {{ items: () => [], emptySlotCount: () => 5 }},
                async dig() {{ liquidDigCalled++; }},
                tool: {{ async equipForBlock() {{}}, getDigTime: () => 500 }},
            }};
            const nav = new AdaptiveNavigator({{ name: 'LiquidGuardUnit' }});
            nav.attachBot(fakeBot);
            await fakeBot.dig({{ name: 'water', diggable: true }});
            await fakeBot.dig({{ name: 'lava', diggable: true }});

            const parsedKw = parseCommandMessage('!goToCoordinates(x=10,y=64,z=248,closeness=3)');

            const eng = new DecisionEngine({{ name: 'Antigravity' }});
            eng.bot = {{ health: 20, food: 20, inventory: {{ items: () => [] }} }};
            eng.recordPostAction('!buildCivicSpace', ['plaza', 42, 64, 216], 'You have reached at 42, 64, 212.\\nAction interrupted/failed: Error: ActionWatchdogTimeout(action:buildCivicSpace, 120s)', 120000);
            eng.recordPostAction('!prepareBuildMaterials', ['plaza'], 'PrepareBuildMaterials(plaza) OK', 500);
            eng.recordPostAction('!buildCivicSpace', ['plaza', 42, 64, 216], 'You have reached at 42, 64, 212.\\n0 elementos decorativos instalados', 32000);
            const preBlocked = await eng.evaluatePreAction('!buildCivicSpace', ['plaza', 42, 64, 216]);
            eng.flushSync();

            console.log(JSON.stringify({{
                wdFail, zeroSitioFail, zeroPlazaFail,
                liquidDigCalled,
                parsedKw,
                loopBlockedAfterInterleaved: preBlocked.blocked,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertTrue(res["wdFail"])
        self.assertTrue(res["zeroSitioFail"])
        self.assertTrue(res["zeroPlazaFail"])
        self.assertEqual(res["liquidDigCalled"], 0)
        self.assertEqual(res["parsedKw"], {"commandName": "!goToCoordinates", "args": [10, 64, 248, 3]})
        self.assertTrue(res["loopBlockedAfterInterleaved"])


if __name__ == "__main__":
    unittest.main()
