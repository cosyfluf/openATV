#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo $0" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

ARCHIVE="$TMP_DIR/mediamtx_linux_amd64.tar.gz"
RELEASE_JSON="$TMP_DIR/release.json"
INSTALL_DIR="/usr/local/bin"
CONFIG_DIR="/etc/mediamtx"

echo "[1/5] Querying latest MediaMTX release metadata..."
curl -fsSL 'https://api.github.com/repos/bluenviron/mediamtx/releases/latest' -o "$RELEASE_JSON"

ASSET_URL="$(
  python3 - "$RELEASE_JSON" <<'PY'
import json
import sys

with open(sys.argv[1], "r", encoding="utf-8") as handle:
    release = json.load(handle)

for asset in release.get("assets", []):
    url = asset.get("browser_download_url", "")
    if url.endswith("linux_amd64.tar.gz"):
        print(url)
        break
else:
    raise SystemExit("Could not find linux_amd64 asset in latest release")
PY
)"

echo "[2/5] Downloading $ASSET_URL ..."
curl -fL "$ASSET_URL" -o "$ARCHIVE"

echo "[3/5] Extracting archive..."
tar -xzf "$ARCHIVE" -C "$TMP_DIR"

if [[ ! -x "$TMP_DIR/mediamtx" ]]; then
  echo "Extracted archive does not contain a mediamtx binary." >&2
  exit 1
fi

echo "[4/5] Installing binary to $INSTALL_DIR ..."
install -Dm755 "$TMP_DIR/mediamtx" "$INSTALL_DIR/mediamtx"

echo "[5/5] Ensuring config directory exists..."
install -d -m 0755 "$CONFIG_DIR"

echo "MediaMTX installation complete."
echo "Binary : $INSTALL_DIR/mediamtx"
echo "Config : $CONFIG_DIR/mediamtx.yml"
