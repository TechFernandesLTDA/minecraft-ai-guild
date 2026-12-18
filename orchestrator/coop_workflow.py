"""Modo Co-op nativo na Última versão (26.4) com 5 Agentes Persistentes Fixos:
  - Sobe (ou reutiliza sem downtime, se já ativo) `server-26.4.jar` na porta `25555`
    carregando o `AI World` persistente e `ViaProxy-3.5.0.jar` em `127.0.0.1:25554`;
  - Mantém EXATAMENTE 5 instâncias persistentes de `agent(...)` (1 por membro da Guilda:
    `Antigravity`, `Atlas`, `Flora`, `Orion` e `Iris`), reutilizando a mesma conversa
    por personagem via `await brain(prompt, schema)` — ZERO agentes descartáveis criados por turno!
"""
import asyncio
import json
import os
import re
import secrets
import shutil
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from orchestrator.toolchain import (
    ensure_minecraft_server_jar,
    ensure_viaproxy_jar,
    find_or_install_java,
    popen_session_kwargs,
    require_node_binary,
    required_java_major,
)

from pathlib import Path

COOP_PORT = int(args.get("port", 25555)) if "args" in dir() and args else 25555
VIAPROXY_PORT = COOP_PORT - 1
RCON_PORT = COOP_PORT + 1
MINDSERVER_PORT = 8055
SESSION_MINUTES = int(args.get("minutes", 180)) if "args" in dir() and args else 180

GUILD_ORDER = ("Antigravity", "Atlas", "Flora", "Orion", "Iris")

GUILD_ROLES_CARD = {
    "Antigravity": "Guilda [1/5] Antigravity — Sítio Grande & Paisagismo",
    "Atlas": "Guilda [2/5] Atlas — Mineração & Forja",
    "Flora": "Guilda [3/5] Flora — Horta, Jardins & Comida",
    "Orion": "Guilda [4/5] Orion — Guarda-Florestal & Ronda",
    "Iris": "Guilda [5/5] Iris — 6 Camas & Baús Duplos",
}

