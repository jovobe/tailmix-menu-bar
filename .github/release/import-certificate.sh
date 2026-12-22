#!/bin/bash
# Imports the Developer ID certificate into a new keychain that codesign can use without a
# prompt, and prints the identity to sign with. Runs on macOS, and needs the DEVELOPER_ID_*
# secrets from docs/agents/signing-setup.md as environment variables. Afterwards, remove the
# keychain with `security delete-keychain <path>`, also when this fails.
#
#   .github/release/import-certificate.sh <path of the new keychain>
set -euo pipefail

keychain=$1
fail() {
	echo "::error title=Signing::$1" >&2
	exit 1
}

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
base64 --decode <<< "$DEVELOPER_ID_CERTIFICATE_P12" > "$tmp/certificate.p12" ||
	fail "DEVELOPER_ID_CERTIFICATE_P12 is not base64."

keychain_password=$(openssl rand -hex 32)
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings "$keychain" # no automatic locking
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$tmp/certificate.p12" -k "$keychain" -f pkcs12 \
	-P "$DEVELOPER_ID_CERTIFICATE_PASSWORD" -T /usr/bin/codesign >&2 ||
	fail "The certificate can't be imported. Is DEVELOPER_ID_CERTIFICATE_PASSWORD right?"
# Without this, codesign waits for someone to allow access to the key.
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" > /dev/null

# codesign only looks in the search list. It keeps the keychains that were in it.
others=()
while read -r other; do others+=("$other"); done < <(security list-keychains -d user | xargs -n 1)
security list-keychains -d user -s "$keychain" ${others[@]+"${others[@]}"}

identities=$(security find-identity -v -p codesigning "$keychain" | grep '"Developer ID Application: ' || true)
if [ "$(grep -c . <<< "$identities")" != 1 ]; then
	security find-identity -p codesigning "$keychain" >&2
	fail "Expected one valid Developer ID Application identity with its private key."
fi
awk '{ print $2 }' <<< "$identities"
