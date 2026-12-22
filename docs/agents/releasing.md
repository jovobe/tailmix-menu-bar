# Releasing

How a merged PR becomes a version. The rules for labelling a PR and writing its release notes are in the "Releases" section of `CLAUDE.md`; this file explains the machinery behind them.

**Status: only the PR checks are live.** The release workflow on `main` is #8. Until it exists, merging releases nothing, and the sections marked _(planned)_ describe what #8 has to build.

## Where the version lives

Only in `vX.Y.Z` git tags. No file holds a version and CI never commits to `main`. The next version is the highest tag (by version, not by date), bumped by the highest label among the PRs merged since. Without any tag the bump starts from 0.0.0, so `release:major` gives v1.0.0.

## The pieces

- **`.github/release/release-plan.ts`**: the only place release decisions are made. Two pure functions sharing one label parser:
  - `checkPullRequest`: the verdict on a PR's labels and changed files.
  - `planRelease`: what a push to `main` releases, as a version, tag and release notes, or no release; plus warnings.
- **`check-pr.ts`** and **`plan-release.ts`** next to it: thin CLIs that read facts as JSON on stdin. Each has an example command at the top.
- **`.github/workflows/release-label.yml`**: tests and type-checks the scripts, then checks the PR. It also runs when labels change, so fixing a label turns it green without a push. The check blocks a merge only if branch protection on `main` requires it.
- **`.github/workflows/app.yml`**: runs the Swift tests on every PR and builds the universal app on macOS with `build-app.sh`, signed ad hoc and without secrets.
- **`.github/release/check-app.sh`**: checks a built app's name, bundle ID, version, architectures, license text and signature. `check-app.test.sh` proves on every PR that it rejects a wrong app. Both need macOS.

The TypeScript scripts run with bun, in CI only. To test them locally, from the repo root:

```sh
bun install --cwd .github/release
bun test ./.github/release   # the ./ is needed: bun's discovery skips dot-directories
bun run --cwd .github/release tsc
```

## What a push to `main` releases

`planRelease` already decides this; the workflow that acts on it is planned.

| Push                                                   | Release                                      |
| ------------------------------------------------------ | -------------------------------------------- |
| PR with `release:major`, `release:minor`, `release:patch` | next version                              |
| PR with no, several or an unknown release label        | patch, with a warning at the top of the notes |
| PR with `release:none`                                 | none                                         |
| Direct push without a PR                               | none of its own, logs a warning              |
| Commit that already has a version tag                  | none                                         |

Every PR merged since the highest tag counts, not just the last one. So a `release:none` merge or a direct push still releases earlier PRs that haven't been released.

The notes are each PR's `## Release notes` section in merge order, followed by a link to the PR. A section ends at the next `#` or `##` heading outside a fenced code block, and a fence that is never closed gets closed; HTML comments and a trailing "🤖 Generated with" line are dropped. If the section is missing or empty, the PR title is used.

## The release workflow _(planned)_

- It collects the facts for `plan-release.ts`, whose header describes the input: the highest tag, a version tag already on the pushed commit, and every PR merged since the highest tag, oldest first.
  - Check out with `fetch-depth: 0`, and read the tags from GitHub with `git ls-remote --tags origin`. For an annotated tag, the commit is on the `^{}` line. Take the highest version, not the newest tag.
  - Walk `git log --first-parent --reverse --format=%H <highest tag>..<pushed commit>`. Before the first tag, use only the pushed commit (`-1 <pushed commit>`).
  - For each commit, ask `gh api repos/{owner}/{repo}/commits/<commit>/pulls` and keep only a PR with a `merged_at` whose `merge_commit_sha` **is that commit**. GitHub also returns PRs that merely contain the commit, and `planRelease` doesn't deduplicate, so without `--first-parent` and this filter a PR's notes could appear twice or a PR merged into another branch could count.
  - The job needs `pull-requests: read`.
- Runs on `main` go one at a time and are never cancelled in progress, so each run sees the tag the previous one created.
- It builds, signs, notarizes, staples, zips and verifies the app, and only then creates the tag and GitHub Release together with the zip. A failed run therefore leaves no version behind.
- Pushes that only touch paths `release:none` allows start no run, except changes to the release workflow or its scripts. Keep its path filter in step with `NONE_DIRS` and `NONE_FILES` in `release-plan.ts`. A PR with a real bump label that only touches those paths is released by the next run.
- Signing needs the secrets from [signing-setup.md](signing-setup.md).

## Fixing things after a merge _(planned)_

Versions only move forward: never delete, move or reuse a published tag.

- **Wrong label merged**: the release has already happened. If the bump was too small, give the next PR the bump that covers both.
- **Wrong notes**: edit the Release with `gh release edit vX.Y.Z --notes-file <file>`.
- **A run failed**: there is no tag and no Release. Re-run it while it is the newest run on `main`, and it computes the same version. Or fix the cause in a new PR: its release includes the failed PR's notes and bump. **Before the first tag this doesn't hold**, because only the pushed commit's PR counts, so a fix for a failed v1.0.0 needs `release:major` and the full notes itself.
- **An older run failed or was cancelled and a newer one has finished**: leave it. GitHub keeps one pending run per concurrency group and cancels the others, and the newer run has already released those PRs. Re-running the old one could release older code under a newer version.
