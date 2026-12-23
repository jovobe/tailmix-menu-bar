import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Sandbox } from "./sandbox";

const script = join(import.meta.dir, "collect-facts.sh");
let box: Sandbox;

beforeEach(() => {
  box = new Sandbox();
  published.length = 0;
  // Answers `gh api repos/<repo>/commits/<commit>/pulls [--jq <filter>]` from $SANDBOX/<commit>.json,
  // and `gh api --paginate repos/<repo>/releases --jq <filter>` from $SANDBOX/releases.json.
  box.command(
    "gh",
    `[ "$1" = api ] || exit 64
    if [ "$2 $3" = "--paginate repos/o/r/releases" ]; then
      [ ! -e "$SANDBOX/no-releases-api" ] || { echo "HTTP 502" >&2; exit 1; }
      exec jq -r "$5" "$SANDBOX/releases.json"
    fi
    [[ $2 =~ ^repos/o/r/commits/([0-9a-f]+)/pulls$ ]] || exit 64
    file="$SANDBOX/\${BASH_REMATCH[1]}.json"
    [ -e "$file" ] || file=<(echo '[]')
    if [ "\${3-}" = --jq ]; then jq -c "$4" "$file"; else cat "$file"; fi`,
  );
  setReleases([]);
});
afterEach(() => box.remove());

/** What GitHub lists for a commit: the PR as its REST API returns it. */
function pull(number: number, mergeCommitSha: string, mergedAt: string | null = "2026-12-22T09:00:00Z") {
  return {
    number,
    title: `PR ${number}`,
    body: null,
    labels: [{ name: "release:patch", color: "fff" }],
    html_url: `https://github.com/o/r/pull/${number}`,
    merged_at: mergedAt,
    merge_commit_sha: mergeCommitSha,
  };
}
const listPulls = (commit: string, pulls: object[]) =>
  writeFileSync(join(box.dir, `${commit}.json`), JSON.stringify(pulls));

const setReleases = (releases: { tag_name: string; draft: boolean }[]) =>
  writeFileSync(join(box.dir, "releases.json"), JSON.stringify(releases));

const published: { tag_name: string; draft: boolean }[] = [];
/** Tags a commit without a Release. */
function tag(name: string) {
  box.sh(`git tag ${name} && git push -q origin ${name}`);
}
/** Tags a commit and publishes its Release. */
function release(name: string) {
  tag(name);
  published.push({ tag_name: name, draft: false });
  setReleases(published);
}

/** Merges a PR with this number and label into main, and returns the merge commit. */
function mergePull(number: number, label = "release:patch"): string {
  const sha = box.merge(`pr-${number}`).merge;
  listPulls(sha, [{ ...pull(number, sha), labels: [{ name: label }] }]);
  return sha;
}

function collect(sha: string) {
  const result = box.run(["bash", script], { REPO: "o/r", SHA: sha });
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout);
}
const numbers = (facts: { prs: { number: number }[] }) => facts.prs.map((p) => p.number);

describe("collect-facts.sh", () => {
  test("before the first tag, only the pushed commit's PR counts", () => {
    const first = box.merge("a").merge;
    const second = box.merge("b").merge;
    listPulls(first, [pull(1, first)]);
    listPulls(second, [pull(2, second)]);
    expect(collect(second)).toEqual({
      latestRelease: null,
      unpublishedTag: null,
      commitTag: null,
      newerTag: null,
      sha: second,
      prs: [
        {
          number: 2,
          title: "PR 2",
          body: null,
          labels: ["release:patch"],
          url: "https://github.com/o/r/pull/2",
          mergeCommitSha: second,
        },
      ],
    });
  });

  test("lists every PR merged since the highest released version, oldest first", () => {
    const old = box.merge("old").merge;
    listPulls(old, [pull(1, old)]);
    // Created out of order, and next to tags that aren't versions. v1.10.0 is annotated.
    box.sh("git tag -a -m x v1.10.0 && git push -q origin v1.10.0");
    box.sh("git tag v1.9.0 && git tag v2 && git tag v3.0.0-beta && git push -q origin --tags");
    setReleases(["v1.9.0", "v1.10.0", "v2", "v3.0.0-beta"].map((tag_name) => ({ tag_name, draft: false })));
    const a = box.merge("a").merge;
    const b = box.merge("b").merge;
    listPulls(a, [pull(2, a)]);
    listPulls(b, [pull(3, b)]);
    const facts = collect(b);
    expect(facts.latestRelease).toBe("v1.10.0");
    expect(facts.unpublishedTag).toBeNull();
    expect(facts.commitTag).toBeNull();
    expect(numbers(facts)).toEqual([2, 3]);
  });

  test("reports the version tag on the pushed commit, also an annotated one", () => {
    const sha = box.commit("released");
    box.sh("git tag -a -m x v1.0.0 && git push -q origin v1.0.0");
    setReleases([{ tag_name: "v1.0.0", draft: false }]);
    expect(collect(sha)).toMatchObject({ latestRelease: "v1.0.0", commitTag: "v1.0.0", newerTag: null, prs: [] });
  });

  test("ignores PRs that only contain a commit, or were merged into another branch", () => {
    box.commit("base");
    release("v1.0.0");
    const { merge, head } = box.merge("a");
    const inner = pull(4, head); // merged into the branch of PR 5
    listPulls(head, [inner, pull(5, merge)]);
    listPulls(merge, [pull(5, merge), pull(6, "f".repeat(40)), pull(7, merge, null)]);
    expect(numbers(collect(merge))).toEqual([5]);
  });

  test("an older commit than the latest release has nothing left to release", () => {
    const older = box.merge("a").merge;
    listPulls(older, [pull(1, older)]);
    box.merge("b");
    release("v1.0.0");
    expect(collect(older)).toMatchObject({ latestRelease: "v1.0.0", commitTag: null, newerTag: "v1.0.0", prs: [] });
  });

  test("fails when GitHub can't be asked, rather than finding no PRs", () => {
    const sha = box.merge("a").merge;
    box.command("gh", "echo 'HTTP 502' >&2; exit 1");
    expect(box.run(["bash", script], { REPO: "o/r", SHA: sha }).exitCode).not.toBe(0);
    box.sh("git remote set-url origin /nowhere");
    expect(box.run(["bash", script], { REPO: "o/r", SHA: sha }).exitCode).not.toBe(0);
  });
});

