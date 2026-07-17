#!/usr/bin/env bash
set -euo pipefail

# openATV installer script for OpenWebRX+
# This script installs the ATV/DATV video streaming extension.

# ANSI color codes for terminal output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# Check if running as root
if [[ "${EUID}" -ne 0 ]]; then
  echo -e "${RED}ERROR: Please run with sudo:${NC}" >&2
  echo "  sudo ./install_openatv.sh" >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

# Print colored header
print_header() {
  echo -e "\n${BOLD}${BLUE}========================================${NC}"
  echo -e "${BOLD}${BLUE}  openATV Installer for OpenWebRX+${NC}"
  echo -e "${BOLD}${BLUE}========================================${NC}\n"
}

# Print step header
say() {
  echo -e "\n${BOLD}${CYAN}==> $*${NC}"
}

# Print success message
success() {
  echo -e "${GREEN}  [OK] $*${NC}"
}

# Print info message
info() {
  echo -e "${BLUE}  [INFO] $*${NC}"
}

# Print warning message
warn() {
  echo -e "${YELLOW}  [WARN] $*${NC}"
}

# Print error and exit
error_exit() {
  echo -e "${RED}  [ERROR] $*${NC}" >&2
  exit 1
}

# Check if a required file exists
require_file() {
  local file="$1"
  if [[ ! -e "$file" ]]; then
    error_exit "Missing required file: $file"
  fi
}

# Print file size in human readable format
print_file_size() {
  local file="$1"
  if [[ -f "$file" ]]; then
    local size
    size=$(stat -c%s "$file" 2>/dev/null || stat -f%z "$file" 2>/dev/null || echo "unknown")
    if [[ "$size" == "unknown" ]]; then
      echo "unknown size"
    elif [[ "$size" -lt 1024 ]]; then
      echo "${size}B"
    elif [[ "$size" -lt 1048576 ]]; then
      echo "$(( size / 1024 ))KB"
    else
      echo "$(( size / 1048576 ))MB"
    fi
  fi
}

# Print checkmark
check() {
  echo -e "${GREEN}  [OK] $*${NC}"
}

# Print cross mark
cross() {
  echo -e "${RED}  [FAIL] $*${NC}"
}

# Print section separator
separator() {
  echo -e "${CYAN}  ----------------------------------------${NC}"
}

print_header

# ============================================================
# Step 1: Check repository files
# ============================================================
say "Step 1/8: Checking repository files"

REQUIRED_FILES=(
  "deploy_atv_plugin.sh"
  "linux-root/usr/local/bin/install-mediamtx.sh"
  "linux-root/usr/local/bin/atv-streamer.sh"
  "linux-root/etc/mediamtx/mediamtx.yml"
  "linux-root/etc/openwebrx/bookmarks.d/atv_bookmarks.json"
  "linux-root/etc/systemd/system/mediamtx.service"
  "linux-root/etc/systemd/system/atv-streamer.service"
  "linux-root/etc/default/atv-streamer"
)

FILE_COUNT=0
for file in "${REQUIRED_FILES[@]}"; do
  full_path="${SCRIPT_DIR}/${file}"
  if [[ -f "$full_path" ]]; then
    FILE_COUNT=$((FILE_COUNT + 1))
    size=$(print_file_size "$full_path")
    check "Found: ${file} (${size})"
  else
    cross "Missing: ${file}"
    error_exit "Required file not found: ${file}"
  fi
done
info "All ${FILE_COUNT} required files verified"

# ============================================================
# Step 2: Check system packages
# ============================================================
say "Step 2/8: Checking required packages"

PACKAGES=("ffmpeg" "curl" "tar" "python3")
INSTALLED=0
MISSING=0

for pkg in "${PACKAGES[@]}"; do
  if command -v "$pkg" &>/dev/null || dpkg -l "$pkg" 2>/dev/null | grep -q "^ii"; then
    INSTALLED=$((INSTALLED + 1))
    check "$pkg is already installed"
  else
    MISSING=$((MISSING + 1))
    warn "$pkg is not installed, will install now"
  fi
done

if [[ "$MISSING" -gt 0 ]]; then
  info "Installing ${MISSING} missing package(s)..."
  apt update -qq
  apt install -y -qq "${PACKAGES[@]}"
  success "Package installation completed"
