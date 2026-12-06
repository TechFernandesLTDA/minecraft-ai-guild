"""Coach: camada de decisão em tempo real.

O prompt diz o que fazer; o coach observa o que **está acontecendo** e corrige
o rumo — a diferença entre instrução estática e decisão situada. Ele lê o log do
bot em tempo real e, quando reconhece um padrão de falha, envia uma mensagem
curta em jogo via RCON (`tellraw`), que o agente recebe como chat.

Políticas (todas com cooldown para não virar ruído):

  collect_zero   — "Collected 0 X" repetido: sair do ponto, tentar outro bloco
  search_fail    — "Could not find any X" repetido: mudar de direção/bioma
  death          — morreu: retomar material conhecido, não replanejar
  pickup         — matou animal: andar até o drop
  milestone      — tem lingote e não craftou a picareta: craftar agora
  water          — mortes por afogamento repetidas: colher da margem

Uso:
    coach = Coach(server, bot_name, task, log_path)
    coach.start(); ...; coach.stop()
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from .server import MinecraftServer

TS_RE = re.compile(r"^\[\+\s*[0-9.]+s\]\s?")
# Ignora few-shot ("Example: Code output: Could not find any oak_log..."),
# fala gerada e resumos de memória: na rodada `coach` v1, essas linhas disparavam
# `search_fail` falso a cada minuto mesmo com madeira já coletada.
CONVO_LINE_RE = re.compile(
    r"^(Example:|Generated response:|Memory updated to:|Loaded memory:|"
    r"received message from |\S+ full response to )"
)
COLLECT_ZERO_RE = re.compile(r"Collected\s+0\s+([a-z0-9_]+)", re.IGNORECASE)
COLLECT_OK_RE = re.compile(r"Collected\s+([1-9]\d*)\s+([a-z0-9_]+)", re.IGNORECASE)
SEARCH_FAIL_RE = re.compile(r"(?:Could not find any|No) ([a-z0-9_]+) (?:in|nearby)", re.IGNORECASE)
FOUND_BLOCK_RE = re.compile(r"Found ([a-z0-9_]+) at ", re.IGNORECASE)
DEATH_RE = re.compile(r"^Agent died:\s*(.+)$", re.IGNORECASE)
KILL_RE = re.compile(r"Successfully killed ([a-z0-9_]+)", re.IGNORECASE)
PICKUP_RE = re.compile(r"Picked up \d+ items", re.IGNORECASE)
SMELT_RE = re.compile(r"Successfully smelted [a-z0-9_]+, got (\d+) ([a-z0-9_]+)", re.IGNORECASE)
CRAFT_RE = re.compile(r"Successfully crafted ([a-z0-9_]+)", re.IGNORECASE)


@dataclass
class CoachState:
    collect_zero: dict[str, int] = field(default_factory=dict)
    search_fail: dict[str, int] = field(default_factory=dict)
    deaths: int = 0
    kills_no_pickup: int = 0
    smelted: dict[str, int] = field(default_factory=dict)
    crafted: set[str] = field(default_factory=set)
    last_message: dict[str, float] = field(default_factory=dict)
    awaiting_llm: bool = False
    pending: tuple[str, str] | None = None


class Coach:
    def __init__(
        self,
        server: MinecraftServer,
        bot_name: str,
        task: str,
        log_path: Path,
        cooldown_s: float = 45.0,
        interval_s: float = 1.5,
        mindserver_port: int | None = None,
    ) -> None:
        self.server = server
        self.bot = bot_name
        self.task = task
        self.log_path = Path(log_path)
        self.cooldown_s = cooldown_s
        self.interval_s = interval_s
        self.state = CoachState()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._offset = 0
        self.interventions: list[dict] = []
        self.mindserver_port = mindserver_port
        self._sio = None

    # ------------------------------------------------------------ lifecycle
    def start(self) -> None:
        if self.mindserver_port:
            try:
                import socketio

                self._sio = socketio.Client(reconnection=True, request_timeout=5)
                self._sio.connect(f"http://127.0.0.1:{self.mindserver_port}", wait_timeout=5)
            except Exception:  # noqa: BLE001 - cai para tellraw
                self._sio = None
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()
        if os.environ.get("COACH_GREETING") == "1":
            self.say("Supervisor connected: report progress as you go.")

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)
        if self._sio is not None:
            try:
                self._sio.disconnect()
            except Exception:  # noqa: BLE001
                pass
            self._sio = None

    # ---------------------------------------------------------------- canal
    def say(self, message: str) -> bool:
        if self._sio is not None:
            try:
                self._sio.emit("send-message", (self.bot, {"from": "supervisor", "message": message}))
                return True
            except Exception:  # noqa: BLE001
                pass
        payload = json.dumps(
            {"text": f"[supervisor] {message}", "color": "gold", "bold": False},
            ensure_ascii=False,
        )
        try:
            self.server.rcon(f"tellraw {self.bot} {payload}")
            return True
        except Exception:  # noqa: BLE001
            return False

    # -------------------------------------------------------------- políticas
    def _cooled(self, key: str) -> bool:
        now = time.monotonic()
        last = self.state.last_message.get(key, 0.0)
        if now - last < self.cooldown_s:
            return False
        self.state.last_message[key] = now
        return True

    def _intervene(self, key: str, message: str) -> None:
        # Se há uma resposta da LLM em voo, enfileira até `Received.` para não
        # causar `received new message while generating, discarding old response`.
        if self.state.awaiting_llm:
            self.state.pending = (key, message)
            return
        if not self._cooled(key):
            return
        if self.say(message):
            self.interventions.append({"t": round(time.monotonic(), 1), "key": key, "msg": message})

    def handle_line(self, raw_line: str) -> None:
        tm = TS_RE.match(raw_line)
        line = raw_line[tm.end():] if tm else raw_line

        if line.startswith("Awaiting ") and "api response" in line:
            self.state.awaiting_llm = True
            return
        if line.startswith("Received."):
            self.state.awaiting_llm = False
            if self.state.pending is not None:
                key, msg = self.state.pending
                self.state.pending = None
                self._intervene(key, msg)
            return

        if CONVO_LINE_RE.match(line):
            return

        if m := COLLECT_ZERO_RE.search(line):
            item = m.group(1).lower()
            self.state.collect_zero[item] = self.state.collect_zero.get(item, 0) + 1
            if self.state.collect_zero[item] >= 2:
                self._intervene(
                    f"collect_zero:{item}",
                    f"You collected zero {item} twice. Do not repeat it here: move 8 blocks and aim at a different {item} block.",
                )
                self.state.collect_zero[item] = 0
        elif m_ok := COLLECT_OK_RE.search(line):
            item = m_ok.group(2).lower()
            self.state.collect_zero.pop(item, None)
            self.state.search_fail.pop(item, None)

        if m := FOUND_BLOCK_RE.search(line):
            self.state.search_fail.pop(m.group(1).lower(), None)
        elif m := SEARCH_FAIL_RE.search(line):
            item = m.group(1).lower()
            self.state.search_fail[item] = self.state.search_fail.get(item, 0) + 1
            if self.state.search_fail[item] >= 2:
                self._intervene(
                    f"search_fail:{item}",
                    f"You failed to find {item} twice. Change approach: walk 64 blocks in one direction and search again there.",
                )
                self.state.search_fail[item] = 0

        if dm := DEATH_RE.search(line):
            cause = dm.group(1).lower()
            self.state.deaths += 1
            if self.task == "flower_pot" and "drowned" in cause:
                self._intervene(
                    "water",
                    "Drowning is the main risk. Dig clay only from the block closest to the surface and leave the water immediately after each block.",
                )
            elif self.state.deaths >= 2:
                self._intervene(
                    "death",
                    "You died again. Keep your known materials and route; do not start a new plan from scratch.",
                )
                self.state.deaths = 0

        if PICKUP_RE.search(line):
            self.state.kills_no_pickup = 0
        elif KILL_RE.search(line):
            self.state.kills_no_pickup += 1
            if self.state.kills_no_pickup >= 2:
                self._intervene(
                    "pickup",
                    "After killing an animal, walk over the drop location and pick the items up before hunting again.",
                )
                self.state.kills_no_pickup = 0

        if m := SMELT_RE.search(line):
            item = m.group(2).lower()
            self.state.smelted[item] = self.state.smelted.get(item, 0) + int(m.group(1))

        if m := CRAFT_RE.search(line):
            self.state.crafted.add(m.group(1).lower())

        if self.task == "iron_pickaxe" and self.state.smelted.get("iron_ingot", 0) >= 3 and "iron_pickaxe" not in self.state.crafted:
            self._intervene(
                "milestone_iron",
                "You already have three iron ingots. Craft sticks from planks and then craft the iron pickaxe now.",
            )

        if self.task == "flower_pot" and self.state.smelted.get("brick", 0) >= 3 and "flower_pot" not in self.state.crafted:
            self._intervene(
                "milestone_pot",
                "You already have three bricks. Craft the flower pot at a crafting table now.",
            )

    # ------------------------------------------------------------------ loop
    def _loop(self) -> None:
        buffer = ""
        while not self._stop.is_set():
            time.sleep(self.interval_s)
            if not self.log_path.exists():
                continue
            try:
                with open(self.log_path, "r", encoding="utf-8", errors="replace") as fh:
                    fh.seek(self._offset)
                    chunk = fh.read()
                    self._offset = fh.tell()
            except OSError:
                continue
            if not chunk:
                continue
            buffer += chunk
            *lines, buffer = buffer.split("\n")
            for line in lines:
                if line.strip():
                    try:
                        self.handle_line(line)
                    except Exception:  # noqa: BLE001 - coach nunca derruba a run
                        pass
