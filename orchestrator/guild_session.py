"""Gerenciador de configuração (1 a 5 agentes) e sessão ao vivo do Portal Multiplataforma.

Permite configurar de **1 até 5 agentes** autônomos e interativos no Minecraft,
definir a responsabilidade de cada um (papéis especialistas + instruções livres),
subir o servidor Minecraft + ViaProxy + MindCraft no Windows ou macOS, conversar
com os agentes em tempo real (pelo Portal Web, pelo terminal CLI ou dentro do jogo)
e encerrar tudo salvando o mundo com segurança.

Nota de protocolo (`AGENTS.md`):
  Os perfis gerados em tempo de execução moram em `runs/portal/profiles/`, mantendo
  `infra/config/experiment.yaml`, `profiles/*.json` e `profiles/guild/*.json` 100% intactos.
"""
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any

from rcon.source import Client as RconClient

from .config import ROOT, api_key
from .model_catalog import PROVIDERS
from .toolchain import (
    IS_WINDOWS,
    detect_lan_ip,
    ensure_mindcraft,
    ensure_minecraft_server_jar,
    ensure_viaproxy_jar,
    find_or_install_java,
    needs_viaproxy,
    popen_session_kwargs,
    require_node_binary,
    required_java_major,
    sync_mindcraft_overrides,
    terminate_process_tree,
)

MIN_AGENTS = 1
MAX_AGENTS = 5

PORTAL_STATE_DIR = ROOT / "runs" / "portal"
PORTAL_PROFILES_DIR = PORTAL_STATE_DIR / "profiles"
PORTAL_SERVER_DIR = PORTAL_STATE_DIR / "server"
SECRETS_CONFIG_PATH = ROOT / ".secrets" / "portal_config.json"

DONE_RE = re.compile(r"Done \([0-9.,]+s\)!")
SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9_]{3,16}$")

DEFAULT_AGENT_NAMES = ["Antigravity", "Atlas", "Flora", "Orion", "Iris"]

ROLE_PRESETS: dict[str, dict[str, Any]] = {
    "pioneiro_geral": {
        "id": "pioneiro_geral",
        "title": "Pioneiro Completo (Autossuficiente)",
        "icon": "🧭",
        "summary": "Faz de tudo: coleta madeira, minera ferro, cria ferramentas, caça/planta comida, constrói abrigo e dorme à noite.",
        "default_responsibility": (
            "Coletar madeira de árvores inteiras, minerar carvão e ferro em escadaria segura, "
            "forjar ferramentas/armadura, garantir comida assada, construir um abrigo bonito com cama e atender o jogador."
        ),
        "specialist_commands": (
            "Use `!collectBlocks`, `!mineResourcesExpedition(8)`, `!forgeTeamGear()`, "
            "`!huntFoodDaytime(4)`, `!craftRecipe`, `!smeltItem` e `!goToBed()` à noite."
        ),
        "hunting": True,
    },
    "arquiteto_construtor": {
        "id": "arquiteto_construtor",
        "title": "Arquiteto, Construtor & Paisagista",
        "icon": "🏡",
        "summary": "Constrói e amplia a casa espaçosa, colhe madeira limpa sem folhas voando e mantém o terreno organizado sem pilares.",
        "default_responsibility": (
            "Construir e organizar a base/casa espaçosa, colher árvores inteiras sem deixar copas flutuantes, "
            "remover pilares 1x1 feios do terreno e abastecer os baús de madeira e blocos de construção."
        ),
        "specialist_commands": (
            "Priorize `!cleanFloatingCanopiesAndTerrain(40)`, `!equipBestFromGuildChests()`, "
            "`!collectBlocks` (árvores inteiras), `!placeHere` e `!putInChest`."
        ),
        "hunting": False,
    },
    "minerador_ferreiro": {
        "id": "minerador_ferreiro",
        "title": "Mestre Minerador & Ferreiro",
        "icon": "⛏️",
        "summary": "Abre minas em escadaria segura atrás de carvão, ferro e diamante e forja picaretas, espadas, escudos e armaduras.",
        "default_responsibility": (
            "Minerar carvão, ferro, cobre, ouro e diamante em escadaria segura (nunca cavar reto para baixo) "
            "e fundir/forjar picaretas, espadas, escudos e armaduras completas para toda a equipe e para o jogador."
        ),
        "specialist_commands": (
            "Priorize `!mineResourcesExpedition(10)` e `!forgeTeamGear()`, depositando equipamentos extras "
            "nos baús para os colegas e para o jogador."
        ),
        "hunting": False,
    },
    "agronoma_nutricionista": {
        "id": "agronoma_nutricionista",
        "title": "Agrônoma, Jardineira & Chef",
        "icon": "🌾",
        "summary": "Cria e cultiva hortas irrigadas, faz pães, colhe frutas, assa carnes e nunca deixa ninguém passar fome.",
        "default_responsibility": (
            "Criar e cultivar horta irrigada de trigo/cenoura/batata, acelerar plantio com bone_meal, "
            "assar carnes e pães e manter os baús sempre cheios de comida pronta para todos."
        ),
        "specialist_commands": (
            "Priorize `!buildCommunityFarm`, `!huntFoodDaytime(6)`, `!smeltItem`, `!craftRecipe('bread', ...)` "
            "e `!putInChest` para estocar alimentos."
        ),
        "hunting": True,
    },
    "sentinela_explorador": {
        "id": "sentinela_explorador",
        "title": "Guarda-Florestal, Sentinela & Explorador",
        "icon": "🛡️",
        "summary": "Protege o perímetro contra monstros, ilumina arredores com tochas e explora recursos externos (areia, argila, carvão).",
        "default_responsibility": (
            "Patrulhar e iluminar o perímetro da base contra monstros, proteger os colegas e o jogador, "
            "e explorar os arredores coletando areia, argila, couro, lã e minérios superficiais."
        ),
        "specialist_commands": (
            "Priorize `!equipBestFromGuildChests()`, `!patrolAndLightPerimeter`, `!attack` contra monstros hostis "
            "e `!collectBlocks` para areia/argila/carvão."
        ),
        "hunting": False,
    },
    "quartermaster_artesa": {
        "id": "quartermaster_artesa",
        "title": "Quartermaster de Baús, Camas & Artesã",
        "icon": "📦",
        "summary": "Fabrica camas individuais para cada agente e jogador, organiza Baús Duplos por categoria, faz vidro, livros e decoração.",
        "default_responsibility": (
            "Garantir que todos os agentes e o jogador tenham camas individuais instaladas para dormir à noite, "
            "organizar os Baús Duplos por categoria (minérios, equipamentos, comida, madeira) e produzir vidro, tochas e decoração."
        ),
        "specialist_commands": (
            "Priorize `!craftGuildComfortAndBeds`, `!organizeGuildDoubleChests()`, `!craftRecipe` e `!smeltItem('sand', ...)`."
        ),
        "hunting": False,
    },
    "guarda_costas": {
        "id": "guarda_costas",
        "title": "Escolta & Parceiro Direto do Jogador",
        "icon": "🤝",
        "summary": "Acompanha o jogador humano de perto nas aventuras, defende contra mobs, ajuda a minerar/coletar e entrega itens pedidos.",
        "default_responsibility": (
            "Acompanhar o jogador humano nas expedições quando ele estiver online, proteger contra qualquer monstro próximo, "
            "entregar ferramentas/comida solicitadas com `!givePlayer` e ajudar imediatamente nas ordens do chat."
        ),
        "specialist_commands": (
            "Priorize `!equipBestFromGuildChests()`, `!followPlayer`, `!givePlayer`, `!defendSelf` e comandos pedidos pelo jogador."
        ),
        "hunting": False,
    },
    "personalizado": {
        "id": "personalizado",
        "title": "Responsabilidade 100% Personalizada",
        "icon": "✨",
        "summary": "Você define livremente no campo de responsabilidade exatamente o que este agente deve fazer no mundo.",
        "default_responsibility": (
            "Seguir fielmente a missão personalizada definida pelo jogador, colaborar com a equipe e dormir à noite."
        ),
        "specialist_commands": (
            "Use os comandos reais `!commandName(...)` do MindCraft mais adequados à sua missão personalizada."
        ),
        "hunting": False,
    },
}