else
  success "All ${INSTALLED} packages already installed"
fi

# ============================================================
# Step 3: Make scripts executable
# ============================================================
say "Step 3/8: Setting script permissions"

SCRIPTS_TO_CHMOD=(
  "deploy_atv_plugin.sh"
  "linux-root/usr/local/bin/install-mediamtx.sh"
  "linux-root/usr/local/bin/atv-streamer.sh"
)

for script in "${SCRIPTS_TO_CHMOD[@]}"; do
  full_path="${SCRIPT_DIR}/${script}"
  chmod +x "$full_path"
  check "Made executable: ${script}"
done

# ============================================================
# Step 4: Install MediaMTX binary
# ============================================================
say "Step 4/8: Installing MediaMTX streaming server"

info "MediaMTX is the RTMP/HLS server for video streaming"
info "This will download the latest release from GitHub..."

if "${SCRIPT_DIR}/linux-root/usr/local/bin/install-mediamtx.sh"; then
  success "MediaMTX binary installed to /usr/local/bin/mediamtx"
  if command -v mediamtx &>/dev/null; then
    MEDIAMTX_VERSION=$(mediamtx --version 2>&1 | head -n1 || echo "unknown")
    info "MediaMTX version: ${MEDIAMTX_VERSION}"
  fi
else
  error_exit "MediaMTX installation failed"
fi

# ============================================================
# Step 5: Install configuration files
# ============================================================
say "Step 5/8: Installing configuration files"

# MediaMTX configuration
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/mediamtx/mediamtx.yml" /etc/mediamtx/mediamtx.yml
check "MediaMTX config: /etc/mediamtx/mediamtx.yml"
info "  RTSP port: 8554, RTMP port: 1935, HLS port: 8888"

# OpenWebRX bookmarks
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/openwebrx/bookmarks.d/atv_bookmarks.json" /etc/openwebrx/bookmarks.d/atv_bookmarks.json
check "ATV bookmarks: /etc/openwebrx/bookmarks.d/atv_bookmarks.json"
info "  Bookmarks for: 1280 MHz (23cm), 2400 MHz (13cm), 10491.5 MHz (QO-100)"

# ATV streamer script
install -Dm755 "${SCRIPT_DIR}/linux-root/usr/local/bin/atv-streamer.sh" /usr/local/bin/atv-streamer.sh
check "Streamer script: /usr/local/bin/atv-streamer.sh"

# Environment file
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/default/atv-streamer" /etc/default/atv-streamer
check "Environment config: /etc/default/atv-streamer"
info "  Default mode: auto, Media dir: /var/lib/openwebrx/atv/"

# Systemd services
install -Dm644 "${SCRIPT_DIR}/linux-root/etc/systemd/system/mediamtx.service" /etc/systemd/system/mediamtx.service
check "MediaMTX service: /etc/systemd/system/mediamtx.service"

install -Dm644 "${SCRIPT_DIR}/linux-root/etc/systemd/system/atv-streamer.service" /etc/systemd/system/atv-streamer.service
check "ATV streamer service: /etc/systemd/system/atv-streamer.service"

# Create media directory
mkdir -p /var/lib/openwebrx/atv
check "Media directory: /var/lib/openwebrx/atv/"
info "  Place .mp4, .mkv, .ts files here for local playback"

# ============================================================
# Step 6: Enable and start services
# ============================================================
say "Step 6/8: Enabling and starting services"

systemctl daemon-reload
check "Systemd daemon reloaded"

info "Enabling mediamtx.service..."
systemctl enable mediamtx.service
check "mediamtx.service enabled"

info "Enabling atv-streamer.service..."
systemctl enable atv-streamer.service
check "atv-streamer.service enabled"

info "Starting mediamtx.service..."
if systemctl start mediamtx.service; then
  success "mediamtx.service started"
else
  warn "mediamtx.service failed to start (may already be running)"
fi

info "Starting atv-streamer.service..."
if systemctl start atv-streamer.service; then
  success "atv-streamer.service started"
else
  warn "atv-streamer.service failed to start (may already be running)"
fi

