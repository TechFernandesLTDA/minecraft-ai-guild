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

ROOT = Path(__file__).resolve().parent.parent


def _node_bin() -> str:
    cands = sorted((Path.home() / ".nvm" / "versions" / "node").glob("v20*/bin/node"))
    assert cands, "Node 20 via nvm não encontrado"
    return str(cands[-1])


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
            res = json.loads(out)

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
            res = json.loads(out)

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
            res = json.loads(out)

        self.assertTrue(res["missPutBlocked"])
        self.assertFalse(res["clampPutBlocked"])
        self.assertEqual(res["clampPutCount"], 3)
        self.assertTrue(res["missTakeBlocked"])
        self.assertFalse(res["clampTakeBlocked"])
        self.assertEqual(res["clampTakeCount"], 4)
        self.assertEqual(res["savedWool"], 4)


if __name__ == "__main__":
    unittest.main()
