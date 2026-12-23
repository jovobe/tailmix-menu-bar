# Releasing

How a merged PR becomes a version. The rules for labelling a PR and writing its release notes are in the "Releases" section of `CLAUDE.md`; this file explains the machinery behind them.

## Where the version lives

Only in `vX.Y.Z` git tags. No file holds a version and CI never commits to `main`. The next version is the highest released one (by version, not by date), bumped by the highest label among the PRs merged since. Released means that the tag has a published GitHub Release; a tag without one is an [unfinished release](#a-tag-without-a-release). Without any tag the bump starts from 0.0.0, so `release:major` gives v1.0.0.

## The pieces

- **`.github/release/release-plan.ts`**: decides what gets released. Two pure functions sharing one label parser:
  - `checkPullRequest`: the verdict on a PR's labels and changed files.
  - `planRelease`: what a push to `main` releases, as a version, tag and release notes, or no release; plus warnings. It decides from the facts at the start of a run, so `publish-release.sh` checks again at the end that no newer version exists by then.
- **`check-pr.ts`** and **`plan-release.ts`** next to it: thin CLIs that read facts as JSON on stdin. Each has an example command at the top.
- **`.github/workflows/release.yml`**: releases on a push to `main`. See [The release workflow](#the-release-workflow).
- **The shell scripts in `.github/release/`**: the steps of the release workflow, and `version-tags.sh`, which two of them use. Each has its inputs and an example at the top.
- **`.github/workflows/release-label.yml`**: tests and type-checks the scripts, then checks the PR. It also runs when labels change, so fixing a label turns it green without a push. The ruleset on `main` requires it, see [Repository settings](#repository-settings).
- **`.github/workflows/app.yml`**: runs the Swift tests on every PR and builds the universal app on macOS with `build-app.sh`, signed ad hoc and without secrets.
- **`check-app.sh`** checks a built app's name, bundle ID, version, architectures, license text and signature. **`check-notarized.sh`** checks who signed it, the stapled ticket and Gatekeeper's assessment. Their `.test.sh` files prove on every PR that they reject a wrong app. All of them need macOS.

The TypeScript scripts run with bun, in CI only. The `*.test.ts` files also cover `collect-facts.sh`, `notarize.sh` and `publish-release.sh`, with stand-ins for `gh` and Apple's tools. To run them locally, from the repo root:

```sh
bun install --cwd .github/release
bun test ./.github/release   # the ./ is needed: bun's discovery skips dot-directories
bun run --cwd .github/release tsc
```

## What a push to `main` releases

| Push                                                   | Release                                      |
| ------------------------------------------------------ | -------------------------------------------- |
| PR with `release:major`, `release:minor`, `release:patch` | next version                              |
| PR with no, several or an unknown release label        | patch, with a warning at the top of the notes |
| PR with `release:none`                                 | none                                         |
| Direct push without a PR                               | none of its own, logs a warning              |
| Commit whose version is already released               | none                                         |
| Commit older than the highest version tag              | none                                         |

Every PR merged since the highest released version counts, not just the last one. So a `release:none` merge or a direct push still releases earlier PRs that haven't been released.

The notes are each PR's `## Release notes` section in merge order, followed by a link to the PR. A section ends at the next `#` or `##` heading outside a fenced code block, and a fence that is never closed gets closed; HTML comments and a trailing "🤖 Generated with" line are dropped. If the section is missing or empty, the PR title is used.

### A tag without a Release

The tag and the Release are created together, so this only happens if GitHub fails in between. Then the release is unfinished:

- **A re-run for the tagged commit finishes it**, with "Re-run failed jobs" as well as "Re-run all jobs": the same version, the same PRs, and notes from their current descriptions. A leftover draft is replaced.
- **A run for a newer commit takes it over**: its release includes the unfinished one's PRs. It skips the unfinished version, because tags are never reused, so the version can be a patch higher than the labels alone give. The older run then has nothing left to release.
- **A run for an older commit releases nothing.**

Don't delete a published Release: releases are immutable, so GitHub never lets its version be published again, and a re-run for its commit fails. If it happened anyway, the next release replaces it under a higher version.

If GitHub can't say which Releases exist, the plan fails instead of assuming that there are none.

## The release workflow

Four jobs, each only after the one before it succeeded. Without a release, only the first one runs.

1. **plan** collects the merged PRs (`collect-facts.sh`) and computes the version and notes.
2. **test** runs the Swift tests.
3. **sign** builds the app with the Developer ID, has it notarized, staples the ticket and zips the app. Then it unpacks that zip and checks the app in it. This is the only job in the `release` environment, so the only one that can read the [signing secrets](signing-setup.md). The certificate is in a temporary keychain that is removed right after the build.
4. **release** creates the tag and the GitHub Release together with the zip. It is the only job that can write to the repository's contents.

What isn't obvious from the workflow file:

- **Runs queue** and are never cancelled in progress. GitHub doesn't guarantee their order, but a run that starts after a newer commit was released finds nothing left to release.
- **A PR with a real bump label that only touches paths `release:none` allows starts no run.** The next run releases it. Changes to `release.yml` or `.github/release/` do start a run.
- **Waiting for Apple** usually takes minutes, but the first submissions of a developer team can take hours. The job waits up to 3 hours and logs the submission ID.
- **A `release:none` change to `.github/workflows` can block a release that is running.** GitHub refuses to let a workflow create a tag or Release on a commit whose `.github/workflows` differ from `main`'s. So merge such a PR when no release is running: `gh run list --workflow release.yml --limit 5`.

## Repository settings

These live on GitHub, not in the repository. Nobody can bypass the rulesets, admins included.

- **Ruleset "Protect main"**: changes need a PR with a green `build` (`app.yml`) and `check` (`release-label.yml`). No force pushes, no deletion. When you rename one of these jobs, change the ruleset too, or no PR can be merged. No approval is required, because GitHub doesn't let the only maintainer approve their own PRs. Require one before adding a collaborator.
- **Ruleset "Protect version tags"**: `v*` tags can be created, but not moved or deleted.
- **Immutable releases**: the zip and tag of a published Release can't change. Its title and notes can. v1.0.0 is older than this setting.
- **Actions**: only GitHub's own actions and `oven-sh/setup-bun` may run. Allow any other action in the repository's Actions settings before using it. Workflows on PRs from outside contributors wait for the maintainer's approval.

## Fixing things after a merge

Versions only move forward: never delete, move or reuse a published tag.

- **Wrong label merged**: if the release has already happened and the bump was too small, give the next PR the bump that covers both.
- **Wrong notes**: edit the Release with `gh release edit vX.Y.Z --notes-file <file>`.
- **A run failed**: there is no Release and its version isn't used up. If the cause was temporary, re-run the failed jobs with `gh run rerun <run> --failed`: it uses the same version, and the signed app if that part had succeeded. Otherwise fix the cause in a new PR, whose release includes the failed PR's notes and bump. **Before the first tag this doesn't hold**, because only the pushed commit's PR counts, so a fix for a failed v1.0.0 needs `release:major` and the full notes itself.
- **Until v1.0.0 is published, merge no other PR**, not even while its run is still going. If that run fails, the other PR's run releases on its own, for example as v0.0.1 with `release:patch`, and its app is newer than the failed v1.0.0. If it happened anyway, keep that version, don't re-run the failed run (its v1.0.0 would lack the other PR's changes), and merge a `release:major` PR with the full v1.0.0 notes. It releases v1.0.0.
- **Apple rejected the app**: the reasons are in Apple's log, at the end of the "Notarize and staple" step.
- **Apple gave no verdict in time**: re-run the failed jobs. That submits the app again, and Apple is usually faster then.
- **The release job says that `main` has other files in `.github/workflows`**: re-running doesn't help. The next release includes these PRs. To publish this version right away, create it with a personal token, which may do it if it has the `workflow` scope. In a checkout of the run's commit:

  ```sh
  gh run download <run> --name download --dir <directory>
  REPO=jovobe/tailmix-menu-bar SHA=$(git rev-parse HEAD) TAG=vX.Y.Z NOTES=$(cat <notes file>) \
    .github/release/publish-release.sh <directory>/Tailmix-Menu-Bar-X.Y.Z.zip
  ```

- **An older run failed and a newer one has released**: leave it. The newer release already includes its PRs, and the older run refuses to release after a newer version.
