#!/usr/bin/env bash
# Actions only. Keep passwords out of command arguments and workflow outputs.
set -euo pipefail
if [[ -z "${ANDROID_KEYSTORE_BASE64:-}" ]]; then
    if [[ "${REQUIRE_RELEASE_SIGNING:-}" == true ]]; then
        echo "Release requires all four Android signing secrets" >&2
        exit 1
    fi
    exit 0
fi
: "${ANDROID_KEY_ALIAS:?}" "${ANDROID_KEYSTORE_PASSWORD:?}" "${ANDROID_KEY_PASSWORD:?}"
umask 077
key="$RUNNER_TEMP/yapexam-release.jks"
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$key"
chmod 600 "$key"
test -s "$key"
echo "ANDROID_KEYSTORE_PATH=$key" >> "$GITHUB_ENV"
