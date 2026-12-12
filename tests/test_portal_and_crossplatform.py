"""Testes automatizados do Portal Interativo (1 a 5 Agentes) e Camada Multiplataforma (Windows/macOS)."""
from __future__ import annotations

import json
import os
import subprocess
import threading
import unittest
import urllib.request
from pathlib import Path
from tempfile import TemporaryDirectory

from orchestrator.guild_session import (
    ROLE_PRESETS,
    GuildSessionManager,
    default_squad_for_count,
    generate_runtime_profiles,
    normalize_portal_config,
    public_portal_config,
)
from orchestrator.model_catalog import PROVIDERS, get_curated_models
from orchestrator.portal import make_portal_http_server
from orchestrator.toolchain import (
    create_tar_gz,
    extract_tar_archive,
    inspect_environment,
    needs_viaproxy,
    popen_session_kwargs,
    require_node_binary,
    required_java_major,
)

ROOT = Path(__file__).resolve().parent.parent


class PortalAndCrossPlatformTests(unittest.TestCase):
    def test_cross_platform_toolchain_helpers_and_tar(self) -> None:
        kwargs = popen_session_kwargs()
        self.assertIsInstance(kwargs, dict)
        self.assertEqual(required_java_major("26.4"), 25)
        self.assertEqual(required_java_major("1.21.4"), 21)
        self.assertTrue(needs_viaproxy("26.4"))
        self.assertFalse(needs_viaproxy("1.21.4"))

        env = inspect_environment("26.4")
        self.assertIn(env["os"], ("Windows", "macOS", "Linux"))
        self.assertTrue(env["node_ready"])

        with TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            src = tpath / "world"
            src.mkdir()
            (src / "level.txt").write_text("seed=42\n", encoding="utf-8")
            arch = tpath / "world.tar.gz"
            create_tar_gz(src, arch, arcname="world")
            out = tpath / "extracted"
            extract_tar_archive(arch, out)
            self.assertEqual((out / "world" / "level.txt").read_text(encoding="utf-8"), "seed=42\n")

    def test_curated_models_highlight_free_nemotron_and_deepseek_flash(self) -> None:
        self.assertIn("openrouter", PROVIDERS)
        self.assertIn("gemini", PROVIDERS)
        self.assertIn("openai", PROVIDERS)

        or_models = get_curated_models("openrouter")
        ids = [m["id"] for m in or_models]
        self.assertTrue(any("nemotron" in mid and mid.endswith(":free") for mid in ids))
        self.assertIn("deepseek/deepseek-v4.1-flash", ids)

        gem_models = get_curated_models("gemini")
        self.assertTrue(any("flash" in m["id"] for m in gem_models))

    def test_dynamic_squad_supports_1_to_5_agents_with_custom_responsibilities(self) -> None:
        for count in range(1, 6):
            squad = default_squad_for_count(count)
            self.assertEqual(len(squad), count)
            self.assertEqual(len({a["name"] for a in squad}), count)

        # Clampa valores fora de 1..5 e sanitiza nomes duplicados / colisão com o jogador
        cfg = normalize_portal_config(
            {
                "provider": "openrouter",
                "api_key": "sk-or-v1-secret123456",
                "default_model": "nvidia/nemotron-3.5-lightning:free",
                "player_name": "Atlas",
                "agent_count": 4,
                "agents": [
                    {"name": "Atlas", "role_id": "minerador_ferreiro", "custom_responsibility": "Minerar diamantes"},
                    {"name": "Flora", "role_id": "agronoma_nutricionista", "custom_responsibility": "Plantar trigo e assar pães"},
                    {"name": "Thor", "role_id": "guarda_costas", "custom_responsibility": "Proteger o jogador na caverna"},
                    {"name": "Luna", "role_id": "personalizado", "custom_responsibility": "Construir farol no morro", "model": "deepseek/deepseek-v4.1-flash"},
                ],
            }
        )
        self.assertEqual(cfg["agent_count"], 4)
        agent_names = [a["name"] for a in cfg["agents"]]
        self.assertNotIn("Atlas", agent_names)  # evitou colisão com o nick humano `Atlas`
        self.assertEqual(len(set(agent_names)), 4)

        # Nunca vaza chave crua na versão pública enviada ao navegador
        pub = public_portal_config(cfg)
        self.assertNotIn("api_key", pub)
        self.assertTrue(pub["has_api_key"])
        self.assertNotIn("secret123456", pub["masked_api_key"])

        with TemporaryDirectory() as tmp:
            written = generate_runtime_profiles(cfg, out_dir=Path(tmp))
            self.assertEqual(len(written), 4)
            p0 = json.loads(written[0].read_text(encoding="utf-8"))
            p3 = json.loads(written[3].read_text(encoding="utf-8"))
            self.assertEqual(p0["model"], "openrouter/nvidia/nemotron-3.5-lightning:free")
            self.assertEqual(p3["model"], "openrouter/deepseek/deepseek-v4.1-flash")
            self.assertIn("Minerar diamantes", p0["conversing"])
            self.assertIn("Construir farol no morro", p3["autonomous_goal"])

    def test_personal_bed_assignment_handles_custom_roster_and_human_nick(self) -> None:
        node = str(require_node_binary())
        env = os.environ.copy()
        env["MINDCRAFT_HUMAN_PLAYER"] = "MeuNick"
        env["MINDCRAFT_AGENT_ROSTER"] = "Thor,Luna,Gaia,Bolt,Nyx"
        script = f"""
        import {{ getPersonalBedSpec }} from '{(ROOT / "mindcraft/src/agent/library/skills.js").as_posix()}';
        const humanBed = getPersonalBedSpec('MeuNick');
        const beds = ['Thor', 'Luna', 'Gaia', 'Bolt', 'Nyx'].map(n => getPersonalBedSpec(n).bedItem);
        console.log(JSON.stringify({{ humanBed: humanBed.bedItem, uniqueAgentBeds: new Set(beds).size, beds }}));
        """
        out = subprocess.check_output(
            [node, "--input-type=module", "-e", script],
            cwd=ROOT / "mindcraft",
            env=env,
            text=True,
        ).strip()
        res = json.loads(out.splitlines()[-1])
        self.assertEqual(res["humanBed"], "red_bed")
        self.assertEqual(res["uniqueAgentBeds"], 5)

    def test_portal_http_endpoints_and_interactive_chat_inbox(self) -> None:
        session = GuildSessionManager()
        httpd = make_portal_http_server(session, host="127.0.0.1", port=0)
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(f"http://127.0.0.1:{port}/", timeout=5) as resp_html:
                html = resp_html.read().decode("utf-8")
            self.assertIn("Configure de 1 até 5 Agentes", html)

            with opener.open(f"http://127.0.0.1:{port}/api/bootstrap", timeout=5) as resp_boot:
                boot = json.loads(resp_boot.read().decode("utf-8"))
            self.assertIn("openrouter", boot["providers"])
            self.assertEqual(len(boot["roles"]), len(ROLE_PRESETS))

            with opener.open(f"http://127.0.0.1:{port}/api/status", timeout=5) as resp_st:
                st = json.loads(resp_st.read().decode("utf-8"))
            self.assertEqual(st["state"], "stopped")
            self.assertIn("localhost:", st["connection"]["local_address"])
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
