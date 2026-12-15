"""Testes automatizados da Versão 2.0 (Ollama local MLX + Sociedade + Monitor)."""
from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path

from orchestrator.city_architect_audit import (
    _extract_block_name,
    audit_ravine_spiral_staircase,
    audit_structure,
    compute_gdmc_scores,
)
from orchestrator.model_catalog import CURATED_MODELS, PROVIDERS
from orchestrator.society_monitor import collect_snapshot, format_summary


class _FakeWorld:
    def __init__(self, blocks: dict[tuple[int, int, int], str]) -> None:
        self._blocks = blocks

    def get_block(self, x: int, y: int, z: int) -> str:
        return self._blocks.get((x, y, z), "air")


class TestV2SocietyAndLocalModel(unittest.TestCase):
    def test_ollama_provider_defaults_to_gemma4_12b(self) -> None:
        self.assertEqual(PROVIDERS["ollama"]["default_model"], "gemma4:12b")
        ids = [m["id"] for m in CURATED_MODELS]
        self.assertIn("gemma4:12b", ids)
        self.assertIn("nemotron-3.5-bolt", ids)

    def test_all_five_guild_profiles_target_deepseek_v4_1_flash(self) -> None:
        guild_dir = Path(__file__).resolve().parents[1] / "profiles" / "guild"
        shared_prefixes = set()
        expected_models = {
            "antigravity": "openrouter/deepseek/deepseek-v4.1-flash-1214",
            "atlas": "openrouter/deepseek/deepseek-v4.1-flash-1214",
            "flora": "openrouter/deepseek/deepseek-v4.1-flash-1214",
            "orion": "openrouter/deepseek/deepseek-v4.1-flash-1214",
            "iris": "openrouter/deepseek/deepseek-v4.1-flash-1214",
        }
        for name, expected_model in expected_models.items():
            data = json.loads((guild_dir / f"{name}.json").read_text(encoding="utf-8"))
            self.assertEqual(data["model"], expected_model, f"{name} must share unified DeepSeek V4.1 Flash 1214 model")
            self.assertIsNone(data.get("dual_flash_model"), f"{name} must stay unified on DeepSeek V4.1 Flash 1214 for shared KV-cache")
            self.assertIn("$COMMAND_DOCS", data["conversing"])
            self.assertIn("<<<DYNAMIC_CONTEXT>>>", data["conversing"])
            shared_prefixes.add(data["conversing"].split("$COMMAND_DOCS", 1)[0])
            self.assertTrue(
                any(tag in data["autonomous_goal"] for tag in ("ARQUITETURA v5.0", "ARQUITETURA v4.0", "ARQUITETURA v3.0", "SOCIEDADE v2.0")),
                f"{name} autonomous_goal must declare active architecture/society version",
            )
        self.assertEqual(len(shared_prefixes), 1, "All 5 agents must share byte-identical KV-cache prefix before $COMMAND_DOCS")

    def test_mc_26_4_nbt_palette_extractor_and_strict_audit_v3(self) -> None:
        # Minecraft 26.4 (DataVersion 5136) palette heterogeneity regression test
        self.assertEqual(_extract_block_name({"Name": "minecraft:oak_planks"}), "oak_planks")
        self.assertEqual(_extract_block_name({"id": "minecraft:chest", "properties": {"facing": "north"}}), "chest")
        self.assertEqual(_extract_block_name({"": "minecraft:acacia_planks"}), "acacia_planks")
        self.assertEqual(_extract_block_name("minecraft:lantern"), "lantern")

        # Bare cobblestone plaza (no fountain, benches, flowers, trees) must score harshly (< 3.0/10)
        bare_plaza_blocks = {}
        for x in range(37, 48):
            for z in range(211, 222):
                bare_plaza_blocks[(x, 63, z)] = "cobblestone"
        bare_plaza_blocks[(38, 64, 212)] = "torch"
        plaza_audit = audit_structure(_FakeWorld(bare_plaza_blocks), "Praça Central", 37, 47, 211, 221, 64, 72, "plaza")
        self.assertLess(plaza_audit["score"], 3.0)
        self.assertTrue(any("bancos" in issue.lower() for issue in plaza_audit["issues"]))
        self.assertTrue(any("flores" in issue.lower() for issue in plaza_audit["issues"]))

        # Ravine spiral staircase audit verifies depth, stairs, pillar, railings & lights
        spiral_blocks = {}
        for y in range(64, 7, -1):
            spiral_blocks[(6, y, 185)] = "oak_log"
            spiral_blocks[(8, y, 185)] = "cobblestone_stairs"
            spiral_blocks[(9, y, 185)] = "oak_fence"
            if y % 4 == 0:
                spiral_blocks[(9, y + 1, 185)] = "lantern"
        ravine_audit = audit_ravine_spiral_staircase(_FakeWorld(spiral_blocks))
        self.assertGreaterEqual(ravine_audit["score"], 9.5)
        self.assertEqual(ravine_audit["depth_pct"], 100.0)

        # Rodada 15: GDMC 4-pillar city master plan scoring
        gdmc = compute_gdmc_scores(
            {"sitio_perimeter_holes": 10, "acacia_box_in_sitio": 0},
            [
                {"name": "Praça Central", "score": 8.0},
                {"name": "Casa Antigravity", "score": 8.5},
                {"name": "Mina Organizada Oeste", "score": 7.5},
                {"name": "Escadaria Ravina Norte", "score": 9.5},
            ],
            [{"paved_pct": 95.0, "lights": 12}],
            chronicle_exists=True,
        )
        self.assertGreaterEqual(gdmc["overall"], 8.0)
        self.assertIn("adaptability", gdmc)
        self.assertIn("narrative", gdmc)

        # V7.0 Strict House Audit: house with gaping wall holes, floor holes & floating acacia roof must score low
        broken_house = {}
        for dx in range(7):
            for dz in range(7):
                if not (dx == 2 and dz == 2) and not (dx == 3 and dz == 3) and not (dx == 4 and dz == 4):
                    broken_house[(dx, 63, dz)] = "oak_planks"
                if dx in (0, 6) or dz in (0, 6):
                    broken_house[(dx, 64, dz)] = "stone_bricks"
        for dx in range(1, 6):
            for dz in range(1, 6):
                broken_house[(dx, 68, dz)] = "acacia_planks"
        broken_audit = audit_structure(_FakeWorld(broken_house), "Casa Quebrada", -2, 8, -2, 8, 64, 72, "house")
        self.assertLess(broken_audit["score"], 3.0)
        self.assertGreaterEqual(broken_audit["wall_holes"], 20)
        self.assertGreaterEqual(broken_audit["lot_floor_holes"], 3)
        self.assertGreaterEqual(broken_audit["floating_old_roof"], 10)
        self.assertEqual(broken_audit["room_partition"], 0)

        # V12.2 Library accepts both bookshelf & survival chiseled_bookshelf (6/6 shelves -> >= 9.0/10)
        for shelf_block in ("bookshelf", "chiseled_bookshelf"):
            lib_blocks = {}
            for dx in range(7):
                for dz in range(7):
                    lib_blocks[(dx, 63, dz)] = "oak_planks"
                    if dx in (0, 6) or dz in (0, 6):
                        lib_blocks[(dx, 64, dz)] = "oak_log" if (dx in (0, 6) and dz in (0, 6)) else "oak_planks"
                        lib_blocks[(dx, 65, dz)] = "oak_planks"
                        lib_blocks[(dx, 66, dz)] = "oak_planks"
            lib_blocks[(3, 64, 0)] = "oak_door"
            lib_blocks[(1, 65, 0)] = "glass_pane"
            lib_blocks[(5, 65, 0)] = "glass_pane"
            lib_blocks[(2, 65, 2)] = "lantern"
            lib_blocks[(4, 65, 2)] = "lantern"
            for dz in range(7):
                for sdx in (0, 1, 5, 6):
                    lib_blocks[(sdx, 67 + (1 if sdx in (1, 5) else 0), dz)] = "oak_stairs"
            for sx in range(1, 6):
                lib_blocks[(sx, 64, 5)] = shelf_block
            lib_blocks[(1, 65, 5)] = shelf_block
            lib_audit = audit_structure(_FakeWorld(lib_blocks), f"Biblioteca-{shelf_block}", 0, 6, 0, 6, 64, 72, "library")
            self.assertGreaterEqual(lib_audit["score"], 9.0, f"Library with {shelf_block} should score >= 9.0: {lib_audit}")

    def test_society_monitor_collects_and_detects_movement(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            bots = Path(td)
            now = int(time.time())
            (bots / "society_state.json").write_text(
                json.dumps({"era_id": 2, "era_name": "Era II", "era_progress_pct": 45, "completed_orders_count": 3}),
                encoding="utf-8",
            )
            (bots / "guild_member_Antigravity.json").write_text(
                json.dumps({"name": "Antigravity", "ts": now, "health": 20, "food": 18, "pos": {"x": -4, "y": 64, "z": 216}}),
                encoding="utf-8",
            )
            (bots / "mind_life_Antigravity.json").write_text(
                json.dumps({"mood": "focado", "dominant_desire": "construir_sociedade", "nights_slept": 2, "real_deaths": 0}),
                encoding="utf-8",
            )
            (bots / "ollama_metrics_Antigravity.json").write_text(
                json.dumps({"calls": 10, "valid_commands": 9, "last_eval_tps": 38.5, "avg_latency_ms": 2900}),
                encoding="utf-8",
            )
            prev = {"agents": {"Antigravity": {"pos": {"x": -10, "y": 64, "z": 216}}}}
            snap = collect_snapshot(bots_dir=bots, prev_snapshot=prev, ollama_url="http://127.0.0.1:1")
            ag = snap["agents"]["Antigravity"]
            self.assertTrue(ag["online"])
            self.assertEqual(ag["moved_since_prev"], 6.0)
            self.assertEqual(ag["ollama_cmd_rate_pct"], 90.0)
            txt = format_summary(snap)
            self.assertIn("SOCIETY MONITOR v2.0", txt)
            self.assertIn("Antigravity", txt)


if __name__ == "__main__":
    unittest.main()
