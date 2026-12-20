"""Runner Local da Sociedade Autônoma v2.0 (Apple Silicon Ollama MLX — gemma4:12b).

Sobe o servidor Minecraft 26.4.1 (mundo persistente Sítio Grande em `runs/coop_26_3/server`),
ViaProxy 3.5.1 e os 6 agentes persistentes da Guilda (`Antigravity`, `Atlas`, `Flora`, `Orion`,
`Iris`, `Vega`) apontando 100% para o modelo local `ollama/gemma4:12b` em `127.0.0.1:11434`.

Suporta hot-reload dos agentes JS sem derrubar o servidor Minecraft:
  `touch runs/v2_society_live/reload.trigger`
"""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

from rcon.source import Client as RconClient

from .config import ROOT, api_key
from .toolchain import (
    ensure_mindcraft,
    ensure_minecraft_server_jar,
    ensure_viaproxy_jar,
    find_or_install_java,
    popen_session_kwargs,
    require_node_binary,
    required_java_major,
    sync_mindcraft_overrides,
    terminate_process_tree,
)

COOP_PORT = 25555
VIAPROXY_PORT = 25554
RCON_PORT = 25556
MINDSERVER_PORT = 8055
MIRANTIA_PORT = int(os.environ.get("MIRANTIA_PORT", "8088"))
GUILD_ORDER = ("Antigravity", "Atlas", "Flora", "Orion", "Iris", "Vega")

COOP_DIR = ROOT / "runs" / "coop_26_3" / "server"
LIVE_DIR = ROOT / "runs" / "v2_society_live"
RELOAD_TRIGGER = LIVE_DIR / "reload.trigger"


def _is_port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def _log(msg: str) -> None:
    ts = time.strftime("%H:%M:%S")
    print(f"[v2-society {ts}] {msg}", flush=True)


def _read_rcon_password(server_dir: Path) -> str:
    props = server_dir / "server.properties"
    if props.exists():
        for ln in props.read_text(encoding="utf-8", errors="replace").splitlines():
            if ln.startswith("rcon.password="):
                return ln.split("=", 1)[1].strip()
    return secrets.token_hex(8)


def _ensure_server() -> tuple[subprocess.Popen | None, str]:
    COOP_DIR.mkdir(parents=True, exist_ok=True)
    rcon_pw = _read_rcon_password(COOP_DIR)
    if _is_port_open("127.0.0.1", COOP_PORT):
        _log(f"Reutilizando servidor Minecraft 26.4.1 já ativo em localhost:{COOP_PORT}")
        try:
            with RconClient("127.0.0.1", RCON_PORT, passwd=rcon_pw, timeout=5) as c:
                c.run("gamerule players_sleeping_percentage 50")
        except Exception:
            pass
        return None, rcon_pw

    (COOP_DIR / "eula.txt").write_text("eula=true\n", encoding="utf-8")
    local_only = os.environ.get("MINECRAFT_LOCAL_ONLY", "0") == "1"
    props = {
        "server-ip": "127.0.0.1" if local_only else "",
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
        "max-tick-time": "-1",
    }
    (COOP_DIR / "server.properties").write_text(
        "".join(f"{k}={v}\n" for k, v in props.items()),
        encoding="utf-8",
    )

    java25 = find_or_install_java(min_major=required_java_major("26.4.1"))
    bundler_cache = ROOT / "infra" / "server" / "bundler_cache_26_4_1"
    bundler_cache.mkdir(parents=True, exist_ok=True)
    srv_jar = ensure_minecraft_server_jar("26.4.1")

    xmx_mb = int(os.environ.get("MINECRAFT_XMX_MB", "3072"))
    srv_log = LIVE_DIR / "server.log"
    srv_fh = srv_log.open("wb")
    proc = subprocess.Popen(
        [
            str(java25), "-Xms1024M", f"-Xmx{xmx_mb}M", "-XX:+UseG1GC",
            f"-DbundlerRepoDir={bundler_cache}",
            "-jar", str(srv_jar), "nogui",
        ],
        cwd=str(COOP_DIR),
        stdin=subprocess.DEVNULL,
        stdout=srv_fh,
        stderr=subprocess.STDOUT,
        **popen_session_kwargs(),
    )
    done_re = re.compile(r"Done \([0-9.,]+s\)!")
    t0 = time.monotonic()
    while time.monotonic() - t0 < 120:
        if srv_log.exists() and done_re.search(srv_log.read_text(errors="replace")):
            break
        if proc.poll() is not None:
            raise RuntimeError(f"Servidor Minecraft encerrou cedo (exit={proc.returncode})")
        time.sleep(0.4)
    _log(f"Servidor Minecraft 26.4.1 pronto em {time.monotonic() - t0:.1f}s -> localhost:{COOP_PORT}")

    try:
        with RconClient("127.0.0.1", RCON_PORT, passwd=rcon_pw, timeout=5) as c:
            c.run("gamerule keepInventory true")
            c.run("gamerule keep_inventory true")
            c.run("gamerule players_sleeping_percentage 50")
            c.run("setworldspawn -5 64 211")
            c.run("op Renan_kakinho")
    except Exception as exc:
        _log(f"Aviso RCON inicial: {exc}")
    return proc, rcon_pw


