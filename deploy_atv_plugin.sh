#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo $0" >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_SOURCE_DIR="${SCRIPT_DIR}/openwebrx-plugin/receiver/atv-player"
TARGET_HTDOCS="${OPENWEBRX_HTDOCS:-}"
TARGET_INIT=""

find_htdocs() {
  local candidates=(
    "/usr/lib/python3/dist-packages/htdocs"
    "/opt/openwebrx/htdocs"
  )

  local candidate
  for candidate in "${candidates[@]}"; do
    if [[ -f "${candidate}/openwebrx.js" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done

  local discovered
  discovered="$(find / -path '*/htdocs/openwebrx.js' 2>/dev/null | head -n1 || true)"
  if [[ -n "$discovered" ]]; then
    dirname "$discovered"
    return 0
  fi

  return 1
}

update_loader_block() {
  local init_file="$1"
  local begin_marker='// BEGIN OPENATV ATV PLAYER'
  local end_marker='// END OPENATV ATV PLAYER'

  # Remove old loader block if it exists
  if [[ -f "$init_file" ]] && grep -Fq "$begin_marker" "$init_file"; then
    echo "Removing old OPENATV loader block..."
    sed -i "/$begin_marker/,/$end_marker/d" "$init_file"
  fi

  # Append fresh loader block
  cat >>"$init_file" <<'EOF'

// BEGIN OPENATV ATV PLAYER
(async () => {
  if (!Plugins.isLoaded('utils', 0.1)) {
    await Plugins.load('https://0xaf.github.io/openwebrxplus-plugins/receiver/utils/utils.js');
  }

  if (!Plugins.isLoaded('notify', 0.1)) {
    await Plugins.load('https://0xaf.github.io/openwebrxplus-plugins/receiver/notify/notify.js');
  }

  await Plugins.load('atv-player');
})();
// END OPENATV ATV PLAYER
EOF

  echo "Loader block written to ${init_file}"
}

restart_openwebrx() {
  local services=(
    openwebrx
    openwebrx.service
    owrx
    owrx.service
  )

  local service
  for service in "${services[@]}"; do
    if systemctl cat "$service" >/dev/null 2>&1; then
      systemctl restart "$service"
      echo "Restarted ${service}"
      return 0
    fi
  done

  echo "OpenWebRX service name not auto-detected. Restart it manually after deployment." >&2
  return 1
}

if [[ ! -d "$PLUGIN_SOURCE_DIR" ]]; then
  echo "Plugin source not found: $PLUGIN_SOURCE_DIR" >&2
  exit 1
fi

if [[ -z "$TARGET_HTDOCS" ]]; then
  TARGET_HTDOCS="$(find_htdocs)"
fi

if [[ -z "$TARGET_HTDOCS" || ! -d "$TARGET_HTDOCS" ]]; then
  echo "Could not locate the OpenWebRX htdocs directory." >&2
  exit 1
fi

TARGET_RECEIVER_DIR="${TARGET_HTDOCS}/plugins/receiver"
TARGET_PLUGIN_DIR="${TARGET_RECEIVER_DIR}/atv-player"
TARGET_INIT="${TARGET_RECEIVER_DIR}/init.js"

echo "OpenWebRX htdocs: ${TARGET_HTDOCS}"

install -d -m 0755 "$TARGET_PLUGIN_DIR"
install -m 0644 "${PLUGIN_SOURCE_DIR}/atv-player.js" "${TARGET_PLUGIN_DIR}/atv-player.js"
echo "Plugin installed: ${TARGET_PLUGIN_DIR}/atv-player.js"

if [[ ! -f "$TARGET_INIT" ]]; then
  install -d -m 0755 "$TARGET_RECEIVER_DIR"
  : > "$TARGET_INIT"
  echo "Created new init.js"
fi

update_loader_block "$TARGET_INIT"
restart_openwebrx || true

echo ""
echo "Deployment complete."
echo "Plugin: ${TARGET_PLUGIN_DIR}/atv-player.js"
echo "Loader: ${TARGET_INIT}"
