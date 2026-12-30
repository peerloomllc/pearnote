#!/usr/bin/env bash
# Build and check the macOS desktop app on the Mac Mini over SSH (from
# PearOffice). Syncs this repo, ../peerloom-core and ../peerloom-device-link
# to ~/peerloomllc/pearnote-build (arm64) or ~/peerloomllc/pearnote-build-x64
# (Intel), installs, stages for darwin-<arch>, runs electron-builder, runs the
# packaged check there and copies the dmg and zip back to desktop/dist/.
#
# Usage: scripts/build-desktop-mac.sh [arm64|x64]     (default arm64)
#
# Unsigned unless SIGN=1. With SIGN=1 it signs with the Developer ID
# Application certificate and notarizes with a notarytool profile, both in
# the Mac's build keychain. NOTARY_PROFILE picks the profile.
set -euo pipefail

ARCH="${1:-arm64}"
MAC="${MAC_MINI_HOST:-Tims-Mac-mini.local}"
SUFFIX=""; [ "$ARCH" = "x64" ] && SUFFIX="-x64"
REMOTE="${MAC_BUILD_DIR:-peerloomllc/pearnote-build$SUFFIX}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RSYNC_PATH="/opt/homebrew/bin/rsync"

ssh -o BatchMode=yes -o ConnectTimeout=6 "$MAC" exit || { echo "cannot reach $MAC" >&2; exit 1; }

EXCLUDES=(--exclude node_modules --exclude dist --exclude 'desktop/dist' --exclude 'desktop/build/resources' --exclude 'desktop/build/spelling' --exclude '.git' --exclude android --exclude ios --exclude 'assets/*.bundle')
echo "==> sync source"
ssh -o BatchMode=yes "$MAC" "mkdir -p ~/$REMOTE/pearnote ~/$REMOTE/peerloom-core ~/$REMOTE/peerloom-device-link"
rsync -a --delete --rsync-path="$RSYNC_PATH" "${EXCLUDES[@]}" "$ROOT/" "$MAC:$REMOTE/pearnote/"
for sib in peerloom-core peerloom-device-link; do
  rsync -a --delete --rsync-path="$RSYNC_PATH" --exclude node_modules --exclude .git "$ROOT/../$sib/" "$MAC:$REMOTE/$sib/"
done

echo "==> install, stage, build on the Mac ($ARCH, SIGN=${SIGN:-0})"
ssh -o BatchMode=yes "$MAC" "zsh -lc 'cd ~/$REMOTE/pearnote && ARCH=$ARCH SIGN=${SIGN:-0} NOTARY_PROFILE=${NOTARY_PROFILE:-pearcircle-seeder-notary} ./scripts/mac-build-desktop.sh'"

echo "==> packaged check on the Mac"
APP_DIR=$([ "$ARCH" = "arm64" ] && echo mac-arm64 || echo mac)
ssh -o BatchMode=yes "$MAC" "zsh -lc 'cd ~/$REMOTE/pearnote && node scripts/smoke-packaged.js desktop/dist/$APP_DIR/PearNote.app/Contents/MacOS/PearNote'"

echo "==> copy installers back"
mkdir -p "$ROOT/desktop/dist"
scp -q "$MAC:$REMOTE/pearnote/desktop/dist/*.dmg" "$MAC:$REMOTE/pearnote/desktop/dist/*.zip" "$ROOT/desktop/dist/"
ls -la "$ROOT/desktop/dist/" | grep -E 'mac|dmg'
