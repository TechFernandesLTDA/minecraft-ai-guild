"""Progresso parcial: quanto da cadeia o agente completou.

Sucesso binário esconde quase tudo. Um agente que chega a fundir 3 lingotes de
ferro e falha no último craft está muito mais perto do objetivo do que outro que
não saiu da madeira — e essa diferença importa para comparar modelos e para
avaliar otimizações.

Os marcos são lidos do log (mesmas fontes do parser de métricas):

    Successfully crafted <item>
    Collected <n> <item>
    Successfully smelted <entrada>, got <n> <saida>

Uso:
    python -m orchestrator.progress runs/.../mindcraft.log --task iron_pickaxe
"""
from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

TS_RE = re.compile(r"^\[\+\s*[0-9.]+s\]\s?")
CONVO_LINE_RE = re.compile(
    r"^(Example:|Generated response:|Memory updated to:|Loaded memory:|"
    r"received message from |\S+ full response to )"
)
CRAFTED_RE = re.compile(r"Successfully crafted\s+([a-z0-9_]+)", re.IGNORECASE)
PARTIAL_CRAFT_RE = re.compile(
    r"Not enough [a-z0-9_]+ to craft \d+,\s*crafted ([1-9]\d*)\.\s*You now have \d+ ([a-z0-9_]+)\.",
    re.IGNORECASE,
)
COLLECTED_RE = re.compile(r"Collected\s+([1-9]\d*)\s+([a-z0-9_]+)\.", re.IGNORECASE)
SMELTED_RE = re.compile(r"Successfully smelted\s+[a-z0-9_]+,\s*got\s+\d+\s+([a-z0-9_]+)", re.IGNORECASE)

# (nomes aceitos, fonte) — a ordem é a da cadeia, não a de dificuldade
MILESTONES: dict[str, list[tuple[tuple[str, ...], str]]] = {
    "iron_pickaxe": [
        (("crafting_table",), "crafted"),
        (("wooden_pickaxe",), "crafted"),
        (("stone_pickaxe",), "crafted"),
        (("furnace",), "crafted"),
        (("iron_ore", "raw_iron", "deepslate_iron_ore"), "collected"),
        (("iron_ingot",), "smelted"),
        (("iron_pickaxe",), "crafted"),
    ],
    "book": [
        (("crafting_table",), "crafted"),
        (("sugar_cane",), "collected"),
        (("paper",), "crafted"),
        (("leather",), "collected"),
        (("book",), "crafted"),
    ],
    "flower_pot": [
        (("crafting_table",), "crafted"),
        (("clay_ball", "clay"), "collected"),
        (("brick",), "smelted"),
        (("flower_pot",), "crafted"),
    ],
}

GENERIC_MILESTONES: list[tuple[tuple[str, ...], str]] = [
    (("crafting_table",), "crafted"),
    (("wooden_pickaxe",), "crafted"),
    (("stone_pickaxe",), "crafted"),
]


@dataclass
class Progress:
    task: str
    score: float
    reached: int
    total: int
    milestones: dict[str, bool]

    def as_dict(self) -> dict:
        return {
            "task": self.task,
            "score": round(self.score, 4),
            "reached": self.reached,
            "total": self.total,
            "milestones": self.milestones,
        }


def evaluate(log_path: Path, task: str) -> Progress:
    spec = MILESTONES.get(task, GENERIC_MILESTONES)
    crafted: set[str] = set()
    collected: set[str] = set()
    smelted: set[str] = set()

    if log_path.exists():
        for raw in log_path.read_text(errors="replace").splitlines():
            tm = TS_RE.match(raw)
            line = raw[tm.end():] if tm else raw
            if CONVO_LINE_RE.match(line):
                continue
            if m := CRAFTED_RE.search(line):
                crafted.add(m.group(1).lower())
            elif m := PARTIAL_CRAFT_RE.search(line):
                crafted.add(m.group(2).lower())
            if m := COLLECTED_RE.search(line):
                collected.add(m.group(2).lower())
            if m := SMELTED_RE.search(line):
                smelted.add(m.group(1).lower())

    if "brick" in smelted:
        collected.add("clay_ball")  # fundir tijolo implica argila obtida
    sources = {"crafted": crafted, "collected": collected, "smelted": smelted}
    milestones: dict[str, bool] = {}
    for names, kind in spec:
        label = "|".join(names)
        milestones[label] = any(n in sources[kind] for n in names)

    reached = sum(milestones.values())
    return Progress(
        task=task,
        score=reached / len(spec) if spec else 0.0,
        reached=reached,
        total=len(spec),
        milestones=milestones,
    )


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(prog="python -m orchestrator.progress")
    parser.add_argument("log", type=Path)
    parser.add_argument("--task", default="iron_pickaxe")
    args = parser.parse_args(argv)

    p = evaluate(args.log, args.task)
    print(json.dumps(p.as_dict(), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