# ============================================================
# Step 7: Deploy OpenWebRX+ plugin
# ============================================================
say "Step 7/8: Deploying OpenWebRX+ plugin"

info "This will inject the ATV player into OpenWebRX+..."
if "${SCRIPT_DIR}/deploy_atv_plugin.sh"; then
  success "ATV plugin deployed successfully"
else
  warn "Plugin deployment reported issues (OpenWebRX+ may need manual restart)"
fi

# ============================================================
# Step 8: Health checks
# ============================================================
say "Step 8/8: Running health checks"

separator
echo -e "${BOLD}Service Status:${NC}"
separator

# Check mediamtx service
if systemctl is-active --quiet mediamtx.service 2>/dev/null; then
  check "mediamtx.service: active (running)"
else
  warn "mediamtx.service: not active"
fi

# Check atv-streamer service
if systemctl is-active --quiet atv-streamer.service 2>/dev/null; then
  check "atv-streamer.service: active (running)"
else
  warn "atv-streamer.service: not active"
fi

separator
echo -e "${BOLD}Network Endpoints:${NC}"
separator

# Check HLS endpoint
info "Testing HLS endpoint: http://127.0.0.1:8888/atv/index.m3u8"
if curl -sI --max-time 10 http://127.0.0.1:8888/atv/index.m3u8 2>/dev/null | grep -q "200\|201\|202\|204"; then
  check "HLS endpoint: responding"
else
  warn "HLS endpoint: not responding (stream may not be active yet)"
fi

# Check RTMP port
info "Checking RTMP port: 1935"
if ss -tlnp 2>/dev/null | grep -q ":1935"; then
  check "RTMP port 1935: listening"
else
  warn "RTMP port 1935: not listening"
fi

# Check RTSP port
info "Checking RTSP port: 8554"
if ss -tlnp 2>/dev/null | grep -q ":8554"; then
  check "RTSP port 8554: listening"
else
  warn "RTSP port 8554: not listening"
fi

# Check installed files summary
separator
echo -e "${BOLD}Installed Files:${NC}"
separator

INSTALLED_FILES=(
  "/etc/mediamtx/mediamtx.yml"
  "/etc/openwebrx/bookmarks.d/atv_bookmarks.json"
  "/usr/local/bin/atv-streamer.sh"
  "/usr/local/bin/mediamtx"
  "/etc/default/atv-streamer"
  "/etc/systemd/system/mediamtx.service"
  "/etc/systemd/system/atv-streamer.service"
  "/var/lib/openwebrx/atv/"
)

for file in "${INSTALLED_FILES[@]}"; do
  if [[ -e "$file" ]]; then
    if [[ -d "$file" ]]; then
      check "DIR  ${file}"
    else
      size=$(print_file_size "$file")
      check "FILE ${file} (${size})"
    fi
  else
    cross "MISSING ${file}"
  fi
done

# Final summary
echo ""
echo -e "${BOLD}${GREEN}========================================${NC}"
echo -e "${BOLD}${GREEN}  Installation Complete!${NC}"
echo -e "${BOLD}${GREEN}========================================${NC}"
echo ""
echo -e "${BOLD}Next steps:${NC}"
echo "  1. Open OpenWebRX+ in your browser"
echo "  2. Tune to one of these ATV frequencies:"
echo "     - 1280.000 MHz  (23cm ATV relay)"
echo "     - 2400.000 MHz  (13cm ATV relay)"
echo "     - 10491.500 MHz (QO-100 DATV beacon)"
echo "  3. The ATV video player should appear automatically"
echo ""
echo -e "${BOLD}Manual mode:${NC}"
echo "  Use the ATV/DATV/OFF buttons in the receiver panel"
echo ""
echo -e "${BOLD}Direct stream test:${NC}"
echo "  http://YOUR-PI-IP:8888/atv/index.m3u8"
echo ""
echo -e "${BOLD}After OpenWebRX+ updates, restore with:${NC}"
echo "  sudo ./deploy_atv_plugin.sh"
echo ""
echo -e "${BOLD}Configuration:${NC}"
echo "  Edit /etc/default/atv-streamer to change settings"
echo "  Place video files in /var/lib/openwebrx/atv/"
echo ""
