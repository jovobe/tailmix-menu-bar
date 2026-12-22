#!/bin/bash
# Prints origin's vX.Y.Z tags, lowest version first, as "<commit><tab><tag>".
set -euo pipefail

# Annotated tags are listed twice: the ^{} line, which comes second, has the commit.
git ls-remote --tags origin 'refs/tags/v*' |
	awk '{ sub("^refs/tags/", "", $2); sub(/\^\{\}$/, "", $2) }
		$2 ~ /^v[0-9]+\.[0-9]+\.[0-9]+$/ { commit[$2] = $1 }
		END { for (tag in commit) print commit[tag] "\t" tag }' |
	sort -V -k 2
# x
