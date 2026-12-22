#!/bin/sh
# Build and sign "Tailmix Menu Bar.app" from this Swift package. Run on macOS with
# Xcode or the Command Line Tools installed. Inputs are environment variables, all
# optional:
#
#   VERSION            the app's version as X.Y.Z; default: the placeholder 0.0.0
#   ARCHS              architectures separated by spaces, such as "arm64 x86_64"
#                      (several need Xcode); default: this Mac's
#   CODESIGN_IDENTITY  signing identity, such as "Developer ID Application: …";
#                      default: sign ad hoc, which needs no credentials
#   OUTPUT_DIR         where to put the app; default: build
set -eu

cd "$(dirname "$0")"
version=${VERSION:-0.0.0}
archs=${ARCHS:-$(uname -m)}
identity=${CODESIGN_IDENTITY:--}
output_dir=${OUTPUT_DIR:-build}
app="$output_dir/Tailmix Menu Bar.app"

if ! printf '%s' "$version" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+'; then
	echo "error: VERSION must look like 1.2.3, not '$version'" >&2
	exit 1
fi

set -- -c release
for arch in $archs; do
	set -- "$@" --arch "$arch"
done
swift build "$@"
bin_dir=$(swift build "$@" --show-bin-path)

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$bin_dir/TailmixMenu" "$app/Contents/MacOS/TailmixMenu"
sed "s|@VERSION@|$version|g" Resources/Info.plist > "$app/Contents/Info.plist"
# The license requires its text to accompany binaries.
cp LICENSE "$app/Contents/Resources/LICENSE"

if [ "$identity" = - ]; then
	# Enough to run locally and to register as a login item.
	codesign --force --sign - "$app"
else
	# Notarization requires the hardened runtime and a secure timestamp.
	codesign --force --options runtime --timestamp --sign "$identity" "$app"
fi
echo "Built $app"