def default_squad_for_count(count: int) -> list[dict[str, Any]]:
    """Retorna uma escalação padrão equilibrada para `1` até `5` agentes."""
    n = max(MIN_AGENTS, min(MAX_AGENTS, int(count)))
    if n == 1:
        roles = ["pioneiro_geral"]
    elif n == 2:
        roles = ["arquiteto_construtor", "minerador_ferreiro"]
    elif n == 3:
        roles = ["arquiteto_construtor", "minerador_ferreiro", "agronoma_nutricionista"]
    elif n == 4:
        roles = [
            "arquiteto_construtor",
            "minerador_ferreiro",
            "agronoma_nutricionista",
            "sentinela_explorador",
        ]
    else:
        roles = [
            "arquiteto_construtor",
            "minerador_ferreiro",
            "agronoma_nutricionista",
            "sentinela_explorador",
            "quartermaster_artesa",
        ]

    squad: list[dict[str, Any]] = []
    for idx in range(n):
        role_id = roles[idx]
        preset = ROLE_PRESETS[role_id]
        squad.append(
            {
                "name": DEFAULT_AGENT_NAMES[idx],
                "role_id": role_id,
                "custom_responsibility": preset["default_responsibility"],
                "model": "",  # vazio = herda o modelo padrão escolhido no Portal
            }
        )
    return squad


def sanitize_agent_name(raw: str, fallback: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_]", "", (raw or "").strip())
    if len(cleaned) < 3:
        cleaned = fallback
    return cleaned[:16]


