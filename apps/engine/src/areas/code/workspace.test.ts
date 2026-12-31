import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OutsideWorkspaceError, agentEnv, relativeInside, resolveInside } from "./workspace.ts";

function makeWorkspace() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-ws-")));
  const root = join(base, "repo");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "a.ts"), "export {}\n");
  writeFileSync(join(base, "secret.txt"), "nope");
  return { base, root };
}

describe("resolveInside", () => {
  it("resolves relative and absolute paths inside the folder, existing or not", async () => {
    const { root } = makeWorkspace();
    expect(await resolveInside(root, "src/a.ts")).toBe(join(root, "src", "a.ts"));
    expect(await resolveInside(root, join(root, "src", "new", "b.ts"))).toBe(join(root, "src", "new", "b.ts"));
    expect(await resolveInside(root, "")).toBe(root);
  });

  it("refuses paths that leave the folder", async () => {
    const { root } = makeWorkspace();
    await expect(resolveInside(root, "../secret.txt")).rejects.toBeInstanceOf(OutsideWorkspaceError);
    await expect(resolveInside(root, "/etc/hosts")).rejects.toBeInstanceOf(OutsideWorkspaceError);
    await expect(resolveInside(root, "src/../../secret.txt")).rejects.toBeInstanceOf(OutsideWorkspaceError);
    await expect(resolveInside(root, "~/.ssh/id_rsa")).rejects.toBeInstanceOf(OutsideWorkspaceError);
    await expect(resolveInside(root, "src/\0a")).rejects.toBeInstanceOf(OutsideWorkspaceError);
  });

  it("follows symlinks before deciding", async () => {
    const { base, root } = makeWorkspace();
    symlinkSync(join(base, "secret.txt"), join(root, "link.txt"));
    symlinkSync(base, join(root, "escape"));
    await expect(resolveInside(root, "link.txt")).rejects.toBeInstanceOf(OutsideWorkspaceError);
    await expect(resolveInside(root, "escape/new-file.txt")).rejects.toBeInstanceOf(OutsideWorkspaceError);
  });

  it("does not treat a sibling folder with the same prefix as inside", async () => {
    const { base, root } = makeWorkspace();
    mkdirSync(`${root}-other`);
    await expect(resolveInside(root, join(base, "repo-other", "x"))).rejects.toBeInstanceOf(OutsideWorkspaceError);
  });

  it("gives the path relative to the folder with forward slashes", async () => {
    const { root } = makeWorkspace();
    expect((await relativeInside(root, "./src/a.ts")).relative).toBe("src/a.ts");
  });
});

describe("agentEnv", () => {
  it("drops keys, tokens and Pólen settings and keeps the rest", () => {
    const env = agentEnv({
      PATH: "/usr/bin",
      HOME: "/home/iara",
      LANG: "en_US.UTF-8",
      ANTHROPIC_API_KEY: "x",
      OPENAI_API_KEY: "x",
      GITHUB_TOKEN: "x",
      GH_TOKEN: "x",
      POLEN_MASTER_KEY: "x",
      AWS_SECRET_ACCESS_KEY: "x",
      DATABASE_PASSWORD: "x",
      STRIPE_SECRET: "x",
      CLAUDE_CODE_OAUTH_TOKEN: "x",
      SENTRY_DSN: "x",
    });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/iara", LANG: "en_US.UTF-8" });
  });
});
