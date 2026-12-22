// Helpers for testing the release shell scripts: a scratch directory with a git repository, its
// origin, and stand-ins for commands that need the network or macOS.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export class Sandbox {
  readonly dir = mkdtempSync(join(tmpdir(), "release-test-"));
  readonly repo = join(this.dir, "repo");
  private readonly bin = join(this.dir, "bin");

  constructor() {
    mkdirSync(this.bin);
    this.sh("git init -q --bare -b main origin.git && git clone -q origin.git repo 2>&1", this.dir);
    this.sh("git checkout -q -b main && git commit -q --allow-empty -m start && git push -q origin main");
  }

  /** Puts a bash script on the PATH under this name. It can use $SANDBOX for its state. */
  command(name: string, script: string) {
    const path = join(this.bin, name);
    writeFileSync(path, `#!/bin/bash\n${script}`);
    chmodSync(path, 0o755);
  }

  run(command: string[], env: Record<string, string> = {}, cwd = this.repo) {
    const result = Bun.spawnSync(command, {
      cwd,
      env: {
        ...process.env,
        PATH: `${this.bin}:${process.env.PATH}`,
        SANDBOX: this.dir,
        // Ignore the user's git config, for example commit signing.
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
        ...env,
      },
    });
    return { exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
  }

  /** Runs shell commands that have to succeed, and returns their trimmed output. */
  sh(script: string, cwd = this.repo): string {
    const { exitCode, stdout, stderr } = this.run(["bash", "-ec", script], {}, cwd);
    if (exitCode !== 0) throw new Error(`${script}\n${stdout}${stderr}`);
    return stdout.trim();
  }

  /** Commits directly on main, pushes, and returns the commit. */
  commit(message: string): string {
    return this.sh(`git commit -q --allow-empty -m '${message}' && git push -q origin HEAD && git rev-parse HEAD`);
  }

  /** Merges a branch with one commit into main, pushes, and returns both commits. */
  merge(name: string): { merge: string; head: string } {
    const head = this.sh(
      `git checkout -q -b ${name} && git commit -q --allow-empty -m ${name} && git rev-parse HEAD && git checkout -q main`,
    );
    const merge = this.sh(
      `git merge -q --no-ff -m 'Merge ${name}' ${name} && git push -q origin HEAD && git rev-parse HEAD`,
    );
    return { merge, head };
  }

  remove() {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
