// CLI for the PR release-label check. Reads `{ "labels": [...], "changedFiles": [...] }`
// as JSON on stdin, prints the verdict and exits 1 when the check fails.
//   echo '{"labels":["release:none"],"changedFiles":["README.md"]}' | bun .github/release/check-pr.ts
import { annotation } from "./annotation";
import { checkPullRequest } from "./release-plan";

const input = JSON.parse(await Bun.stdin.text());
const result = checkPullRequest({ labels: input.labels ?? [], changedFiles: input.changedFiles ?? [] });

if (result.ok) {
  console.log(result.message);
} else {
  console.error(annotation("error", "Release label", result.message));
  process.exit(1);
}
