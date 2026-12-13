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

from orchestrator.toolchain import require_node_binary

ROOT = Path(__file__).resolve().parent.parent


def _node_bin() -> str:
    return str(require_node_binary())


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
            res = json.loads(out.splitlines()[-1])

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
            res = json.loads(out.splitlines()[-1])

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
            res = json.loads(out.splitlines()[-1])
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
            res = json.loads(out.splitlines()[-1])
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
            res = json.loads(out.splitlines()[-1])

        self.assertEqual(res["remDur"], 5)
        self.assertTrue(res["saveWornIron"])
        self.assertFalse(res["saveFreshIron"])
        self.assertFalse(res["saveWornWood"])
        self.assertGreaterEqual(res["penCreeperCore"], 100)
        self.assertGreater(res["penCreeperHalo"], 15)
        self.assertEqual(res["penSafe"], 0)
        self.assertGreaterEqual(res["penSightline"], 35)

    def test_proactive_double_door_opener_never_slams_open_doors_and_smart_station_avoids_crowding(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import Vec3 from 'vec3';
            import minecraftData from 'minecraft-data';
            import * as mc from '{(ROOT / "mindcraft/src/utils/mcdata.js").as_posix()}';
            import {{
                AdaptiveNavigator,
                isDoorOrGateOpen,
            }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            import {{ selectSmartStation }} from '{(ROOT / "mindcraft/src/agent/library/skills.js").as_posix()}';

            mc.ensureMcData('1.21.6');
            process.chdir({json.dumps(tmp)});

            const activated = [];
            const doorStates = {{
                '-4,64,217': false, // folha oeste fechada
                '-3,64,217': false, // folha leste fechada
                '-4,64,213': true,  // portao ja ABERTO -> nunca deve sofrer toggle!
            }};

            const fakeBot = {{
                username: 'Flora',
                registry: minecraftData('1.21.6'),
                entity: {{
                    position: new Vec3(-4, 64, 215.5),
                    velocity: new Vec3(0, 0, 0.2), // andando para +Z rumo a (-4, 64, 217)
                    yaw: Math.PI,
                }},
                players: {{
                    Atlas: {{ entity: {{ position: new Vec3(-5, 64, 220) }} }}, // grudado na fornalha interna!
                }},
                entities: {{}},
                blockAt(pos) {{
                    const k = `${{pos.x}},${{pos.y}},${{pos.z}}`;
                    if (k === '-4,64,217' || k === '-3,64,217') {{
                        return {{
                            name: 'oak_door',
                            position: pos,
                            getProperties: () => ({{ open: doorStates[k], half: 'lower' }}),
                        }};
                    }}
                    if (k === '-4,64,213') {{
                        return {{
                            name: 'acacia_fence_gate',
                            position: pos,
                            getProperties: () => ({{ open: doorStates[k] }}),
                        }};
                    }}
                    return {{ name: 'air', position: pos, boundingBox: 'empty' }};
                }},
                async activateBlock(blk) {{
                    const k = `${{blk.position.x}},${{blk.position.y}},${{blk.position.z}}`;
                    activated.push(k);
                    doorStates[k] = !doorStates[k];
                }},
                findBlocks({{ matching }}) {{
                    // Duas fornalhas: uma dentro da casa (-5,64,220) com Atlas em cima, outra na Praca Externa (-4,64,207)
                    const f1 = {{ name: 'furnace', position: new Vec3(-5, 64, 220) }};
                    const f2 = {{ name: 'furnace', position: new Vec3(-4, 64, 207) }};
                    return [f1, f2].filter(matching).map(b => b.position);
                }},
            }};
            // Adapta blockAt para retornar as 2 fornalhas ao selectSmartStation
            const origBlockAt = fakeBot.blockAt.bind(fakeBot);
            fakeBot.blockAt = (pos) => {{
                if (pos.x === -5 && pos.y === 64 && pos.z === 220) return {{ name: 'furnace', position: pos }};
                if (pos.x === -4 && pos.y === 64 && pos.z === 207) return {{ name: 'furnace', position: pos }};
                return origBlockAt(pos);
            }};

            const nav = new AdaptiveNavigator({{ name: 'Flora' }});
            nav.bot = fakeBot;
            const mov = nav.buildMovements(fakeBot, 'non_destructive');

            // 1. Dispara sensor proativo indo para a porta dupla fechada (-4/-3, 64, 217)
            nav._proactivelyOpenDoorsAhead(fakeBot, 5000);
            await new Promise(r => setTimeout(r, 140));

            // 2. Dispara novamente com as portas JA ABERTAS e perto do portao JA ABERTO (-4, 64, 213) -> zero cliques!
            const countAfterOpen = activated.length;
            fakeBot.entity.position = new Vec3(-4, 64, 214.2);
            fakeBot.entity.velocity = new Vec3(0, 0, -0.2);
            nav._proactivelyOpenDoorsAhead(fakeBot, 7000);
            await new Promise(r => setTimeout(r, 120));

            // 3. selectSmartStation com bot fora da casa (-4,64,214) e Atlas ocupando fornalha interna -> escolhe Praca Externa (-4,64,207)!
            const bestFurnace = selectSmartStation(fakeBot, 'furnace', 28);

            console.log(JSON.stringify({{
                canOpenDoors: mov.canOpenDoors,
                bothLeavesOpened: doorStates['-4,64,217'] === true && doorStates['-3,64,217'] === true,
                openGateUntouched: doorStates['-4,64,213'] === true,
                noExtraClicksOnOpenDoors: activated.length === countAfterOpen,
                chosenFurnaceZ: bestFurnace?.position?.z,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertTrue(res["canOpenDoors"])
        self.assertTrue(res["bothLeavesOpened"])
        self.assertTrue(res["openGateUntouched"])
        self.assertTrue(res["noExtraClicksOnOpenDoors"])
        self.assertEqual(res["chosenFurnaceZ"], 207)

    def test_open_container_safe_and_action_watchdog_never_hang(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import Vec3 from 'vec3';
            import {{ openContainerSafe }} from '{(ROOT / "mindcraft/src/agent/library/skills.js").as_posix()}';
            import {{ ActionManager }} from '{(ROOT / "mindcraft/src/agent/action_manager.js").as_posix()}';

            process.chdir({json.dumps(tmp)});

            const chestPos = new Vec3(-3, 64, 207);
            const fakeBot = {{
                username: 'Flora',
                output: '',
                interrupt_code: false,
                entity: {{ position: new Vec3(-3, 64, 208.2) }},
                blockAt: () => ({{ name: 'air', boundingBox: 'empty' }}),
                openContainer: () => new Promise(() => {{}}), // simula pacote windowOpen perdido que pendurava para sempre!
                emit() {{}},
            }};

            const t0 = Date.now();
            const opened = await openContainerSafe(fakeBot, {{ position: chestPos }}, 180);
            const elapsedContainerMs = Date.now() - t0;
            const quarantined = fakeBot._blockedChests?.has('-3,64,207') === true;

            let killed = false;
            const fakeAgent = {{
                bot: fakeBot,
                isIdle: () => !am.executing,
                self_prompter: {{ isActive: () => true }},
                requestInterrupt() {{ fakeBot.interrupt_code = true; }},
                clearBotLogs() {{ fakeBot.output = ''; fakeBot.interrupt_code = false; }},
                cleanKill() {{ killed = true; }},
                history: {{ add() {{}} }},
            }};
            const am = new ActionManager(fakeAgent);
            am._adaptiveWatchdogMs = () => 160; // acelera watchdog para o teste unitario
            const t1 = Date.now();
            const wdRes = await am.runAction('action:viewChest', () => new Promise(() => {{}}), {{ timeout: -1 }});
            const elapsedWdMs = Date.now() - t1;

            console.log(JSON.stringify({{
                opened,
                elapsedContainerMs,
                quarantined,
                wdSuccess: wdRes.success,
                wdTimedout: wdRes.timedout,
                elapsedWdMs,
                killed,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertIsNone(res["opened"])
        self.assertLess(res["elapsedContainerMs"], 900)
        self.assertTrue(res["quarantined"])
        self.assertFalse(res["wdSuccess"])
        self.assertTrue(res["wdTimedout"])
        self.assertLess(res["elapsedWdMs"], 900)
        self.assertFalse(res["killed"])

    def test_double_chest_alignment_storage_categories_and_floating_canopy_detection(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import Vec3 from 'vec3';
            import {{
                classifyStorageCategory,
                getCanonicalStationCategoryForPos,
                placeAlignedChest,
                scanFloatingCanopiesNear,
            }} from '{(ROOT / "mindcraft/src/agent/library/skills.js").as_posix()}';

            process.chdir({json.dumps(tmp)});

            let placedOpts = null;
            let sneakDuringPlace = null;
            let lookTarget = null;
            const worldMap = new Map();
            // Chão sólido em y=63
            for (let x = -10; x <= 15; x++) {{
                for (let z = 200; z <= 230; z++) {{
                    worldMap.set(`${{x}},63,${{z}}`, {{ name: 'grass_block', boundingBox: 'block', position: new Vec3(x, 63, z) }});
                }}
            }}
            // Metade esquerda do Baú Duplo na Praça Norte (-3, 64, 207) com facing=south, type=single
            worldMap.set('-3,64,207', {{
                name: 'chest',
                boundingBox: 'block',
                position: new Vec3(-3, 64, 207),
                getProperties: () => ({{ facing: 'south', type: 'single' }}),
            }});
            // Árvore viva enraizada em (-8, 64..67, 205) + folhas em (-8, 68, 205) -> NÃO deve ser marcada como órfã!
            for (let y = 64; y <= 67; y++) {{
                worldMap.set(`-8,${{y}},205`, {{ name: 'acacia_log', boundingBox: 'block', position: new Vec3(-8, y, 205) }});
            }}
            worldMap.set('-8,68,205', {{ name: 'acacia_leaves', boundingBox: 'block', position: new Vec3(-8, 68, 205) }});
            // Copa flutuante órfã em (8, 71, 221) + folhas em (8, 71, 220) sem tronco embaixo!
            worldMap.set('8,71,221', {{ name: 'acacia_log', boundingBox: 'block', position: new Vec3(8, 71, 221) }});
            worldMap.set('8,71,220', {{ name: 'acacia_leaves', boundingBox: 'block', position: new Vec3(8, 71, 220) }});

            let currentSneak = true;
            const fakeBot = {{
                username: 'Iris',
                output: '',
                entity: {{ position: new Vec3(-2, 64, 209) }},
                inventory: {{
                    findInventoryItem: (n) => n === 'chest' ? {{ name: 'chest', type: 54, count: 2 }} : null,
                    items: () => [{{ name: 'chest', type: 54, count: 2 }}],
                }},
                setControlState(k, v) {{ if (k === 'sneak') currentSneak = v; }},
                async equip() {{}},
                async lookAt(v) {{ lookTarget = v; }},
                blockAt(pos) {{
                    return worldMap.get(`${{pos.x}},${{pos.y}},${{pos.z}}`) || {{ name: 'air', boundingBox: 'empty', position: pos }};
                }},
                findBlocks({{ matching }}) {{
                    const out = [];
                    for (const blk of worldMap.values()) {{
                        if (matching(blk)) out.push(blk.position);
                    }}
                    return out;
                }},
                async _placeBlockWithOptions(refBlk, faceVec, opts) {{
                    placedOpts = opts;
                    sneakDuringPlace = currentSneak;
                    const dest = refBlk.position.plus(faceVec);
                    // Como o bot olhou para Norte (-Z) sem sneak, o servidor funde os dois em Baú Duplo facing=south!
                    worldMap.set(`${{dest.x}},${{dest.y}},${{dest.z}}`, {{
                        name: 'chest',
                        boundingBox: 'block',
                        position: dest,
                        getProperties: () => ({{ facing: 'south', type: 'right' }}),
                    }});
                }},
            }};

            const placedOk = await placeAlignedChest(fakeBot, -2, 64, 207, null);
            const canopy = scanFloatingCanopiesNear(fakeBot, new Vec3(0, 64, 217), 34);

            console.log(JSON.stringify({{
                catIron: classifyStorageCategory('iron_ingot'),
                catArmor: classifyStorageCategory('iron_chestplate'),
                catFood: classifyStorageCategory('cooked_mutton'),
                catPoppy: classifyStorageCategory('poppy'),
                catDandelion: classifyStorageCategory('dandelion'),
                catWood: classifyStorageCategory('acacia_planks'),
                catJunk: classifyStorageCategory('rotten_flesh'),
                stationGear: getCanonicalStationCategoryForPos({{ x: -2, y: 64, z: 209 }}),
                placedOk,
                forceLookIgnored: placedOpts?.forceLook === 'ignore',
                sneakOff: sneakDuringPlace === false,
                lookedNorthForSouthFacing: Boolean(lookTarget && lookTarget.z < fakeBot.entity.position.z),
                orphanLogsCount: canopy.orphanLogs.length,
                orphanLogX: canopy.orphanLogs[0]?.x,
                floatingLeavesCount: canopy.floatingLeaves.length,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertEqual(res["catIron"], "ORES_AND_STONE")
        self.assertEqual(res["catArmor"], "GEAR_AND_DEFENSE")
        self.assertEqual(res["catFood"], "FOOD_AND_FARM")
        self.assertEqual(res["catPoppy"], "FOOD_AND_FARM")
        self.assertEqual(res["catDandelion"], "FOOD_AND_FARM")
        self.assertEqual(res["catWood"], "WOOD_AND_BUILD")
        self.assertEqual(res["catJunk"], "JUNK")
        self.assertEqual(res["stationGear"], "GEAR_AND_DEFENSE")
        self.assertTrue(res["placedOk"])
        self.assertTrue(res["forceLookIgnored"])
        self.assertTrue(res["sneakOff"])
        self.assertTrue(res["lookedNorthForSouthFacing"])
        self.assertEqual(res["orphanLogsCount"], 1)
        self.assertEqual(res["orphanLogX"], 8)
        self.assertEqual(res["floatingLeavesCount"], 1)

    def test_universal_dig_tool_selection_no_food_and_purge_inferior_gear(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            script = f"""
            import {{ AdaptiveNavigator, classifyRequiredToolForBlock }} from '{(ROOT / "mindcraft/src/agent/adaptive_nav.js").as_posix()}';
            import {{ purgeInferiorAndEquipBestGear }} from '{(ROOT / "mindcraft/src/agent/library/skills.js").as_posix()}';
            process.chdir({json.dumps(tmp)});

            // 1. Classificador de blocos
            const cPick = classifyRequiredToolForBlock({{ name: 'cobblestone_stairs', material: '' }});
            const cGranite = classifyRequiredToolForBlock({{ name: 'granite', material: '' }});
            const cAxe = classifyRequiredToolForBlock({{ name: 'oak_stairs', material: '' }});
            const cShovel = classifyRequiredToolForBlock({{ name: 'dirt', material: '' }});
            const cPlant = classifyRequiredToolForBlock({{ name: 'poppy', material: '' }});

            // 2. Interceptador bot.dig: nunca cava com cenoura na mao + auto-equipa ferramenta certa / auto-craft
            const carrot = {{ name: 'carrot', type: 391, count: 15 }};
            const cobble = {{ name: 'cobblestone', type: 4, count: 16 }};
            const ironPick = {{ name: 'iron_pickaxe', type: 257, maxDurability: 250, durabilityUsed: 5 }};
            const ironAxe = {{ name: 'iron_axe', type: 258, maxDurability: 250, durabilityUsed: 5 }};
            const ironShovel = {{ name: 'iron_shovel', type: 256, maxDurability: 250, durabilityUsed: 5 }};

            const digHeldLog = [];
            let bagA = [carrot, cobble];
            const botNoPick = {{
                username: 'Orion',
                health: 20,
                heldItem: carrot,
                once() {{}},
                on() {{}},
                inventory: {{
                    items: () => bagA,
                    emptySlotCount: () => 5,
                }},
                async equip(it) {{ this.heldItem = it; }},
                async unequip() {{ this.heldItem = null; }},
                async dig(blk) {{ digHeldLog.push({{ blk: blk.name, held: this.heldItem?.name || 'empty' }}); }},
                tool: {{
                    async equipForBlock() {{}},
                    getDigTime: () => 750,
                }},
            }};
            const navA = new AdaptiveNavigator({{ name: 'OrionUnitA' }});
            navA.attachBot(botNoPick);
            await botNoPick.dig({{ name: 'cobblestone', material: 'mineable/pickaxe' }});
            const heldWithoutPick = digHeldLog[0].held;

            // Agora testa _autoEnsureToolClass durante bot.dig
            botNoPick.heldItem = carrot;
            botNoPick._autoEnsureToolClass = async (cls) => {{
                if (cls === 'pickaxe') bagA.push({{ name: 'stone_pickaxe', type: 274, maxDurability: 131, durabilityUsed: 0 }});
            }};
            await botNoPick.dig({{ name: 'granite', material: '' }});
            const heldAfterAutoCraft = digHeldLog[1].held;

            // Bot com kit completo: bot.dig seleciona pick/axe/shovel automaticamente sem chamar equipForBlock antes
            const fullBag = [carrot, ironPick, ironAxe, ironShovel];
            const kitLog = [];
            const botFull = {{
                username: 'Orion',
                health: 20,
                heldItem: carrot,
                once() {{}},
                on() {{}},
                inventory: {{ items: () => fullBag, emptySlotCount: () => 5 }},
                async equip(it) {{ this.heldItem = it; }},
                async unequip() {{ this.heldItem = null; }},
                async dig(blk) {{ kitLog.push({{ blk: blk.name, held: this.heldItem?.name || 'empty' }}); }},
                tool: {{ async equipForBlock() {{}}, getDigTime: () => 500 }},
            }};
            const navB = new AdaptiveNavigator({{ name: 'OrionUnitB' }});
            navB.attachBot(botFull);
            await botFull.dig({{ name: 'granite', material: '' }});
            await botFull.dig({{ name: 'oak_planks', material: '' }});
            await botFull.dig({{ name: 'dirt', material: '' }});

            // 3. purgeInferiorAndEquipBestGear: veste armadura superior + descarta inferiores e duplicadas
            const woodPick = {{ name: 'wooden_pickaxe', type: 270, maxDurability: 59, durabilityUsed: 1 }};
            const stonePick = {{ name: 'stone_pickaxe', type: 274, maxDurability: 131, durabilityUsed: 10 }};
            const sword1 = {{ name: 'stone_sword', type: 272, maxDurability: 131, durabilityUsed: 2 }};
            const sword2 = {{ name: 'stone_sword', type: 272, maxDurability: 131, durabilityUsed: 40 }};
            const woodHoe = {{ name: 'wooden_hoe', type: 290, maxDurability: 59, durabilityUsed: 5 }};
            const leatherChest = {{ name: 'leather_chestplate', type: 299, maxDurability: 80, durabilityUsed: 2 }};
            const ironChest = {{ name: 'iron_chestplate', type: 307, maxDurability: 240, durabilityUsed: 0 }};

            const purgeBag = [woodPick, stonePick, ironPick, sword1, sword2, woodHoe, ironChest, carrot];
            const slots = {{ 6: leatherChest }};
            const tossed = [];
            const botPurge = {{
                username: 'Orion',
                output: '',
                inventory: {{
                    slots,
                    items: () => purgeBag,
                }},
                async equip(item, dest) {{
                    if (dest === 'torso') {{
                        const prev = slots[6];
                        slots[6] = item;
                        const idx = purgeBag.indexOf(item);
                        if (idx >= 0) purgeBag.splice(idx, 1);
                        if (prev) purgeBag.push(prev);
                    }}
                }},
                async tossStack(item) {{
                    tossed.push(item.name);
                    const idx = purgeBag.indexOf(item);
                    if (idx >= 0) purgeBag.splice(idx, 1);
                }},
            }};
            const purgeRes = await purgeInferiorAndEquipBestGear(botPurge);

            console.log(JSON.stringify({{
                cPick, cGranite, cAxe, cShovel, cPlant,
                heldWithoutPick, heldAfterAutoCraft,
                kitHeld: kitLog.map(k => k.held),
                wornChestAfter: slots[6]?.name,
                tossed: tossed.sort(),
                remainingNames: purgeBag.map(i => i.name).sort(),
                purgeResDiscardedCount: purgeRes.discarded.length,
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertEqual(res["cPick"], "pickaxe")
        self.assertEqual(res["cGranite"], "pickaxe")
        self.assertEqual(res["cAxe"], "axe")
        self.assertEqual(res["cShovel"], "shovel")
        self.assertEqual(res["cPlant"], "none")
        self.assertEqual(res["heldWithoutPick"], "cobblestone")
        self.assertEqual(res["heldAfterAutoCraft"], "stone_pickaxe")
        self.assertEqual(res["kitHeld"], ["iron_pickaxe", "iron_axe", "iron_shovel"])
        self.assertEqual(res["wornChestAfter"], "iron_chestplate")
        self.assertEqual(
            res["tossed"],
            ["leather_chestplate", "stone_pickaxe", "stone_sword", "wooden_hoe", "wooden_pickaxe"],
        )
        self.assertEqual(res["remainingNames"], ["carrot", "iron_pickaxe", "stone_sword"])
        self.assertEqual(res["purgeResDiscardedCount"], 5)


if __name__ == "__main__":
    unittest.main()
