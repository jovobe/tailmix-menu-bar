// CLI for the release side of the release plan, meant to run on a push to main.
// Reads `{ "latestTag": "v1.2.3" | null, "commitTag": "v1.2.3" | null, "sha": "<full sha>",
// "prs": [{ number, title, body, labels, url, mergeCommitSha }, …] }` as JSON on stdin, the PRs
// merged after the latest tag in merge order. Prints each warning as a GitHub `::warning::` and
// writes these step outputs to $GITHUB_OUTPUT (or prints them when it is unset):
//   release   "true" or "false"
//   version   X.Y.Z (empty without a release)
//   git_tag   vX.Y.Z (empty without a release)
//   notes     the GitHub Release body (empty without a release)
//
//   echo '{"latestTag":"v1.0.0","sha":"abc","prs":[]}' | bun .github/release/plan-release.ts
import { appendFileSync } from "node:fs";
import { annotation } from "./annotation";
import { planRelease } from "./release-plan";

const facts = JSON.parse(await Bun.stdin.text());
const plan = planRelease({
  latestTag: facts.latestTag ?? null,
  commitTag: facts.commitTag ?? null,
  prs: facts.prs ?? [],
  sha: facts.sha,
});

for (const warning of plan.warnings) console.log(annotation("warning", "Release", warning));

const outputs: Record<string, string> = {
  release: String(plan.release),
  version: plan.release ? plan.version : "",
  git_tag: plan.release ? plan.gitTag : "",
  notes: plan.release ? plan.notes : "",
};

const lines = Object.entries(outputs).map(([key, value]) => {
  if (!value.includes("\n")) return `${key}=${value}`;
  const delimiter = `EOF_${crypto.randomUUID()}`;
  return `${key}<<${delimiter}\n${value}\n${delimiter}`;
});
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
else console.log(lines.join("\n"));

console.log(plan.release ? `Releasing ${plan.gitTag}.` : "No release for this push.");