def _ensure_viaproxy() -> subprocess.Popen | None:
    if _is_port_open("127.0.0.1", VIAPROXY_PORT):
        _log(f"Reutilizando ViaProxy já ativo em 127.0.0.1:{VIAPROXY_PORT}")
        return None
    vp_jar = ensure_viaproxy_jar()
    java_vp = find_or_install_java(min_major=21)
    vp_log = LIVE_DIR / "viaproxy.log"
    vp_fh = vp_log.open("wb")
    proc = subprocess.Popen(
        [
            str(java_vp), "-Xms256M", "-Xmx768M", "-jar", str(vp_jar), "cli",
            "--bind-address", f"127.0.0.1:{VIAPROXY_PORT}",
            "--target-address", f"127.0.0.1:{COOP_PORT}",
            # ViaProxy 3.5.1 usa optconfig/YAML no CLI: versoes numericas como 26.4.1 precisam de aspas literais para nao virar Double!
            "--target-version", '"26.4.1"',
            "--proxy-online-mode", "false",
            "--chat-signing", "false",
        ],
        cwd=str(COOP_DIR),
        stdin=subprocess.DEVNULL,
        stdout=vp_fh,
        stderr=subprocess.STDOUT,
        **popen_session_kwargs(),
    )
    t0 = time.monotonic()
    while time.monotonic() - t0 < 30:
        if vp_log.exists() and "Binding proxy server" in vp_log.read_text(errors="replace"):
            break
        time.sleep(0.3)
    _log(f"ViaProxy 3.5.1 ativo em 127.0.0.1:{VIAPROXY_PORT} -> 26.4.1")
    return proc


def _spawn_mindcraft() -> subprocess.Popen:
    if not (ROOT / "mindcraft" / "node_modules").is_dir():
        ensure_mindcraft(progress_cb=_log)
    sync_mindcraft_overrides()
    node_bin = str(require_node_binary())
    profile_files = [ROOT / "profiles" / "guild" / f"{name.lower()}.json" for name in GUILD_ORDER]
    for bname in GUILD_ORDER:
        bdir = ROOT / "mindcraft" / "bots" / bname
        bdir.mkdir(parents=True, exist_ok=True)
        (bdir / ".adaptive_move").write_text("1\n", encoding="utf-8")
        for tpl in ("execTemplate.js", "lintTemplate.js"):
            dst = bdir / tpl
            if not dst.exists():
                for src in (ROOT / "mindcraft" / "bots" / tpl, ROOT / "mindcraft" / "bots" / "Antigravity" / tpl):
                    if src.exists():
                        shutil.copy2(src, dst)
                        break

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
        "max_messages": 10,
        "num_examples": 1,
        "log_all_prompts": False,
        "mindserver_port": MINDSERVER_PORT,
        "spawn_timeout": 90,
    }
    env = os.environ.copy()
    env["SETTINGS_JSON"] = json.dumps(settings)
    env["MINDCRAFT_MOTOR_FIX"] = "1"
    env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
    env["MINDCRAFT_WORLD_ID"] = "coop_26_3"
    env["MINDCRAFT_TICK_END"] = "1"
    or_key = api_key()
    if or_key:
        env["OPENROUTER_API_KEY"] = or_key
    env["OPENROUTER_BASE_URL"] = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
    env["OPENROUTER_DEFAULT_MODEL"] = "deepseek/deepseek-v4.1-flash-1214"
    env["OPENROUTER_FALLBACK_MODEL"] = "qwen/qwen4-35b-a3b"
    env["OPENROUTER_MAX_TOKENS"] = "160"
    env["USAGE_LOG"] = str(LIVE_DIR / "openrouter_usage.jsonl")
    env["OLLAMA_HOST"] = "http://127.0.0.1:11434"
    env["OLLAMA_MODEL"] = "gemma4:12b"
    env["OLLAMA_NUM_CTX"] = "4096"
    env["OLLAMA_NUM_PREDICT"] = "180"
    env["OLLAMA_KEEP_ALIVE"] = "8h"
    env["OLLAMA_THINK"] = "0"
    env["NO_PROXY"] = "127.0.0.1,localhost"

    LIVE_DIR.mkdir(parents=True, exist_ok=True)
    portal_dir = LIVE_DIR / "portal"
    portal_dir.mkdir(parents=True, exist_ok=True)
    env["MINDCRAFT_PORTAL_DIR"] = str(portal_dir)
    env["MINDCRAFT_HUMAN_PLAYER"] = "Voz_de_Deus"
    mc_log = LIVE_DIR / "mindcraft.log"
    mc_fh = mc_log.open("ab")
    proc = subprocess.Popen(
        [node_bin, "main.js"],
        cwd=str(ROOT / "mindcraft"),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=mc_fh,
        stderr=subprocess.STDOUT,
        **popen_session_kwargs(),
    )
    _log(f"MindCraft iniciado (PID={proc.pid}) com {len(GUILD_ORDER)} agentes da Guilda -> OpenRouter SmartFree + DeepSeek V4.1 Flash 1214")
    return proc


