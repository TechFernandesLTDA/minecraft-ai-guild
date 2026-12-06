"""Testes unitários sobre trechos reais (golden snippets) de logs do MindCraft.

Garantem que:
  1. few-shot (`Example:`), memórias (`Memory updated to:` / `Loaded memory:`) e
     fala do LLM não contaminam mortes, erros ou gatilhos do Coach;
  2. `Task finished: Task timeout reached` nunca conta como sucesso;
  3. erros reais de `craftRecipe` e crafts parciais (`Not enough ... crafted N`)
     são classificados corretamente;
  4. o Coach não interrompe chamadas de LLM em voo (`Awaiting ... api response`).
"""
from __future__ import annotations

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock

from orchestrator.coach import Coach
from orchestrator.metrics import parse_log
from orchestrator.progress import evaluate as evaluate_progress
from orchestrator.runner import _credit_exhausted

GOLDEN_LOG = """\
[+    8.12s] Generated response: Hello world! !collectBlocks("dark_oak_log", 3)
[+    8.12s] Luna full response to system: ""Hello world! !collectBlocks("dark_oak_log", 3)""
[+    8.12s] parsed command: { commandName: '!collectBlocks', args: [ 'dark_oak_log', 3 ] }
[+   21.32s] Collected 3 dark_oak_log.
[+   23.19s] parsed command: { commandName: '!getCraftingPlan', args: [ 'book', 1 ] }
[+   23.19s] You are missing the following items:
[+   23.19s] - 3 paper
[+   24.36s] Example: Code output: Could not find any oak_log in 20 blocks.
[+   39.68s] Example: Code output: Could not find any oak_log in 20 blocks.
[+   45.00s] parsed command: { commandName: '!craftRecipe', args: [ 'crafting_table', 1 ] }
[+   45.01s] Successfully crafted crafting_table, you now have 1 crafting_table.
[+   50.00s] parsed command: { commandName: '!craftRecipe', args: [ 'stick', 1 ] }
[+   50.01s] You do not have the resources to craft a stick. It requires: oak_planks: 2.
[+   55.00s] Collected 3 sugar_cane.
[+   60.00s] Not enough sugar_cane to craft 3, crafted 2. You now have 6 paper.
[+   70.00s] Agent died:  Luna drowned
[+   70.01s] received message from system : You died at position x: 1, y: 60, z: 2 with the final message: 'Luna drowned'.
[+   72.00s] Memory updated to:  Luna drowned near clay; missing items earlier.
[+   73.00s] Loaded memory: Luna drowned near clay; missing items earlier.
[+  600.00s] Task finished: Task timeout reached
"""


class ParserGoldenTests(unittest.TestCase):
    def test_metrics_ignores_convo_and_counts_real_events(self) -> None:
        with TemporaryDirectory() as tmp:
            p = Path(tmp) / "mindcraft.log"
            p.write_text(GOLDEN_LOG, encoding="utf-8")
            m = parse_log(p, "book")

        self.assertFalse(m.success_log)
        self.assertFalse(m.task_finished)
        self.assertEqual(m.deaths, 1)          # só `Agent died:`, sem memória/sistema
        self.assertEqual(m.craft_errors, 1)    # só `You do not have the resources...`, não `!getCraftingPlan`
        self.assertEqual(m.total_crafts, 2)    # crafting_table + partial craft de paper
        self.assertEqual(m.total_resources, 6) # 3 dark_oak_log + 3 sugar_cane
        self.assertEqual(m.total_commands, 4)

    def test_progress_counts_partial_craft(self) -> None:
        with TemporaryDirectory() as tmp:
            p = Path(tmp) / "mindcraft.log"
            p.write_text(GOLDEN_LOG, encoding="utf-8")
            prog = evaluate_progress(p, "book")

        self.assertTrue(prog.milestones["crafting_table"])
        self.assertTrue(prog.milestones["sugar_cane"])
        self.assertTrue(prog.milestones["paper"])
        self.assertFalse(prog.milestones["leather"])
        self.assertEqual(prog.reached, 3)

    def test_coach_ignores_examples_and_defers_during_llm_call(self) -> None:
        sent: list[str] = []
        coach = Coach(MagicMock(), "Luna", "iron_pickaxe", Path("/dev/null"), cooldown_s=0.0)
        coach.say = lambda msg: (sent.append(msg), True)[1]  # type: ignore[method-assign]

        # Dois exemplos de few-shot NÃO podem disparar search_fail
        coach.handle_line("[+ 24.36s] Example: Code output: Could not find any oak_log in 20 blocks.")
        coach.handle_line("[+ 39.68s] Example: Code output: Could not find any oak_log in 20 blocks.")
        self.assertEqual(sent, [])

        # Falha real durante chamada da LLM fica retida até `Received.`
        coach.handle_line("[+ 40.00s] Could not find any iron_ore in 64 blocks.")
        coach.handle_line("[+ 41.00s] Awaiting openrouter api response...")
        coach.handle_line("[+ 41.50s] Could not find any iron_ore in 64 blocks.")
        self.assertEqual(sent, [])
        coach.handle_line("[+ 42.50s] Received.")
        self.assertEqual(len(sent), 1)
        self.assertIn("iron_ore", sent[0])

    def test_credit_exhausted_detects_http_402(self) -> None:
        with TemporaryDirectory() as tmp:
            p = Path(tmp) / "usage.jsonl"
            p.write_text('{"status": 402, "error": "402 This request requires more credits"}\n', encoding="utf-8")
            self.assertFalse(_credit_exhausted(p, min_hits=2))
            with open(p, "a", encoding="utf-8") as fh:
                fh.write('{"status": 402, "error": "402 This request requires more credits"}\n')
            self.assertTrue(_credit_exhausted(p, min_hits=2))


if __name__ == "__main__":
    unittest.main()
