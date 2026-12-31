#!/usr/bin/env bash
# Makes the tiny APKs the tests read. They hold no code and are signed with
# throwaway keys that are deleted again. Needs the Android SDK and a JDK.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
TOOLS="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
key() { keytool -genkeypair -keystore "$W/$1.jks" -storepass android -alias k -keyalg RSA -keysize 2048 -validity 9999 -dname "$2" 2>/dev/null; }
key debug "CN=Android Debug, O=Android, C=US"; key new "CN=Fixture"; key other "CN=Someone Else"
old=(--ks "$W/debug.jks" --ks-pass pass:android)
"$TOOLS/apksigner" rotate --out "$W/lineage" --old-signer "${old[@]}" --new-signer --ks "$W/new.jks" --ks-pass pass:android
make() { # name package build signer-arguments...
  local name=$1 package=$2 build=$3; shift 3
  printf '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="%s"><application android:label="Fixture" android:hasCode="false"/></manifest>' "$package" >"$W/AndroidManifest.xml"
  "$TOOLS/aapt2" link -o "$W/u.apk" --manifest "$W/AndroidManifest.xml" -I "$PLATFORM" --min-sdk-version 26 --target-sdk-version 36 --version-code "$build" --version-name "1.$build.0"
  "$TOOLS/zipalign" -f 4 "$W/u.apk" "$name.apk"
  [ $# -eq 0 ] || "$TOOLS/apksigner" sign --v4-signing-enabled false "$@" "$name.apk"
}
make v1 com.example.fixture 1 "${old[@]}"
make v2-rotated com.example.fixture 2 "${old[@]}" --next-signer --ks "$W/new.jks" --ks-pass pass:android --lineage "$W/lineage"
make v3-new-key com.example.fixture 3 --ks "$W/new.jks" --ks-pass pass:android
make v3-other-key com.example.fixture 3 --ks "$W/other.jks" --ks-pass pass:android
make other-package com.example.other 1 "${old[@]}"
make unsigned com.example.fixture 4
