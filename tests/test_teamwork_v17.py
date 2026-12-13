"""Regressão v17.0: 50 melhorias de trabalho em conjunto e proteção absoluta de pilares ativos."""
from __future__ import annotations

import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from orchestrator.toolchain import require_node_binary

ROOT = Path(__file__).resolve().parents[1]


class TeamworkV17Tests(unittest.TestCase):
    def _run_node(self, script: str, adaptive_move: str = "1") -> dict:
        env = os.environ.copy()
        env["MINDCRAFT_ADAPTIVE_MOVE"] = adaptive_move
        out = subprocess.check_output(
            [require_node_binary(), "--input-type=module", "-e", script],
            cwd=ROOT / "mindcraft",
            env=env,
            text=True,
        ).strip()
        return json.loads(out.splitlines()[-1])

    def test_ally_pillar_under_active_climber_is_never_dug_while_self_teardown_works(self) -> None:
        with TemporaryDirectory() as tmp:
            script = f"""
            import fs from 'node:fs';
            import Vec3 from 'vec3';
            import {{ registerAdaptiveNav }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            import {{ GuildBoard }} from '{(ROOT / "mindcraft/src/agent/guild_board.js").as_posix()}';
            import {{ registerTeamCoordinator }} from '{(ROOT / "mindcraft/src/agent/team_coordinator.js").as_posix()}';

            const botsDir = {json.dumps(tmp)};
            process.chdir(botsDir);

            // Agente A (Antigravity) em cima de pilar 1x1 em (10, 69, 215) limpando blocos flutuantes
            const agentA = {{
                name: 'Antigravity',
                prompter: {{ profile: {{}} }},
                decision_engine: {{ state: {{ chests_by_pos: {{}}, resource_hotspots: {{}} }} }},
                isIdle: () => false,
                actions: {{ currentActionLabel: 'action:cleanFloatingCanopiesAndTerrain' }},
            }};
            let origDigA = 0;
            const botA = {{
                username: 'Antigravity',
                health: 20,
                food: 20,
                entity: {{ position: new Vec3(10.5, 69.0, 215.5), onGround: true }},
                players: {{ Antigravity: {{ entity: {{ position: new Vec3(10.5, 69.0, 215.5) }} }} }},
                inventory: {{ items: () => [], slots: [] }},
                tool: {{ equipForBlock: async () => {{}} }},
                on: () => {{}},
                once: () => {{}},
                blockAt: () => null,
                dig: async () => {{ origDigA += 1; }},
                _agent: agentA,
            }};
            agentA.bot = botA;
            agentA.guild_board = new GuildBoard(agentA, botsDir);
            agentA.team_coordinator = registerTeamCoordinator(agentA);
            const navA = registerAdaptiveNav(agentA);
            navA.attachBot(botA);
            agentA.team_coordinator.registerScaffold(10, 64, 70, 215, 'canopy_clean', 110);
            agentA.guild_board.publishSnapshot(true);

            // Agente B (Orion) tenta derrubar o pilar de A em (10, 64..68, 215)
            const agentB = {{
                name: 'Orion',
                prompter: {{ profile: {{}} }},
                decision_engine: {{ state: {{ chests_by_pos: {{}}, resource_hotspots: {{}} }} }},
                isIdle: () => false,
                actions: {{ currentActionLabel: 'action:clearVillageDebris' }},
            }};
            let origDigB = 0;
            const botB = {{
                username: 'Orion',
                health: 20,
                food: 20,
                entity: {{ position: new Vec3(8.5, 64.0, 215.5), onGround: true }},
                players: {{
                    Antigravity: {{ entity: {{ position: new Vec3(10.5, 69.0, 215.5) }} }},
                    Orion: {{ entity: {{ position: new Vec3(8.5, 64.0, 215.5) }} }},
                }},
                inventory: {{ items: () => [], slots: [] }},
                tool: {{ equipForBlock: async () => {{}} }},
                on: () => {{}},
                once: () => {{}},
                blockAt: () => null,
                dig: async () => {{ origDigB += 1; }},
                _agent: agentB,
            }};
            agentB.bot = botB;
            agentB.guild_board = new GuildBoard(agentB, botsDir);
            agentB.team_coordinator = registerTeamCoordinator(agentB);
            const navB = registerAdaptiveNav(agentB);
            navB.attachBot(botB);

            for (let y = 64; y <= 68; y++) {{
                await botB.dig({{ name: 'dirt', diggable: true, position: new Vec3(10, y, 215) }}, true);
            }}
            const colProtected = agentB.team_coordinator.isColumnProtectedForAllies(botB, 10, 215, 3.5);

            // Agente A desmontando o PRÓPRIO pilar deve funcionar normalmente!
            await botA.dig({{ name: 'dirt', diggable: true, position: new Vec3(10, 68, 215) }}, true);

            // Hitbox de aliado bloqueia colocação de bloco sólido em cima dele
            const hitboxOcc = agentB.team_coordinator.isVoxelOccupiedByAllyHitbox(botB, 10, 69, 215);

            // Teardown seguro aguarda se aliado está em cima da coluna
            const safeWaitBlocked = await agentB.team_coordinator.waitUntilColumnClearOfAllies(botB, 10, 68, 215, 250);
            const safeWaitClear = await agentB.team_coordinator.waitUntilColumnClearOfAllies(botB, 30, 64, 215, 250);

            console.log(JSON.stringify({{
                origDigB,
                origDigA,
                pillarSaves: agentB.team_coordinator.stats.pillar_saves,
                colProtected: colProtected.protected,
                hitboxOcc: hitboxOcc.occupied,
                safeWaitBlocked,
                safeWaitClear,
            }}));
            """
            res = self._run_node(script, adaptive_move="1")

        self.assertEqual(res["origDigB"], 0, "Agent B MUST NEVER dig any block of Agent A's active pillar")
        self.assertEqual(res["origDigA"], 1, "Agent A MUST still be able to dismantle its own scaffold")
        self.assertGreaterEqual(res["pillarSaves"], 5)
        self.assertTrue(res["colProtected"])
        self.assertTrue(res["hitboxOcc"])
        self.assertFalse(res["safeWaitBlocked"])
        self.assertTrue(res["safeWaitClear"])

    def test_distributed_leases_coop_slicing_and_fair_share(self) -> None:
        with TemporaryDirectory() as tmp:
            script = f"""
            import Vec3 from 'vec3';
            import {{ GuildBoard }} from '{(ROOT / "mindcraft/src/agent/guild_board.js").as_posix()}';
            import {{ TeamCoordinator }} from '{(ROOT / "mindcraft/src/agent/team_coordinator.js").as_posix()}';

            const botsDir = {json.dumps(tmp)};
            process.chdir(botsDir);
            const makeAgent = (name, x, z) => {{
                const ag = {{
                    name,
                    prompter: {{ profile: {{}} }},
                    decision_engine: {{ state: {{ chests_by_pos: {{}}, resource_hotspots: {{}} }} }},
                    isIdle: () => false,
                }};
                ag.bot = {{ username: name, health: 20, food: 20, entity: {{ position: new Vec3(x, 64, z) }}, players: {{}}, inventory: {{ items: () => [], slots: [] }} }};
                ag.guild_board = new GuildBoard(ag, botsDir);
                ag.team_coordinator = new TeamCoordinator(ag);
                ag.team_coordinator.attachBot(ag.bot);
                ag.guild_board.publishSnapshot(true);
                return ag;
            }};

            const agA = makeAgent('Antigravity', 6, 220);
            const agO = makeAgent('Orion', 42, 200);
            const agI = makeAgent('Iris', -6, 240);

            // TW-13: Sítio Grande mode slicing (full -> ground_only -> skip)
            const s1 = agA.team_coordinator.resolveSitioRenovationMode();
            const s2 = agO.team_coordinator.resolveSitioRenovationMode();
            const s3 = agI.team_coordinator.resolveSitioRenovationMode();

            // TW-12: Debris sector deconfliction
            agO.team_coordinator.acquireLease('debris:old_library_ruin', 'debris', null, 120);
            const debPick = agI.team_coordinator.pickUnclaimedDebrisSector('old_library_ruin', ['old_library_ruin', 'plaza_south', 'east_houses']);

            // TW-14: Coop build slicing (west_north -> east_south -> 3rd denied)
            const q1 = agA.team_coordinator.assignCoopQuadrant('library', 2);
            const q2 = agI.team_coordinator.assignCoopQuadrant('library', 2);
            const q3 = agO.team_coordinator.assignCoopQuadrant('library', 2);

            // TW-15: Opposite-end road paving
            const r1 = agA.team_coordinator.assignRoadDirection(5, 216, 62, 216);
            const r2 = agO.team_coordinator.assignRoadDirection(5, 216, 62, 216);

            // TW-16: Balanced tree farm east/west
            const tf1 = agA.team_coordinator.pickBalancedTreeFarmSide('east');
            const tf2 = agO.team_coordinator.pickBalancedTreeFarmSide('east');

            // TW-22: Fair share cap (stock 20 when asking for 16 -> 60% = 12)
            const fair = agA.team_coordinator.computeFairShareQty('oak_log', 16, 20, 4);

            console.log(JSON.stringify({{
                sModes: [s1.mode, s2.mode, s3.mode],
                debPick,
                qSlices: [q1.slice, q2.slice, q3.allowed],
                rDirs: [r1.forward, r2.forward],
                tfSides: [tf1.side, tf2.side, tf2.redirected],
                fair,
            }}));
            """
            res = self._run_node(script, adaptive_move="1")

        self.assertEqual(res["sModes"], ["full", "ground_only", "skip"])
        self.assertEqual(res["debPick"]["sector"], "plaza_south")
        self.assertTrue(res["debPick"]["redirected"])
        self.assertEqual(res["qSlices"], ["west_north", "east_south", False])
        self.assertEqual(res["rDirs"], [True, False])
        self.assertEqual(res["tfSides"], ["east", "west", True])
        self.assertEqual(res["fair"], 12)

    def test_runplan_zero_arg_repair_assistally_and_frozen_tcc_gate(self) -> None:
        with TemporaryDirectory() as tmp:
            script = f"""
            import {{ executeCommand, parseCommandMessage, commandExists }} from '{(ROOT / "mindcraft/src/agent/commands/index.js").as_posix()}';
            import {{ TeamCoordinator, isAdaptiveMoveForTeam }} from '{(ROOT / "mindcraft/src/agent/team_coordinator.js").as_posix()}';

            const assistRegistered = commandExists('!assistAlly');
            const parsedZeroRunPlan = parseCommandMessage('!runPlan');
            const fakeAgent = {{
                name: 'Antigravity',
                blocked_actions: [],
                bot: {{ inventory: {{ items: () => [] }}, output: '' }},
                actions: {{ cancelResume: () => {{}}, runAction: async () => ({{ success: true, message: 'ok', interrupted: false, timedout: false }}) }},
                society: {{ getRecommendedWorkOrder: () => ({{ cmd: '!organizeAndDeposit()' }}) }},
            }};
            const outZeroRunPlan = await executeCommand(fakeAgent, '!runPlan');
            const tcDisabledTest = new TeamCoordinator(fakeAgent);
            const tccFlag = isAdaptiveMoveForTeam();

            console.log(JSON.stringify({{
                assistRegistered,
                parsedZeroRunPlan,
                outZeroRunPlan,
                tccFlag,
                tcHasEnabled: tcDisabledTest.isEnabled(),
            }}));
            """
            res_on = self._run_node(script, adaptive_move="1")
            res_off = self._run_node(script, adaptive_move="0")

        self.assertTrue(res_on["assistRegistered"], "!assistAlly must be registered in commands/actions.js")
        self.assertNotIn("given 0 args", str(res_on["outZeroRunPlan"]), "0-arg !runPlan must auto-repair in adaptive mode")
        self.assertFalse(res_off["tccFlag"], "TCC baseline must have adaptive team mode disabled")
        self.assertFalse(res_off["tcHasEnabled"])


if __name__ == "__main__":
    unittest.main()