def mask_secret(secret: str) -> str:
    s = (secret or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "*" * len(s)
    return f"{s[:6]}…{s[-4:]}"


def default_portal_config() -> dict[str, Any]:
    env_key = api_key(required=False) or ""
    has_sitio_world = (ROOT / "runs" / "coop_26_3" / "server" / "world" / "level.dat").is_file()
    return {
        "provider": "openrouter",
        "base_url": PROVIDERS["openrouter"]["base_url"],
        "api_key": env_key,
        "default_model": PROVIDERS["openrouter"]["default_model"],
        "fallback_model": PROVIDERS["openrouter"]["default_fallback"],
        "player_name": "Jogador",
        "mc_version": "26.4.1",
        "server_port": 25555,
        "ram_mb": 4096,
        "difficulty": "normal",
        "world_mode": "sitio_coop" if has_sitio_world else "persistent_portal",
        "world_seed": "",
        "night_sleep": True,
        "keep_inventory": True,
        "agent_count": 3,
        "agents": default_squad_for_count(3),
    }


def normalize_portal_config(raw: dict[str, Any], existing: dict[str, Any] | None = None) -> dict[str, Any]:
    """Normaliza e valida toda a configuração do Portal (1..5 agentes, portas, chave)."""
    base = dict(existing or default_portal_config())
    provider = str(raw.get("provider") or base["provider"]).strip().lower()
    if provider not in PROVIDERS:
        provider = "custom"
    prov_meta = PROVIDERS[provider]

    base_url = str(raw.get("base_url") or "").strip()
    if not base_url or (provider != "custom" and raw.get("provider") and raw.get("provider") != existing.get("provider") if existing else False):
        base_url = prov_meta["base_url"] or base_url

    # Preserva a chave já salva caso o front-end envie string vazia ou mascarada
    incoming_key = raw.get("api_key")
    if incoming_key is None or "…" in str(incoming_key):
        final_key = base.get("api_key", "")
    elif str(incoming_key).strip() == "" and raw.get("keep_existing_key", True) and base.get("api_key"):
        final_key = base.get("api_key", "")
    else:
        final_key = str(incoming_key).strip()

    default_model = str(raw.get("default_model") or base.get("default_model") or prov_meta["default_model"]).strip()
    fallback_model = str(
        raw.get("fallback_model")
        if raw.get("fallback_model") is not None
        else base.get("fallback_model", prov_meta["default_fallback"])
    ).strip()

    player_name = sanitize_agent_name(str(raw.get("player_name") or base.get("player_name") or "Jogador"), "Jogador")
    mc_version = str(raw.get("mc_version") or base.get("mc_version") or "26.4.1").strip()
    server_port = max(1025, min(65000, int(raw.get("server_port") or base.get("server_port") or 25555)))
    ram_mb = max(1536, min(16384, int(raw.get("ram_mb") or base.get("ram_mb") or 4096)))
    difficulty = str(raw.get("difficulty") or base.get("difficulty") or "normal").strip().lower()
    if difficulty not in ("peaceful", "easy", "normal", "hard"):
        difficulty = "normal"

    world_mode = str(raw.get("world_mode") or base.get("world_mode") or "persistent_portal").strip()
    if world_mode not in ("persistent_portal", "new_world", "sitio_coop"):
        world_mode = "persistent_portal"

    world_seed = str(raw.get("world_seed") if raw.get("world_seed") is not None else base.get("world_seed", "")).strip()
    night_sleep = bool(raw.get("night_sleep", base.get("night_sleep", True)))
    keep_inventory = bool(raw.get("keep_inventory", base.get("keep_inventory", True)))

    agent_count = max(MIN_AGENTS, min(MAX_AGENTS, int(raw.get("agent_count") or base.get("agent_count") or 3)))
    raw_agents = raw.get("agents") if isinstance(raw.get("agents"), list) else base.get("agents", [])
    defaults_for_n = default_squad_for_count(MAX_AGENTS)

    used_names = {player_name.lower()}
    agents: list[dict[str, Any]] = []
    for idx in range(agent_count):
        src = raw_agents[idx] if idx < len(raw_agents) and isinstance(raw_agents[idx], dict) else defaults_for_n[idx]
        role_id = str(src.get("role_id") or defaults_for_n[idx]["role_id"]).strip()
        if role_id not in ROLE_PRESETS:
            role_id = "personalizado"
        preset = ROLE_PRESETS[role_id]

        cand_name = sanitize_agent_name(str(src.get("name") or DEFAULT_AGENT_NAMES[idx]), DEFAULT_AGENT_NAMES[idx])
        if cand_name.lower() in used_names:
            cand_name = sanitize_agent_name(f"{cand_name}_{idx + 1}", f"Agente{idx + 1}")
        used_names.add(cand_name.lower())

        resp = str(src.get("custom_responsibility") or "").strip() or preset["default_responsibility"]
        ag_model = str(src.get("model") or "").strip()
        agents.append(
            {
                "name": cand_name,
                "role_id": role_id,
                "role_title": preset["title"],
                "custom_responsibility": resp,
                "model": ag_model,
            }
        )

    return {
        "provider": provider,
        "base_url": base_url,
        "api_key": final_key,
        "default_model": default_model,
        "fallback_model": fallback_model,
        "player_name": player_name,
        "mc_version": mc_version,
        "server_port": server_port,
        "ram_mb": ram_mb,
        "difficulty": difficulty,
        "world_mode": world_mode,
        "world_seed": world_seed,
        "night_sleep": night_sleep,
        "keep_inventory": keep_inventory,
        "agent_count": agent_count,
        "agents": agents,
    }


def load_saved_portal_config() -> dict[str, Any]:
    cfg = default_portal_config()
    if SECRETS_CONFIG_PATH.is_file():
        try:
            saved = json.loads(SECRETS_CONFIG_PATH.read_text(encoding="utf-8"))
            cfg = normalize_portal_config(saved, cfg)
        except Exception:  # noqa: BLE001
            pass
    if not cfg.get("api_key"):
        cfg["api_key"] = api_key(required=False) or ""
    return cfg


def save_portal_config(cfg: dict[str, Any]) -> dict[str, Any]:
    normalized = normalize_portal_config(cfg, load_saved_portal_config())
    SECRETS_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    SECRETS_CONFIG_PATH.write_text(
        json.dumps(normalized, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    if not IS_WINDOWS:
        try:
            SECRETS_CONFIG_PATH.chmod(0o600)
        except OSError:
            pass
    return normalized


def public_portal_config(cfg: dict[str, Any]) -> dict[str, Any]:
    """Versão segura para enviar à interface Web (mascara a API Key)."""
    out = dict(cfg)
    raw_key = str(out.pop("api_key", "") or "")
    out["has_api_key"] = bool(raw_key)
    out["masked_api_key"] = mask_secret(raw_key)
    return out


# ------------------------------------------- Geração dinâmica de 1 a 5 perfis
def build_agent_profile_dict(
    agent_cfg: dict[str, Any],
    squad: list[dict[str, Any]],
    portal_cfg: dict[str, Any],
) -> dict[str, Any]:
    """Constrói o JSON completo do MindCraft para um agente (`1..5`) com seu papel."""
    name = agent_cfg["name"]
    role_id = agent_cfg["role_id"]
    preset = ROLE_PRESETS.get(role_id, ROLE_PRESETS["personalizado"])
    responsibility = agent_cfg["custom_responsibility"]
    chosen_model = (agent_cfg.get("model") or portal_cfg["default_model"]).strip()
    if not chosen_model.startswith("openrouter/"):
        model_ref = f"openrouter/{chosen_model}"
    else:
        model_ref = chosen_model

    player_name = portal_cfg["player_name"]
    night_sleep = bool(portal_cfg.get("night_sleep", True))
    is_sitio = portal_cfg.get("world_mode") == "sitio_coop"

    teammates = [a for a in squad if a["name"] != name]
    if teammates:
        roster_desc = ", ".join(
            f"{a['name']} ({ROLE_PRESETS.get(a['role_id'], ROLE_PRESETS['personalizado'])['title']})"
            for a in teammates
        )
        team_clause = f"vivendo e cooperando com seus colegas de IA [{roster_desc}] e com o parceiro humano `{player_name}`"
    else:
        team_clause = f"atuando como o agente companheiro principal do parceiro humano `{player_name}`"

    sleep_rule = (
        "1. SE ANOITECEU, HORA DE DORMIR: assim que anoitecer (`TimeOfDay >= 12545`), interrompa tarefas externas e "
        "vá dormir em uma cama disponível (`!goToBed()`) para eliminar Phantoms — NUNCA empilhe blocos/pilares 1x1 para atacar Phantoms!"
        if night_sleep
        else "1. SEGURANÇA NOTURNA: à noite, mantenha iluminação com tochas, evite pilares 1x1 no cenário e proteja a base."
    )

    autonomous_goal = (
        f"{preset['title'].upper()} — RESPONSABILIDADE PRINCIPAL: {responsibility} "
        f"{'Se anoitecer (TimeOfDay >= 12545), durma imediatamente com !goToBed(). ' if night_sleep else ''}"
        f"Nunca deixe árvores pela metade nem pilares 1x1 poluindo o cenário. {preset['specialist_commands']}"
    )

    conversing = (
        f"Você é {name}, especialista '{preset['title']}' no Minecraft {portal_cfg['mc_version']}, {team_clause}.\n"
        f"$SELF_PROMPT\n"
        f"SUA RESPONSABILIDADE DEFINIDA PELO JOGADOR:\n"
        f"- {responsibility}\n"
        f"- {preset['specialist_commands']}\n"
        f"DIRETRIZES DE CONVIVÊNCIA E INTERATIVIDADE:\n"
        f"{sleep_rule}\n"
        f"2. CENÁRIO LIMPO E ORGANIZADO: colha árvores inteiras sem deixar folhas flutuando, jamais construa pilares verticais inúteis, "
        f"cave minas apenas em escadaria (nunca reto sob os próprios pés) e organize itens excedentes nos baús da equipe.\n"
        f"3. INTERAÇÃO EM PORTUGUÊS: responda SEMPRE ao jogador `{player_name}` e aos colegas em Português do Brasil natural, amigável e conciso "
        f"(1 a 2 frases) ANTES de emitir seu comando real `!commandName(...)` (ou apenas converse se for uma pergunta pura sem pedido de ação).\n"
        f"- Nunca finja executar ações apenas no texto: para agir no mundo, inclua sempre um comando real válido da seção COMMAND DOCS.\n"
        f"{'- Você está no mundo Sítio Grande com Casa Espaçosa, Horta Cercada e Baús Duplos compartilhados.' if is_sitio else ''}\n"
        f"Memória resumida: '$MEMORY'\n"
        f"$STATS\n$INVENTORY\n$COMMAND_DOCS\n$EXAMPLES\n"
        f"Início da Conversa:"
    )

    saving_memory = (
        f"Você é {name} ({preset['title']}). Atualize sua memória (máx. 1000 caracteres) guardando coordenadas importantes "
        f"(casa/base, baús, cama, mina, horta), pedidos recentes de `{player_name}` e seu progresso atual na missão: "
        f"'{responsibility[:180]}'. Responda apenas com o texto puro da memória:\n"
        f"Memória anterior: '$MEMORY'\nConversa recente:\n$TO_SUMMARIZE\nNova memória consolidada:"
    )

    return {
        "name": name,
        "model": model_ref,
        "cooldown": 900,
        "role_id": role_id,
        "guild_role": f"{preset['title']} — {responsibility[:140]}",
        "autonomous_goal": autonomous_goal,
        "modes": {
            "self_preservation": True,
            "night_sleep": night_sleep,
            "unstuck": True,
            "cowardice": False,
            "self_defense": True,
            "hunting": bool(preset.get("hunting", False)),
            "item_collecting": True,
            "torch_placing": True,
            "elbow_room": True,
            "idle_staring": False,
            "cheat": False,
        },
        "conversing": conversing,
        "saving_memory": saving_memory,
    }


def generate_runtime_profiles(portal_cfg: dict[str, Any], out_dir: Path | None = None) -> list[Path]:
    """Gera de 1 a 5 arquivos `.json` de perfil em `runs/portal/profiles/`."""
    target_dir = out_dir or PORTAL_PROFILES_DIR
    target_dir.mkdir(parents=True, exist_ok=True)
    for stale in target_dir.glob("*.json"):
        stale.unlink(missing_ok=True)

    squad = portal_cfg["agents"][: portal_cfg["agent_count"]]
    written: list[Path] = []
    for idx, ag in enumerate(squad, start=1):
        prof = build_agent_profile_dict(ag, squad, portal_cfg)
        p = target_dir / f"{idx:02d}_{ag['name'].lower()}.json"
        p.write_text(json.dumps(prof, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        written.append(p)
    return written


def _prepare_bot_directories(agent_names: list[str]) -> None:
    """Garante `execTemplate.js`, `lintTemplate.js` e `.adaptive_move` em `mindcraft/bots/<Name>/`."""
    bots_root = ROOT / "mindcraft" / "bots"
    if not bots_root.is_dir():
        return
    for bname in agent_names:
        bdir = bots_root / bname
        bdir.mkdir(parents=True, exist_ok=True)
        (bdir / ".adaptive_move").write_text("1\n", encoding="utf-8")
        for tpl in ("execTemplate.js", "lintTemplate.js"):
            dst = bdir / tpl
            if dst.is_file():
                continue
            for src in (bots_root / tpl, bots_root / "Antigravity" / tpl):
                if src.is_file():
                    shutil.copy2(src, dst)
                    break


def _is_port_open(host: str, port: int) -> bool:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(0.5)
            return s.connect_ex((host, port)) == 0
    except OSError:
        return False


def _find_free_port(start: int, exclude: set[int] | None = None) -> int:
    blocked = exclude or set()
    for p in range(start, start + 60):
        if p in blocked:
            continue
        if not _is_port_open("127.0.0.1", p):
            return p
    return start


# ---------------------------------------------------- Gerenciador de Sessão
class GuildSessionManager:
    """Controla o ciclo de vida completo do servidor Minecraft + ViaProxy + 1..5 Agentes."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.state: str = "stopped"  # stopped | starting | running | stopping | error
        self.phase: str = "Aguardando início pelo Portal"
        self.error: str | None = None
        self.started_at: float | None = None
        self.active_config: dict[str, Any] | None = None

        self._server_proc: subprocess.Popen[Any] | None = None
        self._viaproxy_proc: subprocess.Popen[Any] | None = None
        self._bots_proc: subprocess.Popen[Any] | None = None
        self._server_log_fh: Any = None
        self._viaproxy_log_fh: Any = None
        self._rcon_port: int = 25556
        self._rcon_password: str = ""
        self._viaproxy_port: int | None = None
        self._mindserver_port: int = 8055
        self._workdir: Path = PORTAL_SERVER_DIR

        self._logs: deque[str] = deque(maxlen=260)
        self._chat_history: deque[dict[str, Any]] = deque(maxlen=160)
        self._outbox_offset: int = 0

    def log(self, message: str) -> None:
        stamp = time.strftime("%H:%M:%S")
        line = f"[{stamp}] {message}"
        with self._lock:
            self._logs.append(line)
        print(line, flush=True)

    # ------------------------------------------------------------ lifecycle
    def start_async(self, raw_cfg: dict[str, Any] | None = None) -> dict[str, Any]:
        with self._lock:
            if self.state in ("starting", "running"):
                return {"ok": False, "error": f"Sessão já está em estado '{self.state}'."}
            self.state = "starting"
            self.error = None
            self.phase = "Validando configuração…"

        cfg = save_portal_config(raw_cfg or load_saved_portal_config())
        prov = PROVIDERS.get(cfg["provider"], PROVIDERS["custom"])
        if prov.get("requires_key") and not cfg.get("api_key"):
            with self._lock:
                self.state = "error"
                self.error = f"API Key obrigatória para {prov['short_name']}. Preencha sua chave na Etapa 1."
                self.phase = self.error
            return {"ok": False, "error": self.error}

        self.active_config = cfg
        t = threading.Thread(target=self._boot_worker, args=(cfg,), daemon=True)
        t.start()
        return {"ok": True, "state": "starting"}

    def _set_phase(self, text: str) -> None:
        with self._lock:
            self.phase = text
        self.log(text)

    def _resolve_server_workdir(self, cfg: dict[str, Any]) -> Path:
        coop_world = ROOT / "runs" / "coop_26_3" / "server"
        if cfg["world_mode"] == "sitio_coop" and (coop_world / "world" / "level.dat").is_file():
            return coop_world
        workdir = PORTAL_SERVER_DIR
        workdir.mkdir(parents=True, exist_ok=True)
        if cfg["world_mode"] == "new_world" and (workdir / "world").is_dir():
            backup_name = f"world_backup_{time.strftime('%Y%m%d_%H%M%S')}"
            shutil.move(str(workdir / "world"), str(workdir / backup_name))
            self.log(f"Mundo anterior arquivado em runs/portal/server/{backup_name}")
        return workdir

    def _boot_worker(self, cfg: dict[str, Any]) -> None:
        try:
            mc_ver = cfg["mc_version"]
            port = int(cfg["server_port"])
            use_vp = needs_viaproxy(mc_ver)

            # 1. Toolchain & Jars
            self._set_phase(f"[1/5] Verificando Java {required_java_major(mc_ver)}, Node.js e MindCraft…")
            java_srv = find_or_install_java(
                min_major=required_java_major(mc_ver),
                auto_download=True,
                progress_cb=self.log,
            )
            node_bin = require_node_binary()
            ensure_mindcraft(progress_cb=self.log)

            self._set_phase(f"[2/5] Verificando server-{mc_ver}.jar oficial da Mojang…")
            srv_jar = ensure_minecraft_server_jar(mc_ver, progress_cb=self.log)
            vp_jar = ensure_viaproxy_jar(progress_cb=self.log) if use_vp else None

            # 2. Servidor Minecraft
            workdir = self._resolve_server_workdir(cfg)
            self._workdir = workdir
            workdir.mkdir(parents=True, exist_ok=True)
            (workdir / "world" / "session.lock").unlink(missing_ok=True)

            if _is_port_open("127.0.0.1", port):
                props_file = workdir / "server.properties"
                if props_file.is_file():
                    txt = props_file.read_text(encoding="utf-8", errors="replace")
                    m_pw = re.search(r"rcon\.password=(.+)", txt)
                    m_rp = re.search(r"rcon\.port=(\d+)", txt)
                    self._rcon_password = m_pw.group(1).strip() if m_pw else ""
                    self._rcon_port = int(m_rp.group(1)) if m_rp else (port + 1)
                self.log(f"Servidor Minecraft já ativo em localhost:{port} — reutilizando instância.")
            else:
                self._rcon_port = _find_free_port(port + 1, exclude={port})
                self._rcon_password = secrets.token_hex(8)
                (workdir / "eula.txt").write_text("eula=true\n", encoding="utf-8")
                agent_names_motd = ", ".join(a["name"] for a in cfg["agents"][: cfg["agent_count"]])
                props = {
                    "motd": f"TechFernandes AI Guild ({cfg['agent_count']} agentes: {agent_names_motd})",
                    "server-port": str(port),
                    "online-mode": "false",
                    "enforce-secure-profile": "false",
                    "white-list": "false",
                    "max-players": "12",
                    "spawn-protection": "0",
                    "view-distance": "10",
                    "simulation-distance": "8",
                    "difficulty": cfg["difficulty"],
                    "spawn-monsters": "false" if cfg["difficulty"] == "peaceful" else "true",
                    "level-name": "world",
                    "level-type": "minecraft:normal",
                    "allow-nether": "true",
                    "enable-rcon": "true",
                    "rcon.port": str(self._rcon_port),
                    "rcon.password": self._rcon_password,
                    "broadcast-rcon-to-ops": "false",
                    "sync-chunk-writes": "true",
                }
                if cfg.get("world_seed") and not (workdir / "world" / "level.dat").is_file():
                    props["level-seed"] = str(cfg["world_seed"])
                (workdir / "server.properties").write_text(
                    "".join(f"{k}={v}\n" for k, v in props.items()),
                    encoding="utf-8",
                )

                self._set_phase(f"[3/5] Iniciando servidor Minecraft {mc_ver} na porta {port}…")
                bundler_dir = ROOT / "infra" / "server" / f"bundler_cache_{mc_ver.replace('.', '_')}"
                bundler_dir.mkdir(parents=True, exist_ok=True)
                srv_log = workdir / "console.log"
                srv_log.unlink(missing_ok=True)
                self._server_log_fh = open(srv_log, "ab")  # noqa: SIM115
                ram = int(cfg["ram_mb"])
                self._server_proc = subprocess.Popen(  # noqa: S603
                    [
                        str(java_srv),
                        f"-Xms{min(1024, ram)}M",
                        f"-Xmx{ram}M",
                        "-XX:+UseG1GC",
                        f"-DbundlerRepoDir={bundler_dir}",
                        "-jar",
                        str(srv_jar),
                        "nogui",
                    ],
                    cwd=workdir,
                    stdin=subprocess.DEVNULL,
                    stdout=self._server_log_fh,
                    stderr=subprocess.STDOUT,
                    **popen_session_kwargs(),
                )
                self._wait_server_ready(srv_log, timeout=180.0)

            self._apply_server_rules(cfg)

            # 3. ViaProxy (quando Minecraft 26.x)
            bot_connect_port = port
            if use_vp and vp_jar is not None:
                vp_port = port - 1 if not _is_port_open("127.0.0.1", port - 1) else _find_free_port(25540, {port, self._rcon_port})
                self._viaproxy_port = vp_port
                bot_connect_port = vp_port
                self._set_phase(f"[4/5] Subindo ponte ViaProxy local (127.0.0.1:{vp_port} -> {mc_ver})…")
                vp_log = workdir / "viaproxy.log"
                vp_log.unlink(missing_ok=True)
                self._viaproxy_log_fh = open(vp_log, "ab")  # noqa: SIM115
                self._viaproxy_proc = subprocess.Popen(  # noqa: S603
                    [
                        str(java_srv),
                        "-Xms256M",
                        "-Xmx1024M",
                        "-jar",
                        str(vp_jar),
                        "cli",
                        "--bind-address",
                        f"127.0.0.1:{vp_port}",
                        "--target-address",
                        f"127.0.0.1:{port}",
                        "--target-version",
                        f'"{mc_ver}"',
                        "--proxy-online-mode",
                        "false",
                        "--chat-signing",
                        "false",
                    ],
                    cwd=workdir,
                    stdin=subprocess.DEVNULL,
                    stdout=self._viaproxy_log_fh,
                    stderr=subprocess.STDOUT,
                    **popen_session_kwargs(),
                )
                t_vp = time.monotonic()
                while time.monotonic() - t_vp < 35.0:
                    if self._viaproxy_proc.poll() is not None:
                        tail = vp_log.read_text(errors="replace")[-500:] if vp_log.is_file() else ""
                        raise RuntimeError(f"ViaProxy encerrou inesperadamente:\n{tail}")
                    if vp_log.is_file() and "Binding proxy server" in vp_log.read_text(errors="replace"):
                        break
                    time.sleep(0.3)
            else:
                self._viaproxy_port = None

            # 4. MindCraft + 1 a 5 Agentes
            self._spawn_agents_process(cfg, node_bin=node_bin, bot_connect_port=bot_connect_port)

            with self._lock:
                self.state = "running"
                self.started_at = time.time()
                self.phase = (
                    f"Servidor online em localhost:{port} com {cfg['agent_count']} agente(s) ativo(s)!"
                )
            self.log(
                f"TUDO PRONTO! Conecte no Minecraft {mc_ver} em Multiplayer -> Direct Connection -> localhost:{port}"
            )
        except Exception as exc:  # noqa: BLE001
            self.log(f"ERRO no boot: {exc}")
            self._cleanup_processes(save_world=False)
            with self._lock:
                self.state = "error"
                self.error = str(exc)
                self.phase = f"Erro ao iniciar: {exc}"

    def _wait_server_ready(self, srv_log: Path, timeout: float = 180.0) -> None:
        t0 = time.monotonic()
        while time.monotonic() - t0 < timeout:
            if self._server_proc is not None and self._server_proc.poll() is not None:
                tail = "\n".join(srv_log.read_text(errors="replace").splitlines()[-25:]) if srv_log.is_file() else ""
                raise RuntimeError(f"Servidor Minecraft falhou ao iniciar:\n{tail}")
            if srv_log.is_file() and DONE_RE.search(srv_log.read_text(errors="replace")):
                if self.rcon("list") is not None:
                    self.log(f"Servidor Minecraft pronto em {time.monotonic() - t0:.1f}s.")
                    return
            time.sleep(0.5)
        raise TimeoutError(f"Servidor Minecraft não ficou pronto em {timeout:.0f}s.")

    def rcon(self, command: str) -> str | None:
        if not self._rcon_password:
            return None
        try:
            with RconClient("127.0.0.1", self._rcon_port, passwd=self._rcon_password, timeout=4) as client:
                return client.run(command)
        except Exception:  # noqa: BLE001
            return None

    def _apply_server_rules(self, cfg: dict[str, Any]) -> None:
        if cfg.get("keep_inventory", True):
            self.rcon("gamerule keepInventory true")
            self.rcon("gamerule keep_inventory true")
        # Permite pular a noite quando os agentes dormem mesmo se o jogador estiver explorando
        sleep_pct = max(15, int((cfg["agent_count"] / (cfg["agent_count"] + 1)) * 100))
        self.rcon(f"gamerule playersSleepingPercentage {sleep_pct}")
        self.rcon(f"gamerule players_sleeping_percentage {sleep_pct}")
        if cfg.get("player_name"):
            self.rcon(f"op {cfg['player_name']}")

    def _spawn_agents_process(self, cfg: dict[str, Any], *, node_bin: Path, bot_connect_port: int) -> None:
        sync_mindcraft_overrides()
        PORTAL_STATE_DIR.mkdir(parents=True, exist_ok=True)
        outbox = PORTAL_STATE_DIR / "portal_outbox.jsonl"
        if not outbox.is_file():
            outbox.write_text("", encoding="utf-8")
        self._outbox_offset = outbox.stat().st_size

        squad = cfg["agents"][: cfg["agent_count"]]
        agent_names = [a["name"] for a in squad]
        for old_inbox in PORTAL_STATE_DIR.glob("inbox_*.jsonl"):
            old_inbox.unlink(missing_ok=True)
        # Limpa snapshots antigos de bots que não fazem parte da escalação atual
        bots_dir = ROOT / "mindcraft" / "bots"
        if bots_dir.is_dir():
            for snap in bots_dir.glob("guild_member_*.json"):
                m_name = snap.stem.replace("guild_member_", "")
                if m_name not in agent_names:
                    snap.unlink(missing_ok=True)

        _prepare_bot_directories(agent_names)
        profile_paths = generate_runtime_profiles(cfg)
        self._mindserver_port = _find_free_port(8055, exclude={int(cfg["server_port"]), self._rcon_port})

        bot_mc_ver = "1.21.6" if needs_viaproxy(cfg["mc_version"]) else cfg["mc_version"]
        settings = {
            "host": "127.0.0.1",
            "port": bot_connect_port,
            "minecraft_version": bot_mc_ver,
            "auth": "offline",
            "profiles": [str(p.resolve()) for p in profile_paths],
            "load_memory": True,
            "auto_open_ui": False,
            "render_bot_view": False,
            "chat_ingame": True,
            "chat_bot_messages": True,
            "narrate_behavior": True,
            "allow_insecure_coding": False,
            "allow_vision": False,
            "max_messages": 16,
            "num_examples": 2,
            "log_all_prompts": False,
            "mindserver_port": self._mindserver_port,
            "spawn_timeout": 90,
        }

        env = os.environ.copy()
        env["SETTINGS_JSON"] = json.dumps(settings)
        env["OPENROUTER_BASE_URL"] = cfg["base_url"]
        env["OPENROUTER_API_KEY"] = cfg["api_key"] or "local-no-key"
        env["OPENROUTER_DEFAULT_MODEL"] = cfg["default_model"]
        env["OPENROUTER_FALLBACK_MODEL"] = cfg.get("fallback_model", "")
        env["MINDCRAFT_HUMAN_PLAYER"] = cfg["player_name"]
        env["MINDCRAFT_AGENT_ROSTER"] = ",".join(agent_names)
        env["MINDCRAFT_PORTAL_DIR"] = str(PORTAL_STATE_DIR.resolve())
        env["MINDCRAFT_MOTOR_FIX"] = "1"
        env["MINDCRAFT_ADAPTIVE_MOVE"] = "1"
        env["MINDCRAFT_TICK_END"] = "1"
        env["MINDCRAFT_WORLD_ID"] = "coop_26_3" if cfg["world_mode"] == "sitio_coop" else "portal_world"
        env["USAGE_LOG"] = str((PORTAL_STATE_DIR / "usage.jsonl").resolve())

        self._set_phase(
            f"[5/5] Conectando {len(agent_names)} agente(s) ({', '.join(agent_names)}) usando {cfg['default_model']}…"
        )
        self._bots_proc = subprocess.Popen(  # noqa: S603
            [str(node_bin), "main.js"],
            cwd=ROOT / "mindcraft",
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            **popen_session_kwargs(),
        )
        t_pump = threading.Thread(target=self._pump_bots_stdout, args=(self._bots_proc,), daemon=True)
        t_pump.start()

    def _pump_bots_stdout(self, proc: subprocess.Popen[Any]) -> None:
        if proc.stdout is None:
            return
        for raw in iter(proc.stdout.readline, b""):
            line = raw.decode("utf-8", errors="replace").rstrip()
            if not line:
                continue
            if any(
                k in line
                for k in (
                    "logged in!",
                    "spawned",
                    "received message from",
                    "Agent executed:",
                    "Error",
                    "Retry",
                    "fallback",
                    "Disconnected",
                    "Kicked",
                )
            ):
                self.log(line)

    # ----------------------------------------------------- chat & hot-reload
    def send_chat(self, message: str, target: str = "all", sender: str | None = None) -> dict[str, Any]:
        text = (message or "").strip()
        if not text:
            return {"ok": False, "error": "Mensagem vazia."}
        cfg = self.active_config or load_saved_portal_config()
        from_user = sanitize_agent_name(sender or cfg.get("player_name") or "Jogador", "Jogador")
        squad_names = [a["name"] for a in cfg["agents"][: cfg["agent_count"]]]

        if target in ("all", "*", "todos"):
            recipients = squad_names
        elif target == "leader":
            recipients = squad_names[:1]
        elif target in squad_names:
            recipients = [target]
        else:
            # Verifica se mencionou @Nome na mensagem
            mentioned = [n for n in squad_names if n.lower() in text.lower()]
            recipients = mentioned or squad_names[:1]

        PORTAL_STATE_DIR.mkdir(parents=True, exist_ok=True)
        payload = {"id": secrets.token_hex(4), "from": from_user, "message": text, "ts": int(time.time() * 1000)}
        for ag_name in recipients:
            inbox_path = PORTAL_STATE_DIR / f"inbox_{ag_name}.jsonl"
            with open(inbox_path, "a", encoding="utf-8") as fh:
                fh.write(json.dumps(payload, ensure_ascii=False) + "\n")

        entry = {
            "ts": int(time.time() * 1000),
            "from": from_user,
            "target": ", ".join(recipients),
            "role": "portal_user",
            "message": text,
        }
        with self._lock:
            self._chat_history.append(entry)

        # Espelha no chat do Minecraft caso o jogador também esteja logado
        if self.state == "running":
            tell = json.dumps(
                {"text": f"[Portal] <{from_user} -> {', '.join(recipients)}> {text}", "color": "aqua"},
                ensure_ascii=False,
            )
            self.rcon(f"tellraw @a {tell}")

        return {"ok": True, "recipients": recipients}

    def reload_agents(self, new_raw_cfg: dict[str, Any] | None = None) -> dict[str, Any]:
        if self.state != "running":
            return {"ok": False, "error": "O servidor precisa estar em execução para recarregar agentes."}
        cfg = save_portal_config(new_raw_cfg or self.active_config or load_saved_portal_config())
        self.active_config = cfg
        self.log("Recarregando esquadrão de agentes sem derrubar o mundo Minecraft…")
        terminate_process_tree(self._bots_proc, timeout=6.0)
        self._bots_proc = None
        bot_port = self._viaproxy_port or int(cfg["server_port"])
        self._apply_server_rules(cfg)
        self._spawn_agents_process(cfg, node_bin=require_node_binary(), bot_connect_port=bot_port)
        return {"ok": True, "agent_count": cfg["agent_count"]}

    def stop(self, save_world: bool = True) -> dict[str, Any]:
        with self._lock:
            if self.state == "stopped":
                return {"ok": True, "state": "stopped"}
            self.state = "stopping"
            self.phase = "Salvando mundo e encerrando agentes…"
        self._cleanup_processes(save_world=save_world)
        with self._lock:
            self.state = "stopped"
            self.started_at = None
            self.phase = "Servidor salvo e encerrado com segurança."
        self.log("Sessão encerrada e mundo salvo com sucesso.")
        return {"ok": True, "state": "stopped"}

    def _cleanup_processes(self, save_world: bool = True) -> None:
        if self._bots_proc is not None:
            terminate_process_tree(self._bots_proc, timeout=6.0)
            self._bots_proc = None
        if self._viaproxy_proc is not None:
            terminate_process_tree(self._viaproxy_proc, timeout=5.0)
            self._viaproxy_proc = None
        if self._viaproxy_log_fh is not None:
            try:
                self._viaproxy_log_fh.close()
            except Exception:  # noqa: BLE001
                pass
            self._viaproxy_log_fh = None

        if save_world and self._rcon_password:
            self.log("Executando `save-all flush` via RCON…")
            self.rcon("save-all flush")
            time.sleep(0.6)
            self.rcon("stop")

        if self._server_proc is not None:
            try:
                self._server_proc.wait(timeout=18.0)
            except subprocess.TimeoutExpired:
                terminate_process_tree(self._server_proc, timeout=8.0)
            self._server_proc = None

        if self._server_log_fh is not None:
            try:
                self._server_log_fh.close()
            except Exception:  # noqa: BLE001
                pass
            self._server_log_fh = None

    # ----------------------------------------------------- telemetria & guia
    def _poll_outbox(self) -> None:
        outbox = PORTAL_STATE_DIR / "portal_outbox.jsonl"
        if not outbox.is_file():
            return
        try:
            size = outbox.stat().st_size
            if size < self._outbox_offset:
                self._outbox_offset = 0
            if size == self._outbox_offset:
                return
            with open(outbox, "rb") as fh:
                fh.seek(self._outbox_offset)
                chunk = fh.read()
                self._outbox_offset = fh.tell()
            for raw_line in chunk.decode("utf-8", errors="replace").splitlines():
                if not raw_line.strip():
                    continue
                item = json.loads(raw_line)
                with self._lock:
                    self._chat_history.append(item)
        except Exception:  # noqa: BLE001
            pass

    def _read_live_agents(self, cfg: dict[str, Any]) -> list[dict[str, Any]]:
        bots_dir = ROOT / "mindcraft" / "bots"
        cards: list[dict[str, Any]] = []
        now_ms = int(time.time() * 1000)
        for ag in cfg["agents"][: cfg["agent_count"]]:
            name = ag["name"]
            preset = ROLE_PRESETS.get(ag["role_id"], ROLE_PRESETS["personalizado"])
            snap_file = bots_dir / f"guild_member_{name}.json"
            snap: dict[str, Any] = {}
            if snap_file.is_file():
                try:
                    snap = json.loads(snap_file.read_text(encoding="utf-8"))
                except Exception:  # noqa: BLE001
                    snap = {}
            ts = int(snap.get("ts") or 0)
            fresh = self.state == "running" and ts > 0 and (now_ms - ts) < 45_000
            cards.append(
                {
                    "name": name,
                    "icon": preset["icon"],
                    "role_id": ag["role_id"],
                    "role_title": preset["title"],
                    "responsibility": ag["custom_responsibility"],
                    "model": ag.get("model") or cfg["default_model"],
                    "online": fresh,
                    "health": snap.get("health"),
                    "food": snap.get("food"),
                    "pos": snap.get("pos"),
                    "action": snap.get("action") or ("Conectado" if fresh else "Aguardando"),
                    "task": snap.get("claimed_task") or "",
                    "equipment": snap.get("equipment") or {},
                }
            )
        return cards

    def connection_guide(self, cfg: dict[str, Any] | None = None) -> dict[str, Any]:
        c = cfg or self.active_config or load_saved_portal_config()
        port = int(c["server_port"])
        lan_ip = detect_lan_ip()
        ver = c["mc_version"]
        nick = c["player_name"]
        return {
            "minecraft_version": ver,
            "local_address": f"localhost:{port}",
            "lan_address": f"{lan_ip}:{port}",
            "player_name": nick,
            "online_mode": False,
            "steps_pt": [
                f"1. Abra o Minecraft Java Edition na versão {ver} (Launcher oficial, Prism, Modrinth ou alternativo offline com o nick '{nick}').",
                "2. Clique em 'Multiplayer' (Multijogador) -> 'Direct Connection' (Conexão Direta) ou 'Add Server'.",
                f"3. No mesmo PC/Mac, digite o endereço: localhost:{port}",
                f"4. De outro PC na mesma rede Wi-Fi/LAN, digite: {lan_ip}:{port}",
                f"5. Seu nick '{nick}' já recebe permissão de Operador (OP) automaticamente ao entrar!",
                "6. Fale no chat do jogo (tecla T) ou direto pelo chat interativo deste Portal: cite o nome de um agente (ex.: 'Atlas, minere ferro') ou diga 'Galera, vamos dormir!' para falar com todos.",
            ],
        }

    def get_status(self) -> dict[str, Any]:
        self._poll_outbox()
        cfg = self.active_config or load_saved_portal_config()
        usage_stats = self._read_usage_summary()
        with self._lock:
            logs_list = list(self._logs)[-120:]
            chats_list = list(self._chat_history)[-80:]
            state = self.state
            phase = self.phase
            err = self.error
            started = self.started_at

        return {
            "state": state,
            "phase": phase,
            "error": err,
            "uptime_s": int(time.time() - started) if started and state == "running" else 0,
            "connection": self.connection_guide(cfg),
            "agents": self._read_live_agents(cfg),
            "chat": chats_list,
            "logs": logs_list,
            "usage": usage_stats,
            "config": public_portal_config(cfg),
        }

    def _read_usage_summary(self) -> dict[str, Any]:
        ufile = PORTAL_STATE_DIR / "usage.jsonl"
        if not ufile.is_file():
            return {"calls": 0, "tokens_in": 0, "tokens_out": 0, "errors": 0}
        calls = t_in = t_out = errs = 0
        try:
            for line in ufile.read_text(encoding="utf-8", errors="replace").splitlines()[-500:]:
                if not line.strip():
                    continue
                obj = json.loads(line)
                if obj.get("error"):
                    errs += 1
                else:
                    calls += 1
                    t_in += int(obj.get("prompt_tokens") or 0)
                    t_out += int(obj.get("completion_tokens") or 0)
        except Exception:  # noqa: BLE001
            pass
        return {"calls": calls, "tokens_in": t_in, "tokens_out": t_out, "errors": errs}
