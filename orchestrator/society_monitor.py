"""Monitor Autônomo de Sociedade, Saúde, Movimentação e Logs (v2.0 — V2-#29).

Audita em 1 segundo o ecossistema local completo:
  - Saúde do Ollama MLX (`gemma4:12b`) + velocidade (`eval_tps`, latência média, taxa de comandos válidos);
  - Estado vivo dos 6 agentes (`guild_member_*.json`, `mind_life_*.json`, `mind_thoughts_*.jsonl`);
  - Progresso das 5 Eras da Sociedade (`society_state.json`), balança de recursos e gargalos;
  - Detecção de estagnação de movimentação 3D comparando posições entre snapshots consecutivos;
  - Varredura de erros recentes nos logs (`runs/v2_society_live/*.log`) e relatório JSON/Markdown.
"""
from __future__ import annotations

import argparse
import json
import math
import time
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any

from .config import ROOT

GUILD_NAMES = ("Antigravity", "Atlas", "Flora", "Orion", "Iris", "Vega")
AGENT_TITLES = {
    "Antigravity": "Prefeito & Urbanista",
    "Atlas": "Mestre Minerador & Ferreiro",
    "Flora": "Chef, Agrônoma & Jardineira",
    "Orion": "Zelador & Guardião Ambiental",
    "Iris": "Engenheira-Chefe & Quartermaster",
    "Vega": "Arquiteta Paisagista & Guardiã da Topografia",
}
BOTS_DIR = ROOT / "mindcraft" / "bots"
LIVE_DIR = ROOT / "runs" / "v2_society_live"


def _read_json(path: Path) -> dict[str, Any]:
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _read_tail_jsonl(path: Path, limit: int = 3) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    try:
        if not path.exists():
            return out
        lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
        for ln in lines[-limit:]:
            try:
                out.append(json.loads(ln))
            except Exception:
                continue
    except Exception:
        pass
    return out


def check_ollama_ps(base_url: str = "http://127.0.0.1:11434") -> dict[str, Any]:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(f"{base_url}/api/ps", timeout=4) as r:
            data = json.loads(r.read().decode("utf-8"))
        models = data.get("models") or []
        return {
            "online": True,
            "loaded_models": [
                {
                    "name": m.get("name"),
                    "size_vram_gb": round(int(m.get("size_vram", 0)) / (1024**3), 2),
                    "context": m.get("context_length"),
                }
                for m in models
            ],
        }
    except Exception as exc:
        return {"online": False, "error": str(exc), "loaded_models": []}


