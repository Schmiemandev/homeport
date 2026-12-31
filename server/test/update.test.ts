import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";

/** A homeport on v1.0.0 with v1.1.0 waiting, and a docker that only writes down what it is asked. */
function makeServer() {
  const folder = mkdtempSync(path.join(tmpdir(), "homeport-update-"));
  const [origin, server, bin] = ["origin", "server", "bin"].map((name) => path.join(folder, name)) as [string, string, string];
  const calls = path.join(folder, "calls");
  const broken = path.join(folder, "broken");
  mkdirSync(bin);
  writeFileSync(
    path.join(bin, "docker"),
    `#!/bin/sh\necho "$*" >>"${calls}"\n[ "$*" != "compose build --pull" ] || [ ! -e "${broken}" ]\n`,
  );
  chmodSync(path.join(bin, "docker"), 0o755);

  const git = (...args: string[]) =>
    execFileSync("git", ["-C", origin, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args]);
  mkdirSync(origin);
  git("init", "--quiet");
  copyFileSync(path.join(import.meta.dirname, "../../homeport"), path.join(origin, "homeport"));
  git("add", "homeport");
  git("commit", "--quiet", "-m", "one");
  git("tag", "v1.0.0");
  execFileSync("git", ["clone", "--quiet", origin, server]);
  writeFileSync(path.join(server, ".env"), "HOMEPORT_DOMAIN=updates.example.com\n");
  git("commit", "--quiet", "--allow-empty", "-m", "two");
  git("tag", "v1.1.0");

  return {
    broken,
    update() {
      rmSync(calls, { force: true });
      const { status, stdout } = spawnSync("./homeport", ["update"], {
        cwd: server,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
        encoding: "utf8",
      });
      return { status, stdout, calls: existsSync(calls) ? readFileSync(calls, "utf8") : "" };
    },
  };
}

test("an update that failed halfway goes on at the next try", () => {
  const server = makeServer();
  writeFileSync(server.broken, "");
  const failed = server.update();
  expect(failed.status).not.toBe(0);
  expect(failed.calls).not.toContain("compose up");

  rmSync(server.broken);
  const again = server.update();
  expect(again.status).toBe(0);
  expect(again.calls).toContain("compose build --pull");
  expect(again.calls).toContain("compose up -d --force-recreate");
  // The backup of the first try is still the newest.
  expect(again.calls).not.toContain("--entrypoint tar");

  const done = server.update();
  expect(done.stdout).toContain("already v1.1.0");
  expect(done.calls).toBe("");
});
