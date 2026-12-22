/** The bumps that make a version, highest first. */
const VERSION_BUMPS = ["major", "minor", "patch"] as const;
type VersionBump = (typeof VERSION_BUMPS)[number];
const BUMPS = [...VERSION_BUMPS, "none"] as const;
type Bump = (typeof BUMPS)[number];

const LABEL_PREFIX = "release:";
const KNOWN_LABELS = BUMPS.map((b) => LABEL_PREFIX + b);

export interface CheckInput {
  labels: string[];
  changedFiles: string[];
}

export interface CheckResult {
  ok: boolean;
  message: string;
}

/** The PR's single release bump, or why it has none. */
type LabelReading = { ok: true; bump: Bump } | { ok: false; problem: string };

function readReleaseLabel(labels: string[]): LabelReading {
  const releaseLabels = labels.filter((l) => l.startsWith(LABEL_PREFIX));
  if (releaseLabels.length === 0) return { ok: false, problem: "This PR has no release:* label." };
  if (releaseLabels.length > 1) {
    return {
      ok: false,
      problem: `This PR has ${releaseLabels.length} release labels (${releaseLabels.join(", ")}); it needs exactly one.`,
    };
  }
  const label = releaseLabels[0]!;
  const bump = label.slice(LABEL_PREFIX.length);
  if (!(BUMPS as readonly string[]).includes(bump)) {
    return {
      ok: false,
      problem: `Unknown release label ${label}. Use one of ${KNOWN_LABELS.join(", ")}.`,
    };
  }
  return { ok: true, bump: bump as Bump };
}

// The paths `release:none` may cover. CLAUDE.md ("Releases") lists them too, and the path filter of
// .github/workflows/release.yml has to match them: change all of them together.
const NONE_DIRS = ["docs/", ".claude/", ".github/"];
const NONE_FILES = ["skills-lock.json"];

/** Whether a changed file leaves the built app untouched, so `release:none` may cover it. */
function isOutsideApp(file: string): boolean {
  if (NONE_FILES.includes(file)) return true;
  if (NONE_DIRS.some((dir) => file.startsWith(dir))) return true;
  return !file.includes("/") && file.endsWith(".md");
}

/**
 * The PR release-label check: exactly one known `release:*` label, and `release:none` only when
 * every changed file is outside the app.
 */
export function checkPullRequest(pr: CheckInput): CheckResult {
  const reading = readReleaseLabel(pr.labels);
  if (!reading.ok) return { ok: false, message: reading.problem };
  if (reading.bump === "none") {
    const appFiles = pr.changedFiles.filter((f) => !isOutsideApp(f));
    if (appFiles.length > 0) {
      return {
        ok: false,
        message:
          `release:none is only for changes under ${NONE_DIRS.join(", ")}, top-level *.md or ${NONE_FILES.join(", ")}, ` +
          `but this PR also changes:\n${appFiles.map((f) => `  - ${f}`).join("\n")}\n` +
          "Pick release:major, release:minor or release:patch instead.",
      };
    }
  }
  return { ok: true, message: `Release label ${LABEL_PREFIX}${reading.bump} is valid.` };
}

/** A PR merged into `main`, as the workflow found it on GitHub. */
export interface MergedPullRequest {
  number: number;
  title: string;
  /** The PR description. GitHub returns null for an empty one. */
  body: string | null;
  labels: string[];
  url: string;
  /** The commit on `main` that merged it. */
  mergeCommitSha: string;
}

export interface ReleaseInput {
  /** The highest `vX.Y.Z` git tag, or null before the first release. */
  latestTag: string | null;
  /**
   * A `vX.Y.Z` tag already on the pushed commit, when a run is repeated (a re-run or a manual
   * dispatch on `main`) after its release was made. Absent or null otherwise.
   */
  commitTag?: string | null;
  /**
   * Every PR merged into `main` after the latest tag, up to and including the pushed commit, in
   * merge order. Usually just the PR the push merged; more when a queued run for an earlier merge
   * was cancelled. Empty for a direct push with nothing unreleased before it.
   */
  prs: MergedPullRequest[];
  /** The pushed commit, in full. */
  sha: string;
}

export type ReleasePlan =
  | {
      release: true;
      version: string;
      gitTag: string;
      /** The GitHub Release body: any warnings, then each PR's notes. */
      notes: string;
      warnings: string[];
    }
  | {
      release: false;
      warnings: string[];
    };

type Version = [major: number, minor: number, patch: number];

