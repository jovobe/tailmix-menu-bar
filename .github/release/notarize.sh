#!/bin/bash
# Has Apple notarize a signed app, then staples the ticket to it. Always prints Apple's log.
# Runs on macOS, and needs the APP_STORE_CONNECT_* secrets from docs/agents/signing-setup.md as
# environment variables.
#
#   .github/release/notarize.sh "build/Tailmix Menu Bar.app"
set -euo pipefail

app=$1
# Apple is usually done within 15 minutes, but can take hours, above all for a team's first app.
max_wait=$((3 * 60 * 60))

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
printf '%s\n' "$APP_STORE_CONNECT_API_KEY_P8" > "$tmp/key.p8"

fail() {
	echo "::error title=Notarization::$1"
	exit 1
}

notarytool() {
	xcrun notarytool "$@" --key "$tmp/key.p8" \
		--key-id "$APP_STORE_CONNECT_KEY_ID" --issuer "$APP_STORE_CONNECT_ISSUER_ID"
}

retry() { # <command...>
	for _ in 1 2 3 4 5; do
		"$@" && return
		sleep 15
	done
	return 1
}

# Only for Apple. The download is zipped again after stapling.
ditto -c -k --keepParent "$app" "$tmp/submission.zip"
if ! submission=$(notarytool submit "$tmp/submission.zip" --output-format json); then
	echo "$submission"
	fail "The submission to Apple failed."
fi
id=$(jq -er .id <<< "$submission")
echo "Apple's submission ID is $id."

# The exit code of `wait` isn't documented for a rejection, so only the status counts.
status=
deadline=$((SECONDS + max_wait))
while [ "$SECONDS" -lt "$deadline" ]; do
	notarytool wait "$id" --timeout "$((deadline - SECONDS))s" --no-progress || true
	status=$(notarytool info "$id" --output-format json | jq -r .status) || status=
	case $status in Accepted | Invalid | Rejected) break ;; esac
	sleep 30
done

if [ "$status" != Accepted ] && [ "$status" != Invalid ] && [ "$status" != Rejected ]; then
	fail "Apple gave no verdict in time, the last status is '$status'. Re-run the failed jobs later."
fi
echo "Apple's log:"
if retry notarytool log "$id" "$tmp/log.json"; then
	cat "$tmp/log.json"
else
	echo "It can't be fetched."
fi
[ "$status" = Accepted ] || fail "Apple's verdict is '$status'. Its log above says why."

# The ticket can take a moment to reach the servers that stapler asks.
retry xcrun stapler staple "$app" || fail "The ticket couldn't be stapled."