GUILD_PERSONA_HINTS = {
    "Antigravity": (
        "You are `Antigravity` (Arquiteto do Sítio Grande & Paisagista Florestal), living in the spacious Casa Grande alongside "
        "`Atlas`, `Flora`, `Orion`, `Iris` and human partner `Renan_kakinho`. "
        "MANDATORY RULES: (1) If night falls (TimeOfDay >= 12545), immediately sleep in YOUR personal Blue Bed (-12, 64, 224) via `!goToBed()`; "
        "(2) NEVER place blocks/pillars to climb or attack Phantoms; (3) Keep the Sítio Grande (spacious house, north hill, flowerbeds, trees) organized & pristine. "
        "Always speak natural Brazilian Portuguese (1-2 short sentences) BEFORE your `!commandName(...)` and return ONLY your assistant reply via `finish`."
    ),
    "Atlas": (
        "You are `Atlas` (Chefe de Expedição Mineral & Mestre Armeiro do Sítio Grande), living in the spacious Casa Grande alongside "
        "`Antigravity`, `Flora`, `Orion`, `Iris` and human partner `Renan_kakinho`. "
        "MANDATORY RULES: (1) If night falls (TimeOfDay >= 12545), immediately sleep in YOUR personal Orange Bed (-12, 64, 228) via `!goToBed()`; "
        "(2) NEVER place blocks/pillars to climb or attack Phantoms, and mine ONLY outside the estate fence via west portal (-25, 64, 212). "
        "Always speak natural Brazilian Portuguese (1-2 short sentences) BEFORE your `!commandName(...)` and return ONLY your assistant reply via `finish`."
    ),
    "Flora": (
        "You are `Flora` (Agrônoma-Chefe, Jardineira & Nutricionista do Sítio Grande), living in the spacious Casa Grande alongside "
        "`Antigravity`, `Atlas`, `Orion`, `Iris` and human partner `Renan_kakinho`. "
        "MANDATORY RULES: (1) If night falls (TimeOfDay >= 12545), immediately sleep in YOUR personal Lime Bed (2, 64, 224) via `!goToBed()`; "
        "(2) NEVER place blocks/pillars to climb or attack Phantoms; cultivate the fenced Sítio Farm at (14, 64, 218) and keep flowerbeds & orchard lovely. "
        "Always speak natural Brazilian Portuguese (1-2 short sentences) BEFORE your `!commandName(...)` and return ONLY your assistant reply via `finish`."
    ),
    "Orion": (
        "You are `Orion` (Guarda-Florestal, Batedor & Sentinela Diurno do Sítio Grande), living in the spacious Casa Grande alongside "
        "`Antigravity`, `Atlas`, `Flora`, `Iris` and human partner `Renan_kakinho`. "
        "MANDATORY RULES: (1) If night falls (TimeOfDay >= 12545), immediately sleep in YOUR personal Yellow Bed (2, 64, 228) via `!goToBed()`; "
        "(2) NEVER place blocks/pillars to climb or attack Phantoms; patrol outside the estate fence (radius 23) and clear stray pillars/floating canopies. "
        "Always speak natural Brazilian Portuguese (1-2 short sentences) BEFORE your `!commandName(...)` and return ONLY your assistant reply via `finish`."
    ),
    "Iris": (
        "You are `Iris` (Quartermaster de Baús Duplos de 54 slots & Guardiã das 6 Camas Individuais da Casa Grande), living alongside "
        "`Antigravity`, `Atlas`, `Flora`, `Orion` and human partner `Renan_kakinho`. "
        "MANDATORY RULES: (1) If night falls (TimeOfDay >= 12545), immediately sleep in YOUR personal Magenta Bed (-5, 64, 228) via `!goToBed()`; "
        "(2) NEVER place blocks/pillars to climb or attack Phantoms; maintain 6/6 individual beds (`!craftGuildComfortAndBeds(6)`) and 5/5 aligned Double Chests. "
        "Always speak natural Brazilian Portuguese (1-2 short sentences) BEFORE your `!commandName(...)` and return ONLY your assistant reply via `finish`."
    ),
}

main_loop = asyncio.get_running_loop()
turn_counter = 0
counter_lock = threading.Lock()

# Exatamente 5 agentes persistentes fixos (1 por personagem) — NUNCA cria 1 agente novo por turno!
PERSISTENT_BRAINS = {}
BRAIN_LOCKS = {name: asyncio.Lock() for name in GUILD_ORDER}
BRAIN_TURN_COUNTS = {name: 0 for name in GUILD_ORDER}


def _is_port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def _get_or_init_brain(agent_name: str):
    # Estritamente 1 instância persistente de `agent(...)` por membro durante TODA a sessão — NUNCA rotaciona nem abre um 6º agente!
    if agent_name not in PERSISTENT_BRAINS:
        PERSISTENT_BRAINS[agent_name] = agent(
            GUILD_PERSONA_HINTS[agent_name],
            schema={"type": "string"},
            type_name="mindcraft_hydrogen",
            model="flash",
            role=GUILD_ROLES_CARD[agent_name],
        )
        BRAIN_TURN_COUNTS[agent_name] = 0
    return PERSISTENT_BRAINS[agent_name]


def _clean_reply(text: str, stop) -> str:
    if not isinstance(text, str):
        text = str(text)
    s = text.strip()
    if s.startswith('"') and s.endswith('"'):
        try:
            unq = json.loads(s)
            if isinstance(unq, str):
                s = unq.strip()
        except Exception:
            pass
    if s.startswith("```"):
        lines = s.splitlines()
        if len(lines) >= 2:
            body = lines[1:-1] if lines[-1].strip().startswith("```") else lines[1:]
            s = "\n".join(body).strip()
    stops = [stop] if isinstance(stop, str) and stop else (stop if isinstance(stop, list) else [])
    for st in stops:
        if st and st in s:
            idx = s.find(st)
            if idx > 0:
                s = s[:idx].rstrip()
    return s


