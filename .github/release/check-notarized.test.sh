#!/bin/bash
# Tests check-notarized.sh on macOS: it must reject an app that is only signed ad hoc, for each
# of the reasons. That it accepts a notarized app shows in the release run.
#
#   check-notarized.test.sh <path to an app that is signed ad hoc>
set -euo pipefail

if output=$("$(dirname "$0")/check-notarized.sh" "$1" 2>&1); then
	echo "FAILED: an app signed ad hoc was accepted"
	exit 1
fi
failures=0
for message in "not signed with a Developer ID" "no hardened runtime" "no secure timestamp" \
	"no valid ticket is stapled to the app" "Gatekeeper doesn't see a notarized app"; do
	if grep -qxF "error: $message" <<< "$output"; then
		echo "ok: $message"
	else
		echo "FAILED: it didn't say '$message'"
		failures=$((failures + 1))
	fi
done
[ "$failures" = 0 ] || { echo "$output"; exit 1; }
