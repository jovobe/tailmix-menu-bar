#!/bin/bash
# Creates the version tag and the GitHub Release together with the zip. Safe to repeat after it
# failed or was interrupted. Needs a checkout of the commit, and these environment variables:
#   REPO      owner/name
#   SHA       the commit to release, in full
#   TAG       vX.Y.Z
#   NOTES     the body of the Release
#   GH_TOKEN  a token that can write the repository's contents
#
#   .github/release/publish-release.sh Tailmix-Menu-Bar-1.2.3.zip
set -euo pipefail

zip=$1
fail() {
	echo "::error title=Release::$1"
	exit 1
}

tags=$("$(dirname "$0")/version-tags.sh")
tagged_commit=$(awk -v tag="$TAG" '$2 == tag { print $1 }' <<< "$tags")
highest=$(printf '%s\n%s\n' "$(cut -f 2 <<< "$tags")" "$TAG" | sort -V | tail -n 1)

if [ -n "$tagged_commit" ] && [ "$tagged_commit" != "$SHA" ]; then
	fail "$TAG is already on another commit, so this run is outdated. Don't re-run it."
fi
if [ "$highest" != "$TAG" ]; then
	fail "$highest is already released, so this run is outdated. Don't re-run it."
fi

releases() { # <jq condition>
	gh api --paginate "repos/$REPO/releases" --jq ".[] | select(.tag_name == \"$TAG\" and ($1)) | .id"
}

published=$(releases ".draft == false and any(.assets[]; .name == \"$(basename "$zip")\")")
if [ -n "$published" ]; then
	echo "$TAG is already published."
	exit 0
fi

# gh uploads the zip to a draft and removes the draft if that fails, but not if it is killed.
drafts=$(releases ".draft")
for id in $drafts; do
	gh api -X DELETE "repos/$REPO/releases/$id"
done

# Publishing the draft creates the tag, so there is no tag without the zip.
if ! gh release create "$TAG" "$zip" --repo "$REPO" --target "$SHA" \
	--title "$TAG" --notes-file - --latest <<< "$NOTES"; then
	# GitHub's error is only "404 Not Found" or "403 Resource not accessible by integration".
	git fetch -q origin main
	if ! git diff --quiet "$SHA" FETCH_HEAD -- .github/workflows; then
		fail "main has other files in .github/workflows than this commit, and GitHub lets no workflow create a release then. See \"Fixing things after a merge\" in docs/agents/releasing.md."
	fi
	fail "Creating the Release failed. Re-run the failed jobs."
fi
