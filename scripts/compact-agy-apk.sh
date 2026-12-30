#!/usr/bin/env bash
# Optional slower pass for ARM64 builds.
set -euo pipefail
cd "$(dirname "$0")/.."
apk="$PWD/android/app/build/outputs/apk/compact/app-compact.apk"
lib=lib/arm64-v8a/libagy.so
out="$PWD/dist/yapexam-android-agy-compact.apk"
stage=$(mktemp -d "$PWD/android/app/build/compact.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT

if [[ -n "${ANDROID_KEYSTORE_PATH:-}" ]]; then
    keystore="$ANDROID_KEYSTORE_PATH"
    : "${ANDROID_KEY_ALIAS:?}" "${ANDROID_KEYSTORE_PASSWORD:?}" "${ANDROID_KEY_PASSWORD:?}"
else
    [[ "${REQUIRE_RELEASE_SIGNING:-}" != true ]] || { echo "Release signing required" >&2; exit 1; }
    # Fresh runners may keep the debug key under Gradle's home.
    keystore=$(cd android && ./gradlew --offline -q -Pagy :app:signingReport | awk '
        /^Variant: / { compact = ($2 == "compact") }
        compact && /^Store: / { sub(/^Store: /, ""); print }
    ')
    export ANDROID_KEY_ALIAS=androiddebugkey ANDROID_KEYSTORE_PASSWORD=android ANDROID_KEY_PASSWORD=android
fi
test -f "$keystore" || { echo "Missing Compact keystore" >&2; exit 1; }

# Verification can also print APK-specific warnings. Compare only the actual
# certificates and reject missing output, even if both reports would be empty.
verify_certificates() {
    apksigner verify --print-certs-pem "$1" |
        sed -n '/^-----BEGIN CERTIFICATE-----$/,/^-----END CERTIFICATE-----$/p' > "$2"
    grep -q '^-----END CERTIFICATE-----$' "$2"
}
verify_certificates "$apk" "$stage/original.pem"

# Copy all other entries verbatim, including uncompressed Android resources.
zip -q "$apk" --copy '*' -x "$lib" --out "$stage/packed.zip"
unzip -q "$apk" "$lib" -d "$stage"
(
    cd "$stage"
    7z a -tzip -mm=Deflate -mx=9 -mfb=64 -mpass=2 packed.zip "$lib"
)
zipalign 4 "$stage/packed.zip" "$stage/aligned.apk"
apksigner sign --ks "$keystore" \
    --ks-key-alias "$ANDROID_KEY_ALIAS" --ks-pass env:ANDROID_KEYSTORE_PASSWORD --key-pass env:ANDROID_KEY_PASSWORD \
    --v1-signing-enabled false --v4-signing-enabled false \
    --out "$stage/signed.apk" "$stage/aligned.apk"

verify_certificates "$stage/signed.apk" "$stage/signed.pem"
cmp "$stage/original.pem" "$stage/signed.pem"
zipalign -c 4 "$stage/signed.apk"
unzip -p "$stage/signed.apk" "$lib" | cmp - "$stage/$lib"
test "$(wc -c < "$stage/signed.apk")" -lt "$(wc -c < "$apk")"
mkdir -p "$(dirname "$out")"
mv "$stage/signed.apk" "$out"
wc -c "$apk" "$out"
