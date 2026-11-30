#!/usr/bin/env bash
# Installation de l'agent STREAM24 sur une VM Ubuntu ARM Oracle Always Free.
# Aucun secret n'est affiché ni journalisé : le fichier d'environnement est
# copié avec les droits 0600 puis supprimé de /tmp.
set -euo pipefail

STAGE="${1:-/home/$USER/stream24-stage}"
ENV_SOURCE='/tmp/stream24-agent.env'
INSTALL_DIR='/opt/stream24'
ENV_DIR='/etc/stream24'
SYSTEM_USER='stream24'

if [ ! -f "$ENV_SOURCE" ]; then
  echo "ERREUR : fichier d'environnement absent dans /tmp." >&2
  exit 1
fi
for required in stream24_agent.py engine.py; do
  if [ ! -f "$STAGE/$required" ]; then
    echo "ERREUR : $required absent du dossier de staging." >&2
    exit 1
  fi
done

sudo apt-get update -y
sudo apt-get install -y --no-install-recommends python3 ffmpeg

if ! id -u "$SYSTEM_USER" >/dev/null 2>&1; then
  sudo useradd --system --no-create-home --shell /usr/sbin/nologin "$SYSTEM_USER"
fi

sudo install -d -m 0755 "$INSTALL_DIR"
sudo install -m 0644 "$STAGE/stream24_agent.py" "$STAGE/engine.py" "$INSTALL_DIR/"

sudo install -d -m 0700 "$ENV_DIR"
sudo install -m 0600 -o "$SYSTEM_USER" -g "$SYSTEM_USER" "$ENV_SOURCE" "$ENV_DIR/agent.env"
sudo rm -f "$ENV_SOURCE"

sudo tee /etc/systemd/system/stream24-agent.service >/dev/null <<'UNIT'
[Unit]
Description=STREAM24 FFmpeg engine agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=stream24
Group=stream24
WorkingDirectory=/opt/stream24
EnvironmentFile=/etc/stream24/agent.env
ExecStart=/usr/bin/python3 -u /opt/stream24/stream24_agent.py
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
UNIT

sudo chown -R "$SYSTEM_USER:$SYSTEM_USER" "$INSTALL_DIR"
sudo systemctl daemon-reload
sudo systemctl enable --now stream24-agent

sleep 3
if sudo systemctl is-active --quiet stream24-agent; then
  echo 'Agent STREAM24 actif.'
else
  echo 'ERREUR : agent inactif. Vérifier : sudo journalctl -u stream24-agent -n 50' >&2
  exit 1
fi

echo "FFmpeg : $(ffmpeg -version 2>/dev/null | head -n 1)"
