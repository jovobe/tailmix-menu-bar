#!/bin/bash
# Prints the facts plan-release.ts decides on, as JSON: the highest version with a published
# Release, how the version tags relate to it and to the pushed commit, and the PRs merged since
# that Release, oldest first. Fails if any of it can't be looked up.
# Needs the full history (fetch-depth: 0), and these environment variables:
#   REPO      owner/name
#   SHA       the pushed commit, in full
#   GH_TOKEN  a token that can read PRs and Releases
#
#   REPO=jovobe/tailmix-menu-bar SHA=$(git rev-parse origin/main) .github/release/collect-facts.sh
set -euo pipefail

tags=$("$(dirname "$0")/version-tags.sh") # lines of <commit><tab><tag>, lowest version first
latest=$(tail -n 1 <<< "$tags")
commit_tag=$(awk -v sha="$SHA" '$1 == sha { print $2 }' <<< "$tags" | tail -n 1)

published=$(gh api --paginate "repos/$REPO/releases" --jq '.[] | select(.draft == false) | .tag_name')
released=$(awk 'NR == FNR { published[$1]; next } $2 in published' \
	<(echo "$published") <(echo "$tags") | tail -n 1)

unpublished_tag=
newer_tag=
if [ -n "$latest" ]; then
	[ "$latest" = "$released" ] || unpublished_tag=$(cut -f 2 <<< "$latest")
	latest_commit=$(cut -f 1 <<< "$latest")
	if [ "$latest_commit" != "$SHA" ]; then
		not_in_latest=$(git rev-list -1 "$SHA" "^$latest_commit")
		[ -n "$not_in_latest" ] || newer_tag=$(cut -f 2 <<< "$latest")
	fi
fi

if [ -n "$released" ]; then
	range=("$(cut -f 1 <<< "$released")..$SHA")
elif [ -n "$tags" ]; then
	# The first release was tagged but not published. Like without any tag, it starts at its own PR.
	range=("$(head -n 1 <<< "$tags" | cut -f 1)^..$SHA")
else
	range=(-1 "$SHA")
fi
commits=$(git log --first-parent --reverse --format=%H "${range[@]}")

# GitHub also lists PRs that merely contain a commit, so keep only the one it is the merge of.
prs=
for commit in $commits; do
	prs+=$(gh api "repos/$REPO/commits/$commit/pulls" --jq "
		.[] | select(.merged_at != null and .merge_commit_sha == \"$commit\")
		| {number, title, body, labels: [.labels[].name], url: .html_url, mergeCommitSha: .merge_commit_sha}")
done

jq -s --arg latestRelease "$(cut -f 2 <<< "$released")" --arg unpublishedTag "$unpublished_tag" \
	--arg commitTag "$commit_tag" --arg newerTag "$newer_tag" --arg sha "$SHA" '
	def orNull: if . == "" then null else . end;
	{
		latestRelease: ($latestRelease | orNull),
		unpublishedTag: ($unpublishedTag | orNull),
		commitTag: ($commitTag | orNull),
		newerTag: ($newerTag | orNull),
		sha: $sha,
		prs: .
	}' <<< "$prs"
