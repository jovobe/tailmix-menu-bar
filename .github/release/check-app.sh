#!/bin/sh
# Checks a built app before anyone gets it: name, bundle ID, version, both architectures,
# license text and an intact signature. Reports every problem and exits 1 if there is one.
# Runs on macOS. It doesn't check who signed the app or whether it is notarized.
#
#   .github/release/check-app.sh "build/Tailmix Menu Bar.app" 1.2.3
set -eu

if [ $# -ne 2 ]; then
	echo "usage: $0 <path to the .app> <version>" >&2
	exit 2
fi
app=$1
version=$2
repo="$(dirname "$0")/../.."
failed=0

fail() {
	echo "error: $1" >&2
	failed=1
}

plist() { plutil -extract "$1" raw -o - "$app/Contents/Info.plist" 2>/dev/null || true; }

expect() { # <what> <actual> <expected>
	[ "$2" = "$3" ] || fail "$1 is '$2', expected '$3'"
}

expect "the file name" "$(basename "$app")" "Tailmix Menu Bar.app"
expect CFBundleName "$(plist CFBundleName)" "Tailmix Menu Bar"
expect CFBundleDisplayName "$(plist CFBundleDisplayName)" "Tailmix Menu Bar"
expect CFBundleIdentifier "$(plist CFBundleIdentifier)" io.github.jovobe.tailmix-menu-bar
expect CFBundleShortVersionString "$(plist CFBundleShortVersionString)" "$version"
expect CFBundleVersion "$(plist CFBundleVersion)" "$version"

archs=$(lipo -archs "$app/Contents/MacOS/$(plist CFBundleExecutable)" | sed 's/ *$//') || archs=
for arch in arm64 x86_64; do
	case " $archs " in
	*" $arch "*) ;;
	*) fail "the executable has no $arch code, only: $archs" ;;
	esac
done

cmp -s "$repo/LICENSE" "$app/Contents/Resources/LICENSE" ||
	fail "Contents/Resources/LICENSE is missing or differs from the repository's LICENSE"

codesign --verify --deep --strict "$app" || fail "the signature is not valid"

[ "$failed" = 0 ] || exit 1
echo "$app is a valid universal build of version $version."