/** What a run for this commit outputs, from the real facts and the real plan. */
function plan(sha: string) {
  const facts = box.run(["bash", script], { REPO: "o/r", SHA: sha });
  expect(facts.exitCode).toBe(0);
  writeFileSync(join(box.dir, "facts.json"), facts.stdout);
  const output = join(box.dir, "output");
  writeFileSync(output, "");
  const cli = join(import.meta.dir, "plan-release.ts");
  const result = box.run(["bash", "-c", `bun '${cli}' < "$SANDBOX/facts.json"`], { GITHUB_OUTPUT: output });
  expect(result.exitCode).toBe(0);
  const outputs = readFileSync(output, "utf8");
  return {
    version: /^version=(.*)$/m.exec(outputs)![1]!,
    prs: [...outputs.matchAll(/^PR \[#(\d+)\]/gm)].map((m) => Number(m[1])),
  };
}
const nothing = { version: "", prs: [] };

describe("a run of the whole workflow", () => {
  test("releases nothing for a commit whose Release is published", () => {
    release("v1.0.0");
    const sha = mergePull(1);
    release("v1.0.1");
    expect(plan(sha)).toEqual(nothing);
  });

  test("releases nothing for an older commit after a newer one was released", () => {
    release("v1.0.0");
    const older = mergePull(1);
    mergePull(2);
    release("v1.0.1");
    expect(plan(older)).toEqual(nothing);
  });

  test("plans the same release again for a commit whose tag has no Release", () => {
    release("v1.0.0");
    mergePull(1, "release:minor");
    const sha = mergePull(2);
    const first = plan(sha);
    expect(first).toEqual({ version: "1.1.0", prs: [1, 2] });
    tag("v1.1.0");
    expect(plan(sha)).toEqual(first);
  });

  test("plans the same first release again when its tag has no Release", () => {
    mergePull(1);
    const sha = mergePull(2, "release:major");
    const first = plan(sha);
    expect(first).toEqual({ version: "1.0.0", prs: [2] });
    tag("v1.0.0");
    expect(plan(sha)).toEqual(first);
  });

  test("a draft doesn't count as a Release", () => {
    release("v1.0.0");
    const sha = mergePull(1);
    tag("v1.0.1");
    setReleases([...published, { tag_name: "v1.0.1", draft: true }]);
    expect(plan(sha)).toEqual({ version: "1.0.1", prs: [1] });
  });

  test("includes the PRs of an older tag without a Release, under a new version", () => {
    release("v1.0.0");
    mergePull(1);
    tag("v1.0.1");
    expect(plan(mergePull(2))).toEqual({ version: "1.0.2", prs: [1, 2] });
  });

  test("includes the PR of a first tag without a Release", () => {
    mergePull(1);
    mergePull(2, "release:major");
    tag("v1.0.0");
    expect(plan(mergePull(3))).toEqual({ version: "1.0.1", prs: [2, 3] });
  });

  test("releases nothing for a commit older than a tag without a Release", () => {
    release("v1.0.0");
    const older = mergePull(1);
    const newer = mergePull(2);
    tag("v1.0.1");
    expect(plan(older)).toEqual(nothing);
    expect(plan(newer)).toEqual({ version: "1.0.1", prs: [1, 2] });
  });

  test("releases nothing for an older tag without a Release after a newer version", () => {
    release("v1.0.0");
    const older = mergePull(1);
    tag("v1.0.1");
    mergePull(2);
    release("v1.0.2");
    expect(plan(older)).toEqual(nothing);
  });

  test("stops when the Releases can't be looked up", () => {
    const sha = mergePull(1);
    tag("v1.0.0");
    writeFileSync(join(box.dir, "no-releases-api"), "");
    const result = box.run(["bash", script], { REPO: "o/r", SHA: sha });
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout).toBe("");
  });
});
