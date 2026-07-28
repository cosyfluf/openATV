#!/usr/bin/env bash
# Build the openatv .deb package
# Requires: dpkg-dev, debhelper
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

echo "==> Checking build dependencies..."
for cmd in dpkg-buildpackage dh_make; do
    if ! command -v "$cmd" &>/dev/null 2>&1; then
        echo "ERROR: $cmd not found. Install dpkg-dev and debhelper:" >&2
        echo "  sudo apt install dpkg-dev debhelper" >&2
        exit 1
    fi
done

echo "==> Setting execute permissions (required by lintian)..."
chmod +x debian/rules debian/postinst debian/prerm debian/postrm

echo "==> Building .deb package..."
dpkg-buildpackage -b -us -uc

echo ""
echo "==> Done. The .deb file is in the parent directory:"
ls -lh ../openatv_*.deb 2>/dev/null || echo "(not found - check build output)"