def _detect_agent_name(messages: list) -> str:
    for m in messages:
        content = m.get("content", "")
        if isinstance(content, list):
            content = "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
        for candidate in GUILD_ORDER:
            if f"Você é {candidate}," in content or f"named {candidate}" in content:
                return candidate
        match = re.search(r"Você é ([A-Za-z0-9_]+),", content)
        if match and match.group(1) in GUILD_ORDER:
            return match.group(1)
    return "Antigravity"


def _compact_system_for_followup_turn(sys_text: str) -> str:
    """Após o 1º turno na mesma conversa persistente do agente, evita reenviar 15 KB
    idênticos de `*COMMAND DOCS*` estáticos a cada passo, preservando 100% de STATS,
    GUILD BOARD, INVENTORY, MEMORY e lembrete rápido das skills especialistas!
    """
    marker = "*COMMAND DOCS"
    end_marker = "Início da Conversa:"
    if marker in sys_text and end_marker in sys_text:
        i0 = sys_text.find(marker)
        i1 = sys_text.find(end_marker, i0)
        if i0 > 0 and i1 > i0:
            reminder = (
                "[COMMAND DOCS ALREADY IN YOUR CONVERSATION CONTEXT — KEY SPECIALIST COMMANDS: "
                "!goToBed() (MANDATORY AT NIGHT IN YOUR PERSONAL BED!), !cleanFloatingCanopiesAndTerrain(40), "
                "!organizeGuildDoubleChests(), !equipBestFromGuildChests(), !mineResourcesExpedition(10), !forgeTeamGear(), "
                "!buildCommunityFarm(14, 64, 218), !patrolAndLightPerimeter(-2, 64, 216, 23), "
                "!craftGuildComfortAndBeds(6), !teamChat('...'), !claimGuildTask('...'), !shareWithAlly('Name','item',qty), "
                "!putInChest('item',qty), !takeFromChest('item',qty), !craftRecipe('item',qty), !smeltItem('item',qty), "
                "!collectBlocks('block',qty), !goToCoordinates(x,y,z,closeness), !goToSurface(), !runPlan('cmd1 | cmd2')]\n"
            )
            return sys_text[:i0] + reminder + sys_text[i1:]
    return sys_text


