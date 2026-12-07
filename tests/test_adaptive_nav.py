"""Testes automatizados da camada de Inteligência Motora Adaptativa (`adaptive_nav.js`).

Verifica via Node 20:
  1. Isolamento estrito do protocolo (`MINDCRAFT_ADAPTIVE_MOVE` desligado -> `null`);
  2. Aprendizado espacial de células perigosas (`getStepPenalty` + halo + hard-ban >= 95);
  3. Evolução empírica de velocidades (`ema_bps`, `ctx_bps`, `rankStrategies`);
  4. Bandit Contextual UCB1 (`in_hole` -> `pillar_or_stair_out`, `in_liquid` -> `swim_shore_escape`,
     adaptação após vitórias/derrotas) e persistência atômica em `nav_memory.json`.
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


class AdaptiveNavTests(unittest.TestCase):
    def test_disabled_by_default_preserves_frozen_protocol(self) -> None:
        env = os.environ.copy()
        env.pop("MINDCRAFT_ADAPTIVE_MOVE", None)
        out = subprocess.check_output(
            [
                _node_bin(),
                "--input-type=module",
                "-e",
                "import { isAdaptiveMoveEnabled, registerAdaptiveNav } from './src/agent/adaptive_nav.js';"
                "console.log(JSON.stringify({ enabled: isAdaptiveMoveEnabled(), nav: registerAdaptiveNav({ name: 'Test' }) }));",
            ],
            cwd=ROOT / "mindcraft",
            env=env,
            text=True,
        ).strip()
        data = json.loads(out)
        self.assertFalse(data["enabled"])
        self.assertIsNone(data["nav"])

    def test_spatial_hazards_speed_learning_and_ucb_bandit_persistence(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            env["MINDCRAFT_WORLD_ID"] = "test_world"
            script = f"""
            import {{ AdaptiveNavigator }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            process.chdir({json.dumps(tmp)});
            const fakeAgent = {{ name: 'AntigravityUnit', memory_bank: {{ memory: {{}}, rememberPlace(k,x,y,z){{ this.memory[k]=[x,y,z]; }} }} }};
            const nav = new AdaptiveNavigator(fakeAgent);

            // 1. Mapa espacial 3D + halo + teto suave p/ stuck (80) + hard-ban p/ death (1000)
            nav.recordHazard({{ x: 32.3, y: 56.2, z: 64.5 }}, 'stuck', 40);
            const p1 = nav.getStepPenalty({{ x: 32, y: 56, z: 64 }});
            const pNeighbor = nav.getStepPenalty({{ x: 34, y: 56, z: 64 }});
            nav.recordHazard({{ x: 32.3, y: 56.2, z: 64.5 }}, 'stuck', 60);
            const pStuckCapped = nav.getStepPenalty({{ x: 32, y: 56, z: 64 }});
            nav.recordHazard({{ x: 32.3, y: 56.2, z: 64.5 }}, 'death', 80);
            const pHardBan = nav.getStepPenalty({{ x: 32, y: 56, z: 64 }});

            // 1b. Nunca bloqueia a propria celula onde o bot esta pisando
            nav.bot = {{
                entity: {{
                    position: {{
                        x: 32.2, y: 56.0, z: 64.2,
                        distanceTo(o) {{ return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z); }}
                    }}
                }}
            }};
            const pAtSelf = nav.getStepPenalty({{ x: 32, y: 56, z: 64 }});
            nav.bot = null;

            // 2. Evolucao de velocidades por contexto
            nav.recordLegOutcome('non_destructive', 'flat', 25.0, 5.0, true);
            nav.recordLegOutcome('non_destructive', 'flat', 25.0, 5.0, true);
            nav.recordLegOutcome('parkour_sprint', 'flat', 2.0, 4.0, false);
            const rankedFlat = nav.rankStrategies('flat');

            // 3. Bandit Contextual UCB1
            const triedHole = new Set();
            const firstHole = nav._selectManeuverUCB('in_hole', triedHole);
            triedHole.add(firstHole);
            const secondHole = nav._selectManeuverUCB('in_hole', triedHole);
            const firstWater = nav._selectManeuverUCB('in_liquid', new Set());

            nav.notePoi('crafting_table', {{ x: 10, y: 71, z: -5 }});
            nav.flushSync();

            // 4. Reload de disco
            const nav2 = new AdaptiveNavigator(fakeAgent);
            const reloadedPenalty = nav2.getStepPenalty({{ x: 32, y: 56, z: 64 }});
            const reloadedPoi = nav2.getPoi('crafting_table');

            console.log(JSON.stringify({{
                p1, pNeighbor, pStuckCapped, pHardBan, pAtSelf, rankedFlat,
                firstHole, secondHole, firstWater,
                reloadedPenalty, reloadedPoi,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out)

        self.assertEqual(res["p1"], 40)
        self.assertGreater(res["pNeighbor"], 0)
        self.assertEqual(res["pStuckCapped"], 80)
        self.assertEqual(res["pHardBan"], 1000)
        self.assertEqual(res["pAtSelf"], 0)
        self.assertEqual(res["rankedFlat"][-1], "dig_step")
        self.assertEqual(res["rankedFlat"][0], "non_destructive")  # superou parkour_sprint apos falhas!
        self.assertEqual(res["firstHole"], "pillar_or_stair_out")
        self.assertNotEqual(res["secondHole"], "pillar_or_stair_out")
        self.assertEqual(res["firstWater"], "swim_shore_escape")
        self.assertEqual(res["reloadedPenalty"], 1000)
        self.assertEqual(res["reloadedPoi"]["x"], 10)

    def test_compute_path_passes_bot_position_and_goto_player_is_clean(self) -> None:
        script = f"""
        import {{ readFileSync }} from 'fs';
        import {{ computePathWithinBudget }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';

        let capturedArgs = null;
        const fakeBot = {{
            entity: {{ position: {{ x: 10, y: 64, z: 20, floored() {{ return this; }} }} }},
            pathfinder: {{
                *getPathFromTo(mov, startPos, goal, opts) {{
                    capturedArgs = {{ hasFloored: typeof startPos?.floored === 'function', goal, opts }};
                    yield {{ result: {{ status: 'success', path: [1, 2], cost: 3.5 }} }};
                }}
            }}
        }};
        const probe = computePathWithinBudget(fakeBot, {{}}, {{ id: 'goal_near' }}, 180);

        const skillsSrc = readFileSync('{(ROOT / "mindcraft/src/agent/library/skills.js").as_posix()}', 'utf-8');
        const goToPlayerBody = skillsSrc.split('export async function goToPlayer')[1].split('export async function followPlayer')[0];

        console.log(JSON.stringify({{
            probeStatus: probe.status,
            hasFloored: capturedArgs?.hasFloored,
            goalId: capturedArgs?.goal?.id,
            leaksItemType: goToPlayerBody.includes('itemType'),
        }}));
        """
        out = subprocess.check_output(
            [_node_bin(), "--input-type=module", "-e", script],
            cwd=ROOT / "mindcraft",
            text=True,
        ).strip()
        res = json.loads(out)
        self.assertEqual(res["probeStatus"], "success")
        self.assertTrue(res["hasFloored"])
        self.assertEqual(res["goalId"], "goal_near")
        self.assertFalse(res["leaksItemType"])

    def test_unstuck_ignores_stationary_and_building_actions(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ AdaptiveNavigator }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            process.chdir({json.dumps(tmp)});
            const pos = {{ x: 10, y: 64, z: 10, clone() {{ return {{ ...this }}; }}, distanceTo() {{ return 0; }} }};
            const fakeAgent = {{
                name: 'AntigravityUnit',
                isIdle: () => false,
                actions: {{ currentActionLabel: 'action:givePlayer' }},
                bot: {{ entity: {{ position: pos }}, pathfinder: {{ isMoving: () => false }}, controlState: {{}} }},
            }};
            const nav = new AdaptiveNavigator(fakeAgent);
            nav._stuckState.lastTs = Date.now() - 2000;
            await nav.checkAndRecoverStuck(fakeAgent, () => {{}}, () => {{}});
            const elapsedGive = nav._stuckState.elapsedS;

            fakeAgent.actions.currentActionLabel = 'action:goToCoordinates';
            fakeAgent.bot.pathfinder.isMoving = () => true;
            nav._stuckState.lastTs = Date.now() - 2000;
            await nav.checkAndRecoverStuck(fakeAgent, () => {{}}, () => {{}});
            nav._stuckState.lastTs = Date.now() - 2000;
            await nav.checkAndRecoverStuck(fakeAgent, () => {{}}, () => {{}});
            const elapsedMoving = nav._stuckState.elapsedS;

            console.log(JSON.stringify({{ elapsedGive, elapsedMoving }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out)

        self.assertEqual(res["elapsedGive"], 0)
        self.assertGreater(res["elapsedMoving"], 1.5)

    def test_staircase_mining_stops_safely_before_lava_or_cave(self) -> None:
        script = f"""
        import Vec3 from 'vec3';
        import {{ staircaseDown }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';

        // Mundo sintetico com lava logo abaixo do segundo degrau
        const pos = new Vec3(0, 64, 0);
        const fakeBot = {{
            interrupt_code: false,
            entity: {{ position: pos }},
            heldItem: {{ type: 1 }},
            pathfinder: {{ stop() {{}}, setMovements() {{}}, async goto() {{}} }},
            clearControlStates() {{}},
            setControlState() {{}},
            async lookAt() {{}},
            tool: {{ async equipForBlock() {{}} }},
            async dig() {{}},
            blockAt(v) {{
                if (v.y <= 62) return {{ name: 'lava', boundingBox: 'empty', diggable: false }};
                if (v.y <= 63) return {{ name: 'stone', boundingBox: 'block', diggable: true, canHarvest: () => true }};
                return {{ name: 'air', boundingBox: 'empty', diggable: false }};
            }},
        }};
        const res = await staircaseDown(fakeBot, 5);
        console.log(JSON.stringify(res));
        """
        out = subprocess.check_output(
            [_node_bin(), "--input-type=module", "-e", script],
            cwd=ROOT / "mindcraft",
            text=True,
        ).strip()
        res = json.loads(out)
        self.assertEqual(res["descended"], 0)
        self.assertEqual(res["reason"], "lava")

    def test_smart_tool_manager_never_digs_dirt_with_pickaxe(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ AdaptiveNavigator }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            process.chdir({json.dumps(tmp)});
            const pick = {{ name: 'stone_pickaxe', type: 10 }};
            const cobble = {{ name: 'cobblestone', type: 4 }};
            const fakeBot = {{
                heldItem: pick,
                once() {{}},
                on() {{}},
                inventory: {{
                    items: () => [pick, cobble],
                    emptySlotCount: () => 5,
                }},
                async equip(it) {{ this.heldItem = it; }},
                async unequip() {{ this.heldItem = null; }},
                tool: {{
                    async equipForBlock() {{ /* simula bug do mineflayer-tool mantendo pick na mao */ }},
                    getDigTime: (_blk, _it) => 750,
                }},
            }};
            const nav = new AdaptiveNavigator({{ name: 'AntigravityUnit' }});
            nav.attachBot(fakeBot);
            await fakeBot.tool.equipForBlock({{ name: 'dirt', material: 'mineable/shovel' }});
            console.log(JSON.stringify({{ heldAfterDirt: fakeBot.heldItem?.name || 'empty' }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out)
        self.assertEqual(res["heldAfterDirt"], "cobblestone")

    def test_home_sanctuary_protects_house_bounds(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            env["MINDCRAFT_WORLD_ID"] = "coop_home_test"
            script = f"""
            import {{ AdaptiveNavigator }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            process.chdir({json.dumps(tmp)});
            const nav = new AdaptiveNavigator({{ name: 'AntigravityUnit' }});
            nav.noteHomeBounds(-6, 64, 217, 6, 6, 3);
            nav.noteHomeBounds(-6, 64, 217, 6, 6, 7);
            nav.flushSync();

            const navReload = new AdaptiveNavigator({{ name: 'AntigravityUnit' }});
            console.log(JSON.stringify({{
                floorProtected: navReload.isProtectedHomeBlock({{ x: -4, y: 63, z: 219 }}),
                wallProtected: navReload.isProtectedHomeBlock({{ x: -6, y: 65, z: 217 }}),
                roofProtected: navReload.isProtectedHomeBlock({{ x: -3, y: 71, z: 220 }}),
                outsideFree: !navReload.isProtectedHomeBlock({{ x: -9, y: 64, z: 219 }}),
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out)
        self.assertTrue(res["floorProtected"])
        self.assertTrue(res["wallProtected"])
        self.assertTrue(res["roofProtected"])
        self.assertTrue(res["outsideFree"])

    def test_baritone_item_saver_mob_avoidance_and_partner_sightline(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{
                AdaptiveNavigator,
                getRemainingDurability,
                shouldSaveTool,
            }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            import * as mc from '{(ROOT / "mindcraft/src/utils/mcdata.js").as_posix()}';
            mc.ensureMcData('1.21.6');
            process.chdir({json.dumps(tmp)});

            const wornIronPick = {{ name: 'iron_pickaxe', maxDurability: 250, durabilityUsed: 245 }};
            const freshIronPick = {{ name: 'iron_pickaxe', maxDurability: 250, durabilityUsed: 20 }};
            const wornWoodPick = {{ name: 'wooden_pickaxe', maxDurability: 59, durabilityUsed: 56 }};

            const nav = new AdaptiveNavigator({{ name: 'UnitBaritone' }});
            const fakeBot = {{
                username: 'Antigravity',
                entity: {{
                    position: {{
                        x: 0, y: 64, z: 0,
                        distanceTo(o) {{ return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z); }},
                    }},
                }},
                players: {{
                    Renan_kakinho: {{
                        entity: {{
                            position: {{ x: 10, y: 64, z: 10 }},
                            yaw: 0, // em Mineflayer yaw=0 olha para -Z (dx=0, dz=-1)
                            pitch: 0,
                        }},
                    }},
                }},
                entities: {{
                    e1: {{
                        name: 'creeper',
                        type: 'hostile',
                        position: {{
                            x: 5, y: 64, z: 0,
                            distanceTo(o) {{ return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z); }},
                        }},
                    }},
                }},
                blockAt: () => ({{ name: 'stone', boundingBox: 'block' }}),
            }};
            nav.bot = fakeBot;
            const zones = nav._snapshotHostileZones(fakeBot);

            // Custo perto do creeper (5,64,0) vs halo (7.5,64,0) vs longe (-12,64,0)
            const penCreeperCore = nav.evalHostileZonesPenalty({{ x: 5, y: 64, z: 0 }}, zones);
            const penCreeperHalo = nav.evalHostileZonesPenalty({{ x: 7.5, y: 64, z: 0 }}, zones);
            const penSafe = nav.evalHostileZonesPenalty({{ x: -12, y: 64, z: 0 }}, zones);
            // Custo bem na linha de mira do parceiro (10, 64, 8 -> 2m em -Z de yaw=0)
            const penSightline = nav.getStepPenalty({{ x: 10, y: 64, z: 8 }});

            console.log(JSON.stringify({{
                remDur: getRemainingDurability(wornIronPick),
                saveWornIron: shouldSaveTool(wornIronPick, 8),
                saveFreshIron: shouldSaveTool(freshIronPick, 8),
                saveWornWood: shouldSaveTool(wornWoodPick, 8),
                penCreeperCore,
                penCreeperHalo,
                penSafe,
                penSightline,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out)

        self.assertEqual(res["remDur"], 5)
        self.assertTrue(res["saveWornIron"])
        self.assertFalse(res["saveFreshIron"])
        self.assertFalse(res["saveWornWood"])
        self.assertGreaterEqual(res["penCreeperCore"], 100)
        self.assertGreater(res["penCreeperHalo"], 15)
        self.assertEqual(res["penSafe"], 0)
        self.assertGreaterEqual(res["penSightline"], 35)


if __name__ == "__main__":
    unittest.main()
