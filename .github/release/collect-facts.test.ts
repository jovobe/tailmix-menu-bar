import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Sandbox } from "./sandbox";

const script = join(import.meta.dir, "collect-facts.sh");
let box: Sandbox;

beforeEach(() => {
  box = new Sandbox();
  // Answers `gh api repos/<repo>/commits/<commit>/pulls [--jq <filter>]` from $SANDBOX/<commit>.json.
  box.command(
    "gh",
    `[ "$1" = api ] || exit 64
    [[ $2 =~ ^repos/o/r/commits/([0-9a-f]+)/pulls$ ]] || exit 64
    file="$SANDBOX/\${BASH_REMATCH[1]}.json"
    [ -e "$file" ] || file=<(echo '[]')
    if [ "\${3-}" = --jq ]; then jq -c "$4" "$file"; else cat "$file"; fi`,
  );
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
      latestTag: null,
      commitTag: null,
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

  test("lists every PR merged since the highest version tag, oldest first", () => {
    const old = box.merge("old").merge;
    listPulls(old, [pull(1, old)]);
    // Created out of order, and next to tags that aren't versions. v1.10.0 is annotated.
    box.sh("git tag -a -m x v1.10.0 && git push -q origin v1.10.0");
    box.sh("git tag v1.9.0 && git tag v2 && git tag v3.0.0-beta && git push -q origin --tags");
    const a = box.merge("a").merge;
    const b = box.merge("b").merge;
    listPulls(a, [pull(2, a)]);
    listPulls(b, [pull(3, b)]);
    const facts = collect(b);
    expect(facts.latestTag).toBe("v1.10.0");
    expect(facts.commitTag).toBeNull();
    expect(numbers(facts)).toEqual([2, 3]);
  });

  test("reports the version tag on the pushed commit, also an annotated one", () => {
    const sha = box.commit("released");
    box.sh("git tag -a -m x v1.0.0 && git push -q origin v1.0.0");
    expect(collect(sha)).toMatchObject({ latestTag: "v1.0.0", commitTag: "v1.0.0", prs: [] });
  });

  test("ignores PRs that only contain a commit, or were merged into another branch", () => {
    box.commit("base");
    box.sh("git tag v1.0.0 && git push -q origin v1.0.0");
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
    box.sh("git tag v1.0.0 && git push -q origin v1.0.0");
    expect(collect(older)).toMatchObject({ latestTag: "v1.0.0", commitTag: null, prs: [] });
  });

  test("fails when GitHub can't be asked, rather than finding no PRs", () => {
    const sha = box.merge("a").merge;
    box.command("gh", "echo 'HTTP 502' >&2; exit 1");
    expect(box.run(["bash", script], { REPO: "o/r", SHA: sha }).exitCode).not.toBe(0);
    box.sh("git remote set-url origin /nowhere");
    expect(box.run(["bash", script], { REPO: "o/r", SHA: sha }).exitCode).not.toBe(0);
  });
});
