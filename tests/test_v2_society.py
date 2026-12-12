"""Testes automatizados da Versão 2.0 (Ollama local MLX + Sociedade + Monitor)."""
from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path

from orchestrator.model_catalog import CURATED_MODELS, PROVIDERS
from orchestrator.society_monitor import collect_snapshot, format_summary


class TestV2SocietyAndLocalModel(unittest.TestCase):
    def test_ollama_provider_defaults_to_gemma4_12b(self) -> None:
        self.assertEqual(PROVIDERS["ollama"]["default_model"], "gemma4:12b")
        ids = [m["id"] for m in CURATED_MODELS]
        self.assertIn("gemma4:12b", ids)
        self.assertIn("nemotron-3.5-bolt", ids)

    def test_all_five_guild_profiles_target_deepseek_v4_1_flash(self) -> None:
        guild_dir = Path(__file__).resolve().parents[1] / "profiles" / "guild"
        for name in ("antigravity", "atlas", "flora", "orion", "iris"):
            data = json.loads((guild_dir / f"{name}.json").read_text(encoding="utf-8"))
            self.assertEqual(data["model"], "openrouter/deepseek/deepseek-v4.1-flash-1017", f"{name} must use newest DeepSeek Flash")
            self.assertIn("SOCIEDADE v2.0", data["autonomous_goal"])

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
