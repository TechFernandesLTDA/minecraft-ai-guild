"""Extração das métricas do Quadro 5 a partir do log do MindCraft.

Duas fontes independentes (PLANO §6):
  * este parser de log (o que o TCC fez, com regex);
  * validação de inventário via RCON (orchestrator.server), feita pelo runner.

Os formatos abaixo foram extraídos de logs reais do MindCraft `e1c1fc3`:

    Collected 2 spruce_log.
    Successfully crafted spruce_planks, you now have 4 spruce_planks.
    parsed command: { commandName: '!craftRecipe', args: [ 'spruce_planks', 1 ] }
    Agent executed: !craftRecipe and got: Action output:
    Failed to collect spruce_log: Error: Digging aborted.

O runner pode prefixar cada linha com `[+12.3s] `; quando presente, o parser usa
esse tempo para calcular `goal_completion_time`.
"""
from __future__ import annotations

import json
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path

TS_RE = re.compile(r"^\[\+\s*([0-9.]+)s\]\s?")
COLLECTED_RE = re.compile(r"Collected\s+(\d+)?\s*([a-z0-9_]+)\.", re.IGNORECASE)
CRAFTED_RE = re.compile(r"Successfully crafted\s+([a-z0-9_]+)", re.IGNORECASE)
COMMAND_RE = re.compile(r"parsed command:\s*\{\s*commandName:\s*'(![A-Za-z0-9_]+)'")
CRAFT_CMD_RE = re.compile(r"'(!craft[A-Za-z]*|!getCraftingPlan)'")
DEATH_RE = re.compile(r"(was slain|drowned|blew up|was shot|fell from|hit the ground)", re.IGNORECASE)
API_ERROR_RE = re.compile(
    r"(openrouter.*(error|429)|rate limit|ECONNRESET|fetch failed|API key|"
    r"Error:\s*\[?4\d\d|Request failed with status code)",
    re.IGNORECASE,
)
CRAFT_ERROR_RE = re.compile(
    r"(Failed to craft|No recipe|could not craft|missing (?:the )?(?:items|ingredients)|"
    r"crafting (?:failed|error))",
    re.IGNORECASE,
)
MINING_ERROR_RE = re.compile(
    r"(Failed to collect|Digging aborted|Unable to dig|can't dig|block is too hard)",
    re.IGNORECASE,
)
TASK_END_RE = re.compile(r"Task ended(?: with score\s*:?\s*([0-9.]+))?", re.IGNORECASE)
# O MindCraft encerra o MindServer inteiro quando a tarefa termina
# (agent.checkTaskDone -> killAll -> serverProxy.shutdown). Ou seja:
# `Task finished: Task successful` é a evidência mais forte de sucesso.
TASK_FINISHED_RE = re.compile(r"Task finished:\s*(.+)$", re.IGNORECASE)


@dataclass
class Metrics:
    success_log: bool = False
    goal_completion_time: float | None = None
    total_resources: int = 0
    unique_resources: int = 0
    total_crafts: int = 0
    craft_attempts: int = 0
    total_commands: int = 0
    unique_commands: int = 0
    craft_errors: int = 0
    mining_errors: int = 0
    api_errors: int = 0
    deaths: int = 0
    task_finished: bool = False
    task_message: str = ""
    task_score: float | None = None
    target: str = ""
    target_crafted: int = 0
    command_counts: dict[str, int] = field(default_factory=dict)
    resource_counts: dict[str, int] = field(default_factory=dict)
    last_timestamp: float = 0.0

    def as_dict(self) -> dict:
        return asdict(self)


def parse_log(path: Path, target: str) -> Metrics:
    m = Metrics(target=target)
    resources: dict[str, int] = {}
    commands: dict[str, int] = {}
    seen_success = False

    if not path.exists():
        return m

    for raw in path.read_text(errors="replace").splitlines():
        ts = None
        match = TS_RE.match(raw)
        line = raw
        if match:
            ts = float(match.group(1))
            m.last_timestamp = max(m.last_timestamp, ts)
            line = raw[match.end():]

        for m2 in COLLECTED_RE.finditer(line):
            qty = int(m2.group(1) or 1)
            item = m2.group(2).lower()
            resources[item] = resources.get(item, 0) + qty

        if "Successfully crafted" in line:
            cm = CRAFTED_RE.search(line)
            if cm:
                m.total_crafts += 1
                if cm.group(1).lower() == target.lower():
                    m.target_crafted += 1
                    if not seen_success:
                        seen_success = True
                        m.success_log = True
                        m.goal_completion_time = ts

        cm = COMMAND_RE.search(line)
        if cm:
            name = cm.group(1)
            commands[name] = commands.get(name, 0) + 1
            m.total_commands += 1
            if CRAFT_CMD_RE.search(line):
                m.craft_attempts += 1

        tf = TASK_FINISHED_RE.search(line)
        if tf:
            # O MindCraft usa a MESMA linha para desfecho bom e ruim:
            #   "Task finished: Task successful"
            #   "Task finished: Task timeout reached"
            # Só a primeira conta como sucesso.
            message = tf.group(1).strip()
            m.task_message = message
            if "success" in message.lower():
                m.task_finished = True
                if not m.success_log:
                    m.success_log = True
                    m.goal_completion_time = m.goal_completion_time or ts

        if TASK_END_RE.search(line):
            sc = TASK_END_RE.search(line).group(1)  # type: ignore[union-attr]
            m.task_score = float(sc) if sc else None

        if API_ERROR_RE.search(line):
            m.api_errors += 1
        if CRAFT_ERROR_RE.search(line):
            m.craft_errors += 1
        if MINING_ERROR_RE.search(line):
            m.mining_errors += 1
        if DEATH_RE.search(line):
            m.deaths += 1

    m.resource_counts = resources
    m.command_counts = commands
    m.total_resources = sum(resources.values())
    m.unique_resources = len(resources)
    m.unique_commands = len(commands)
    return m


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(prog="python -m orchestrator.metrics")
    parser.add_argument("log", type=Path)
    parser.add_argument("--target", default="iron_pickaxe")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    m = parse_log(args.log, args.target)
    data = m.as_dict()
    if args.json:
        print(json.dumps(data, indent=2, ensure_ascii=False))
    else:
        for key in (
            "success_log", "goal_completion_time", "total_resources", "unique_resources",
            "total_crafts", "craft_attempts", "total_commands", "unique_commands",
            "craft_errors", "mining_errors", "api_errors", "deaths", "target_crafted",
        ):
            print(f"{key:>22}: {data[key]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