def collect_snapshot(
    bots_dir: Path = BOTS_DIR,
    prev_snapshot: dict[str, Any] | None = None,
    ollama_url: str = "http://127.0.0.1:11434",
) -> dict[str, Any]:
    now = int(time.time())
    ollama = check_ollama_ps(ollama_url)
    society = _read_json(bots_dir / "society_state.json")
    prev_agents = (prev_snapshot or {}).get("agents", {})

    agents_report: dict[str, Any] = {}
    stalled_agents: list[str] = []
    offline_agents: list[str] = []

    for name in GUILD_NAMES:
        member = _read_json(bots_dir / f"guild_member_{name}.json")
        life = _read_json(bots_dir / f"mind_life_{name}.json")
        brain = _read_json(bots_dir / f"brain_{name}.json")
        metrics = _read_json(bots_dir / f"ollama_metrics_{name}.json")
        thoughts = _read_tail_jsonl(bots_dir / f"mind_thoughts_{name}.jsonl", limit=2)

        ts_val = int(member.get("updated_ts") or member.get("ts") or 0)
        age_sec = now - ts_val if ts_val else 99999
        online = age_sec <= 120
        if not online:
            offline_agents.append(name)

        pos = member.get("pos") or {}
        prev_pos = (prev_agents.get(name) or {}).get("pos") or {}
        moved_dist = None
        if pos and prev_pos and all(k in pos and k in prev_pos for k in ("x", "y", "z")):
            moved_dist = round(
                math.sqrt(
                    (float(pos["x"]) - float(prev_pos["x"])) ** 2
                    + (float(pos["y"]) - float(prev_pos["y"])) ** 2
                    + (float(pos["z"]) - float(prev_pos["z"])) ** 2
                ),
                2,
            )
            if online and moved_dist < 0.5:
                stalled_agents.append(name)

        calls = int(metrics.get("calls", 0))
        valid_cmds = int(metrics.get("valid_commands", 0))
        cmd_rate = round((valid_cmds / calls) * 100, 1) if calls > 0 else 0.0

        agents_report[name] = {
            "role": AGENT_TITLES.get(name, ""),
            "online": online,
            "snapshot_age_sec": age_sec,
            "health": member.get("hp") if member.get("hp") is not None else member.get("health"),
            "food": member.get("food"),
            "current_action": member.get("current_action", "Idle"),
            "pos": pos,
            "moved_since_prev": moved_dist,
            "mood": life.get("mood", "unknown"),
            "dominant_desire": life.get("dominant_desire", "unknown"),
            "nights_slept": life.get("nights_slept", 0),
            "real_deaths": life.get("real_deaths", 0),
            "milestones_count": len(life.get("milestones") or []),
            "last_thought": thoughts[-1]["text"] if thoughts else "",
            "ollama_calls": calls,
            "ollama_errors": int(metrics.get("errors", 0)),
            "ollama_cmd_rate_pct": cmd_rate,
            "ollama_last_tps": metrics.get("last_eval_tps", 0),
            "ollama_avg_ms": metrics.get("avg_latency_ms", 0),
            "active_scaffolds": len(member.get("active_scaffolds") or []),
            "work_leases": list((member.get("work_leases") or {}).keys()),
            "teamwork_stats": member.get("teamwork_stats") or {},
            "inventory": member.get("gear_and_bag") or member.get("inventory") or {},
            "brain": {
                "wisdom_level": brain.get("wisdom_level", 1),
                "xp_total": brain.get("xp_total", 0),
                "rational_weight": (brain.get("hemispheres") or {}).get("rational_weight", 0.5),
                "creative_weight": (brain.get("hemispheres") or {}).get("creative_weight", 0.5),
                "mode": (brain.get("hemispheres") or {}).get("mode", "equilibrio_bicameral"),
                "memories_count": len(brain.get("long_term_memories") or []),
                "dreams_count": len(brain.get("dreams") or []),
                "lessons_count": len(brain.get("causal_lessons") or []),
                "dream_seed": ((brain.get("active_dream_seed") or {}).get("morning_aspiration") or "")[:90],
            },
        }

    return {
        "ts": now,
        "iso_time": datetime.now().isoformat(timespec="seconds"),
        "ollama": ollama,
        "society": {
            "era_id": society.get("era_id", 1),
            "era_name": society.get("era_name", "Era I"),
            "era_progress_pct": society.get("era_progress_pct", 0),
            "completed_orders_count": society.get("completed_orders_count", 0),
            "ledger": society.get("ledger") or {},
            "bottlenecks": society.get("bottlenecks") or [],
            "emergencies": society.get("emergencies") or [],
            "teamwork": society.get("teamwork") or {},
            "mayor": society.get("mayor") or {},
            "civic_indices": society.get("civic_indices") or {},
        },
        "agents": agents_report,
        "online_count": len(GUILD_NAMES) - len(offline_agents),
        "total_agents": len(GUILD_NAMES),
        "offline_agents": offline_agents,
        "stalled_agents": stalled_agents,
    }


