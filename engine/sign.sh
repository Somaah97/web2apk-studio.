#!/usr/bin/env bash
# Aligns and signs the APK, then writes app.apk and result.json.
# Usage: sign.sh <android project dir> <output dir>
#
# With the SIGNING_PASSWORD secret set, one permanent key is created on the first
# build and kept, encrypted, as a release asset. Every later build reuses it, which
# is what lets a new version install over the old one. Without the secret the key is
# thrown away after the build and result.json says so.
set -euo pipefail

project=$1
out=$2
tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
unsigned="$project/app/build/outputs/apk/release/app-release-unsigned.apk"
tag=signing-key
asset=signing-key.enc
# mktemp makes this readable by us only, and the runner is destroyed after the job.
work=$(mktemp -d)
mkdir -p "$out" "$work/saved"

new_key() {
  keytool -genkeypair -noprompt -storetype PKCS12 -keystore "$1" -alias app \
    -keyalg RSA -keysize 3072 -validity 12000 -dname "CN=Web2APK Studio" \
    -storepass:env KEY_PASSWORD 2>/dev/null
}

if [ -n "${TEST_KEY:-}" ]; then
  # Tests that install one version over another need both signed alike.
  export KEY_PASSWORD=only-for-emulator-tests
  mode=temporary
  [ -f "$TEST_KEY" ] || new_key "$TEST_KEY"
  cp "$TEST_KEY" "$work/key.p12"
elif [ -n "${SIGNING_PASSWORD:-}" ]; then
  if [ "${#SIGNING_PASSWORD}" -lt 24 ]; then
    echo "::error::SIGNING_PASSWORD must be at least 24 characters"
    exit 1
  fi
  export KEY_PASSWORD=$SIGNING_PASSWORD
  mode=permanent
  # Tell "no key yet" apart from "could not ask", so a network error never makes a second key.
  assets=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
    --jq ".[] | select(.tag_name==\"$tag\") | .assets[].name")
  if ! grep -qx "$asset" <<<"$assets"; then
    echo "Creating the permanent signing key"
    new_key "$work/new.p12"
    openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:KEY_PASSWORD \
      -in "$work/new.p12" -out "$work/$asset"
    # If another build got there first this fails, and its key is used below.
    gh release create "$tag" "$work/$asset" --repo "$GITHUB_REPOSITORY" --latest=false \
      --title "Signing key (encrypted)" \
      --notes "Do not delete. Without it, new versions cannot update apps already installed." || true
  fi
  # Always sign with the saved copy, never with one that might not have been stored.
  gh release download "$tag" --repo "$GITHUB_REPOSITORY" --pattern "$asset" --dir "$work/saved"
  if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:KEY_PASSWORD \
    -in "$work/saved/$asset" -out "$work/key.p12" 2>/dev/null; then
    echo "::error::SIGNING_PASSWORD does not match the saved signing key"
    exit 1
  fi
else
  echo "::warning::SIGNING_PASSWORD is not set, so this APK is signed with a temporary key"
  KEY_PASSWORD=$(openssl rand -hex 24)
  export KEY_PASSWORD
  mode=temporary
  new_key "$work/key.p12"
fi

"$tools/zipalign" -f 4 "$unsigned" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$work/key.p12" --ks-key-alias app --ks-pass env:KEY_PASSWORD \
  --v4-signing-enabled false --out "$out/app.apk" "$work/aligned.apk"
cert=$("$tools/apksigner" verify --print-certs "$out/app.apk" |
  sed -n 's/.*certificate SHA-256 digest: //p' | sed -n 1p)
"$tools/aapt2" dump badging "$out/app.apk" | sed -n 1,3p

SIGN_MODE=$mode CERT=$cert APK="$out/app.apk" OUT="$out/result.json" node -e '
  const fs = require("fs"), crypto = require("crypto"), e = process.env;
  const apk = fs.readFileSync(e.APK);
  fs.writeFileSync(e.OUT, JSON.stringify({
    signing: e.SIGN_MODE, certificate: e.CERT, size: apk.length,
    sha256: crypto.createHash("sha256").update(apk).digest("hex"),
  }));
'
cat "$out/result.json"
