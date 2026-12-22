#!/bin/sh
# Tests check-app.sh on macOS: it must accept a correctly built universal app, and reject
# copies of it that each have one thing wrong. The given app isn't changed.
#
#   check-app.test.sh <path to the .app> <version>
set -eu

app=$1
version=$2
check="$(dirname "$0")/check-app.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
copy="$tmp/Tailmix Menu Bar.app"
executable="$copy/Contents/MacOS/TailmixMenu"
failures=0

pass() { echo "ok: $1"; }
fail() {
	echo "FAILED: $1"
	echo "  check-app.sh said: $output"
	failures=$((failures + 1))
}

fresh_copy() {
	rm -rf "$tmp"/*
	cp -R "$app" "$copy"
}

# rejects <what> <expected message> <command that breaks the copy...>
# The copy is signed again, so the broken part is the only thing wrong with it.
rejects() {
	what=$1
	message=$2
	shift 2
	fresh_copy
	"$@"
	codesign --force --sign - "$copy" 2>/dev/null
	if output=$("$check" "$copy" "$version" 2>&1); then
		fail "$what was accepted"
	elif [ "$output" != "error: $message" ]; then
		fail "$what was rejected for another reason"
	else
		pass "rejects $what"
	fi
}

set_plist() { plutil -replace "$1" -string "$2" "$copy/Contents/Info.plist"; }
keep_only() { lipo "$executable" -thin "$1" -output "$executable"; }

if output=$("$check" "$app" "$version" 2>&1); then
	pass "accepts the built app"
else
	fail "the built app was rejected"
fi

rejects "an app without Intel support" \
	"the executable has no x86_64 code, only: arm64" keep_only arm64
rejects "an app without Apple silicon support" \
	"the executable has no arm64 code, only: x86_64" keep_only x86_64
rejects "a wrong name" \
	"CFBundleName is 'TailmixMenu', expected 'Tailmix Menu Bar'" set_plist CFBundleName TailmixMenu
rejects "a wrong display name" \
	"CFBundleDisplayName is 'TailmixMenu', expected 'Tailmix Menu Bar'" set_plist CFBundleDisplayName TailmixMenu
rejects "a wrong bundle ID" \
	"CFBundleIdentifier is 'com.example.other', expected 'io.github.jovobe.tailmix-menu-bar'" \
	set_plist CFBundleIdentifier com.example.other
rejects "a wrong version" \
	"CFBundleShortVersionString is '9.9.9', expected '$version'" set_plist CFBundleShortVersionString 9.9.9
rejects "a wrong build version" \
	"CFBundleVersion is '9.9.9', expected '$version'" set_plist CFBundleVersion 9.9.9
rejects "an app without the license" \
	"Contents/Resources/LICENSE is missing or differs from the repository's LICENSE" \
	rm -f "$copy/Contents/Resources/LICENSE"

fresh_copy
mv "$copy" "$tmp/TailmixMenu.app"
if output=$("$check" "$tmp/TailmixMenu.app" "$version" 2>&1); then
	fail "a wrong file name was accepted"
elif [ "$output" != "error: the file name is 'TailmixMenu.app', expected 'Tailmix Menu Bar.app'" ]; then
	fail "a wrong file name was rejected for another reason"
else
	pass "rejects a wrong file name"
fi

fresh_copy
touch "$copy/Contents/Resources/added-after-signing"
if output=$("$check" "$copy" "$version" 2>&1); then
	fail "a broken signature was accepted"
else
	case $output in
	*"error: the signature is not valid"*) pass "rejects a broken signature" ;;
	*) fail "a broken signature was rejected for another reason" ;;
	esac
fi

[ "$failures" = 0 ]
