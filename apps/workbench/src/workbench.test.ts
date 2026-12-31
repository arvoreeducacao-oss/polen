import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkbenchClient, WorkbenchError } from "./client.ts";
import { cleanEnv, createWorkbenchServer } from "./server.ts";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "mwb-")));
  const root = join(base, "work");
  const outside = join(base, "home");
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(outside);
  const socketPath = join(base, "w.sock");
  const server = createWorkbenchServer({
    root,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root, POLEN_IDENTITY_KEY: "never", GITHUB_TOKEN: "never" },
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  cleanups.push(
    () => rmSync(base, { recursive: true, force: true }),
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );
  return { client: new WorkbenchClient({ socketPath }), root, outside };
}

describe("workbench", () => {
  it("answers its health check", async () => {
    const { client } = await setup();
    expect(await client.health()).toBe(true);
    expect(await new WorkbenchClient({ socketPath: "/nonexistent/w.sock" }).health()).toBe(false);
  });

  it("runs a shell command inside the work folder and streams its output", async () => {
    const { client, root } = await setup();
    const chunks: string[] = [];
    const result = await client.run({
      command: "pwd; echo out; echo err >&2; exit 3",
      cwd: join(root, "project"),
      onOutput: (chunk) => chunks.push(chunk),
    });
    expect(result).toMatchObject({ exitCode: 3, timedOut: false, failure: null });
    expect(result.output).toContain(join(root, "project"));
    expect(result.output).toContain("out");
    expect(result.output).toContain("err");
    expect(chunks.join("")).toBe(result.output);
    expect(result.stdout).toBe(`${join(root, "project")}\nout\n`);
    expect(result.stderr).toBe("err\n");
  });

  it("runs a program with arguments and standard input, without a shell", async () => {
    const { client, root } = await setup();
    const result = await client.run({
      argv: [process.execPath, "-e", "process.stdin.pipe(process.stdout)"],
      cwd: root,
      stdin: "$(whoami)",
    });
    expect(result).toMatchObject({ exitCode: 0, output: "$(whoami)" });
  });

  it("refuses a folder outside the work root, also through a link", async () => {
    const { client, root, outside } = await setup();
    expect((await client.run({ command: "true", cwd: outside })).failure).toBe("outside_root");
    symlinkSync(outside, join(root, "escape"));
    expect((await client.run({ command: "true", cwd: join(root, "escape") })).failure).toBe("outside_root");
    expect((await client.run({ command: "true", cwd: join(root, "missing") })).failure).toBe("outside_root");
  });

  it("never passes secrets to commands", async () => {
    const { client, root } = await setup();
    const result = await client.run({
      command: "env",
      cwd: root,
      env: { ANTHROPIC_API_KEY: "never", POLEN_MASTER_KEY: "never", NORTHWIND_MODE: "test" },
    });
    expect(result.output).toContain("NORTHWIND_MODE=test");
    expect(result.output).not.toContain("never");
    expect(cleanEnv({ SESSION_COOKIE: "x", npm_config_auth_token: "y", LANG: "C" })).toEqual({ LANG: "C" });
  });

  it("gives every command the git settings that keep git to the repository it is pointed at", async () => {
    const { client, root } = await setup();
    const result = await client.run({ command: "env", cwd: root, env: { GIT_CONFIG_COUNT: "0" } });
    expect(result.output).toContain("GIT_CONFIG_KEY_0=safe.bareRepository");
    expect(result.output).toContain("GIT_CONFIG_VALUE_0=explicit");
    expect(result.output).toContain("GIT_CONFIG_KEY_1=core.fsmonitor");
  });

  it("stops a command that runs too long, with its children", async () => {
    const { client, root } = await setup();
    const started = Date.now();
    const result = await client.run({ command: "sleep 30 & sleep 30; wait", cwd: root, timeoutMs: 1000 });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("stops a command when the engine gives up on it", async () => {
    const { client, root } = await setup();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    const started = Date.now();
    await client.run({ command: "sleep 30", cwd: root, signal: controller.signal });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("refuses a malformed request", async () => {
    const { client, root } = await setup();
    expect((await client.run({ command: "true", argv: ["true"], cwd: root })).failure).toBe("invalid");
  });

  it("opens a terminal in the work folder", async () => {
    const { client, root } = await setup();
    let terminal;
    try {
      terminal = await client.terminal({ file: "/bin/sh", args: [], cwd: root, cols: 80, rows: 24 });
    } catch (error) {
      expect(error).toBeInstanceOf(WorkbenchError);
      expect((error as WorkbenchError).reason).toBe("unavailable");
      return;
    }
    let screen = "";
    const answered = new Promise<void>((resolve) =>
      terminal.onData((data) => {
        screen += data;
        if (screen.includes("northwind-42")) resolve();
      }),
    );
    const exited = new Promise<number | null>((resolve) => terminal.onExit(({ exitCode }) => resolve(exitCode)));
    terminal.resize(100, 30);
    terminal.write("echo northwind-$((40+2))\r");
    await answered;
    terminal.write("exit 0\r");
    expect(await exited).toBe(0);
    await expect(client.terminal({ file: "/bin/sh", args: [], cwd: "/", cols: 80, rows: 24 })).rejects.toThrow(
      "workbench_outside_root",
    );
  });

  it("reads, writes and lists files inside the work folder", async () => {
    const { client, root } = await setup();
    const file = join(root, "project", "notes.txt");
    await client.writeFile(file, "northwind ✓ 東京", { mode: 0o600 });
    expect(readFileSync(file, "utf8")).toBe("northwind ✓ 東京");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect((await client.readFile(file)).toString("utf8")).toBe("northwind ✓ 東京");
    await client.writeFile(join(root, "project", "image.bin"), Buffer.from([0, 255, 1]));
    expect([...(await client.readFile(join(root, "project", "image.bin")))]).toEqual([0, 255, 1]);
    await client.mkdir(join(root, "project", "a", "b"), { recursive: true });
    await expect(client.mkdir(join(root, "project", "a"))).rejects.toThrow("workbench_exists");
    await expect(client.mkdir(join(root, "project", "x", "y"))).rejects.toThrow("workbench_not_found");
    const entries = await client.list(join(root, "project"));
    expect(entries.sort((left, right) => left.name.localeCompare(right.name))).toEqual([
      { name: "a", type: "directory" },
      { name: "image.bin", type: "file" },
      { name: "notes.txt", type: "file" },
    ]);
    expect(await client.stat(file)).toMatchObject({ type: "file", size: Buffer.byteLength("northwind ✓ 東京") });
    expect(await client.stat(join(root, "project", "missing"))).toBeNull();
    symlinkSync(join(root, "project"), join(root, "alias"));
    expect(await client.realpath(join(root, "alias", "notes.txt"))).toBe(file);
    await expect(client.realpath(join(root, "missing"))).rejects.toThrow("workbench_not_found");
  });

  it("reads a file above the usual limit only when the caller asks for it", async () => {
    const { client, root } = await setup();
    const bytes = Buffer.alloc(17 * 1024 * 1024, 7);
    writeFileSync(join(root, "episode.mp4"), bytes);
    await expect(client.readFile(join(root, "episode.mp4"))).rejects.toThrow("workbench_too_large");
    const read = await client.readFile(join(root, "episode.mp4"), { maxBytes: 25 * 1024 * 1024 });
    expect(read.equals(bytes)).toBe(true);
  });

  it("reads a part of a file of any size", async () => {
    const { client, root } = await setup();
    const file = join(root, "film.mp4");
    writeFileSync(file, "0123456789");
    expect((await client.readFile(file, { start: 3, maxBytes: 4 })).toString()).toBe("3456");
    expect((await client.readFile(file, { start: 8, maxBytes: 4 })).toString()).toBe("89");
    expect((await client.readFile(file, { start: 50, maxBytes: 4 })).length).toBe(0);
    const outside = client.readFile(join(root, "..", "home", "x"), { start: 0, maxBytes: 4 });
    await expect(outside).rejects.toThrow("workbench_outside_root");
  });

  it("says why a file cannot be read", async () => {
    const { client, root } = await setup();
    writeFileSync(join(root, "big.txt"), "x".repeat(2000));
    await expect(client.readFile(join(root, "big.txt"), { maxBytes: 1000 })).rejects.toThrow("workbench_too_large");
    await expect(client.readFile(join(root, "project"))).rejects.toThrow("workbench_not_a_file");
    await expect(client.readFile(join(root, "missing.txt"))).rejects.toThrow("workbench_not_found");
    await expect(client.list(join(root, "big.txt"))).rejects.toThrow("workbench_not_a_directory");
  });

  it("keeps every file operation inside the work folder, also through a link", async () => {
    const { client, root, outside } = await setup();
    writeFileSync(join(outside, "login.json"), "secret");
    symlinkSync(outside, join(root, "escape"));
    symlinkSync(join(outside, "login.json"), join(root, "login-link.json"));
    for (const path of [
      join(outside, "login.json"),
      join(root, "escape", "login.json"),
      join(root, "login-link.json"),
    ]) {
      await expect(client.readFile(path)).rejects.toThrow("workbench_outside_root");
      await expect(client.stat(path)).rejects.toThrow("workbench_outside_root");
      await expect(client.realpath(path)).rejects.toThrow("workbench_outside_root");
      await expect(client.writeFile(path, "changed")).rejects.toThrow("workbench_outside_root");
    }
    await expect(client.writeFile(join(root, "escape", "new.txt"), "x")).rejects.toThrow("workbench_outside_root");
    await expect(client.mkdir(join(root, "escape", "new"), { recursive: true })).rejects.toThrow(
      "workbench_outside_root",
    );
    await expect(client.list(join(root, ".."))).rejects.toThrow("workbench_outside_root");
    await expect(client.writeFile(join(root, "..", "home", "x.txt"), "x")).rejects.toThrow("workbench_outside_root");
    await expect(client.readFile("relative.txt")).rejects.toThrow("workbench_invalid");
    expect(readFileSync(join(outside, "login.json"), "utf8")).toBe("secret");
  });

  it("removes files and folders, the link and never its target, and never the work folder", async () => {
    const { client, root, outside } = await setup();
    writeFileSync(join(root, "project", "old.txt"), "x");
    await client.remove(join(root, "project", "old.txt"));
    expect(existsSync(join(root, "project", "old.txt"))).toBe(false);
    await expect(client.remove(join(root, "project", "old.txt"))).rejects.toThrow("workbench_not_found");
    await client.remove(join(root, "project", "old.txt"), { force: true });
    await client.remove(join(root, "missing", "deep.txt"), { force: true });
    mkdirSync(join(root, "project", "build", "out"), { recursive: true });
    await expect(client.remove(join(root, "project", "build"))).rejects.toThrow("workbench_not_a_file");
    await client.remove(join(root, "project", "build"), { recursive: true });
    expect(existsSync(join(root, "project", "build"))).toBe(false);
    writeFileSync(join(outside, "login.json"), "secret");
    symlinkSync(join(outside, "login.json"), join(root, "login-link.json"));
    symlinkSync(outside, join(root, "escape"));
    await client.remove(join(root, "login-link.json"));
    await client.remove(join(root, "escape"), { recursive: true });
    expect(readFileSync(join(outside, "login.json"), "utf8")).toBe("secret");
    await expect(client.remove(join(outside, "login.json"))).rejects.toThrow("workbench_outside_root");
    await expect(client.remove(root, { recursive: true })).rejects.toThrow("workbench_outside_root");
    await expect(client.remove(join(root, "."), { recursive: true })).rejects.toThrow("workbench_outside_root");
    expect(existsSync(join(root, "project"))).toBe(true);
  });

  it("keeps a request inside the session folder it names", async () => {
    const { client, root } = await setup();
    mkdirSync(join(root, "other"));
    writeFileSync(join(root, "other", "notes.txt"), "other session");
    const session = join(root, "project");
    symlinkSync(join(root, "other"), join(session, "to-other"));
    const scoped = { root: session };
    await client.writeFile(join(session, "a.txt"), "mine", scoped);
    expect((await client.readFile(join(session, "a.txt"), scoped)).toString("utf8")).toBe("mine");
    await expect(client.readFile(join(root, "other", "notes.txt"), scoped)).rejects.toThrow("workbench_outside_root");
    await expect(client.readFile(join(session, "to-other", "notes.txt"), scoped)).rejects.toThrow(
      "workbench_outside_root",
    );
    await expect(client.remove(join(root, "other"), { ...scoped, recursive: true })).rejects.toThrow(
      "workbench_outside_root",
    );
    await expect(client.list(session, { root: "/" })).rejects.toThrow("workbench_outside_root");
    await expect(client.list(session, { root: join(root, "missing") })).rejects.toThrow("workbench_outside_root");
    expect((await client.run({ command: "pwd", cwd: session, root: session })).exitCode).toBe(0);
    expect((await client.run({ command: "pwd", cwd: join(root, "other"), root: session })).failure).toBe(
      "outside_root",
    );
    await client.remove(session, { ...scoped, recursive: true });
    expect(existsSync(session)).toBe(false);
    expect(existsSync(join(root, "other", "notes.txt"))).toBe(true);
  });

  it("serves the whole disk when its root is the filesystem root, still kept inside the folder a request names", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "mwb-")));
    const folder = join(base, "billing-api");
    mkdirSync(folder);
    writeFileSync(join(folder, "total.ts"), "export const total = 1;");
    writeFileSync(join(base, "notes.txt"), "keep out");
    const socketPath = join(base, "w.sock");
    const server = createWorkbenchServer({ root: "/", env: { PATH: process.env.PATH ?? "/usr/bin:/bin" } });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    cleanups.push(
      () => rmSync(base, { recursive: true, force: true }),
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const client = new WorkbenchClient({ socketPath });

    expect((await client.readFile(join(folder, "total.ts"), { root: folder })).toString()).toBe(
      "export const total = 1;",
    );
    expect(await client.files({ op: "read", path: join(base, "notes.txt"), root: folder })).toEqual({
      ok: false,
      error: "outside_root",
    });
  });

  it("keeps .git folders read-only when asked, whatever their case and also through a link", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "mwb-")));
    const folder = join(base, "billing-api");
    mkdirSync(join(folder, ".git", "hooks"), { recursive: true });
    writeFileSync(join(folder, ".git", "config"), "[core]\n");
    symlinkSync(join(folder, ".git"), join(folder, "meta"));
    const socketPath = join(base, "w.sock");
    const server = createWorkbenchServer({
      root: "/",
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      protectGitFolders: true,
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    cleanups.push(
      () => rmSync(base, { recursive: true, force: true }),
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const client = new WorkbenchClient({ socketPath });
    const scoped = { root: folder };

    for (const path of [
      join(folder, ".git", "config"),
      join(folder, ".GIT", "hooks", "post-checkout"),
      join(folder, "meta", "config"),
      join(folder, "vendor", ".g\u200cit", "config"),
    ]) {
      await expect(client.writeFile(path, "changed", scoped)).rejects.toThrow("workbench_outside_root");
    }
    await expect(client.mkdir(join(folder, "meta", "info"), { ...scoped, recursive: true })).rejects.toThrow(
      "workbench_outside_root",
    );
    await expect(client.remove(join(folder, "meta", "config"), scoped)).rejects.toThrow("workbench_outside_root");
    await expect(client.remove(join(folder, ".git"), { ...scoped, recursive: true })).rejects.toThrow(
      "workbench_outside_root",
    );

    expect(readFileSync(join(folder, ".git", "config"), "utf8")).toBe("[core]\n");
    expect(existsSync(join(folder, ".git", "info"))).toBe(false);
    expect((await client.readFile(join(folder, ".git", "config"), scoped)).toString()).toBe("[core]\n");
    await client.writeFile(join(folder, ".gitignore"), "dist\n", scoped);
    await client.remove(join(folder, "meta"), scoped);
    expect(existsSync(join(folder, ".git", "config"))).toBe(true);
  });
});
