"""Auditoria e limpeza segura de agentes efêmeros (`turn #N`) criados no projeto Antigravity.

Usa a API oficial `ConversationService` (`http://$ANTIGRAVITY_LS_ADDRESS/product.v1.ConversationService/...`)
documentada na skill `conversations` do Antigravity IDE.

Travas de segurança triplas:
  1. NUNCA modifica nem remove conversas de topo do usuário (`parentConversationId == ""`);
  2. NUNCA modifica nem remove conversas em execução (`runState != "RUN_STATE_IDLE"`),
     conversas fixadas (`pinned`) ou favoritadas (`starred`);
  3. NUNCA remove os 5 agentes fixos da Guilda (`Guilda [1/5..5/5]`) nem subagentes de pesquisa,
     atacando apenas os agentes descartáveis de turno único (`(Antigravity|Atlas|Flora|Orion|Iris|Hydrogen) turn #N`).

Uso no terminal integrado do Antigravity IDE (fora do proxy do sandbox):
    make agents-audit     # Somente leitura (dry-run)
    make agents-archive   # Arquiva agentes efêmeros `turn #N` (reversível)
    make agents-clean     # Deleta permanentemente agentes efêmeros `turn #N`
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.request
from typing import Any

EPHEMERAL_TURN_RE = re.compile(
    r"\b(?:Antigravity|Atlas|Flora|Orion|Iris|Hydrogen)\s+turn\s*#\d+\b",
    re.IGNORECASE,
)


def _discover_ls_credentials() -> tuple[str, str]:
    """Lê `ANTIGRAVITY_LS_ADDRESS` e `ANTIGRAVITY_CSRF_TOKEN` injetados pelo Antigravity
    nos comandos executados pelo agente (conforme skill oficial `conversations`).
    """
    addr = (os.environ.get("ANTIGRAVITY_LS_ADDRESS") or "").strip()
    csrf = (os.environ.get("ANTIGRAVITY_CSRF_TOKEN") or "").strip()
    if not addr or not csrf:
        raise SystemExit(
            "ERRO: ANTIGRAVITY_LS_ADDRESS e ANTIGRAVITY_CSRF_TOKEN só são injetados nos comandos "
            "executados pelo próprio agente dentro do Antigravity (não em terminais externos do macOS).\n"
            "Para permitir que o agente execute `make agents-clean`, libere `localhost` em "
            "Settings -> Project Settings -> Permission Grants (ou desative temporariamente o Sandbox Mode do projeto) "
            "e peça ao agente para rodar `make agents-clean`."
        )
    return addr, csrf


def _rpc(addr: str, csrf: str, method: str, body: dict[str, Any]) -> dict[str, Any]:
    req = urllib.request.Request(
        f"http://{addr}/product.v1.ConversationService/{method}",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrf,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _list_paginated(addr: str, csrf: str, **filters: Any) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    token = ""
    while True:
        payload: dict[str, Any] = {"pageSize": 100, **filters}
        if token:
            payload["pageToken"] = token
        res = _rpc(addr, csrf, "ListConversations", payload)
        batch = res.get("conversations") or []
        items.extend(batch)
        token = res.get("nextPageToken") or ""
        if not token or not batch:
            break
    return items


def is_ephemeral_turn_agent(conv: dict[str, Any], protected_ids: set[str]) -> bool:
    cid = conv.get("id") or ""
    if not cid or cid in protected_ids:
        return False
    md = conv.get("metadata") or {}
    ann = conv.get("annotations") or {}
    st = conv.get("state") or {}

    # 1. Nunca tocar em conversa raiz do usuário!
    parent_id = md.get("parentConversationId") or ""
    if not parent_id:
        return False
    # 2. Nunca tocar em agente em execução, fixado ou favoritado!
    if st.get("runState") and st.get("runState") != "RUN_STATE_IDLE":
        return False
    if ann.get("pinned") or ann.get("starred"):
        return False

    title = str(ann.get("title") or "")
    summary = str(st.get("summary") or "")
    combined = f"{title} | {summary}"
    if "Guilda [" in combined or "Benchmark Worker #" in combined:
        return False
    if EPHEMERAL_TURN_RE.search(combined):
        return True
    # Workflow agents antigos de turno único que tinham "[CO-OP GUILD CONTEXT]" / "Generate ONLY the raw [ASSISTANT]"
    if "raw [ASSISTANT]" in combined or "CO-OP GUILD CONTEXT" in combined:
        return True
    return False


def main() -> int:
    ap = argparse.ArgumentParser(description="Audita e limpa agentes efêmeros (turn #N) deste projeto no Antigravity.")
    ap.add_argument("--project-id", default=os.environ.get("ANTIGRAVITY_PROJECT_ID", "015ae4f3-a2f1-4c11-99ae-75da28fe0011"))
    ap.add_argument("--mode", choices=["audit", "archive", "delete"], default="audit")
    ap.add_argument("--dedupe-guild", action="store_true", help="Remove também duplicatas ociosas de Guilda [1/5..5/5] de workflows cancelados, preservando os 5 ativos/mais recentes.")
    args = ap.parse_args()

    addr, csrf = _discover_ls_credentials()
    current_conv = (os.environ.get("ANTIGRAVITY_CONVERSATION_ID") or "").strip()

    # 1. Busca todas as conversas raiz do projeto
    roots = _list_paginated(addr, csrf, projectId=args.project_id, includeArchived=True)
    protected_ids = {c.get("id", "") for c in roots if c.get("id")}
    if current_conv:
        protected_ids.add(current_conv)

    # 2. Busca conversas-filhas de cada conversa raiz do projeto
    all_children: dict[str, dict[str, Any]] = {}
    parent_candidates = sorted(protected_ids)
    for pid in parent_candidates:
        for ch in _list_paginated(addr, csrf, parentConversationId=pid, includeArchived=True):
            cid = ch.get("id")
            if cid:
                all_children[cid] = ch

    ephemeral = [c for c in all_children.values() if is_ephemeral_turn_agent(c, protected_ids)]
    if args.dedupe_guild:
        by_slot: dict[str, list[dict[str, Any]]] = {}
        for c in all_children.values():
            cid = c.get("id") or ""
            if not cid or cid in protected_ids:
                continue
            title = str((c.get("annotations") or {}).get("title") or "")
            m_slot = re.search(r"Guilda \[[1-5]/5\]", title)
            if m_slot:
                by_slot.setdefault(m_slot.group(0), []).append(c)
        for slot_list in by_slot.values():
            # Ordena mantendo conversas RUNNING primeiro e depois a mais recente por updatedAt/createdAt
            slot_list.sort(
                key=lambda x: (
                    1 if (x.get("state") or {}).get("runState") != "RUN_STATE_IDLE" else 0,
                    str((x.get("metadata") or {}).get("updatedAt") or (x.get("metadata") or {}).get("createdAt") or ""),
                ),
                reverse=True,
            )
            for stale in slot_list[1:]:
                st = stale.get("state") or {}
                ann = stale.get("annotations") or {}
                if st.get("runState") == "RUN_STATE_IDLE" and not ann.get("pinned") and not ann.get("starred"):
                    ephemeral.append(stale)
    kept_children = len(all_children) - len(ephemeral)

    print(f"Projeto: {args.project_id}")
    print(f"  Conversas raiz do usuário (100% protegidas): {len(roots)}")
    print(f"  Subagentes úteis / 5 agentes fixos preservados: {kept_children}")
    print(f"  Agentes efêmeros descartáveis ('turn #N') detectados: {len(ephemeral)}")

    if args.mode == "audit" or not ephemeral:
        if ephemeral:
            sample = [
                (c.get("annotations") or {}).get("title") or (c.get("state") or {}).get("summary") or c.get("id")
                for c in ephemeral[:5]
            ]
            print(f"  Exemplos detectados: {sample}")
            print("  (Modo somente-leitura. Use `make agents-archive` ou `make agents-clean` para limpar.)")
        return 0

    done = 0
    for c in ephemeral:
        cid = c["id"]
        if args.mode == "archive":
            _rpc(addr, csrf, "UpdateConversation", {"conversationId": cid, "annotations": {"archived": True}})
        elif args.mode == "delete":
            _rpc(addr, csrf, "DeleteConversation", {"conversationId": cid})
        done += 1
        if done % 100 == 0:
            print(f"  Progresso ({args.mode}): {done}/{len(ephemeral)}...")

    print(f"Concluído ({args.mode}): {done} agentes efêmeros limpos com sucesso!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