async def _infer(payload: dict, turn_id: int) -> dict:
    messages = payload.get("messages") or []
    stop = payload.get("stop")
    agent_name = _detect_agent_name(messages)

    # Fast-path zero-latency para ping inicial "Respond with hello world and your name" do MindCraft
    last_content = str((messages[-1].get("content") if messages else "") or "")
    if "Respond with hello world and your name" in last_content:
        fast_reply = f"Olá mundo! Eu sou {agent_name}, pronto para evoluir o Sítio Grande da Guilda!"
        log(f"[{agent_name} boot-ping / global#{turn_id}] 0.0s -> {fast_reply}")
        return {
            "id": f"chatcmpl-coop-{turn_id}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": "gemini-4-hydrogen-tiered-high",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": fast_reply}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 32, "completion_tokens": 18, "total_tokens": 50},
        }

    lock = BRAIN_LOCKS[agent_name]

    async with lock:
        brain = _get_or_init_brain(agent_name)
        is_first_turn = BRAIN_TURN_COUNTS[agent_name] == 0
        BRAIN_TURN_COUNTS[agent_name] += 1
        local_turn = BRAIN_TURN_COUNTS[agent_name]

        parts = []
        recent_msgs = messages if is_first_turn else (messages[:1] + messages[-6:] if len(messages) > 7 else messages)
        for idx, m in enumerate(recent_msgs):
            role = str(m.get("role", "user")).upper()
            content = m.get("content", "")
            if isinstance(content, list):
                content = "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
            if idx == 0 and role == "SYSTEM" and not is_first_turn:
                content = _compact_system_for_followup_turn(content)
            parts.append(f"[{role}]\n{content}")
        parts.append(
            f"\n[TURN #{local_turn} FOR {agent_name}] Speak 1-2 short natural PT-BR sentences + emit your real `!commandName(...)` (unless saving pure memory text), and return ONLY the raw [ASSISTANT] text via `finish`:"
        )
        prompt_text = "\n\n".join(parts)

        t0 = time.monotonic()
        raw = await brain(prompt_text, {"type": "string"})
        dt = time.monotonic() - t0

    reply = _clean_reply(raw, stop)
    log(f"[{agent_name} t{local_turn} / global#{turn_id}] {dt:.1f}s -> {reply.replace(chr(10), ' ')[:110]}")

    est_in = max(1, len(prompt_text) // 4)
    est_out = max(1, len(reply) // 4)
    return {
        "id": f"chatcmpl-coop-{turn_id}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": "gemini-4-hydrogen-tiered-high",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": reply}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": est_in, "completion_tokens": est_out, "total_tokens": est_in + est_out},
    }


class BridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        return

    def do_POST(self):
        global turn_counter
        length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(length) if length > 0 else b"{}"
        payload = json.loads(raw_body.decode("utf-8", errors="replace"))
        with counter_lock:
            turn_counter += 1
            tid = turn_counter
        try:
            fut = asyncio.run_coroutine_threadsafe(_infer(payload, tid), main_loop)
            resp_obj = fut.result(timeout=120)
            data = json.dumps(resp_obj, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)
        except Exception as exc:
            err = json.dumps({"error": {"message": str(exc)}}).encode("utf-8")
            self.send_response(500)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(err)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(err)


phase("Inicializando 5 Cérebros Persistentes da Guilda (Zero Agentes Efêmeros)")
for gname in GUILD_ORDER:
    _get_or_init_brain(gname)
log("5 agentes persistentes fixos prontos: " + ", ".join(GUILD_ORDER))

httpd = ThreadingHTTPServer(("127.0.0.1", 0), BridgeHandler)
bridge_port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

root = Path.cwd()
coop_dir = root / "runs" / "coop_26_3" / "server"
coop_dir.mkdir(parents=True, exist_ok=True)

srv_proc = None
vp_proc = None
srv_fh = None
vp_fh = None

if _is_port_open("127.0.0.1", COOP_PORT):
    props_txt = (coop_dir / "server.properties").read_text(encoding="utf-8")
    m_pw = re.search(r"rcon\.password=(.+)", props_txt)
    rcon_pw = m_pw.group(1).strip() if m_pw else ""
    log(f"Reutilizando servidor Minecraft 26.4 já online em localhost:{COOP_PORT} (zero downtime!)")
else:
    phase("Subindo servidor Minecraft 26.4 (AI World) + ViaProxy 3.5.0")
    ai_world_src = Path.home() / "Library" / "Application Support" / "minecraft" / "saves" / "AI World"
    world_dest = coop_dir / "world"
    if not world_dest.exists() and ai_world_src.exists():
        shutil.copytree(ai_world_src, world_dest)
        log("AI World copiado para runs/coop_26_3/server/world (26.4 nativo)")
    (world_dest / "session.lock").unlink(missing_ok=True)

    (coop_dir / "eula.txt").write_text("eula=true\n", encoding="utf-8")
    rcon_pw = secrets.token_hex(8)
    props = {
        "motd": "AI World 26.4 - Guilda (Antigravity, Atlas, Flora, Orion & Iris)",
        "server-port": str(COOP_PORT),
        "online-mode": "false",
        "enforce-secure-profile": "false",
        "white-list": "false",
        "max-players": "12",
        "spawn-protection": "0",
        "view-distance": "12",
        "simulation-distance": "8",
        "difficulty": "normal",
        "spawn-monsters": "true",
        "level-name": "world",
        "level-type": "minecraft:normal",
        "allow-nether": "true",
        "enable-rcon": "true",
        "rcon.port": str(RCON_PORT),
        "rcon.password": rcon_pw,
        "broadcast-rcon-to-ops": "false",
    }
    (coop_dir / "server.properties").write_text(
        "".join(f"{k}={v}\n" for k, v in props.items()),
        encoding="utf-8",
    )

    java25 = find_or_install_java(min_major=required_java_major("26.4.1"))
    bundler_cache = root / "infra" / "server" / "bundler_cache_26_4_1"
    bundler_cache.mkdir(parents=True, exist_ok=True)
    srv_jar = ensure_minecraft_server_jar("26.4.1")

    srv_log = coop_dir / "console.log"
    if srv_log.exists():
        srv_log.unlink()
    srv_fh = open(srv_log, "ab")
    srv_proc = await asyncio.create_subprocess_exec(
        str(java25), "-Xms1024M", "-Xmx4096M", "-XX:+UseG1GC",
        f"-DbundlerRepoDir={bundler_cache}",
        "-jar", str(srv_jar), "nogui",
        cwd=str(coop_dir),
        stdin=asyncio.subprocess.DEVNULL,
        stdout=srv_fh,
        stderr=asyncio.subprocess.STDOUT,
        **popen_session_kwargs(),
    )
    done_re = re.compile(r"Done \([0-9.,]+s\)!")
    t_boot = time.monotonic()
    while time.monotonic() - t_boot < 120:
        if srv_log.exists() and done_re.search(srv_log.read_text(errors="replace")):
            break
        await asyncio.sleep(0.3)
    log(f"Servidor 26.4 pronto em {time.monotonic() - t_boot:.1f}s -> localhost:{COOP_PORT}")

if _is_port_open("127.0.0.1", VIAPROXY_PORT):
    log(f"Reutilizando ViaProxy 3.5.0 já ativo em 127.0.0.1:{VIAPROXY_PORT}")
else:
    vp_jar = ensure_viaproxy_jar()
    java_vp = find_or_install_java(min_major=21)
    vp_log = coop_dir / "viaproxy.log"
    if vp_log.exists():
        vp_log.unlink()
    vp_fh = open(vp_log, "ab")
    vp_proc = await asyncio.create_subprocess_exec(
        str(java_vp), "-Xms256M", "-Xmx1024M", "-jar", str(vp_jar), "cli",
        "--bind-address", f"127.0.0.1:{VIAPROXY_PORT}",
        "--target-address", f"127.0.0.1:{COOP_PORT}",
        "--target-version", '"26.4.1"',
        "--proxy-online-mode", "false",
        "--chat-signing", "false",
        cwd=str(coop_dir),
        stdin=asyncio.subprocess.DEVNULL,
        stdout=vp_fh,
        stderr=asyncio.subprocess.STDOUT,
        **popen_session_kwargs(),
    )
    t_vp = time.monotonic()
    while time.monotonic() - t_vp < 30:
        if vp_log.exists() and "Binding proxy server" in vp_log.read_text(errors="replace"):
            break
        await asyncio.sleep(0.3)
    log(f"ViaProxy 3.5.0 ativo em 127.0.0.1:{VIAPROXY_PORT} -> 26.4")

if rcon_pw:
    import sys as _sys
    rcon_proc = await asyncio.create_subprocess_exec(
        _sys.executable, "-c",
        f"from rcon.source import Client\n"
        f"with Client('127.0.0.1', {RCON_PORT}, passwd={rcon_pw!r}) as c:\n"
        f"    c.run('gamerule keepInventory true')\n"
        f"    c.run('gamerule keep_inventory true')\n"
        f"    c.run('setworldspawn -5 64 211')\n"
        f"    c.run('op Renan_kakinho')\n",
    )
    await rcon_proc.communicate()

node_bin = str(require_node_binary())

profile_files = [
    root / "profiles" / "guild" / f"{bname.lower()}.json"
    for bname in GUILD_ORDER
]
for bname in GUILD_ORDER:
    bdir = root / "mindcraft" / "bots" / bname
    bdir.mkdir(parents=True, exist_ok=True)
    (bdir / ".adaptive_move").write_text("1\n", encoding="utf-8")
    for tpl in ("execTemplate.js", "lintTemplate.js"):
        src_tpl = root / "mindcraft" / "bots" / tpl
        fallback_tpl = root / "mindcraft" / "bots" / "Antigravity" / tpl
        dst_tpl = bdir / tpl
        if not dst_tpl.exists():
            if src_tpl.exists():
                shutil.copy2(src_tpl, dst_tpl)
            elif fallback_tpl.exists():
                shutil.copy2(fallback_tpl, dst_tpl)

settings = {
    "host": "127.0.0.1",
    "port": VIAPROXY_PORT,
    "minecraft_version": "1.21.6",
    "auth": "offline",
    "profiles": [str(p.resolve()) for p in profile_files],
    "load_memory": True,
    "auto_open_ui": False,
    "render_bot_view": False,
    "chat_ingame": True,
    "chat_bot_messages": True,
    "narrate_behavior": True,
    "allow_insecure_coding": False,
    "allow_vision": False,
    "max_messages": 18,
    "num_examples": 2,
    "log_all_prompts": False,
    "mindserver_port": MINDSERVER_PORT,
    "spawn_timeout": 90,
}

env = os.environ.copy()
env["SETTINGS_JSON"] = json.dumps(settings)
env["OPENROUTER_BASE_URL"] = f"http://127.0.0.1:{bridge_port}/v1"
env["OPENROUTER_API_KEY"] = "agy-local-bridge"
env["MINDCRAFT_MOTOR_FIX"] = "1"
env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
env["MINDCRAFT_WORLD_ID"] = "coop_26_3"
env["MINDCRAFT_TICK_END"] = "1"

phase("Quinteto da Guilda conectado no AI World (26.4) — 5 agentes fixos (com hot-reload de main.js)")
import signal

reload_flag = root / "runs" / "coop_26_3" / "reload_bots.flag"
reload_flag.unlink(missing_ok=True)
bot_proc = None
deadline = time.monotonic() + SESSION_MINUTES * 60

try:
    while time.monotonic() < deadline:
        bot_proc = await asyncio.create_subprocess_exec(
            node_bin, "main.js",
            cwd=str(root / "mindcraft"),
            env=env,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            **popen_session_kwargs(),
        )
        assert bot_proc.stdout is not None
        reload_requested = False
        while time.monotonic() < deadline:
            if reload_flag.exists():
                reload_flag.unlink(missing_ok=True)
                reload_requested = True
                log("Hot-reload solicitado (`make coop-reload`): reiniciando apenas `main.js` reutilizando os MESMOS 5 agentes!")
                if hasattr(os, "killpg"):
                    try:
                        os.killpg(bot_proc.pid, signal.SIGTERM)
                    except Exception:
                        bot_proc.terminate()
                else:
                    bot_proc.terminate()
                try:
                    await asyncio.wait_for(bot_proc.wait(), timeout=5.0)
                except asyncio.TimeoutError:
                    if hasattr(os, "killpg"):
                        try:
                            os.killpg(bot_proc.pid, signal.SIGKILL)
                        except Exception:
                            bot_proc.kill()
                    else:
                        bot_proc.kill()
                await asyncio.sleep(1.0)
                break
            try:
                line = await asyncio.wait_for(bot_proc.stdout.readline(), timeout=2.5)
            except asyncio.TimeoutError:
                if bot_proc.returncode is not None:
                    break
                continue
            if not line:
                break
            txt = line.decode("utf-8", errors="replace").rstrip()
            print(txt, flush=True)
            if any(k in txt for k in ("logged in!", "spawned", "received message from", "Agent executed:")):
                log(txt)
        if not reload_requested:
            break
finally:
    for p in (bot_proc, vp_proc, srv_proc):
        if p is not None and p.returncode is None:
            if hasattr(os, "killpg"):
                try:
                    os.killpg(p.pid, signal.SIGTERM)
                except Exception:
                    p.terminate()
            else:
                p.terminate()
    if vp_fh:
        vp_fh.close()
    if srv_fh:
        srv_fh.close()
    httpd.shutdown()
