#!/usr/bin/env bash
# Build PearNote for the iPhone Simulator on the Mac mini and launch it
# (suite rule 7). Cut down from PearCare's ios-dev-install.sh (SIM=1 path):
# bundles here, a fresh ios/ from app.json, then rsync, npm install, pod
# install and an unsigned Release build on the Mac.
#
# Usage: ./scripts/ios-sim.sh   (SIM_NAME overrides the Simulator)
set -euo pipefail

MAC_MINI="${MAC_MINI:-Tims-Mac-mini.local}"
MAC_REPO_PATH="${MAC_REPO_PATH:-peerloomllc/pearnote}"
SIM_NAME="${SIM_NAME:-PearCare-iOS27}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
step() { printf '\n\033[1;36m==>\033[0m %s\n' "$*"; }

step "build bundles (bare:ios + ui)"
cd "$REPO_ROOT"
npm run build:bare:ios
npm run build:ui

step "regenerate ios/ (expo prebuild)"
rm -rf ios
CI=1 npx expo prebuild -p ios --no-install

step "rsync to ${MAC_MINI}:${MAC_REPO_PATH}/"
rsync -az --delete --exclude='node_modules/' --exclude='ios/Pods/' --exclude='ios/build/' --exclude='android/' --exclude='.git/' --exclude='.expo/' --exclude='desktop/' --exclude='dist/' \
  "$REPO_ROOT/" "${MAC_MINI}:${MAC_REPO_PATH}/"
# The file: siblings too, so the Mac's addons match the bundle's.
for sib in peerloom-core peerloom-device-link; do
  rsync -az --delete --exclude=node_modules/ --exclude=.git/ "$REPO_ROOT/../$sib/" "${MAC_MINI}:$(dirname "$MAC_REPO_PATH")/$sib/"
done

step "npm install and pod install on $MAC_MINI"
ssh "$MAC_MINI" "bash -lc 'cd $MAC_REPO_PATH && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npm install >/dev/null && cd ios && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install | tail -2'"

step "build for the Simulator ($SIM_NAME)"
ssh "$MAC_MINI" "bash -lc '
  set -euo pipefail
  cd $MAC_REPO_PATH/ios
  XCODE_PATH=\$(printf %s \"\$PATH\" | sed \"s|/opt/homebrew/bin:||g; s|:/opt/homebrew/bin||g\")
  PATH=\"\$XCODE_PATH\" xcodebuild -workspace PearNote.xcworkspace -scheme PearNote \
    -configuration Release -sdk iphonesimulator \
    -destination \"platform=iOS Simulator,name=$SIM_NAME\" \
    -derivedDataPath /tmp/PearNote-sim CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= build \
    > /tmp/PearNote-sim.log 2>&1 || true
  grep -E \"^error:|BUILD FAILED|BUILD SUCCEEDED\" /tmp/PearNote-sim.log || true
  # Never install the last good build when this one failed.
  grep -q \"BUILD SUCCEEDED\" /tmp/PearNote-sim.log || { tail -5 /tmp/PearNote-sim.log; exit 1; }
  APP=/tmp/PearNote-sim/Build/Products/Release-iphonesimulator/PearNote.app
  test -d \$APP
  xcrun simctl boot \"$SIM_NAME\" 2>/dev/null || true
  xcrun simctl bootstatus \"$SIM_NAME\" -b >/dev/null
  xcrun simctl install \"$SIM_NAME\" \$APP
  xcrun simctl launch \"$SIM_NAME\" com.peerloom.pearnote
'"
step "Done. PearNote is running on the Simulator $SIM_NAME"
