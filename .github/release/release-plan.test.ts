import { describe, expect, test } from "bun:test";
import { checkPullRequest, planRelease, type MergedPullRequest } from "./release-plan";

describe("checkPullRequest", () => {
  test("fails when the PR carries no release label", () => {
    const result = checkPullRequest({ labels: ["needs-triage"], changedFiles: ["Sources/TailmixKit/A.swift"] });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("no release:* label");
  });

  test.each(["release:major", "release:minor", "release:patch"])(
    "passes with exactly one %s label on app changes",
    (label) => {
      const result = checkPullRequest({ labels: ["bug", label], changedFiles: ["Sources/TailmixKit/A.swift", "Package.swift"] });
      expect(result.ok).toBe(true);
      expect(result.message).toContain(label);
    },
  );

  test("fails when the PR carries two release labels", () => {
    const result = checkPullRequest({
      labels: ["release:minor", "release:patch"],
      changedFiles: ["Sources/TailmixKit/A.swift"],
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("release:minor");
    expect(result.message).toContain("release:patch");
    expect(result.message).toContain("exactly one");
  });

  test("fails on an unknown release:* label", () => {
    const result = checkPullRequest({ labels: ["release:huge"], changedFiles: ["Sources/TailmixKit/A.swift"] });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("release:huge");
    expect(result.message).toContain("release:major, release:minor, release:patch, release:none");
  });

  test("passes release:none when every file is docs, agent config, CI, top-level Markdown or the skills lock", () => {
    const result = checkPullRequest({
      labels: ["release:none"],
      changedFiles: [
        "docs/agents/releasing.md",
        "docs/adr/0001-x.md",
        ".claude/skills/tdd/SKILL.md",
        ".github/workflows/release-label.yml",
        ".github/release/release-plan.ts",
        "CLAUDE.md",
        "README.md",
        "skills-lock.json",
      ],
    });
    expect(result).toEqual({ ok: true, message: "Release label release:none is valid." });
  });

  test.each([
    ["an app source file", "Sources/TailmixMenu/main.swift"],
    ["nested Markdown outside docs/", "Sources/README.md"],
    ["a top-level non-Markdown file", "Package.swift"],
    ["a file whose name only starts like an allowed dir", "docs-old/notes.md"],
    ["a top-level file with .md inside its name", "CLAUDE.md.bak"],
    ["a skills-lock.json that is not at the top level", "Sources/skills-lock.json"],
  ])("fails release:none when the PR touches %s", (_, file) => {
    const result = checkPullRequest({
      labels: ["release:none"],
      changedFiles: ["docs/x.md", file],
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain(file);
    expect(result.message).not.toContain("docs/x.md");
  });
});

const SHA = "0123456789abcdef0123456789abcdef01234567";
const ATTRIBUTION = "🤖 Generated with [Claude Code](https://claude.com/claude-code)";

function pr(overrides: Partial<MergedPullRequest> = {}): MergedPullRequest {
  return {
    number: 70,
    title: "Add a search field",
    body: "## Release notes\n\nThe menu has a search field.\n",
    labels: ["release:minor"],
    url: "https://github.com/jovobe/tailmix-menu-bar/pull/70",
    mergeCommitSha: SHA,
    ...overrides,
  };
}

describe("planRelease", () => {
  test("a minor PR on top of v1.0.0 releases 1.1.0", () => {
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr()], sha: SHA });
    expect(plan).toEqual({
      release: true,
      version: "1.1.0",
      gitTag: "v1.1.0",
      notes:
        "The menu has a search field.\n\n" +
        "PR [#70](https://github.com/jovobe/tailmix-menu-bar/pull/70): Add a search field",
      warnings: [],
    });
  });

  test.each([
    ["v1.0.0", "release:major", "2.0.0"],
    ["v1.0.0", "release:minor", "1.1.0"],
    ["v1.0.0", "release:patch", "1.0.1"],
    ["v2.3.4", "release:major", "3.0.0"],
    ["v2.3.4", "release:minor", "2.4.0"],
    ["v2.3.4", "release:patch", "2.3.5"],
    ["v1.9.9", "release:minor", "1.10.0"],
  ])("%s with %s releases %s", (latestRelease, label, version) => {
    const plan = planRelease({ latestRelease, prs: [pr({ labels: ["enhancement", label] })], sha: SHA });
    expect(plan.release).toBe(true);
    if (!plan.release) return;
    expect(plan.version).toBe(version);
    expect(plan.gitTag).toBe(`v${version}`);
    expect(plan.warnings).toEqual([]);
  });

  test.each([
    ["release:major", "1.0.0"],
    ["release:minor", "0.1.0"],
    ["release:patch", "0.0.1"],
  ])("without a previous tag, %s releases %s", (label, version) => {
    const plan = planRelease({ latestRelease: null, prs: [pr({ labels: [label] })], sha: SHA });
    expect(plan.release && plan.version).toBe(version);
  });

  test("release:none does not release", () => {
    const plan = planRelease({ latestRelease: "v1.4.2", prs: [pr({ labels: ["release:none"] })], sha: SHA });
    expect(plan).toEqual({ release: false, warnings: [] });
  });

  test("a direct push does not release and warns", () => {
    const plan = planRelease({ latestRelease: "v1.4.2", prs: [], sha: SHA });
    expect(plan.release).toBe(false);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toContain("direct push");
    expect(plan.warnings[0]).toContain(SHA);
  });

  test.each([
    ["no release label", ["bug"], "no release:* label"],
    ["two release labels", ["release:minor", "release:major"], "exactly one"],
    ["an unknown release label", ["release:huge"], "release:huge"],
  ])("a PR with %s releases a patch with a warning in the notes", (_, labels, problem) => {
    const plan = planRelease({ latestRelease: "v1.4.2", prs: [pr({ labels })], sha: SHA });
    expect(plan.release).toBe(true);
    if (!plan.release) return;
    expect(plan.version).toBe("1.4.3");
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toContain(problem);
    expect(plan.warnings[0]).toContain("PR #70");
    expect(plan.warnings[0]).toContain("patch");
    expect(plan.notes.startsWith("> [!WARNING]\n> ")).toBe(true);
    expect(plan.notes).toContain(plan.warnings[0]!);
  });

  test("the release notes stop at the next section and keep their own sub-headings", () => {
    const body = [
      "## Summary",
      "Internal details.",
      "",
      "## Release notes",
      "",
      "The menu can be searched.",
      "",
      "### What you have to do",
      "",
      "Nothing.",
      "",
      "## Test plan",
      "- [x] swift test",
    ].join("\n");
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr({ body })], sha: SHA });
    expect(plan.release && plan.notes).toBe(
      "The menu can be searched.\n\n### What you have to do\n\nNothing.\n\n" +
        "PR [#70](https://github.com/jovobe/tailmix-menu-bar/pull/70): Add a search field",
    );
  });

  test.each([
    ["missing", "Adds a search field.\n\n## Test plan\n- swift test"],
    ["empty", "## Release notes\n\n## Test plan\n- swift test"],
    ["only a template comment", "## Release notes\n<!-- what changed for users -->\n"],
    ["an empty body", ""],
    ["a null body, as GitHub returns for an empty one", null],
    ["only the Claude Code attribution", `## Release notes\n\n${ATTRIBUTION}\n`],
  ])("falls back to the PR title when the release notes section is %s", (_, body) => {
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr({ body })], sha: SHA });
    expect(plan.release && plan.notes).toBe(
      "Add a search field\n\nPR [#70](https://github.com/jovobe/tailmix-menu-bar/pull/70): Add a search field",
    );
  });

  test.each([
    ["directly after the notes", `## Release notes\n\nThe menu can be searched.\n${ATTRIBUTION}`],
    ["after a blank line", `## Release notes\n\nThe menu can be searched.\n\n${ATTRIBUTION}\n`],
    ["with blank lines around it", `## Release notes\n\nThe menu can be searched.\n\n\n${ATTRIBUTION}\n\n\n`],
    ["with Windows line endings", `## Release notes\r\n\r\nThe menu can be searched.\r\n\r\n${ATTRIBUTION}\r\n`],
  ])("the release notes leave out a trailing Claude Code attribution %s", (_, body) => {
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr({ body })], sha: SHA });
    expect(plan.release && plan.notes).toBe(
      "The menu can be searched.\n\nPR [#70](https://github.com/jovobe/tailmix-menu-bar/pull/70): Add a search field",
    );
  });

  test("the release notes keep a Claude Code attribution that is not their last line", () => {
    const body = `## Release notes\n\nThe menu can be searched.\n\n${ATTRIBUTION}\n\nNothing to do.\n`;
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr({ body })], sha: SHA });
    expect(plan.release && plan.notes).toBe(
      `The menu can be searched.\n\n${ATTRIBUTION}\n\nNothing to do.\n\n` +
        "PR [#70](https://github.com/jovobe/tailmix-menu-bar/pull/70): Add a search field",
    );
  });

  test.each([
    ["a backtick fence", "```sh\n# Quit the app\n## then\n```"],
    ["a tilde fence", "~~~\n# Quit the app\n~~~"],
    ["a longer fence that contains a shorter one", "````md\n```\n# Quit the app\n```\n# Open it\n````"],
    ["a fence that contains the other kind", "```\n~~~\n# Quit the app\n```"],
    ["a fence that contains one with an info string", "```\n```sh\n# Quit the app\n```"],
    ["a fence in a list", "- Run this:\n\n  ```sh\n  # Quit the app\n  ```"],
    ["a fence that starts a list item", "- ```sh\n  # Quit the app\n  ```"],
    ["an indented fence outside a list", "Run this:\n\n  ```sh\n# Quit the app\n  ```"],
    ["inline code that looks like a fence", "```tailmix up``` works."],
  ])("the release notes keep %s whole and still stop at the next section", (_, notes) => {
    const body = `## Release notes\n\n${notes}\n\nThat is all.\n\n## Test plan\n- swift test`;
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr({ body })], sha: SHA });
    expect(plan.release && plan.notes).toBe(
      `${notes}\n\nThat is all.\n\n` +
        "PR [#70](https://github.com/jovobe/tailmix-menu-bar/pull/70): Add a search field",
    );
  });

  test("a release notes heading inside a code block does not start the notes", () => {
    const body = "```md\n## Release notes\n\nAn example.\n```\n\n## Release notes\n\nThe menu can be searched.";
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr({ body })], sha: SHA });
    expect(plan.release && plan.notes).toStartWith("The menu can be searched.\n\nPR [#70]");
  });

  test("a fence that is never closed before the release notes does not hide them", () => {
    const body = "## Summary\n\n```sh\nswift test\n\n## Release notes\n\nThe menu can be searched.";
    const plan = planRelease({ latestRelease: "v1.0.0", prs: [pr({ body })], sha: SHA });
    expect(plan.release && plan.notes).toStartWith("The menu can be searched.\n\nPR [#70]");
  });

  test("rejects a latest release that is not vMAJOR.MINOR.PATCH", () => {
    expect(() => planRelease({ latestRelease: "v1.0", prs: [pr()], sha: SHA })).toThrow("v1.0");
  });

  test("a commit that already carries a version tag is not released again", () => {
    const plan = planRelease({ latestRelease: "v1.5.0", commitTag: "v1.4.3", prs: [pr()], sha: SHA });
    expect(plan.release).toBe(false);
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toContain("already released as v1.4.3");
  });

  test.each([
    ["the bump leads to the unfinished version", "v1.0.0", "v1.1.0", "release:minor", "1.1.1"],
    ["the bump leads below it", "v1.9.0", "v1.10.0", "release:patch", "1.10.1"],
    ["the bump leads above it", "v1.0.0", "v1.0.1", "release:minor", "1.1.0"],
    ["the first release is unfinished", null, "v1.0.0", "release:major", "1.0.1"],
  ])("never reuses the version of an older, unfinished release: %s", (_, latestRelease, unpublishedTag, label, version) => {
    const plan = planRelease({ latestRelease, unpublishedTag, prs: [pr({ labels: [label] })], sha: SHA });
    expect(plan.release && plan.version).toBe(version);
  });

  test("an unfinished release keeps its version, even when a label was changed since", () => {
    const plan = planRelease({
      latestRelease: "v1.0.0",
      unpublishedTag: "v1.1.0",
      commitTag: "v1.1.0",
      prs: [pr({ labels: ["release:major"] })],
      sha: SHA,
    });
    expect(plan.release && plan.version).toBe("1.1.0");
  });

  test("a commit older than the highest tag is not released", () => {
    const plan = planRelease({ latestRelease: "v1.0.0", newerTag: "v1.1.0", unpublishedTag: "v1.1.0", prs: [pr()], sha: SHA });
    expect(plan.release).toBe(false);
    expect(plan.warnings[0]).toContain("older than v1.1.0");
  });

  describe("several PRs merged since the latest release", () => {
    const EARLIER = "1111111111111111111111111111111111111111";
    const earlier = (overrides: Partial<MergedPullRequest> = {}) =>
      pr({
        number: 68,
        title: "Fix the exit node list",
        body: "## Release notes\n\nThe exit node list is complete again.\n",
        labels: ["release:patch"],
        url: "https://github.com/jovobe/tailmix-menu-bar/pull/68",
        mergeCommitSha: EARLIER,
        ...overrides,
      });

    test("releases them together under the highest bump, with every PR's notes in merge order", () => {
      const plan = planRelease({ latestRelease: "v1.0.0", prs: [earlier(), pr()], sha: SHA });
      expect(plan.release && plan.version).toBe("1.1.0");
      expect(plan.release && plan.notes).toBe(
        "The exit node list is complete again.\n\n" +
          "PR [#68](https://github.com/jovobe/tailmix-menu-bar/pull/68): Fix the exit node list\n\n" +
          "---\n\n" +
          "The menu has a search field.\n\n" +
          "PR [#70](https://github.com/jovobe/tailmix-menu-bar/pull/70): Add a search field",
      );
      expect(plan.warnings).toEqual([]);
    });

    // Rendered the way GitHub does it, a later PR's link only works outside a code block.
    test.each([
      ["a backtick fence", "```sh\nopen the app"],
      ["a tilde fence", "~~~\nopen the app"],
      ["a longer fence", "````\n```\nopen the app\n```"],
      ["a fence with an indent", "   ```\nopen the app"],
      ["a fence in a list", "- Run:\n\n  ```sh\n  open the app"],
      ["a fence in a list, followed by another section", "- Run:\n\n  ```sh\n  open the app\n\n## Test plan\n- swift test"],
      ["a fence before the attribution", `\`\`\`\nopen the app\n\n${ATTRIBUTION}`],
    ])("%s that is never closed doesn't swallow a later PR's notes", (_, notes) => {
      const plan = planRelease({
        latestRelease: "v1.0.0",
        prs: [earlier({ body: `## Release notes\n\n${notes}` }), pr()],
        sha: SHA,
      });
      if (!plan.release) throw new Error("expected a release");
      const html = Bun.markdown.html(plan.notes);
      expect(html).toContain("open the app");
      expect(html).not.toContain("swift test");
      expect(html).not.toContain("Generated with");
      expect(html).toContain('<a href="https://github.com/jovobe/tailmix-menu-bar/pull/68">');
      expect(html).toContain("<p>The menu has a search field.</p>");
      expect(html).toContain('<a href="https://github.com/jovobe/tailmix-menu-bar/pull/70">');
    });

    test("an earlier major PR is not hidden by a later patch PR", () => {
      const plan = planRelease({
        latestRelease: "v1.4.2",
        prs: [earlier({ labels: ["release:major"] }), pr({ labels: ["release:patch"] })],
        sha: SHA,
      });
      expect(plan.release && plan.version).toBe("2.0.0");
    });

    test("release:none PRs add neither a bump nor notes", () => {
      const plan = planRelease({
        latestRelease: "v1.0.0",
        prs: [earlier({ labels: ["release:none"] }), pr({ labels: ["release:patch"] })],
        sha: SHA,
      });
      expect(plan.release && plan.version).toBe("1.0.1");
      expect(plan.release && plan.notes).not.toContain("#68");
    });

    test("only release:none PRs do not release", () => {
      const plan = planRelease({
        latestRelease: "v1.0.0",
        prs: [earlier({ labels: ["release:none"] }), pr({ labels: ["release:none"] })],
        sha: SHA,
      });
      expect(plan.release).toBe(false);
    });

    test("an earlier PR without a valid label counts as a patch and is warned about", () => {
      const plan = planRelease({
        latestRelease: "v1.0.0",
        prs: [earlier({ labels: [] }), pr({ labels: ["release:none"] })],
        sha: SHA,
      });
      expect(plan.release && plan.version).toBe("1.0.1");
      expect(plan.warnings).toHaveLength(1);
      expect(plan.warnings[0]).toContain("PR #68");
    });

    test("a direct push on top of unreleased PRs releases those PRs and warns about the push", () => {
      const plan = planRelease({ latestRelease: "v1.0.0", prs: [earlier()], sha: SHA });
      expect(plan.release && plan.version).toBe("1.0.1");
      expect(plan.release && plan.notes).toContain("#68");
      expect(plan.warnings).toHaveLength(1);
      expect(plan.warnings[0]).toContain("direct push");
    });
  });
});