def _spawn_mirantia() -> subprocess.Popen | None:
    if os.environ.get("DISABLE_MIRANTIA", "0") == "1":
        return None
    if _is_port_open("127.0.0.1", MIRANTIA_PORT):
        _log(f"Reutilizando Mirantia 3D · TECHFERNANDES já ativo na porta {MIRANTIA_PORT}")
        return None
    node_bin = str(require_node_binary())
    mirantia_script = ROOT / "orchestrator" / "mirantia_hub.mjs"
    if not mirantia_script.exists():
        return None
    LIVE_DIR.mkdir(parents=True, exist_ok=True)
    mirantia_log = LIVE_DIR / "mirantia.log"
    mirantia_fh = mirantia_log.open("ab")
    env = os.environ.copy()
    env["MIRANTIA_PORT"] = str(MIRANTIA_PORT)
    env["VIAPROXY_HOST"] = "127.0.0.1"
    env["VIAPROXY_PORT"] = str(VIAPROXY_PORT)
    proc = subprocess.Popen(
        [node_bin, str(mirantia_script)],
        cwd=str(ROOT),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=mirantia_fh,
        stderr=subprocess.STDOUT,
        **popen_session_kwargs(),
    )
    _log(f"Mirantia 3D · TECHFERNANDES iniciado (PID={proc.pid}) na porta {MIRANTIA_PORT}")
    return proc


