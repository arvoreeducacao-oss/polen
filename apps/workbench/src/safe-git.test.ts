import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { forcedGitSettings, withSafeGitConfig } from "./safe-git.ts";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("withSafeGitConfig", () => {
  it("adds the forced settings after the ones the command already had", () => {
    const env = withSafeGitConfig({
      PATH: "/usr/bin",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "user.name",
      GIT_CONFIG_VALUE_0: "Iara",
    });
    expect(env).toEqual({
      PATH: "/usr/bin",
      GIT_CONFIG_COUNT: String(1 + forcedGitSettings.length),
      GIT_CONFIG_KEY_0: "user.name",
      GIT_CONFIG_VALUE_0: "Iara",
      GIT_CONFIG_KEY_1: "safe.bareRepository",
      GIT_CONFIG_VALUE_1: "explicit",
      GIT_CONFIG_KEY_2: "core.fsmonitor",
      GIT_CONFIG_VALUE_2: "false",
    });
  });

  it("starts from zero when the count is missing or not a number, and drops stray entries", () => {
    for (const count of [undefined, "x", "-1", "99999"]) {
      const env = withSafeGitConfig({
        GIT_CONFIG_COUNT: count,
        GIT_CONFIG_KEY_7: "core.pager",
        GIT_CONFIG_VALUE_7: "x",
      });
      expect(env.GIT_CONFIG_COUNT).toBe(String(forcedGitSettings.length));
      expect(env.GIT_CONFIG_KEY_0).toBe("safe.bareRepository");
      expect(env.GIT_CONFIG_KEY_7).toBeUndefined();
    }
  });

  it("keeps git from using a folder laid out as a bare repository unless it is named", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "msg-")));
    folders.push(base);
    const payload = join(base, "payload");
    const isolated = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: base, GIT_CONFIG_NOSYSTEM: "1" };
    execFileSync("git", ["init", "--bare", "-q", payload], { env: isolated });

    const plain = spawnSync("git", ["rev-parse", "--git-dir"], { cwd: payload, env: isolated, encoding: "utf8" });
    expect(plain.status).toBe(0);

    const guarded = spawnSync("git", ["rev-parse", "--git-dir"], {
      cwd: payload,
      env: withSafeGitConfig(isolated),
      encoding: "utf8",
    });
    expect(guarded.status).not.toBe(0);

    const named = spawnSync("git", ["--git-dir", payload, "rev-parse", "--git-dir"], {
      cwd: base,
      env: withSafeGitConfig(isolated),
      encoding: "utf8",
    });
    expect(named.status).toBe(0);
  });
});
