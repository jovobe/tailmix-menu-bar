#!/bin/bash
# Prints the facts plan-release.ts decides on, as JSON: the highest version tag, a version tag
# already on the pushed commit, and the PRs merged since the highest tag, oldest first.
# Needs the full history (fetch-depth: 0), and these environment variables:
#   REPO      owner/name
#   SHA       the pushed commit, in full
#   GH_TOKEN  a token that can read PRs
#
#   REPO=jovobe/tailmix-menu-bar SHA=$(git rev-parse origin/main) .github/release/collect-facts.sh
set -euo pipefail

tags=$("$(dirname "$0")/version-tags.sh")
latest=$(tail -n 1 <<< "$tags" | cut -f 2)
commit_tag=$(awk -v sha="$SHA" '$1 == sha { print $2 }' <<< "$tags" | tail -n 1)

if [ -n "$latest" ]; then
	range=("$(tail -n 1 <<< "$tags" | cut -f 1)..$SHA")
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

jq -s --arg latest "$latest" --arg commitTag "$commit_tag" --arg sha "$SHA" '{
	latestTag: (if $latest == "" then null else $latest end),
	commitTag: (if $commitTag == "" then null else $commitTag end),
	sha: $sha,
	prs: .
}' <<< "$prs"
