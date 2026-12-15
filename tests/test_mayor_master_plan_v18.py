"""Regressão v18.0: Prefeito Antigravity, Plano Diretor 300m, 100 SFC + 100 AU."""
from __future__ import annotations

import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from orchestrator.toolchain import require_node_binary

ROOT = Path(__file__).resolve().parents[1]


class MayorMasterPlanV18Tests(unittest.TestCase):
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

    def test_200_cataloged_improvements_mayor_and_kv_cache_preserved(self) -> None:
        guild_dir = ROOT / "profiles" / "guild"
        ant_prof = json.loads((guild_dir / "antigravity.json").read_text(encoding="utf-8"))
        self.assertIn("Prefeito", ant_prof["guild_role"])
        self.assertIn("Plano Diretor", ant_prof["guild_role"])
        self.assertIn("ARQUITETURA v5.0", ant_prof["autonomous_goal"])

        prefixes = {
            json.loads(p.read_text(encoding="utf-8"))["conversing"].split("$COMMAND_DOCS", 1)[0]
            for p in guild_dir.glob("*.json")
        }
        self.assertEqual(len(prefixes), 1, "KV-cache prefix before $COMMAND_DOCS MUST stay byte-identical across all 5 agents")

        script = f"""
        import {{
            URBAN_IMPROVEMENTS_CATALOG_100,
            MASTER_PLAN_DISTRICTS,
            URBAN_STRUCTURAL_AXES,
            TOPOGRAPHIC_SURVEY_300M,
            validateUrbanPermit,
            computeMasterPlanReport,
            queryMasterPlan,
            isMayor,
        }} from '{(ROOT / "mindcraft/src/agent/urban_master_plan.js").as_posix()}';
        import {{
            SFC_IMPROVEMENTS_CATALOG_100,
            TWELVE_LIVING_VIRTUES,
        }} from '{(ROOT / "mindcraft/src/agent/civic_faith_creativity.js").as_posix()}';

        const auIds = new Set(URBAN_IMPROVEMENTS_CATALOG_100.map(x => x.id));
        const sfcIds = new Set(SFC_IMPROVEMENTS_CATALOG_100.map(x => x.id));
        const sfcCats = {{}};
        for (const it of SFC_IMPROVEMENTS_CATALOG_100) sfcCats[it.category] = (sfcCats[it.category] || 0) + 1;
        const auCats = {{}};
        for (const it of URBAN_IMPROVEMENTS_CATALOG_100) auCats[it.category] = (auCats[it.category] || 0) + 1;

        const permitHouseBad = validateUrbanPermit(-58, 64, 210, 'acacia_planks', 'Atlas');
        const permitSitioBad = validateUrbanPermit(-5, 68, 222, 'cobblestone', 'Orion');
        const permitRavineBad = validateUrbanPermit(6, 55, 180, 'oak_bed', 'Iris');
        const permitHouseOk = validateUrbanPermit(-58, 64, 210, 'oak_planks', 'Atlas');

        const report = computeMasterPlanReport(
            {{
                avg_city_score: 7.62,
                gdmc_scores: {{ overall: 7.29 }},
                landscape_defects: {{ sitio_pillars_and_spills: 31, old_library_ruin_blocks: 0, surface_craters: 131 }},
                buildings: [
                    {{ name: 'Praça Central (42,64,216)', score: 6.4, water: 13 }},
                    {{ name: 'Grande Biblioteca Sítio (-6,64,240)', score: 5.2 }},
                    {{ name: 'Casa Atlas (-58,64,210)', score: 8.8 }},
                ],
                roads: [{{ name: 'Grande Estrada Leste', paved_pct: 55.2 }}],
            }},
            {{ total_cooked_food: 0, total_smeltable_food: 91, total_iron_ingot: 2 }},
            []
        );

        console.log(JSON.stringify({{
            auCount: URBAN_IMPROVEMENTS_CATALOG_100.length,
            auUnique: auIds.size,
            auCats,
            sfcCount: SFC_IMPROVEMENTS_CATALOG_100.length,
            sfcUnique: sfcIds.size,
            sfcCats,
            virtuesCount: TWELVE_LIVING_VIRTUES.length,
            districts: MASTER_PLAN_DISTRICTS.length,
            axes: URBAN_STRUCTURAL_AXES.length,
            chunksMapped: TOPOGRAPHIC_SURVEY_300M.chunksMapped,
            mayorChecks: [isMayor('Antigravity'), isMayor('Atlas'), isMayor('Iris')],
            permits: [permitHouseBad.permitted, permitSitioBad.permitted, permitRavineBad.permitted, permitHouseOk.permitted],
            floraCmd: report.dispatches_by_citizen.Flora.cmd,
            irisCmd: report.dispatches_by_citizen.Iris.cmd,
            qTop: queryMasterPlan('topografia', 'Antigravity'),
            qDiag: queryMasterPlan('diagnostico', 'Antigravity'),
        }}));
        """
        res = self._run_node(script, adaptive_move="1")

        self.assertEqual(res["auCount"], 100)
        self.assertEqual(res["auUnique"], 100)
        self.assertEqual(res["sfcCount"], 100)
        self.assertEqual(res["sfcUnique"], 100)
        self.assertEqual(res["sfcCats"], {"sociedade": 34, "fe": 33, "criatividade": 33})
        self.assertEqual(res["auCats"], {"plano_diretor": 25, "arquitetura": 25, "desenho_urbano": 25, "paisagismo_patrimonio": 25})
        self.assertEqual(res["virtuesCount"], 12)
        self.assertEqual(res["districts"], 25)
        self.assertEqual(res["axes"], 8)
        self.assertEqual(res["chunksMapped"], 1101)
        self.assertEqual(res["mayorChecks"], [True, False, False])
        self.assertEqual(res["permits"], [False, False, False, True])
        self.assertEqual(res["floraCmd"], "!smartSmelt()")
        self.assertIn("buildGrandLibrary", res["irisCmd"])
        self.assertIn("Planalto Leste", res["qTop"])
        self.assertIn("Prefeito Antigravity", res["qDiag"])

    def test_v18_commands_and_mind_gated_for_frozen_tcc_mode(self) -> None:
        with TemporaryDirectory() as tmp:
            script = f"""
            import {{ commandExists, getCommandDocs }} from '{(ROOT / "mindcraft/src/agent/commands/index.js").as_posix()}';
            import {{ AgentMind }} from '{(ROOT / "mindcraft/src/agent/agent_mind.js").as_posix()}';
            import {{ SocietyEngine }} from '{(ROOT / "mindcraft/src/agent/society_engine.js").as_posix()}';

            const cmds = [
                commandExists('!consultMasterPlan'),
                commandExists('!mayorDispatch'),
                commandExists('!beautifyCivicDetail'),
            ];
            const docs = getCommandDocs({{ blocked_actions: [] }});
            const mind = new AgentMind({{ name: 'Antigravity' }}, {json.dumps(tmp)});
            mind.updateFromWorld({{ health: 20, food: 20, timeOfDay: 6000, day: 12, invCounts: {{ poppy: 3 }} }});
            const soc = new SocietyEngine({{ name: 'Antigravity' }}, {json.dumps(tmp)});
            const st = soc.sync(12, 6000);

            console.log(JSON.stringify({{
                cmds,
                hasMayorInDocs: docs.includes('!mayorDispatch'),
                mindHud: mind.formatMindHUD(),
                mayorStateName: st.mayor?.name,
                hasIndices: Boolean(st.civic_indices?.bem_estar >= 0),
            }}));
            """
            res_on = self._run_node(script, adaptive_move="1")
            res_off = self._run_node(script, adaptive_move="0")

        self.assertEqual(res_on["cmds"], [True, True, True])
        self.assertTrue(res_on["hasMayorInDocs"])
        self.assertIn("[PREFEITO]", res_on["mindHud"])
        self.assertEqual(res_on["mayorStateName"], "Antigravity")
        self.assertTrue(res_on["hasIndices"])

        self.assertEqual(res_off["cmds"], [False, False, False])
        self.assertFalse(res_off["hasMayorInDocs"], "Legacy frozen TCC mode must NOT expose v18 adaptive commands")

    def test_v18_1_dispatch_priorities_and_gather_wool_domains(self) -> None:
        script = f"""
        import {{ computeMasterPlanReport }} from '{(ROOT / "mindcraft/src/agent/urban_master_plan.js").as_posix()}';
        import {{ getCommand }} from '{(ROOT / "mindcraft/src/agent/commands/index.js").as_posix()}';

        const report = computeMasterPlanReport(
            {{
                avg_city_score: 8.02,
                gdmc_scores: {{ overall: 7.64 }},
                buildings: [
                    {{ name: 'Casa Atlas (-58,64,210)', score: 8.8 }},
                    {{ name: 'Casa Flora (58,64,210)', score: 10.0 }},
                    {{ name: 'Praça Central (42,64,216)', score: 9.3, water: 1 }},
                    {{ name: 'Mercado (42,64,236)', score: 5.1 }},
                    {{ name: 'Grande Biblioteca Sítio (-6,64,240)', score: 9.8 }},
                    {{ name: 'Casa Iris (58,64,228)', score: 10.0 }},
                    {{ name: 'Escadaria Ravina Norte (6,64->8,185)', score: 5.2, depth_pct: 38 }},
                ],
                roads: [{{ paved_pct: 96 }}],
            }},
            {{ total_cooked_food: 16, total_smeltable_food: 10, total_iron_ingot: 0, total_coal: 4, total_cobblestone: 0 }},
            []
        );
        const gatherCmd = getCommand('!gatherWoolAndSand');
        console.log(JSON.stringify({{
            atlasCmd: report.dispatches_by_citizen.Atlas.cmd,
            floraCmd: report.dispatches_by_citizen.Flora.cmd,
            bedsDomain: gatherCmd?.params?.beds_target?.domain,
            sandDomain: gatherCmd?.params?.sand_target?.domain,
        }}));
        """
        res = self._run_node(script, adaptive_move="1")
        self.assertEqual(res["atlasCmd"], "!mineResourcesExpedition(10)")
        self.assertEqual(res["floraCmd"], '!buildCivicSpace("market",42,64,236)')
        self.assertEqual(res["bedsDomain"], [0, 6])
        self.assertEqual(res["sandDomain"], [0, 65])


if __name__ == "__main__":
    unittest.main()
