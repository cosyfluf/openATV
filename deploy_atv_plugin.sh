#!/usr/bin/env bash
set -euo pipefail

# Deploy the openATV plugin into an existing OpenWebRX+ installation.
# This script NEVER overwrites the original init.js content.
# It only injects a single Plugins.load() line for the ATV plugin.

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo $0" >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_SOURCE_DIR="${SCRIPT_DIR}/openwebrx-plugin/receiver/atv-player"
TARGET_HTDOCS="${OPENWEBRX_HTDOCS:-}"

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

ensure_init_js() {
  local init_file="$1"
  local sample_file="${init_file}.sample"
  local marker='OPENATV ATV PLAYER'

  # If init.js is missing or does not contain any Plugins.load call, restore from sample
  if [[ ! -f "$init_file" ]] || ! grep -q 'Plugins\.load' "$init_file" 2>/dev/null; then
    if [[ -f "$sample_file" ]]; then
      echo "init.js is missing or broken, restoring from .sample"
      cp "$sample_file" "$init_file"
    elif [[ ! -f "$init_file" ]]; then
      echo "Creating minimal init.js"
      cat >"$init_file" <<'MINEOF'
// Receiver plugins initialization.
const rp_url = 'https://0xaf.github.io/openwebrxplus-plugins/receiver';
Plugins.load(rp_url + '/utils/utils.js').then(async function () {
    await Plugins.load(rp_url + '/notify/notify.js');
});
MINEOF
    fi
  fi

  # Remove any old openATV block (between markers) if present
  if grep -Fq "$marker" "$init_file" 2>/dev/null; then
    echo "Removing old openATV loader block..."
    sed -i "/BEGIN OPENATV/,/END OPENATV/d" "$init_file"
  fi

  # Remove trailing blank lines
  sed -i -e :a -e '/^\n*$/{$d;N;ba' -e '}' "$init_file"

  # Inject our plugin load line.
  # Strategy: find the last Plugins.load line and add our line after it.
  if grep -q 'Plugins\.load' "$init_file"; then
    echo "" >> "$init_file"
    echo "// BEGIN OPENATV ATV PLAYER" >> "$init_file"
    echo "    Plugins.load('atv-player');" >> "$init_file"
    echo "// END OPENATV ATV PLAYER" >> "$init_file"
    echo "Injected atv-player load into init.js"
  else
    echo "WARNING: Could not find Plugins.load in init.js. Appending at end." >&2
    echo "" >> "$init_file"
    echo "// BEGIN OPENATV ATV PLAYER" >> "$init_file"
    echo "Plugins.load('atv-player');" >> "$init_file"
    echo "// END OPENATV ATV PLAYER" >> "$init_file"
  fi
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

ensure_init_js "$TARGET_INIT"

echo ""
echo "init.js contents:"
echo "---"
cat "$TARGET_INIT"
echo "---"
echo ""

restart_openwebrx || true

echo ""
echo "Deployment complete."