def main() -> int:
    LIVE_DIR.mkdir(parents=True, exist_ok=True)
    if not api_key() and not _is_port_open("127.0.0.1", 11434):
        _log("ERRO: Nem OPENROUTER_API_KEY nem Ollama local (127.0.0.1:11434) estão disponíveis!")
        return 1

    srv_proc, rcon_pw = _ensure_server()
    vp_proc = _ensure_viaproxy()
    mc_proc = _spawn_mindcraft()
    mirantia_proc = _spawn_mirantia()

    stop_requested = False

    def _on_signal(signum, _frame):
        nonlocal stop_requested
        _log(f"Sinal {signum} recebido — encerrando com save-all flush...")
        stop_requested = True

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)

    last_boot_ts = time.time()
    last_health_check_ts = time.time()
    stale_strikes: dict[str, int] = {}
    single_heals: dict[str, int] = {}

    def _restart_single_agent_pid(agent_name: str) -> bool:
        try:
            out = subprocess.check_output(
                ["pgrep", "-f", f"init_agent.js {agent_name} "],
                text=True,
                stderr=subprocess.DEVNULL,
            ).strip()
            pids = [int(p) for p in out.splitlines() if p.strip().isdigit()]
            for pid in pids:
                os.kill(pid, signal.SIGTERM)
            return bool(pids)
        except Exception:
            return False

    try:
        while not stop_requested:
            time.sleep(2.0)
            now_ts = time.time()
            if srv_proc is not None and srv_proc.poll() is not None:
                _log(f"Servidor Minecraft encerrou (exit={srv_proc.returncode}) — reiniciando servidor + ViaProxy + MindCraft em 5s...")
                terminate_process_tree(mc_proc)
                if mirantia_proc is not None:
                    terminate_process_tree(mirantia_proc)
                if vp_proc is not None:
                    terminate_process_tree(vp_proc)
                time.sleep(5.0)
                if not stop_requested:
                    srv_proc, rcon_pw = _ensure_server()
                    vp_proc = _ensure_viaproxy()
                    mc_proc = _spawn_mindcraft()
                    mirantia_proc = _spawn_mirantia()
                    last_boot_ts = time.time()
            elif RELOAD_TRIGGER.exists():
                try:
                    RELOAD_TRIGGER.unlink()
                except OSError:
                    pass
                _log("Hot-reload solicitado! Reiniciando MindCraft com overrides atualizados...")
                terminate_process_tree(mc_proc)
                time.sleep(2.0)
                mc_proc = _spawn_mindcraft()
                last_boot_ts = time.time()
            elif mc_proc.poll() is not None:
                _log(f"MindCraft encerrou (exit={mc_proc.returncode}) — reiniciando em 4s...")
                time.sleep(4.0)
                if not stop_requested:
                    mc_proc = _spawn_mindcraft()
                    last_boot_ts = time.time()
            elif mirantia_proc is not None and mirantia_proc.poll() is not None:
                _log(f"Mirantia 3D Hub encerrou (exit={mirantia_proc.returncode}) — reiniciando em 4s...")
                time.sleep(4.0)
                if not stop_requested:
                    mirantia_proc = _spawn_mirantia()
            elif (now_ts - last_boot_ts) > 300 and (now_ts - last_health_check_ts) > 60:
                last_health_check_ts = now_ts
                bots_dir = ROOT / "mindcraft" / "bots"
                stale = []
                stale_names = []
                for bname in GUILD_ORDER:
                    fp = bots_dir / f"guild_member_{bname}.json"
                    try:
                        d = json.loads(fp.read_text(encoding="utf-8"))
                        age = now_ts - float(d.get("updated_ts") or d.get("ts") or 0)
                        if age > 240:
                            stale_strikes[bname] = stale_strikes.get(bname, 0) + 1
                            if stale_strikes[bname] >= 2:
                                stale.append(f"{bname}({int(age)}s)")
                                stale_names.append(bname)
                        else:
                            stale_strikes[bname] = 0
                            single_heals.pop(bname, None)
                    except Exception:
                        stale_strikes[bname] = stale_strikes.get(bname, 0) + 1
                        if stale_strikes[bname] >= 2:
                            stale.append(f"{bname}(missing)")
                            stale_names.append(bname)
                if stale:
                    # v98.1: Cura cirúrgica por agente — NÃO derruba os outros 5 cidadãos por causa de 1 timeout!
                    need_full_restart = len(stale_names) >= 3 or any(single_heals.get(n, 0) >= 2 for n in stale_names)
                    if not need_full_restart:
                        healed = []
                        for n in stale_names:
                            if _restart_single_agent_pid(n):
                                single_heals[n] = single_heals.get(n, 0) + 1
                                stale_strikes[n] = 0
                                healed.append(n)
                        if healed:
                            _log(f"Auto-healer cirúrgico reiniciou apenas {healed} (demais {len(GUILD_ORDER) - len(healed)} cidadãos seguem operando sem queda!).")
                            continue
                    _log(f"Auto-healer detectou falha ampla {stale} — reiniciando MindCraft para reconectar {len(GUILD_ORDER)}/{len(GUILD_ORDER)}...")
                    terminate_process_tree(mc_proc)
                    time.sleep(2.5)
                    mc_proc = _spawn_mindcraft()
                    last_boot_ts = time.time()
                    stale_strikes.clear()
                    single_heals.clear()
    finally:
        if mirantia_proc is not None:
            terminate_process_tree(mirantia_proc)
        terminate_process_tree(mc_proc)
        try:
            with RconClient("127.0.0.1", RCON_PORT, passwd=rcon_pw, timeout=5) as c:
                c.run("save-all flush")
                time.sleep(1.0)
                if srv_proc is not None:
                    c.run("stop")
        except Exception as exc:
            _log(f"Aviso ao salvar via RCON: {exc}")
        if vp_proc is not None:
            terminate_process_tree(vp_proc)
        if srv_proc is not None:
            try:
                srv_proc.wait(timeout=15)
            except Exception:
                terminate_process_tree(srv_proc)
        _log("Sessão v2.0 encerrada com mundo salvo.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
