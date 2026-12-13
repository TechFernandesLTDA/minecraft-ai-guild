import json
import os
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def _node_bin() -> str:
    from orchestrator.toolchain import require_node_binary
    return str(require_node_binary())


class EcologyLearningTests(unittest.TestCase):
    def test_four_rounds_codex_ethology_agronomy_and_continuous_learning(self) -> None:
        with TemporaryDirectory() as tmp:
            env = os.environ.copy()
            env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
            codex_path = (ROOT / "mindcraft/src/agent/ecology_codex.js").as_posix()
            script = f"""
            import {{
                BIOME_ATLAS,
                FUEL_THERMODYNAMICS,
                MATERIAL_SCIENCE,
                ORE_STRATA_GUIDE,
                WorldKnowledgeLedger,
                chooseAlternatingRowSeed,
                getBreedingFoodsForAnimal,
                resolveBiomeProfile,
                shouldPreserveBreedingPair,
            }} from '{codex_path}';

            // Rodada 1: Biomas & Estratos Y
            const plainsProf = resolveBiomeProfile('plains');
            const jungleProf = resolveBiomeProfile('minecraft:sparse_jungle');
            const riverProf = resolveBiomeProfile('river');

            // Rodada 2: Materiais & Termodinamica
            const charcoalGain = FUEL_THERMODYNAMICS.smeltsPerUnit.oak_log_via_charcoal;
            const planksGain = FUEL_THERMODYNAMICS.smeltsPerUnit.oak_planks;
            const sandGrav = MATERIAL_SCIENCE.sand.gravity;
            const obsidianBlast = MATERIAL_SCIENCE.obsidian.blastResistance;

            // Rodada 3: Etologia Animal
            const cowFoods = getBreedingFoodsForAnimal('cow');
            const pigFoods = getBreedingFoodsForAnimal('pig');
            const chickenFoods = getBreedingFoodsForAnimal('chicken');
            const preserve2 = shouldPreserveBreedingPair(2, false, false);
            const preserveBaby = shouldPreserveBreedingPair(8, true, false);
            const allowSurplus = shouldPreserveBreedingPair(4, false, false);

            // Rodada 4: Fileiras Alternadas 2x & Aprendizado Contínuo Persistente
            const bagMixed = {{ wheat_seeds: 8, carrot: 8, potato: 8 }};
            const rowSeeds = [0, 1, 2, 3].map(dx => chooseAlternatingRowSeed(dx, bagMixed));

            const ledger = new WorldKnowledgeLedger({json.dumps(tmp)});
            const b1 = ledger.recordBiomeObservation('Flora', 'plains', {{ x: 14, y: 64, z: 218 }}, ['wheat', 'oak_log'], ['cow', 'sheep']);
            const b2 = ledger.recordBiomeObservation('Flora', 'river', {{ x: 10, y: 63, z: 250 }}, ['sugar_cane', 'clay'], ['salmon']);
            ledger.recordMaterialLearning('Atlas', 'iron_ore', 'mined', {{ x: -32, y: 16, z: 206 }}, 4);
            ledger.recordMaterialLearning('Atlas', 'charcoal', 'smelted', {{ x: -4, y: 64, z: 208 }}, 6);
            ledger.recordFaunaLearning('Flora', 'cow', 'bred', 'plains', 2);
            ledger.recordFaunaLearning('Flora', 'sheep', 'sheared', 'plains', 3);
            ledger.recordAgronomyLearning('Flora', 'carrot', 'alternating_row_planted', 6);
            ledger.recordAgronomyLearning('Flora', 'sugar_cane', 'cane_top_harvested', 4);
            ledger.persist(true);

            // Recarrega do disco para comprovar persistencia compartilhada entre agentes
            const ledgerReload = new WorldKnowledgeLedger({json.dumps(tmp)});
            const floraSum = ledgerReload.getAgentMasterySummary('Flora');
            const atlasSum = ledgerReload.getAgentMasterySummary('Atlas');
            const hud = ledgerReload.formatCompactEcoHUD('Flora', 'river', {{ x: 10, y: 63, z: 250 }});
            const qAgro = ledgerReload.queryCodex('plantacoes', 'Flora');
            const qAnimal = ledgerReload.queryCodex('animais', 'Flora');
            const qResumo = ledgerReload.queryCodex('aprendizado', 'Flora');

            console.log(JSON.stringify({{
                biomesCatalogCount: Object.keys(BIOME_ATLAS).length,
                plainsRain: plainsProf.rain,
                junglePlants: jungleProf.plants,
                riverPlants: riverProf.plants,
                ironPeakY: ORE_STRATA_GUIDE.iron_ore.peakY,
                diamondPeakY: ORE_STRATA_GUIDE.diamond_ore.peakY,
                charcoalGain, planksGain, sandGrav, obsidianBlast,
                cowFoods, pigFoods, chickenFoods,
                preserve2, preserveBaby, allowSurplus,
                rowSeeds,
                b1New: b1.isNewBiome, b2New: b2.isNewBiome,
                floraLevel: floraSum.level,
                floraXp: floraSum.xp,
                atlasMinYIron: ledgerReload.state.materials.iron_ore?.minY,
                biomesKnown: floraSum.biomesKnown,
                materialsKnown: floraSum.materialsKnown,
                faunaKnown: floraSum.faunaKnown,
                agronomyKnown: floraSum.agronomyKnown,
                atlasLevel: atlasSum.level,
                hud,
                has2xAgro: qAgro.includes('2x'),
                hasNoKillBee: qAnimal.includes('abelhas'),
                hasLearnedIron: qResumo.includes('iron_ore'),
            }}));
            """
            out = subprocess.check_output(
                [_node_bin(), "--input-type=module", "-e", script],
                cwd=ROOT / "mindcraft",
                env=env,
                text=True,
            ).strip()
            res = json.loads(out.splitlines()[-1])

        self.assertGreaterEqual(res["biomesCatalogCount"], 20)
        self.assertTrue(res["plainsRain"])
        self.assertIn("melon", res["junglePlants"])
        self.assertIn("sugar_cane", res["riverPlants"])
        self.assertEqual(res["ironPeakY"], 16)
        self.assertEqual(res["diamondPeakY"], -58)
        self.assertEqual(res["charcoalGain"], 8)
        self.assertEqual(res["planksGain"], 1.5)
        self.assertTrue(res["sandGrav"])
        self.assertEqual(res["obsidianBlast"], 1200.0)
        self.assertEqual(res["cowFoods"], ["wheat"])
        self.assertIn("carrot", res["pigFoods"])
        self.assertIn("wheat_seeds", res["chickenFoods"])
        self.assertTrue(res["preserve2"])
        self.assertTrue(res["preserveBaby"])
        self.assertFalse(res["allowSurplus"])
        self.assertEqual(res["rowSeeds"], ["wheat_seeds", "carrot", "potato", "wheat_seeds"])
        self.assertTrue(res["b1New"])
        self.assertTrue(res["b2New"])
        self.assertGreaterEqual(res["floraLevel"], 3)
        self.assertGreater(res["floraXp"], 50)
        self.assertEqual(res["atlasMinYIron"], 16)
        self.assertEqual(res["biomesKnown"], 2)
        self.assertEqual(res["materialsKnown"], 2)
        self.assertEqual(res["faunaKnown"], 2)
        self.assertEqual(res["agronomyKnown"], 2)
        self.assertIn("EcoMind(Lv.", res["hud"])
        self.assertIn("Bioma=river", res["hud"])
        self.assertTrue(res["has2xAgro"])
        self.assertTrue(res["hasNoKillBee"])
        self.assertTrue(res["hasLearnedIron"])

    def test_legacy_frozen_mode_keeps_command_docs_untouched(self) -> None:
        env = os.environ.copy()
        env["MINDCRAFT_ADAPTIVE_MOVE"] = "0"
        script = f"""
        import {{ getSharedKnowledgeLedger }} from '{(ROOT / "mindcraft/src/agent/ecology_codex.js").as_posix()}';
        import {{ getCommandDocs }} from '{(ROOT / "mindcraft/src/agent/commands/index.js").as_posix()}';
        const ledger = getSharedKnowledgeLedger();
        const docs = getCommandDocs({{ blocked_actions: [] }});
        console.log(JSON.stringify({{
            ledgerNullInLegacy: ledger === null,
            hasCodexInLegacy: docs.includes('!consultCodex'),
            hasHusbandryInLegacy: docs.includes('!husbandryAndBreed'),
        }}));
        """
        out = subprocess.check_output(
            [_node_bin(), "--input-type=module", "-e", script],
            cwd=ROOT / "mindcraft",
            env=env,
            text=True,
        ).strip()
        res = json.loads(out.splitlines()[-1])
        self.assertTrue(res["ledgerNullInLegacy"])
        self.assertFalse(res["hasCodexInLegacy"])
        self.assertFalse(res["hasHusbandryInLegacy"])


if __name__ == "__main__":
    unittest.main()
