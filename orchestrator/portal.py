"""Portal Interativo Multiplataforma (Windows & macOS) — Web UI + Assistente CLI.

Ponto de entrada único para quem clona o repositório:
  * Windows: duplo-clique em `start.bat` (ou `.\\start.ps1`)
  * macOS / Linux: `./start.sh` (ou `make portal`)
  * Terminal / SSH puro: `python -m orchestrator.portal --cli`

Recursos:
  1. Configuração interativa de provedores OpenRouter, Google Gemini, NVIDIA NIM,
     DeepSeek, OpenAI ou local (Ollama/LM Studio), com validação da chave ao vivo;
  2. Recomendação destacada de modelos **100% Gratuitos** (NVIDIA Nemotron `:free` e
     Gemma 4 `:free`) e modelos **Flash** (DeepSeek V4.1 Flash, Gemini Flash, Qwen Flash);
  3. Escolha de **1 até 5 agentes** e definição individual do que cada um será responsável;
  4. Download/preparo automático de Java portátil, MindCraft, `server.jar` e `ViaProxy`,
     subida do servidor, guia passo a passo de **como conectar** e chat interativo ao vivo.
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import signal
import socket
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .guild_session import (
    MAX_AGENTS,
    MIN_AGENTS,
    ROLE_PRESETS,
    GuildSessionManager,
    default_squad_for_count,
    load_saved_portal_config,
    public_portal_config,
    save_portal_config,
)
from .model_catalog import (
    PROVIDERS,
    fetch_live_models,
    get_curated_models,
    validate_api_key_and_model,
)
from .toolchain import inspect_environment

UI_HTML_PATH = Path(__file__).resolve().parent / "portal_ui.html"


def _find_portal_port(preferred: int = 8090) -> int:
    for p in range(preferred, preferred + 30):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    return preferred


def make_portal_http_server(
    session: GuildSessionManager,
    host: str = "127.0.0.1",
    port: int = 8090,
) -> ThreadingHTTPServer:
    """Cria o servidor HTTP multi-thread do Portal Web sem dependências externas."""

    class PortalHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt: str, *args: Any) -> None:
            return

        def _send_json(self, obj: dict[str, Any], status: int = 200) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(raw)

        def _send_html(self, html: str) -> None:
            raw = html.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length).decode("utf-8", errors="replace")
            return json.loads(raw) if raw.strip() else {}

        def do_GET(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            route = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)

            if route in ("/", "/index.html"):
                self._send_html(UI_HTML_PATH.read_text(encoding="utf-8"))
                return

            if route == "/api/bootstrap":
                cfg = load_saved_portal_config()
                self._send_json(
                    {
                        "providers": PROVIDERS,
                        "roles": ROLE_PRESETS,
                        "environment": inspect_environment(cfg["mc_version"]),
                        "config": public_portal_config(cfg),
                    }
                )
                return

            if route == "/api/status":
                self._send_json(session.get_status())
                return

            if route == "/api/default-squad":
                cnt = int((qs.get("count") or ["3"])[0])
                self._send_json({"agents": default_squad_for_count(cnt)})
                return

            self._send_json({"error": "Not found"}, status=404)

        def do_POST(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            route = parsed.path
            body = self._read_json()

            if route == "/api/config":
                saved = save_portal_config(body)
                self._send_json({"ok": True, "config": public_portal_config(saved)})
                return

            if route == "/api/models":
                saved = load_saved_portal_config()
                prov = str(body.get("provider") or saved["provider"])
                base_url = str(body.get("base_url") or "").strip() or None
                key = str(body.get("api_key") or "").strip() or saved.get("api_key", "")
                if body.get("live", True):
                    res = fetch_live_models(prov, base_url=base_url, api_key=key)
                else:
                    cur = get_curated_models(prov)
                    res = {"provider": prov, "recommended": cur, "models": cur, "live_count": 0}
                self._send_json(res)
                return

            if route == "/api/validate-key":
                saved = load_saved_portal_config()
                prov = str(body.get("provider") or saved["provider"])
                base_url = str(body.get("base_url") or "").strip() or None
                key = str(body.get("api_key") or "").strip() or saved.get("api_key", "")
                model = str(body.get("model") or saved["default_model"]).strip()
                res = validate_api_key_and_model(prov, api_key=key, model_id=model, base_url=base_url)
                self._send_json(res)
                return

            if route == "/api/start":
                res = session.start_async(body if body else None)
                self._send_json(res)
                return

            if route == "/api/reload-agents":
                res = session.reload_agents(body if body else None)
                self._send_json(res)
                return

            if route == "/api/stop":
                res = session.stop(save_world=bool(body.get("save_world", True)))
                self._send_json(res)
                return

            if route == "/api/chat":
                res = session.send_chat(
                    message=str(body.get("message") or ""),
                    target=str(body.get("target") or "all"),
                    sender=str(body.get("sender") or "") or None,
                )
                self._send_json(res)
                return

            self._send_json({"error": "Not found"}, status=404)

    return ThreadingHTTPServer((host, port), PortalHandler)


# ------------------------------------------------ Assistente Interativo CLI
def _ask(prompt_text: str, default: str = "") -> str:
    suffix = f" [{default}]" if default else ""
    try:
        ans = input(f"{prompt_text}{suffix}: ").strip()
    except EOFError:
        return default
    return ans if ans else default


def run_interactive_cli(session: GuildSessionManager) -> int:
    """Modo Portal Interativo via Terminal (`--cli`) para Windows PowerShell/CMD, macOS e SSH."""
    cfg = load_saved_portal_config()
    env = inspect_environment(cfg["mc_version"])

    print("\n" + "=" * 74)
    print(" ⛏️  TECHFERNANDES — PORTAL INTERATIVO MINECRAFT AI GUILD (1 A 5 AGENTES)")
    print("=" * 74)
    print(f" Sistema: {env['os']} ({env['platform']}) | Python {env['python']}")
    print(
        f" Node.js: {env['node_version'] or 'AUSENTE (instale Node 20 LTS em nodejs.org)'} | "
        f"Java: {('Java ' + str(env['java_major'])) if env['java_ready'] else 'Será baixado portátil automaticamente'}"
    )
    print("-" * 74)

    # 1. Provedor
    prov_list = list(PROVIDERS.values())
    print("\n[ETAPA 1/4] Escolha o Provedor de IA:")
    for i, p in enumerate(prov_list, start=1):
        mark = " (atual)" if p["id"] == cfg["provider"] else ""
        print(f"  {i}. {p['name']}{mark}")
    cur_p_idx = next((i for i, p in enumerate(prov_list, 1) if p["id"] == cfg["provider"]), 1)
    p_choice = _ask("Número do provedor", str(cur_p_idx))
    chosen_prov = prov_list[max(1, min(len(prov_list), int(p_choice))) - 1]
    cfg["provider"] = chosen_prov["id"]
    cfg["base_url"] = chosen_prov["base_url"] or _ask("Base URL (/v1)", cfg["base_url"])

    if chosen_prov.get("key_url"):
        print(f"  -> Crie/consulte sua chave em: {chosen_prov['key_url']}")
    if chosen_prov.get("requires_key"):
        hint = f" (Enter mantém chave salva { public_portal_config(cfg)['masked_api_key'] })" if cfg.get("api_key") else ""
        try:
            entered = getpass.getpass(f"Cole sua API Key de {chosen_prov['short_name']}{hint}: ").strip()
        except Exception:  # noqa: BLE001
            entered = _ask(f"Cole sua API Key de {chosen_prov['short_name']}{hint}", "")
        if entered:
            cfg["api_key"] = entered

    # 2. Modelo (Free Nemotron & Flash)
    curated = get_curated_models(cfg["provider"])
    print("\n[ETAPA 2/4] Escolha o Modelo Recomendado (Free NVIDIA Nemotron ou Flash):")
    for i, m in enumerate(curated, start=1):
        tag = "GRÁTIS" if m["tier"] == "free" else "FLASH"
        print(f"  {i}. [{tag}] {m['label']}  ({m['id']}) — {m['price']}")
    print(f"  {len(curated) + 1}. Digitar outro ID de modelo manualmente")
    default_m = cfg["default_model"] if cfg["provider"] == load_saved_portal_config()["provider"] else chosen_prov["default_model"]
    m_idx_default = next((i for i, m in enumerate(curated, 1) if m["id"] == default_m), 1)
    m_choice = _ask("Escolha o modelo", str(m_idx_default))
    if m_choice.isdigit() and 1 <= int(m_choice) <= len(curated):
        cfg["default_model"] = curated[int(m_choice) - 1]["id"]
    else:
        cfg["default_model"] = _ask("ID exato do modelo", default_m)

    cfg["fallback_model"] = _ask(
        "Modelo de fallback opcional (Enter aceita padrão)",
        cfg.get("fallback_model") or chosen_prov.get("default_fallback", ""),
    )

    print("  Testando conexão com o modelo escolhido…")
    test_res = validate_api_key_and_model(
        cfg["provider"], cfg.get("api_key", ""), cfg["default_model"], base_url=cfg["base_url"]
    )
    if test_res["ok"]:
        print(f"  ✅ Conectado ({test_res['latency_ms']} ms): \"{test_res['reply']}\"")
    else:
        print(f"  ⚠️ Aviso na validação: {test_res.get('error')}")
        if _ask("Deseja continuar mesmo assim? (s/n)", "s").lower().startswith("n"):
            return 1

    # 3. Quantidade de agentes (1 a 5) e responsabilidades
    print("\n[ETAPA 3/4] Escalação do Esquadrão (1 até 5 agentes):")
    cnt_str = _ask("Quantos agentes deseja iniciar no servidor? (1 a 5)", str(cfg["agent_count"]))
    cnt = max(MIN_AGENTS, min(MAX_AGENTS, int(cnt_str) if cnt_str.isdigit() else 3))
    if cnt != cfg["agent_count"] or not cfg.get("agents"):
        cfg["agents"] = default_squad_for_count(cnt)
    cfg["agent_count"] = cnt

    role_list = list(ROLE_PRESETS.values())
    print("\nPapéis disponíveis:")
    for r_i, r_meta in enumerate(role_list, start=1):
        print(f"  {r_i}. {r_meta['icon']} {r_meta['title']} — {r_meta['summary']}")

    custom_each = _ask("Deseja personalizar nome/responsabilidade de cada agente? (s/n)", "s").lower().startswith("s")
    if custom_each:
        new_agents = []
        base_defaults = cfg["agents"]
        for idx in range(cnt):
            cur_ag = base_defaults[idx] if idx < len(base_defaults) else default_squad_for_count(MAX_AGENTS)[idx]
            print(f"\n  --- Agente {idx + 1} de {cnt} ---")
            name = _ask("  Nome do agente no jogo", cur_ag["name"])
            cur_r_idx = next((i for i, r in enumerate(role_list, 1) if r["id"] == cur_ag["role_id"]), 1)
            r_sel = _ask(f"  Número do papel (1..{len(role_list)})", str(cur_r_idx))
            chosen_role = role_list[max(1, min(len(role_list), int(r_sel) if r_sel.isdigit() else cur_r_idx)) - 1]
            default_resp = (
                cur_ag["custom_responsibility"]
                if chosen_role["id"] == cur_ag["role_id"]
                else chosen_role["default_responsibility"]
            )
            resp = _ask("  Responsabilidade deste agente", default_resp)
            new_agents.append(
                {
                    "name": name,
                    "role_id": chosen_role["id"],
                    "custom_responsibility": resp,
                    "model": "",
                }
            )
        cfg["agents"] = new_agents

    # 4. Jogador & Servidor
    print("\n[ETAPA 4/4] Seu Jogador & Servidor Minecraft:")
    cfg["player_name"] = _ask("Seu Nick no Minecraft (receberá OP automático)", cfg["player_name"])
    cfg["mc_version"] = _ask("Versão do Minecraft (26.4, 26.3 ou 1.21.4)", cfg["mc_version"])
    cfg["server_port"] = int(_ask("Porta do servidor", str(cfg["server_port"])))

    saved = save_portal_config(cfg)
    print("\nIniciando servidor e conectando agentes…")
    boot = session.start_async(saved)
    if not boot.get("ok"):
        print(f"ERRO: {boot.get('error')}")
        return 1

    while True:
        st = session.get_status()
        if st["state"] in ("running", "error"):
            break
        time.sleep(1.0)

    st = session.get_status()
    if st["state"] == "error":
        print(f"\n❌ Falha ao subir sessão: {st['error']}")
        return 1

    conn = st["connection"]
    print("\n" + "=" * 74)
    print(" 🎮 SERVIDOR ONLINE! COMO CONECTAR NO MINECRAFT:")
    print("=" * 74)
    for step in conn["steps_pt"]:
        print(f"  {step}")
    print("-" * 74)
    print(" Comandos interativos neste terminal:")
    print("  • Digite qualquer frase e aperte Enter para falar com os agentes")
    print("  • Use `@Nome mensagem` para falar com um agente específico (ex: `@Atlas minere ferro`)")
    print("  • `/status` mostra vida, posição e tarefa de cada agente")
    print("  • `/stop` salva o mundo (save-all flush) e encerra tudo com segurança")
    print("=" * 74 + "\n")

    seen_chats = len(st["chat"])

    def _printer() -> None:
        nonlocal seen_chats
        while session.state == "running":
            cur = session.get_status()["chat"]
            if len(cur) > seen_chats:
                for msg in cur[seen_chats:]:
                    if msg.get("role") == "agent":
                        print(f"\n💬 [{msg['from']}]: {msg['message']}\n> ", end="", flush=True)
                seen_chats = len(cur)
            time.sleep(1.2)

    threading.Thread(target=_printer, daemon=True).start()

    try:
        while session.state == "running":
            line = input("> ").strip()
            if not line:
                continue
            if line.lower() in ("/stop", "/quit", "/exit", "sair"):
                break
            if line.lower() == "/status":
                for a in session.get_status()["agents"]:
                    pos = f"({a['pos']['x']}, {a['pos']['y']}, {a['pos']['z']})" if a.get("pos") else "—"
                    print(
                        f"  {a['icon']} {a['name']} [{a['role_title']}] "
                        f"{'ONLINE' if a['online'] else 'AGUARDANDO'} | HP={a['health']} | Pos={pos} | Ação={a['action']}"
                    )
                continue
            if line.lower() == "/connect":
                for step in session.connection_guide()["steps_pt"]:
                    print(" ", step)
                continue
            target = "all"
            msg_body = line
            if line.startswith("@") and " " in line:
                cand, rest = line[1:].split(" ", 1)
                target = cand
                msg_body = rest
            session.send_chat(msg_body, target=target, sender=saved["player_name"])
    except (KeyboardInterrupt, EOFError):
        print()
    finally:
        session.stop(save_world=True)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m orchestrator.portal",
        description="Portal Interativo Windows & macOS — Minecraft AI Guild (1 a 5 Agentes)",
    )
    parser.add_argument("--cli", action="store_true", help="Usa o assistente interativo no terminal em vez do Portal Web")
    parser.add_argument("--host", default="127.0.0.1", help="Host HTTP do Portal Web (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8090, help="Porta inicial do Portal Web (default: 8090)")
    parser.add_argument("--no-browser", action="store_true", help="Não abre o navegador automaticamente")
    parser.add_argument("--self-test", action="store_true", help="Executa auto-teste rápido do Portal e encerra")
    args = parser.parse_args(argv)

    os.environ.setdefault("NO_PROXY", "127.0.0.1,localhost")
    os.environ.setdefault("no_proxy", "127.0.0.1,localhost")
    session = GuildSessionManager()

    if args.self_test:
        env = inspect_environment()
        httpd = make_portal_http_server(session, host="127.0.0.1", port=0)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        import urllib.request

        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f"http://127.0.0.1:{port}/api/bootstrap", timeout=5) as r:
            boot = json.loads(r.read().decode("utf-8"))
        httpd.shutdown()
        httpd.server_close()
        assert "openrouter" in boot["providers"]
        assert len(boot["roles"]) >= 6
        print(f"Portal self-test OK ({env['os']} · Python {env['python']} · porta {port})")
        return 0

    if args.cli:
        return run_interactive_cli(session)

    port = _find_portal_port(args.port)
    httpd = make_portal_http_server(session, host=args.host, port=port)
    url = f"http://{args.host}:{port}"

    print("\n" + "=" * 72)
    print(" ⛏️  TECHFERNANDES — PORTAL INTERATIVO MINECRAFT AI GUILD")
    print("=" * 72)
    print(f" 🌐 Portal aberto em: {url}")
    print(" 💡 Configure sua API Key (OpenRouter Free Nemotron / DeepSeek 4.1 Flash / Gemini),")
    print("    escolha de 1 a 5 agentes + responsabilidades, suba o servidor e converse ao vivo!")
    print(" ⏹  Pressione Ctrl+C neste terminal quando quiser salvar o mundo e encerrar tudo.")
    print("=" * 72 + "\n")

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    stop_event = threading.Event()

    def _handle_sig(_sig: int, _frame: Any) -> None:
        stop_event.set()

    signal.signal(signal.SIGINT, _handle_sig)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_sig)

    srv_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    srv_thread.start()

    try:
        while not stop_event.is_set():
            time.sleep(0.4)
    except KeyboardInterrupt:
        pass
    finally:
        print("\nEncerrando Portal e salvando servidor Minecraft (se ativo)…")
        session.stop(save_world=True)
        httpd.shutdown()
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
