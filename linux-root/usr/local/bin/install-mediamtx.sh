#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo $0" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

RELEASE_JSON="$TMP_DIR/release.json"
INSTALL_DIR="/usr/local/bin"
CONFIG_DIR="/etc/mediamtx"

detect_arch_suffix() {
  local arch
  arch="$(uname -m)"

  case "$arch" in
    x86_64|amd64)
      printf 'linux_amd64.tar.gz\n'
      ;;
    aarch64|arm64)
      printf 'linux_arm64.tar.gz\n'
      ;;
    armv7l|armv7|armhf)
      printf 'linux_armv7.tar.gz\n'
      ;;
    *)
      echo "Unsupported architecture: $arch" >&2
      echo "Supported architectures: amd64, arm64, armv7" >&2
      exit 1
      ;;
  esac
}

ARCHIVE_SUFFIX="$(detect_arch_suffix)"
ARCHIVE="$TMP_DIR/mediamtx_${ARCHIVE_SUFFIX}"

echo "[1/5] Detected architecture package: ${ARCHIVE_SUFFIX}"
echo "[2/5] Querying latest MediaMTX release metadata..."
curl -fsSL 'https://api.github.com/repos/bluenviron/mediamtx/releases/latest' -o "$RELEASE_JSON"

ASSET_URL="$(
  python3 - "$RELEASE_JSON" "$ARCHIVE_SUFFIX" <<'PY'
import json
import sys

release_json = sys.argv[1]
suffix = sys.argv[2]

with open(release_json, "r", encoding="utf-8") as handle:
    release = json.load(handle)

for asset in release.get("assets", []):
    url = asset.get("browser_download_url", "")
    if url.endswith(suffix):
        print(url)
        break
else:
    raise SystemExit(f"Could not find {suffix} in latest release")
PY
)"

echo "[3/5] Downloading $ASSET_URL ..."
curl -fL "$ASSET_URL" -o "$ARCHIVE"

echo "[4/5] Extracting and installing MediaMTX..."
tar -xzf "$ARCHIVE" -C "$TMP_DIR"

if [[ ! -x "$TMP_DIR/mediamtx" ]]; then
  echo "Extracted archive does not contain a mediamtx binary." >&2
  exit 1
fi

install -Dm755 "$TMP_DIR/mediamtx" "$INSTALL_DIR/mediamtx"
install -d -m 0755 "$CONFIG_DIR"

echo "[5/5] Done."
echo "MediaMTX installation complete."
echo "Binary : $INSTALL_DIR/mediamtx"
echo "Config : $CONFIG_DIR/mediamtx.yml"