function parseTag(tag: string): Version {
  const match = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  if (!match) throw new Error(`Tag ${tag} is not vMAJOR.MINOR.PATCH.`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function bumpVersion([major, minor, patch]: Version, bump: VersionBump): Version {
  if (bump === "major") return [major + 1, 0, 0];
  if (bump === "minor") return [major, minor + 1, 0];
  return [major, minor, patch + 1];
}

const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;

interface Fence {
  /** The index of the opening line. */
  line: number;
  marker: string;
  indent: number;
  inList: boolean;
}

/**
 * Which lines belong to a fenced code block, by the rules GitHub renders Markdown with, and the
 * fence that is still open after the last line.
 */
function findCode(lines: string[]): { isCode: boolean[]; unclosed: Fence | null } {
  let fence: Fence | null = null;
  const isCode = lines.map((line, i) => {
    const indent = line.search(/\S/);
    // A block inside a list item ends with that item, even when its fence is never closed.
    if (fence?.inList && indent !== -1 && indent < fence.indent) fence = null;
    if (fence) {
      const closing = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (closing?.startsWith(fence.marker) && indent < fence.indent + 4) fence = null;
      return true;
    }
    // The fence can follow list markers on the same line. A backtick after a backtick fence makes
    // it inline code.
    const opening = /^(\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)*)(`{3,}(?!.*`)|~{3,})/.exec(line);
    if (!opening) return false;
    const prefix = opening[1]!;
    const parent = lines.slice(0, i).findLast((l) => l.trim() !== "" && l.search(/\S/) < prefix.length);
    const inList = prefix.trim() !== "" || (prefix !== "" && parent !== undefined && LIST_ITEM.test(parent));
    // Indented this far outside a list, it is text in an indented code block.
    if (!inList && prefix.length > 3) return false;
    fence = { line: i, marker: opening[2]!, indent: prefix.length, inList };
    return true;
  });
  return { isCode, unclosed: fence };
}

/**
 * The `## Release notes` section of a PR body, up to the next `#` or `##` heading outside a fenced
 * code block. Leaves out HTML comments and a trailing "🤖 Generated with" attribution line (agents
 * end PR bodies with it, after the release notes). "" when the section is missing or empty.
 *
 * A fence that is never closed runs to the end of the body. It gets closed here, so that it can't
 * swallow the notes of the PRs after it. One before the section doesn't hide the section.
 */
function releaseNotes(body: string): string {
  const lines = body.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const inBody = findCode(lines);
  const isClosedCode = (i: number) => inBody.isCode[i] && !(inBody.unclosed && i >= inBody.unclosed.line);
  const start = lines.findIndex((l, i) => !isClosedCode(i) && /^##\s+release notes\s*$/i.test(l.trim()));
  if (start === -1) return "";
  const rest = lines.slice(start + 1);
  const { isCode, unclosed } = findCode(rest);
  const end = rest.findIndex((l, i) => !isCode[i] && /^#{1,2}\s/.test(l));
  const section = (end === -1 ? rest : rest.slice(0, end)).join("\n").trim().split("\n");
  if (section.at(-1)!.startsWith("🤖 Generated with")) section.pop();
  const notes = section.join("\n").trim();
  // In a list, the block already ends with the list.
  return unclosed && !unclosed.inList && end === -1 ? `${notes}\n${unclosed.marker}` : notes;
}

/**
 * What a push to `main` releases: the next version from the latest tag and the highest bump among
 * the PRs merged since, and the release notes with each PR's notes in merge order.
 * `release:none` PRs add neither a bump nor notes; a PR with a missing or invalid label counts as
 * a patch, with a warning. Nothing to release (only `release:none` PRs, or a direct push with no
 * PRs) and an already tagged commit give no release.
 */
export function planRelease({ latestTag, commitTag = null, prs, sha }: ReleaseInput): ReleasePlan {
  if (commitTag !== null) {
    return {
      release: false,
      warnings: [`${sha} is already released as ${commitTag}: nothing to release.`],
    };
  }
  const previous = latestTag === null ? null : parseTag(latestTag);

  const warnings: string[] = [];
  if (!prs.some((p) => p.mergeCommitSha === sha)) {
    warnings.push(`No merged PR found for ${sha}: a direct push to main has no release label of its own.`);
  }

  const released: { pr: MergedPullRequest; bump: VersionBump }[] = [];
  for (const pr of prs) {
    const reading = readReleaseLabel(pr.labels);
    if (!reading.ok) {
      warnings.push(`PR #${pr.number} was merged without a valid release label: ${reading.problem} Released as a patch.`);
      released.push({ pr, bump: "patch" });
    } else if (reading.bump !== "none") {
      released.push({ pr, bump: reading.bump });
    }
  }

  if (released.length === 0) return { release: false, warnings };

  const bump = VERSION_BUMPS.find((b) => released.some((r) => r.bump === b))!;
  const version = bumpVersion(previous ?? [0, 0, 0], bump).join(".");
  const sections = released.map(
    ({ pr }) => `${releaseNotes(pr.body ?? "") || pr.title}\n\nPR [#${pr.number}](${pr.url}): ${pr.title}`,
  );
  const notes = [...warnings.map((w) => `> [!WARNING]\n> ${w}`), sections.join("\n\n---\n\n")].join("\n\n");
  return { release: true, version, gitTag: `v${version}`, notes, warnings };
}
