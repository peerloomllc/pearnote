#!/usr/bin/env bash
# Build PearNote for the App Store on the Mac mini, check it with Apple and
# upload it. Run from this machine; release.sh step 11 calls it. The build
# steps are scripts/ios-dev-install.sh's, with an App Store export; the
# upload and the check before it follow PearCare's ios-appstore.sh.
#
# The archive signs automatically with the App Store Connect key, as in
# ios-dev-install.sh. The export signs with the "PearNote App Store" profile
# (IOS_APP_STORE on the Apple Distribution certificate in the Mac's build
# keychain, made with asc on 2026-12-15 and installed on the Mac); the key may
# not use Apple's cloud signing for App Store builds. The profile carries
# Associated Domains (applinks:peerloomllc.com), and the build stops if the
# entitlement is missing: join links would open Safari instead.
#
# Needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_APP_ID (scripts/.env); the key's
# .p8 is in ~/.appstoreconnect/private_keys here and on the Mac.
# The build number is app.json's ios.buildNumber (release.sh bumps it).
#
# SKIP_UPLOAD=1 stops after Apple's check.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -f "$REPO_ROOT/scripts/.env" ]; then
  set -a; . "$REPO_ROOT/scripts/.env"; set +a
fi
MAC_MINI="${MAC_MINI_HOST:-Tims-Mac-mini.local}"
MAC_REPO_PATH="${MAC_REPO_PATH:-peerloomllc/pearnote}"
TEAM_ID="${ASC_TEAM_ID:-G79ALD29NA}"
KEYCHAIN_PATH="${KEYCHAIN_PATH:-~/Library/Keychains/buildkey.keychain}"
ARCHIVE_PATH=/tmp/PearNote-store.xcarchive
EXPORT_DIR=/tmp/PearNote-store
LOCAL_IPA=/tmp/PearNote-store/PearNote.ipa
step() { printf '\n\033[1;36m==>\033[0m %s\n' "$*"; }

if [ -z "${ASC_KEY_ID:-}" ] || [ -z "${ASC_ISSUER_ID:-}" ] || [ -z "${ASC_APP_ID:-}" ]; then
  echo "Set ASC_KEY_ID, ASC_ISSUER_ID and ASC_APP_ID in scripts/.env first." >&2
  exit 1
fi
ASC_AUTH="-authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8 -authenticationKeyID ${ASC_KEY_ID} -authenticationKeyIssuerID ${ASC_ISSUER_ID}"
BUILD=$(node -p "require('$REPO_ROOT/app.json').expo.ios.buildNumber")
step "PearNote $(node -p "require('$REPO_ROOT/app.json').expo.version") build $BUILD"

ssh -o BatchMode=yes -o ConnectTimeout=6 "$MAC_MINI" exit || { echo "cannot reach $MAC_MINI (asleep or locked?)" >&2; exit 1; }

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

step "archive and export for the App Store"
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
    archive > /tmp/PearNote-store-archive.log 2>&1 || true
  grep -E \"^error:|: error:|ARCHIVE FAILED|ARCHIVE SUCCEEDED\" /tmp/PearNote-store-archive.log | head -10 || true
  test -d $ARCHIVE_PATH
  printf \"%s\" \"<?xml version=\\\"1.0\\\" encoding=\\\"UTF-8\\\"?><plist version=\\\"1.0\\\"><dict><key>method</key><string>app-store-connect</string><key>teamID</key><string>$TEAM_ID</string><key>provisioningProfiles</key><dict><key>com.peerloom.pearnote</key><string>PearNote App Store</string></dict><key>signingCertificate</key><string>Apple Distribution</string><key>signingStyle</key><string>manual</string><key>uploadSymbols</key><false/></dict></plist>\" > /tmp/PearNoteExportStore.plist
  PATH=\"\$XCODE_PATH\" xcodebuild -exportArchive -archivePath $ARCHIVE_PATH -exportPath $EXPORT_DIR \
    -exportOptionsPlist /tmp/PearNoteExportStore.plist \
    OTHER_CODE_SIGN_FLAGS=\"--keychain $KEYCHAIN_PATH\" 2>&1 | tail -2
  test -f $EXPORT_DIR/PearNote.ipa
  rm -rf /tmp/PearNote-store-check && mkdir /tmp/PearNote-store-check
  (cd /tmp/PearNote-store-check && unzip -q $EXPORT_DIR/PearNote.ipa)
  codesign -d --entitlements - /tmp/PearNote-store-check/Payload/PearNote.app 2>/dev/null | grep -q applinks:peerloomllc.com \
    || { echo \"The App Store build has no Associated Domains entitlement.\" >&2; exit 1; }
  echo \"Associated Domains present; build \$(/usr/libexec/PlistBuddy -c \"Print :CFBundleVersion\" /tmp/PearNote-store-check/Payload/PearNote.app/Info.plist)\"
'"
mkdir -p "$(dirname "$LOCAL_IPA")"
scp -q "$MAC_MINI:$EXPORT_DIR/PearNote.ipa" "$LOCAL_IPA"

# Apple's check answers the same questions as the upload in about two
# minutes, so a rejection does not cost an upload and an email.
step "check with App Store Connect"
ssh "$MAC_MINI" "bash -lc 'xcrun altool --validate-app -f $EXPORT_DIR/PearNote.ipa -t ios --apiKey $ASC_KEY_ID --apiIssuer $ASC_ISSUER_ID 2>&1 | tail -5'" | tee /tmp/PearNote-validate.log
grep -qiE "no errors|validated successfully|VERIFY SUCCEEDED" /tmp/PearNote-validate.log || { echo "App Store Connect check failed; not uploading." >&2; exit 1; }

if [ "${SKIP_UPLOAD:-0}" = "1" ]; then
  step "Done (no upload). IPA: $LOCAL_IPA"
  exit 0
fi

step "upload to App Store Connect"
ASC_UPLOAD_TIMEOUT="${ASC_UPLOAD_TIMEOUT:-1200s}" asc builds upload --app "$ASC_APP_ID" --ipa "$LOCAL_IPA" | python3 -c "import json,sys;print(json.dumps(json.load(sys.stdin))[:300])"
step "Uploaded; App Store Connect processes the build in a few minutes"
