#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run with sudo:" >&2
  echo "  sudo ./install_openatv.sh" >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

say() {
  printf '\n==> %s\n' "$*"
}

require_file() {
  local file="$1"
  if [[ ! -e "$file" ]]; then
    echo "Missing required file: $file" >&2
    exit 1
  fi
}

say "Checking repository files"
require_file "${SCRIPT_DIR}/deploy_atv_plugin.sh"
require_file "${SCRIPT_DIR}/linux-root/usr/local/bin/install-mediamtx.sh"
require_file "${SCRIPT_DIR}/linux-root/usr/local/bin/atv-streamer.sh"
require_file "${SCRIPT_DIR}/linux-root/etc/mediamtx/mediamtx.yml"
require_file "${SCRIPT_DIR}/linux-root/etc/openwebrx/bookmarks.d/atv_bookmarks.json"
require_file "${SCRIPT_DIR}/linux-root/etc/systemd/system/mediamtx.service"
require_file "${SCRIPT_DIR}/linux-root/etc/systemd/system/atv-streamer.service"
require_file "${SCRIPT_DIR}/linux-root/etc/default/atv-streamer"

say "Installing required packages"
apt update
apt install -y ffmpeg curl tar python3

say "Making scripts executable"
chmod +x \
  "${SCRIPT_DIR}/deploy_atv_plugin.sh" \
  "${SCRIPT_DIR}/linux-root/usr/local/bin/install-mediamtx.sh" \
  "${SCRIPT_DIR}/linux-root/usr/local/bin/atv-streamer.sh"

say "Installing MediaMTX binary"
"${SCRIPT_DIR}/linux-root/usr/local/bin/install-mediamtx.sh"

say "Installing configuration files"
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/mediamtx/mediamtx.yml" /etc/mediamtx/mediamtx.yml
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/openwebrx/bookmarks.d/atv_bookmarks.json" /etc/openwebrx/bookmarks.d/atv_bookmarks.json
install -Dm755 "${SCRIPT_DIR}/linux-root/usr/local/bin/atv-streamer.sh" /usr/local/bin/atv-streamer.sh
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/default/atv-streamer" /etc/default/atv-streamer
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/systemd/system/mediamtx.service" /etc/systemd/system/mediamtx.service
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/systemd/system/atv-streamer.service" /etc/systemd/system/atv-streamer.service
mkdir -p /var/lib/openwebrx/atv

say "Enabling and starting services"
systemctl daemon-reload
systemctl enable --now mediamtx.service atv-streamer.service

say "Deploying OpenWebRX+ plugin"
"${SCRIPT_DIR}/deploy_atv_plugin.sh"

say "Basic checks"
systemctl --no-pager --full status mediamtx.service | sed -n '1,12p' || true
systemctl --no-pager --full status atv-streamer.service | sed -n '1,12p' || true
curl -I --max-time 10 http://127.0.0.1:8888/atv/index.m3u8 || true

cat <<'EOF'

Install finished.

Next steps:
1. Open OpenWebRX+ in your browser.
2. Tune to 1280.000 MHz, 2400.000 MHz, or 10491.500 MHz.
3. The ATV video player should appear automatically.

Optional direct stream test:
  http://YOUR-PI-IP:8888/atv/index.m3u8

If OpenWebRX+ is updated later, restore the plugin with:
  sudo ./deploy_atv_plugin.sh
EOF
