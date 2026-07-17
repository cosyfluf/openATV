#!/usr/bin/env bash
set -euo pipefail

# openATV uninstaller script
# This script removes the ATV/DATV video streaming extension.

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

if [[ "${EUID}" -ne 0 ]]; then
  echo -e "${RED}ERROR: Please run with sudo:${NC}" >&2
  echo "  sudo ./uninstall_openatv.sh" >&2
  exit 1
fi

say() {
  echo -e "\n${BOLD}${CYAN}==> $*${NC}"
}

success() {
  echo -e "${GREEN}  [OK] $*${NC}"
}

warn() {
  echo -e "${YELLOW}  [WARN] $*${NC}"
}

removed() {
  echo -e "${GREEN}  [REMOVED] $*${NC}"
}

skipped() {
  echo -e "${YELLOW}  [SKIPPED] $* (not found)${NC}"
}

remove_file() {
  local file="$1"
  if [[ -e "$file" ]]; then
    rm -f "$file"
    removed "$file"
    return 0
  else
    skipped "$file"
    return 1
  fi
}

remove_dir() {
  local dir="$1"
  if [[ -d "$dir" ]]; then
    rm -rf "$dir"
    removed "$dir"
    return 0
  else
    skipped "$dir"
    return 1
  fi
}

echo -e "${BOLD}${CYAN}========================================${NC}"
echo -e "${BOLD}${CYAN}  openATV Uninstaller${NC}"
echo -e "${BOLD}${CYAN}========================================${NC}"

# ============================================================
# Step 1: Stop and disable services
# ============================================================
say "Step 1/6: Stopping and disabling services"

if systemctl is-active --quiet atv-streamer.service 2>/dev/null; then
  systemctl stop atv-streamer.service
  success "Stopped atv-streamer.service"
else
  skipped "atv-streamer.service (not running)"
fi

if systemctl is-active --quiet mediamtx.service 2>/dev/null; then
  systemctl stop mediamtx.service
  success "Stopped mediamtx.service"
else
  skipped "mediamtx.service (not running)"
fi

if systemctl is-enabled --quiet atv-streamer.service 2>/dev/null; then
  systemctl disable atv-streamer.service
  success "Disabled atv-streamer.service"
else
  skipped "atv-streamer.service (not enabled)"
fi

if systemctl is-enabled --quiet mediamtx.service 2>/dev/null; then
  systemctl disable mediamtx.service
  success "Disabled mediamtx.service"
else
  skipped "mediamtx.service (not enabled)"
fi

# ============================================================
# Step 2: Remove systemd service files
# ============================================================
say "Step 2/6: Removing systemd service files"

remove_file /etc/systemd/system/mediamtx.service
remove_file /etc/systemd/system/atv-streamer.service
systemctl daemon-reload

# ============================================================
# Step 3: Remove configuration files
# ============================================================
say "Step 3/6: Removing configuration files"

remove_file /etc/mediamtx/mediamtx.yml
remove_file /etc/default/atv-streamer

# Remove mediamtx directory if empty
if [[ -d /etc/mediamtx ]]; then
  rmdir /etc/mediamtx 2>/dev/null && removed "/etc/mediamtx (empty)" || warn "/etc/mediamtx (not empty, kept)"
fi

# ============================================================
# Step 4: Remove installed scripts and binaries
# ============================================================
say "Step 4/6: Removing installed scripts and binaries"

remove_file /usr/local/bin/atv-streamer.sh
remove_file /usr/local/bin/mediamtx

# ============================================================
# Step 5: Remove OpenWebRX+ plugin and bookmarks
# ============================================================
say "Step 5/6: Removing OpenWebRX+ plugin and bookmarks"

remove_file /etc/openwebrx/bookmarks.d/atv_bookmarks.json

# Find and remove the ATV plugin from OpenWebRX
find_htdocs() {
  local candidates=(
    "/usr/lib/python3/dist-packages/htdocs"
    "/opt/openwebrx/htdocs"
  )

  local candidate
  for candidate in "${candidates[@]}"; do
    if [[ -f "${candidate}/openwebrx.js" ]]; then
      echo "$candidate"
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

HTDOCS="$(find_htdocs || true)"
if [[ -n "$HTDOCS" ]]; then
  PLUGIN_DIR="${HTDOCS}/plugins/receiver/atv-player"
  INIT_FILE="${HTDOCS}/plugins/receiver/init.js"

  if [[ -d "$PLUGIN_DIR" ]]; then
    remove_dir "$PLUGIN_DIR"
  fi

  if [[ -f "$INIT_FILE" ]]; then
    if grep -q "BEGIN OPENATV ATV PLAYER" "$INIT_FILE"; then
      sed -i '/\/\/ BEGIN OPENATV ATV PLAYER/,/\/\/ END OPENATV ATV PLAYER/d' "$INIT_FILE"
      removed "OpenATV loader block from ${INIT_FILE}"
    fi
  fi

  # Restart OpenWebRX if running
  for svc in openwebrx openwebrx.service owrx owrx.service; do
    if systemctl is-active --quiet "$svc" 2>/dev/null; then
      systemctl restart "$svc"
      success "Restarted ${svc}"
      break
    fi
  done
else
  warn "Could not find OpenWebRX htdocs directory"
fi

# ============================================================
# Step 6: Remove media directory
# ============================================================
say "Step 6/6: Removing media directory"

if [[ -d /var/lib/openwebrx/atv ]]; then
  rm -rf /var/lib/openwebrx/atv
  removed "/var/lib/openwebrx/atv/"
else
  skipped "/var/lib/openwebrx/atv/ (not found)"
fi

# Final summary
echo ""
echo -e "${BOLD}${GREEN}========================================${NC}"
echo -e "${BOLD}${GREEN}  Uninstall Complete!${NC}"
echo -e "${BOLD}${GREEN}========================================${NC}"
echo ""
echo "Removed:"
echo "  - MediaMTX streaming server"
echo "  - ATV streamer service"
echo "  - OpenWebRX+ ATV plugin"
echo "  - ATV bookmarks"
echo "  - Configuration files"
echo ""
echo "Note: System packages (ffmpeg, curl, tar, python3) were NOT removed."
echo "      Remove them manually with: sudo apt remove ffmpeg curl tar python3"
echo ""
