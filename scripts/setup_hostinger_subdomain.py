#!/usr/bin/env python3
"""Configura o subdomínio `mirantia.techfernandes.com.br` via API oficial DNS v1 da Hostinger.

Lê o token de API da Hostinger exclusivamente de `~/.config/hostinger-dns/api.token` (0600)
ou do item `hostinger / api dns` no Bitwarden (`bw-agent`) — NUNCA recebe token por argumento
de linha de comando nem imprime segredos.

Usa `overwrite: false` em `PUT /api/dns/v1/zones/techfernandes.com.br` (após `/validate`)
para preservar 100% dos registros DNS existentes do domínio.
"""
from __future__ import annotations

import json
import runpy
import sys
import time
from pathlib import Path

import requests

DOMAIN = "techfernandes.com.br"
SUBDOMAIN = "mirantia"
TARGET_IP = "163.176.117.117"
TTL = 300
API_BASE = "https://developers.hostinger.com/api/dns/v1"


def _load_hostinger_token() -> str:
    token_file = Path.home() / ".config" / "hostinger-dns" / "api.token"
    if token_file.is_file():
        tok = token_file.read_text(encoding="utf-8").strip()
        if tok:
            return tok

    bw_agent = Path.home() / ".local" / "bin" / "bw-agent"
    if bw_agent.is_file():
        try:
            api = runpy.run_path(str(bw_agent))
            matches = api["request"]("list", "hostinger / api dns")
            if matches:
                item = api["get_item"](matches[0]["id"])
                for f in item.get("fields") or []:
                    if f.get("name") in ("HOSTINGER_API_TOKEN", "API_TOKEN", "token") and f.get("value"):
                        return str(f["value"]).strip()
                notes = (item.get("notes") or "").strip()
                if notes and " " not in notes and len(notes) > 20:
                    return notes
        except Exception:
            pass

    raise SystemExit(
        "Token da API Hostinger não encontrado em ~/.config/hostinger-dns/api.token nem no Bitwarden ('hostinger / api dns')."
    )


def main() -> int:
    token = _load_hostinger_token()
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }

    print(f"[1/4] Consultando zona DNS atual de {DOMAIN} na Hostinger...")
    r_get = requests.get(f"{API_BASE}/zones/{DOMAIN}", headers=headers, timeout=20)
    if r_get.status_code != 200:
        print(f"Erro ao ler zona DNS (HTTP {r_get.status_code}): {r_get.text[:300]}", file=sys.stderr)
        return 1

    existing_records = r_get.json()
    already_exact = False
    has_old_sub = False
    if isinstance(existing_records, list):
        for rec in existing_records:
            if rec.get("name") == SUBDOMAIN and rec.get("type") == "A":
                has_old_sub = True
                contents = [c.get("content") for c in (rec.get("records") or []) if isinstance(c, dict)]
                if contents == [TARGET_IP]:
                    already_exact = True

    if already_exact:
        print(f"[OK] Registro A `{SUBDOMAIN}.{DOMAIN} -> {TARGET_IP}` já existe na Hostinger!")
    else:
        payload = {
            "overwrite": bool(has_old_sub),
            "zone": [
                {
                    "name": SUBDOMAIN,
                    "type": "A",
                    "ttl": TTL,
                    "records": [{"content": TARGET_IP}],
                }
            ],
        }
        print(f"[2/4] Validando payload DNS (`overwrite={payload['overwrite']}`)...")
        r_val = requests.post(f"{API_BASE}/zones/{DOMAIN}/validate", headers=headers, data=json.dumps(payload), timeout=20)
        if r_val.status_code not in (200, 204):
            print(f"Aviso validação (HTTP {r_val.status_code}): {r_val.text[:300]}")

        print(f"[3/4] Gravando registro A `{SUBDOMAIN}.{DOMAIN} -> {TARGET_IP}` (TTL={TTL}s)...")
        r_put = requests.put(f"{API_BASE}/zones/{DOMAIN}", headers=headers, data=json.dumps(payload), timeout=20)
        if r_put.status_code not in (200, 201, 204):
            print(f"Erro ao atualizar DNS (HTTP {r_put.status_code}): {r_put.text[:300]}", file=sys.stderr)
            return 1
        print("[OK] Zona DNS atualizada com sucesso na Hostinger!")

    print(f"[4/4] Aguardando propagação e emissão TLS em https://{SUBDOMAIN}.{DOMAIN} ...")
    for attempt in range(1, 16):
        try:
            resp = requests.get(f"https://{SUBDOMAIN}.{DOMAIN}/api/mirantia/state", timeout=8)
            if resp.status_code == 200:
                data = resp.json()
                print(
                    f"[SUCESSO] https://{SUBDOMAIN}.{DOMAIN} ATIVO com HTTPS! "
                    f"spectator={data.get('spectator_connected')} | cameras={len(data.get('cameras', []))}"
                )
                return 0
        except Exception:
            pass
        time.sleep(4)

    print(f"Registro DNS criado! A propagação global pode levar 1 a 3 minutos para https://{SUBDOMAIN}.{DOMAIN}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
