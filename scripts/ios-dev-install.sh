#!/usr/bin/env bash
# Build PearNote for an iPhone on the Mac mini, signed for development, and
# install it on the iPhone plugged into the Mac (suite rule 7). Cut down from
# PearCare's ios-dev-install.sh; the first steps match scripts/ios-sim.sh.
#
# app.json asks for Associated Domains (applinks:peerloomllc.com, so a tapped
# join link opens the app). The Mac's Xcode has no account signed in, so the
# archive signs in with the App Store Connect key instead: it turns the
# capability on for the com.peerloom.pearnote App ID and fetches a matching
# profile. Pass the key the release scripts use:
#   ASC_KEY_ID=... ASC_ISSUER_ID=... ./scripts/ios-dev-install.sh
# (its .p8 is in ~/.appstoreconnect/private_keys on the Mac).
#
# SKIP_INSTALL=1 stops after the IPA is exported.
set -euo pipefail

MAC_MINI="${MAC_MINI:-Tims-Mac-mini.local}"
MAC_REPO_PATH="${MAC_REPO_PATH:-peerloomllc/pearnote}"
DEVICE="${DEVICE:-00008030-0009714C2613402E}" # the iPhone SE
TEAM_ID="${TEAM_ID:-G79ALD29NA}"
KEYCHAIN_PATH="${KEYCHAIN_PATH:-~/Library/Keychains/buildkey.keychain}"
ARCHIVE_PATH=/tmp/PearNote.xcarchive
EXPORT_DIR=/tmp/PearNote-dev
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
step() { printf '\n\033[1;36m==>\033[0m %s\n' "$*"; }

if [ -z "${ASC_KEY_ID:-}" ] || [ -z "${ASC_ISSUER_ID:-}" ]; then
  echo "Set ASC_KEY_ID and ASC_ISSUER_ID (the App Store Connect key) first." >&2
  exit 1
fi
ASC_AUTH="-authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8 -authenticationKeyID ${ASC_KEY_ID} -authenticationKeyIssuerID ${ASC_ISSUER_ID}"

step "build bundles (bare:ios + ui)"
cd "$REPO_ROOT"
npm run build:bare:ios
npm run build:ui

step "regenerate ios/ (expo prebuild)"
rm -rf ios
CI=1 npx expo prebuild -p ios --no-install

step "rsync to ${MAC_MINI}:${MAC_REPO_PATH}/"
rsync -az --delete --exclude='node_modules/' --exclude='ios/Pods/' --exclude='ios/build/' --exclude='android/' --exclude='.git/' --exclude='.expo/' --exclude='desktop/' \
  "$REPO_ROOT/" "${MAC_MINI}:${MAC_REPO_PATH}/"
# The file: siblings too, so the Mac's addons match the bundle's.
for sib in peerloom-core peerloom-device-link; do
  rsync -az --delete --exclude=node_modules/ --exclude=.git/ "$REPO_ROOT/../$sib/" "${MAC_MINI}:$(dirname "$MAC_REPO_PATH")/$sib/"
done

step "npm install and pod install on $MAC_MINI"
ssh "$MAC_MINI" "bash -lc 'cd $MAC_REPO_PATH && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npm install >/dev/null && cd ios && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install | tail -2'"

step "archive and export a development IPA"
ssh "$MAC_MINI" "bash -lc '
  set -euo pipefail
  cd $MAC_REPO_PATH/ios
  security unlock-keychain -p \"\" $KEYCHAIN_PATH
  security list-keychains -s $KEYCHAIN_PATH ~/Library/Keychains/login.keychain-db /Library/Keychains/System.keychain
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k \"\" $KEYCHAIN_PATH >/dev/null 2>&1 || true
  XCODE_PATH=\$(printf %s \"\$PATH\" | sed \"s|/opt/homebrew/bin:||g; s|:/opt/homebrew/bin||g\")
  rm -rf $ARCHIVE_PATH $EXPORT_DIR
  PATH=\"\$XCODE_PATH\" xcodebuild -workspace PearNote.xcworkspace -scheme PearNote \
    -configuration Release -destination generic/platform=iOS -archivePath $ARCHIVE_PATH \
    DEVELOPMENT_TEAM=$TEAM_ID CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates $ASC_AUTH \
    archive 2>&1 | grep -E \"^error:|ARCHIVE FAILED|ARCHIVE SUCCEEDED\" || true
  test -d $ARCHIVE_PATH
  printf \"%s\" \"<?xml version=\\\"1.0\\\" encoding=\\\"UTF-8\\\"?><plist version=\\\"1.0\\\"><dict><key>method</key><string>development</string><key>teamID</key><string>$TEAM_ID</string><key>signingStyle</key><string>automatic</string></dict></plist>\" > /tmp/PearNoteExportDev.plist
  PATH=\"\$XCODE_PATH\" xcodebuild -exportArchive -archivePath $ARCHIVE_PATH -exportPath $EXPORT_DIR \
    -exportOptionsPlist /tmp/PearNoteExportDev.plist -allowProvisioningUpdates $ASC_AUTH \
    OTHER_CODE_SIGN_FLAGS=\"--keychain $KEYCHAIN_PATH\" 2>&1 | tail -2
  test -f $EXPORT_DIR/PearNote.ipa
  codesign -d --entitlements - $ARCHIVE_PATH/Products/Applications/PearNote.app 2>/dev/null | grep -q applinks:peerloomllc.com \
    || { echo \"The build has no Associated Domains entitlement.\" >&2; exit 1; }
'"

if [ "${SKIP_INSTALL:-0}" != "1" ]; then
  step "install on the iPhone ($DEVICE)"
  ssh "$MAC_MINI" "xcrun devicectl device install app --device $DEVICE $EXPORT_DIR/PearNote.ipa 2>&1 | tail -3"
fi
step "Done. IPA: $EXPORT_DIR/PearNote.ipa on $MAC_MINI"
