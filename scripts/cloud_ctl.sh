#!/usr/bin/env bash
# Controlador Remoto Mac -> OCI (tf-minecraft-guild · Mirantia 3D · TECHFERNANDES 24/7)
set -euo pipefail

SSH_HOST="${MC_OCI_HOST:-tf-minecraft-guild}"
REMOTE_DIR="${MC_OCI_DIR:-/opt/minecraft-ai-guild}"
PUBLIC_URL="${MC_PUBLIC_URL:-https://mirantia.163.176.117.117.nip.io}"
LOCAL_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  cat <<EOF
Uso: ./scripts/cloud_ctl.sh <comando> [opções]

Comandos disponíveis:
  status                 Mostra saúde da VM OCI (RAM/CPU/systemd), link das câmeras e Raio-X dos 5 agentes
  deploy [--full]        Envia melhorias do GitHub para a OCI com hot-reload zero-downtime (--full reinicia todo o serviço)
  logs [alvo]            Acompanha logs ao vivo na OCI (alvo: mindcraft | mirantia | server | journal; padrão: mindcraft)
  pull-state [--apply]   Faz save-all flush na OCI e baixa backup completo (mundo + cérebros + sonhos) para o Mac
  play                   Abre túnel SSH seguro (localhost:25555 -> OCI) para entrar no Minecraft 26.4 pelo Mac
  rcon "<cmd>"           Executa um comando RCON autenticado no servidor Minecraft da OCI
EOF
}

cmd="${1:-status}"
shift || true

case "$cmd" in
  status)
    echo "======================================================================"
    echo " TECHFERNANDES · Mirantia 3D Cloud Status · ${SSH_HOST}"
    echo " Portal 3D 24/7: ${PUBLIC_URL}"
    echo "======================================================================"
    ssh "$SSH_HOST" "
      set -e
      echo '--- [VM E6.Flex · Recursos & Serviço 24/7] ---'
      uptime
      free -h | head -n 2
      df -h / | tail -n 1
      systemctl is-active minecraft-ai-guild.service caddy.service | paste - - || true
      echo ''
      cd '${REMOTE_DIR}'
      .venv/bin/python -m orchestrator.society_monitor
    "
    ;;

  deploy)
    full_restart="0"
    if [[ "${1:-}" == "--full" ]]; then
      full_restart="1"
    fi
    echo "[cloud_ctl] Atualizando código em ${SSH_HOST}:${REMOTE_DIR}..."
    ssh "$SSH_HOST" "
      set -e
      cd '${REMOTE_DIR}'
      git fetch origin main
      git reset --hard origin/main
      .venv/bin/python -c 'from orchestrator.toolchain import sync_mindcraft_overrides; sync_mindcraft_overrides()'
      if [[ '${full_restart}' == '1' ]]; then
        sudo systemctl restart minecraft-ai-guild.service
        echo '[cloud_ctl] Serviço completo reiniciado com save-all flush!'
      else
        touch runs/v2_society_live/reload.trigger
        echo '[cloud_ctl] Hot-reload acionado nos 5 agentes (mundo Minecraft continua sem queda)!'
      fi
    "
    ;;

  logs)
    target="${1:-mindcraft}"
    case "$target" in
      mindcraft)
        ssh "$SSH_HOST" "tail -n 60 -f '${REMOTE_DIR}/runs/v2_society_live/mindcraft.log'"
        ;;
      mirantia|cameras)
        ssh "$SSH_HOST" "tail -n 60 -f '${REMOTE_DIR}/runs/v2_society_live/mirantia.log'"
        ;;
      server)
        ssh "$SSH_HOST" "tail -n 60 -f '${REMOTE_DIR}/runs/v2_society_live/server.log'"
        ;;
      journal)
        ssh "$SSH_HOST" "sudo journalctl -u minecraft-ai-guild.service -n 80 -f"
        ;;
      *)
        echo "Alvo inválido: $target (use: mindcraft | mirantia | server | journal)" >&2
        exit 1
        ;;
    esac
    ;;

  pull-state)
    apply_local="0"
    if [[ "${1:-}" == "--apply" ]]; then
      apply_local="1"
    fi
    ts="$(date +%Y%m%d_%H%M%S)"
    bkp_dir="${LOCAL_ROOT}/backups/oci"
    mkdir -p "$bkp_dir"
    out_tar="${bkp_dir}/oci_guild_state_${ts}.tar.gz"

    echo "[cloud_ctl] Executando save-all flush na OCI e gerando snapshot consistente..."
    ssh "$SSH_HOST" "
      set -e
      cd '${REMOTE_DIR}'
      .venv/bin/python -c \"
from rcon.source import Client
from orchestrator.run_v2_society_local import COOP_DIR, RCON_PORT, _read_rcon_password
with Client('127.0.0.1', RCON_PORT, passwd=_read_rcon_password(COOP_DIR), timeout=5) as c:
    print(c.run('save-all flush'))
\"
      tar -czf /tmp/oci_guild_state_${ts}.tar.gz \
        runs/coop_26_3/server/world \
        runs/coop_26_3/server/ops.json \
        mindcraft/bots
    "
    scp "${SSH_HOST}:/tmp/oci_guild_state_${ts}.tar.gz" "$out_tar"
    ssh "$SSH_HOST" "rm -f /tmp/oci_guild_state_${ts}.tar.gz"
    echo "[cloud_ctl] Snapshot salvo no Mac em: ${out_tar}"

    if [[ "$apply_local" == "1" ]]; then
      echo "[cloud_ctl] Aplicando snapshot no diretório local ${LOCAL_ROOT}..."
      tar -xzf "$out_tar" -C "$LOCAL_ROOT"
      echo "[cloud_ctl] Estado local atualizado com sucesso!"
    fi
    ;;

  play)
    echo "======================================================================"
    echo " Túnel Seguro Minecraft 26.4 Ativo!"
    echo " -> Abra o Minecraft 26.4 no Mac > Multijogador > Conexão Direta:"
    echo "    Endereço do servidor: localhost:25555"
    echo " (Pressione Ctrl+C para encerrar o túnel quando sair do jogo)"
    echo "======================================================================"
    ssh -N -L 25555:127.0.0.1:25555 "$SSH_HOST"
    ;;

  rcon)
    if [[ $# -lt 1 ]]; then
      echo "Informe o comando RCON. Ex: ./scripts/cloud_ctl.sh rcon \"list\"" >&2
      exit 1
    fi
    rcon_cmd="$*"
    ssh "$SSH_HOST" "
      cd '${REMOTE_DIR}' && .venv/bin/python - -c '' 2>/dev/null || true
    " >/dev/null 2>&1 || true
    ssh "$SSH_HOST" "cd '${REMOTE_DIR}' && RCON_CMD=$(printf '%q' "$rcon_cmd") .venv/bin/python -c '
import os
from rcon.source import Client
from orchestrator.run_v2_society_local import COOP_DIR, RCON_PORT, _read_rcon_password
with Client(\"127.0.0.1\", RCON_PORT, passwd=_read_rcon_password(COOP_DIR), timeout=5) as c:
    print(c.run(os.environ[\"RCON_CMD\"]))
'"
    ;;

  *)
    usage
    exit 1
    ;;
esac
