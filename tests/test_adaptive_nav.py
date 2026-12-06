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

            // 1. Mapa espacial 3D + halo + hard-ban
            nav.recordHazard({{ x: 32.3, y: 56.2, z: 64.5 }}, 'stuck', 40);
            const p1 = nav.getStepPenalty({{ x: 32, y: 56, z: 64 }});
            const pNeighbor = nav.getStepPenalty({{ x: 34, y: 56, z: 64 }});
            nav.recordHazard({{ x: 32.3, y: 56.2, z: 64.5 }}, 'stuck', 60);
            const pHardBan = nav.getStepPenalty({{ x: 32, y: 56, z: 64 }});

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
                p1, pNeighbor, pHardBan, rankedFlat,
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
        self.assertEqual(res["pHardBan"], 1000)
        self.assertEqual(res["rankedFlat"][-1], "dig_step")
        self.assertEqual(res["rankedFlat"][0], "non_destructive")  # superou parkour_sprint apos falhas!
        self.assertEqual(res["firstHole"], "pillar_or_stair_out")
        self.assertNotEqual(res["secondHole"], "pillar_or_stair_out")
        self.assertEqual(res["firstWater"], "swim_shore_escape")
        self.assertEqual(res["reloadedPenalty"], 1000)
        self.assertEqual(res["reloadedPoi"]["x"], 10)


if __name__ == "__main__":
    unittest.main()