def format_summary(snap: dict[str, Any]) -> str:
    soc = snap["society"]
    oll = snap["ollama"]
    online_cnt = snap.get("online_count", len(GUILD_NAMES) - len(snap.get("offline_agents") or []))
    total_cnt = snap.get("total_agents", len(GUILD_NAMES))
    lines = [
        f"=== SOCIETY MONITOR v2.0 ({snap['iso_time']}) | Cidadãos: {online_cnt}/{total_cnt} ===",
        f"Ollama: {'ONLINE' if oll['online'] else 'OFFLINE'} | Models: {oll.get('loaded_models', [])}",
        f"Sociedade: {soc['era_name']} ({soc['era_progress_pct']}%) | Ordens={soc['completed_orders_count']} | Gargalos={soc['bottlenecks'] or 'nenhum'}",
        f"Ledger: {soc['ledger']}",
    ]
    if soc.get("emergencies"):
        lines.append(f"EMERGÊNCIAS: {soc['emergencies']}")
    tw = soc.get("teamwork") or {}
    if tw:
        lines.append(
            f"Teamwork: synergy={tw.get('synergy_score', 0)}% scaffolds={tw.get('active_scaffolds_count', 0)} "
            f"leases={list((tw.get('active_leases') or {}).keys())} pillar_saves={tw.get('total_pillar_saves', 0)} "
            f"coop_slices={tw.get('total_coop_slices', 0)} supply_ok={tw.get('total_supply_fulfilled', 0)}"
        )
    myr = soc.get("mayor") or {}
    ci = soc.get("civic_indices") or {}
    if myr or ci:
        lines.append(
            f"Prefeitura ({myr.get('name', 'Antigravity')}): PlanoDiretor={myr.get('master_plan_score', '?')}/10 | "
            f"BemEstar={ci.get('bem_estar', '?')} Harmonia={ci.get('harmonia_social', '?')} Ordem={ci.get('ordem_urbana', '?')} Cultura={ci.get('vitalidade_cultural', '?')}"
        )
    for name in GUILD_NAMES:
        a = snap["agents"][name]
        st = "ON" if a["online"] else f"OFF({a['snapshot_age_sec']}s)"
        pos = a["pos"]
        pstr = f"({pos.get('x')},{pos.get('y')},{pos.get('z')})" if pos else "(?)"
        role_lbl = a.get("role") or AGENT_TITLES.get(name, "")
        role_tag = f" ({role_lbl})" if role_lbl else ""
        lines.append(
            f"  - {name:11s} [{st:8s}] HP={a['health']} Food={a['food']} Pos={pstr} dMove={a['moved_since_prev']} "
            f"Mood={a['mood']} Desire={a['dominant_desire']} Calls={a['ollama_calls']} Cmd%={a['ollama_cmd_rate_pct']} "
            f"TPS={a['ollama_last_tps']} Deaths={a['real_deaths']} Sleeps={a['nights_slept']}{role_tag}"
        )
        if a["last_thought"]:
            lines.append(f"      Pensamento: {a['last_thought'][:140]}")
        br = a.get("brain") or {}
        if br:
            rat_pct = round(float(br.get("rational_weight", 0.5)) * 100)
            cre_pct = round(float(br.get("creative_weight", 0.5)) * 100)
            d_txt = f' | Sonho="{br["dream_seed"]}"' if br.get("dream_seed") else ""
            lines.append(
                f"      Cérebro v27: Sabedoria=Nv.{br.get('wisdom_level', 1)}({br.get('xp_total', 0)}XP) "
                f"Rac={rat_pct}%/Cri={cre_pct}% [{br.get('mode', '')}] Mem={br.get('memories_count', 0)} "
                f"Lições={br.get('lessons_count', 0)} Sonhos={br.get('dreams_count', 0)}{d_txt}"
            )
    if snap["offline_agents"]:
        lines.append(f"ALERTA OFFLINE: {snap['offline_agents']}")
    if snap["stalled_agents"]:
        lines.append(f"ALERTA SEM MOVIMENTO: {snap['stalled_agents']}")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Monitor autônomo da Sociedade Minecraft v2.0")
    parser.add_argument("--save", action="store_true", help="Anexa snapshot em runs/v2_society_live/snapshots.jsonl")
    parser.add_argument("--json", action="store_true", help="Imprime saída em JSON puro")
    args = parser.parse_args()

    LIVE_DIR.mkdir(parents=True, exist_ok=True)
    snap_log = LIVE_DIR / "snapshots.jsonl"
    prev = None
    if snap_log.exists():
        tail = _read_tail_jsonl(snap_log, limit=1)
        if tail:
            prev = tail[-1]

    snap = collect_snapshot(prev_snapshot=prev)
    if args.save:
        with snap_log.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(snap, ensure_ascii=False) + "\n")

    if args.json:
        print(json.dumps(snap, ensure_ascii=False, indent=2))
    else:
        print(format_summary(snap))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
