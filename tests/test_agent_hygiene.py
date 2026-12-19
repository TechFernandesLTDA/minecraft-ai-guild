from __future__ import annotations

import unittest
from pathlib import Path

from scripts.manage_project_agents import is_ephemeral_turn_agent

ROOT = Path(__file__).resolve().parent.parent


class AgentHygieneTests(unittest.TestCase):
    def test_guild_profiles_separated_from_frozen_benchmark_profiles(self) -> None:
        guild_files = sorted(p.name for p in (ROOT / "profiles" / "guild").glob("*.json"))
        bench_files = sorted(p.name for p in (ROOT / "profiles").glob("*.json"))
        self.assertEqual(
            guild_files,
            ["antigravity.json", "atlas.json", "flora.json", "iris.json", "orion.json", "vega.json"],
        )
        self.assertEqual(
            bench_files,
            ["deepseek.json", "gemini25.json", "haiku.json", "hydrogen.json", "luna.json", "minimax.json", "qwen4.json"],
        )

    def test_workflows_never_spawn_ephemeral_agent_per_turn(self) -> None:
        for rel in ("orchestrator/coop_workflow.py", "orchestrator/hydrogen_workflow.py"):
            src = (ROOT / rel).read_text(encoding="utf-8")
            self.assertNotIn("await agent(", src, f"{rel} must not spawn one-shot `await agent(...)` per turn!")
            self.assertNotRegex(src, r"role\s*=\s*f?['\"][^'\"]*turn\s*#", f"{rel} must not create per-turn agent roles!")

    def test_cleanup_filter_protects_user_conversations_and_fixed_guild_agents(self) -> None:
        protected = {"53838735-215d-4dcd-8f9c-b2101ded6b8a"}

        # 1. Conversa raiz do usuário (parent vazio) -> NUNCA tocar
        user_conv = {
            "id": "user-root-1",
            "metadata": {"parentConversationId": ""},
            "annotations": {"title": "Antigravity turn #1"},
            "state": {"runState": "RUN_STATE_IDLE"},
        }
        self.assertFalse(is_ephemeral_turn_agent(user_conv, protected))

        # 2. Agente fixo da Guilda [1/5] -> NUNCA tocar
        fixed_guild = {
            "id": "guild-fixed-1",
            "metadata": {"parentConversationId": "53838735-215d-4dcd-8f9c-b2101ded6b8a"},
            "annotations": {"title": "Guilda [1/5] Antigravity — Terreno & Fortificações"},
            "state": {"runState": "RUN_STATE_IDLE"},
        }
        self.assertFalse(is_ephemeral_turn_agent(fixed_guild, protected))

        # 3. Agente efêmero antigo `Atlas turn #412` ocioso -> DETECTAR para limpeza
        ephemeral = {
            "id": "ephem-412",
            "metadata": {"parentConversationId": "53838735-215d-4dcd-8f9c-b2101ded6b8a"},
            "annotations": {"title": "Atlas turn #412"},
            "state": {"runState": "RUN_STATE_IDLE", "summary": "Atlas turn #412"},
        }
        self.assertTrue(is_ephemeral_turn_agent(ephemeral, protected))

        # 4. Agente efêmero mas ainda RUNNING -> NUNCA tocar enquanto roda
        running_ephem = {
            "id": "ephem-running",
            "metadata": {"parentConversationId": "53838735-215d-4dcd-8f9c-b2101ded6b8a"},
            "annotations": {"title": "Orion turn #610"},
            "state": {"runState": "RUN_STATE_RUNNING"},
        }
        self.assertFalse(is_ephemeral_turn_agent(running_ephem, protected))


if __name__ == "__main__":
    unittest.main()
