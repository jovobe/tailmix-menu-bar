# tailmix-menu-bar

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `jovobe/tailmix-menu-bar`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels, each named after its role (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Releases

Every change goes through a PR; never push to `main` directly. Merging a PR is meant to release it as the next version, computed from the PR's label. **The release workflow doesn't exist yet** (#8): labels are checked, but merging releases nothing.

Each PR carries exactly one `release:*` label (checked by `.github/workflows/release-label.yml`):

- `release:major`: users have to act. A higher minimum macOS or tailmix version, lost settings, a new bundle ID.
- `release:minor`: a new capability someone can see or use.
- `release:patch`: everything else that changes the app, including its build, tests and license.
- `release:none`: only `docs/`, `.claude/`, `.github/`, top-level `*.md` files or `skills-lock.json` change.

Each PR body has a `## Release notes` section written for users of the app: what changed, and anything they have to do.

Before changing the release scripts or workflows, or to fix a wrong label or failed release after a merge, read `docs/agents/releasing.md`. For Apple certificates, notarization keys and signing secrets, read `docs/agents/signing-setup.md`.
