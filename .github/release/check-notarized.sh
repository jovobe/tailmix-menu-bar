#!/bin/bash
# Checks that an app opens on other people's Macs: signed with a Developer ID, the hardened
# runtime and a secure timestamp, notarized with the ticket stapled to it, and accepted by
# Gatekeeper. Reports every problem and exits 1 if there is one. Runs on macOS.
#
#   .github/release/check-notarized.sh "build/Tailmix Menu Bar.app"
set -euo pipefail

app=$1
failed=0
fail() {
	echo "error: $1" >&2
	failed=1
}

codesign --verify --deep --strict --verbose=2 "$app" || fail "the signature is not valid"
signature=$(codesign --display --verbose=2 "$app" 2>&1) || true
echo "$signature"
grep -q '^Authority=Developer ID Application: ' <<< "$signature" || fail "not signed with a Developer ID"
grep -Eq '^CodeDirectory .*flags=0x[0-9a-f]+\(([a-z,-]+,)?runtime[,)]' <<< "$signature" || fail "no hardened runtime"
grep -q '^Timestamp=' <<< "$signature" || fail "no secure timestamp"

xcrun stapler validate "$app" || fail "no valid ticket is stapled to the app"

# "accepted" isn't enough: that is also the answer when Gatekeeper is turned off.
gatekeeper=$(spctl --assess --type execute --verbose=2 "$app" 2>&1) || fail "Gatekeeper rejects the app"
echo "$gatekeeper"
grep -qx 'source=Notarized Developer ID' <<< "$gatekeeper" || fail "Gatekeeper doesn't see a notarized app"

[ "$failed" = 0 ] || exit 1
echo "$app is signed, notarized and stapled."
