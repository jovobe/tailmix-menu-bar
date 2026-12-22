import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Sandbox } from "./sandbox";

const script = join(import.meta.dir, "notarize.sh");
const ID = "2efe2717-52ef-43a5-96dc-0797e4ca1041";
let box: Sandbox;

// A stand-in for Apple's tools. The JSON has the fields Apple documents:
// https://developer.apple.com/documentation/security/customizing-the-notarization-workflow
// `wait` succeeds whatever the verdict is, because its exit code for a rejection is undocumented.
const XCRUN = `
echo "$*" >> "$SANDBOX/calls"
next() { # <file>: takes the first line off, but keeps the last one
  head -n 1 "$1"
  [ "$(wc -l < "$1")" -le 1 ] || sed -i 1d "$1"
}
case "$1 $2" in
"notarytool submit")
  while [ $# -gt 0 ]; do [ "$1" = --key ] && cp "$2" "$SANDBOX/key-used"; shift; done
  [ ! -e "$SANDBOX/submit-fails" ] || { echo "Error: HTTP status code: 401. Unauthenticated." >&2; exit 69; }
  echo '{"id":"${ID}","message":"Successfully uploaded file","path":"/x.zip"}' ;;
"notarytool wait") ;;
"notarytool info") echo "{\\"id\\":\\"${ID}\\",\\"status\\":\\"$(next "$SANDBOX/statuses")\\"}" ;;
"notarytool log") # <id> <output path>, which notarytool requires
  [ "$#" = 10 ] || exit 64
  echo '{"issues":[{"message":"The signature of the binary is invalid."}]}' > "$4" ;;
"stapler staple") exit "$(next "$SANDBOX/staple-exits")" ;;
*) exit 64 ;;
esac`;

beforeEach(() => {
  box = new Sandbox();
  box.command("xcrun", XCRUN);
  box.command("ditto", `touch "\${@: -1}"`);
  box.command("sleep", "");
  writeFileSync(join(box.dir, "statuses"), "Accepted\n");
  writeFileSync(join(box.dir, "staple-exits"), "0\n");
});
afterEach(() => box.remove());

const notarize = () =>
  box.run(["bash", script, "Some App.app"], {
    TMPDIR: box.dir,
    APP_STORE_CONNECT_API_KEY_P8: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----",
    APP_STORE_CONNECT_KEY_ID: "KEYID12345",
    APP_STORE_CONNECT_ISSUER_ID: "issuer-uuid",
  });
const calls = (prefix: string) =>
  readFileSync(join(box.dir, "calls"), "utf8").split("\n").filter((l) => l.startsWith(prefix));

describe("notarize.sh", () => {
  test("staples the app once Apple accepts it, and leaves no key behind", () => {
    const { exitCode, stdout, stderr } = notarize();
    expect(exitCode).toBe(0);
    expect(calls("stapler")).toEqual(["stapler staple Some App.app"]);
    expect(readFileSync(join(box.dir, "key-used"), "utf8")).toBe(
      "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
    );
    const keyPath = /--key (\S+)/.exec(calls("notarytool submit")[0]!)![1]!;
    expect(existsSync(keyPath)).toBe(false);
    expect(stdout + stderr).not.toMatch(/KEYID12345|issuer-uuid|PRIVATE KEY/);
  });

  test.each(["Invalid", "Rejected"])("prints Apple's log and fails when the verdict is %s", (status) => {
    writeFileSync(join(box.dir, "statuses"), `${status}\n`);
    const { exitCode, stdout } = notarize();
    expect(exitCode).toBe(1);
    expect(stdout).toContain("The signature of the binary is invalid.");
    expect(stdout).toContain(`::error title=Notarization::Apple's verdict is '${status}'`);
    expect(calls("stapler")).toEqual([]);
  });

  test("keeps waiting when the wait ends without a verdict", () => {
    writeFileSync(join(box.dir, "statuses"), "In Progress\nIn Progress\nAccepted\n");
    expect(notarize().exitCode).toBe(0);
    expect(calls("notarytool submit")).toHaveLength(1);
    expect(calls("notarytool wait")).toHaveLength(3);
  });

  test("fails with Apple's message when the submission is refused", () => {
    writeFileSync(join(box.dir, "submit-fails"), "");
    const { exitCode, stdout, stderr } = notarize();
    expect(exitCode).toBe(1);
    expect(stdout + stderr).toContain("401. Unauthenticated");
    expect(calls("notarytool wait")).toEqual([]);
  });

  test("tries again when the ticket isn't available to the stapler yet", () => {
    writeFileSync(join(box.dir, "staple-exits"), "65\n65\n0\n");
    expect(notarize().exitCode).toBe(0);
    expect(calls("stapler")).toHaveLength(3);
  });

  test("fails when the ticket can't be stapled", () => {
    writeFileSync(join(box.dir, "staple-exits"), "65\n");
    expect(notarize().exitCode).toBe(1);
  });
});
