#!/usr/bin/env bash
# Makes the upload key for Google Play, once, on your own computer, and puts it into the
# repository's secrets with the GitHub CLI. Needs: keytool (comes with Java) and gh, signed in.
#   bash apps/android/scripts/make-key.sh
set -euo pipefail
REPO="shubhranshu-248/promptalong"
OUT="$HOME/promptalong-upload-key"
if [ -e "$OUT" ]; then
  echo "$OUT exists already: the key was made before. Nothing changed." >&2
  exit 1
fi
command -v keytool >/dev/null || { echo "keytool is missing. Ubuntu: sudo apt install default-jre-headless" >&2; exit 1; }
gh api "repos/$REPO" --jq '.permissions.admin' | grep -qx true || {
  echo "gh is signed in to an account that does not own $REPO. Run: gh auth switch" >&2
  exit 1
}
umask 077
mkdir "$OUT"
PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"
printf '%s\n' "$PASSWORD" > "$OUT/password.txt"
PASSWORD="$PASSWORD" keytool -genkeypair -keystore "$OUT/upload.jks" -alias upload -keyalg RSA -keysize 4096 \
  -validity 10000 -storepass:env PASSWORD -keypass:env PASSWORD -dname "CN=duscommitlabs"
base64 -w0 "$OUT/upload.jks" | gh secret set ANDROID_KEYSTORE_BASE64 --repo "$REPO"
gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$REPO" < "$OUT/password.txt"
echo "Done. Keep a private copy of $OUT (for example on a USB stick). Never share or commit it."
