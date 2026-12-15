#!/usr/bin/env bash
# Build the signed Android release: an arm64 APK (Zapstore, GitHub) and an
# app bundle (Google Play), into dist/android/. Signed with the 'pearnote'
# key in the shared keystore; the credentials come from scripts/.env
# (KEYSTORE_FILE, KEYSTORE_PASSWORD, KEY_ALIAS, KEY_PASSWORD; gitignored),
# read by plugins/with-android-release-signing.js. From PearOffice.
#
# Usage: scripts/build-android-release.sh
# The version is app.json's: scripts/release.sh sets it first.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ -f scripts/.env ] || { echo "no scripts/.env with the signing credentials" >&2; exit 1; }
set -a; . scripts/.env; set +a
VERSION=$(node -p "require('./app.json').expo.version")
CODE=$(node -p "require('./app.json').expo.android.versionCode")
npm run build:bare
npm run build:ui
# Every time: the signing config lives in the generated build.gradle.
# PREBUILT=1: scripts/release.sh ran it already (its step 2).
[ "${PREBUILT:-0}" = 1 ] || CI=1 npx expo prebuild --platform android --clean --no-install
(cd android && ./gradlew assembleRelease bundleRelease -PreactNativeArchitectures=arm64-v8a)
OUT=dist/android
mkdir -p "$OUT"
cp android/app/build/outputs/apk/release/app-release.apk "$OUT/pearnote-$VERSION.apk"
cp android/app/build/outputs/bundle/release/app-release.aab "$OUT/pearnote-$VERSION.aab"
# Refuse a build signed with anything but the PearNote key (the plugin
# falls back to the debug key when the credentials are missing).
APKSIGNER=$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/build-tools/*/apksigner | sort -V | tail -1)
"$APKSIGNER" verify --print-certs "$OUT/pearnote-$VERSION.apk" | grep -q "CN=PearNote, O=PeerLoom LLC" \
  || { echo "the APK is not signed with the PearNote key" >&2; exit 1; }
jarsigner -verify "$OUT/pearnote-$VERSION.aab" >/dev/null || { echo "the bundle is not signed" >&2; exit 1; }
keytool -printcert -jarfile "$OUT/pearnote-$VERSION.aab" | grep -q "CN=PearNote" || { echo "the bundle is not signed with the PearNote key" >&2; exit 1; }
ls -la "$OUT"/pearnote-"$VERSION".*
echo "built $VERSION ($CODE), signed with the PearNote key"
