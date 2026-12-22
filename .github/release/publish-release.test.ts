import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Sandbox } from "./sandbox";

const script = join(import.meta.dir, "publish-release.sh");
const ZIP = "Tailmix-Menu-Bar-1.1.0.zip";
let box: Sandbox;
let sha: string;

interface Release {
  id: number;
  tag_name: string;
  draft: boolean;
  assets: { name: string }[];
}

// A stand-in for GitHub's releases, kept in $SANDBOX/releases.json. Like the real
// `gh release create`, it creates the tag at --target when it publishes, unless the tag exists.
const GH = `
state="$SANDBOX/releases.json"
update() { jq "$@" "$state" > "$state.new" && mv "$state.new" "$state"; }
case "$1 $2" in
"api --paginate") # repos/o/r/releases --jq <filter>
  [ "$3" = repos/o/r/releases ] || exit 64
  jq -r "$5" "$state" ;;
"api -X") # DELETE repos/o/r/releases/<id>
  [ "$3" = DELETE ] || exit 64
  update --argjson id "\${4##*/}" 'map(select(.id != $id))' ;;
"release create")
  [ ! -e "$SANDBOX/refuse" ] || { echo "HTTP 403: Resource not accessible by integration" >&2; exit 1; }
  tag=$3 zip=$4
  printf '%s\\n' "$@" > "$SANDBOX/create-args"
  while [ $# -gt 0 ]; do
    case $1 in --target) target=$2 ;; --notes-file) cat "$2" > "$SANDBOX/notes" ;; esac
    shift
  done
  [ -e "$zip" ] || exit 1
  git ls-remote --exit-code origin "refs/tags/$tag" > /dev/null || git push -q origin "$target:refs/tags/$tag"
  update --arg tag "$tag" --arg zip "$(basename "$zip")" \\
    '. + [{id: 99, tag_name: $tag, draft: false, assets: [{name: $zip}]}]' ;;
*) exit 64 ;;
esac`;

const setReleases = (releases: Release[]) =>
  writeFileSync(join(box.dir, "releases.json"), JSON.stringify(releases));
const releases = (): Release[] => JSON.parse(readFileSync(join(box.dir, "releases.json"), "utf8"));
const tagged = (tag: string) => box.sh(`git ls-remote origin refs/tags/${tag} | cut -f 1`);
const created = () => existsSync(join(box.dir, "create-args"));

beforeEach(() => {
  box = new Sandbox();
  box.command("gh", GH);
  setReleases([]);
  box.sh("git tag v1.0.0 && git push -q origin v1.0.0");
  sha = box.merge("a").merge;
  writeFileSync(join(box.dir, ZIP), "zip");
});
afterEach(() => box.remove());

const publish = (notes = "Notes") =>
  box.run(["bash", script, join(box.dir, ZIP)], { REPO: "o/r", SHA: sha, TAG: "v1.1.0", NOTES: notes });

describe("publish-release.sh", () => {
  test("creates the tag and the Release with the zip, and the notes as they are", () => {
    const notes = "It's `new`: $(rm -rf /) \"quoted\"\n\n- list";
    const result = publish(notes);
    expect(result.exitCode).toBe(0);
    expect(tagged("v1.1.0")).toBe(sha);
    expect(releases()).toMatchObject([{ tag_name: "v1.1.0", draft: false, assets: [{ name: ZIP }] }]);
    expect(readFileSync(join(box.dir, "notes"), "utf8").trimEnd()).toBe(notes);
  });

  test("replaces the draft an interrupted attempt left behind, and no other release", () => {
    const other = { id: 1, tag_name: "v2.0.0", draft: true, assets: [] };
    setReleases([other, { id: 2, tag_name: "v1.1.0", draft: true, assets: [] }]);
    expect(publish().exitCode).toBe(0);
    expect(releases()).toMatchObject([other, { id: 99, tag_name: "v1.1.0", draft: false }]);
  });

  test("a re-run after the Release was published succeeds without another one", () => {
    expect(publish().exitCode).toBe(0);
    box.sh("rm $SANDBOX/create-args");
    expect(publish().exitCode).toBe(0);
    expect(created()).toBe(false);
  });

  test("a re-run gives a tag that was left without a Release its Release", () => {
    box.sh(`git push -q origin ${sha}:refs/tags/v1.1.0`);
    expect(publish().exitCode).toBe(0);
    expect(releases()).toMatchObject([{ tag_name: "v1.1.0", draft: false }]);
  });

  test("refuses a version that another commit already has", () => {
    box.sh("git push -q origin v1.0.0^{}:refs/tags/v1.1.0");
    const result = publish();
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("v1.1.0 is already on another commit");
    expect(created()).toBe(false);
  });

  test("refuses to release after a higher version", () => {
    box.sh("git push -q origin v1.0.0^{}:refs/tags/v1.10.0");
    const result = publish();
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("v1.10.0 is already released");
    expect(created()).toBe(false);
  });

  test("explains GitHub's refusal when workflows on main have changed since", () => {
    box.sh("mkdir -p .github/workflows && touch .github/workflows/x.yml && git add . ");
    box.sh("git commit -q -m ci && git push -q origin main");
    writeFileSync(join(box.dir, "refuse"), "");
    const result = publish();
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("main has other files in .github/workflows");
    expect(tagged("v1.1.0")).toBe("");
  });

  test("doesn't blame the workflows for another failure", () => {
    writeFileSync(join(box.dir, "refuse"), "");
    const result = publish();
    expect(result.exitCode).toBe(1);
    expect(result.stdout).not.toContain(".github/workflows");
  });
});
