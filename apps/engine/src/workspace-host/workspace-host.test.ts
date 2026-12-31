import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WorkbenchClient } from "@polen/workbench";
import { createWorkbenchServer } from "@polen/workbench/server";
import { runCommand } from "../areas/code/shell.ts";
import { runGit } from "../areas/code/git.ts";
import { loadConfig } from "../config.ts";
import {
  WorkspaceFileError,
  WorkspaceUnavailableError,
  commandsAfter,
  localWorkspace,
  remoteEnv,
  unavailableWorkspace,
  workbenchWorkspace,
  workspaceFor,
  type WorkspaceHost,
} from "./index.ts";

const ptyReady = (await localWorkspace.processes.ptyAvailable()) && process.platform !== "win32";
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Setup = { host: WorkspaceHost; root: string; outside: string };

async function localSetup(): Promise<Setup> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-host-")));
  const root = join(base, "work");
  const outside = join(base, "home");
  mkdirSync(root);
  mkdirSync(outside);
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  return { host: localWorkspace, root, outside };
}

async function workbenchSetup(): Promise<Setup> {
  const local = await localSetup();
  const socketPath = join(local.root, "..", "w.sock");
  const server = createWorkbenchServer({
    root: local.root,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: local.root, LANG: "C" },
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { ...local, host: workbenchWorkspace(new WorkbenchClient({ socketPath })) };
}

const signal = () => new AbortController().signal;

describe.each([
  ["local", localSetup],
  ["workbench", workbenchSetup],
])("%s workspace host", (_name, setup) => {
  it("runs a shell command in the folder and streams its output", async () => {
    const { host, root } = await setup();
    const chunks: string[] = [];
    const result = await runCommand(
      {
        command: "pwd; echo out; echo err >&2; exit 3",
        cwd: root,
        env: { ...process.env, NORTHWIND_STAGE: "test" },
        timeoutMs: 10_000,
        signal: signal(),
        onOutput: (chunk) => chunks.push(chunk),
      },
      host.processes,
    );
    expect(result).toMatchObject({ exitCode: 3, timedOut: false, truncated: false });
    expect(result.output).toContain(root);
    expect(result.output).toContain("out");
    expect(result.output).toContain("err");
    expect(chunks.join("")).toBe(result.output);
  });

  it("stops a shell command that runs too long", async () => {
    const { host, root } = await setup();
    const started = Date.now();
    const result = await host.processes.runShell({
      command: "sleep 30",
      cwd: root,
      env: process.env,
      timeoutMs: 1000,
      signal: signal(),
    });
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(8000);
  });

  it("runs a program with separate output streams and standard input", async () => {
    const { host, root } = await setup();
    const result = await host.processes.execFile({
      file: process.execPath,
      args: [
        "-e",
        "process.stdin.on('data', (d) => process.stdout.write(d)); process.stderr.write('warn'); process.stdin.on('end', () => process.exit(2))",
      ],
      cwd: root,
      env: process.env,
      stdin: "$(whoami)",
      timeoutMs: 10_000,
      maxBuffer: 1024 * 1024,
    });
    expect(result).toEqual({ code: 2, stdout: "$(whoami)", stderr: "warn" });
    const missing = await host.processes.execFile({
      file: "moss-no-such-program",
      args: [],
      cwd: root,
      env: process.env,
      timeoutMs: 10_000,
      maxBuffer: 1024,
    });
    expect(missing.code).not.toBe(0);
  });

  it("runs git through the host", async () => {
    const { host, root } = await setup();
    expect((await runGit(root, ["init", "--quiet"], { host: host.processes })).code).toBe(0);
    const branch = await runGit(root, ["rev-parse", "--is-inside-work-tree"], { host: host.processes });
    expect(branch).toMatchObject({ code: 0, stdout: "true\n" });
  });

  it("reads, writes and lists files", async () => {
    const { host, root } = await setup();
    const file = join(root, "notes.txt");
    await host.files.mkdir(join(root, "a", "b"), { recursive: true });
    await host.files.writeFile(file, "northwind ✓ 東京", { mode: 0o600 });
    expect(readFileSync(file, "utf8")).toBe("northwind ✓ 東京");
    expect((await host.files.readFile(file)).toString("utf8")).toBe("northwind ✓ 東京");
    expect((await host.files.readdir(root)).sort((left, right) => left.name.localeCompare(right.name))).toEqual([
      { name: "a", type: "directory" },
      { name: "notes.txt", type: "file" },
    ]);
    expect(await host.files.stat(file)).toMatchObject({ type: "file", size: Buffer.byteLength("northwind ✓ 東京") });
    expect(await host.files.stat(join(root, "missing"))).toBeNull();
    symlinkSync(join(root, "a"), join(root, "alias"));
    expect(await host.files.realpath(join(root, "alias", "b"))).toBe(join(root, "a", "b"));
  });

  it("removes files and folders", async () => {
    const { host, root } = await setup();
    mkdirSync(join(root, "build", "out"), { recursive: true });
    writeFileSync(join(root, "build", "out", "app.js"), "x");
    writeFileSync(join(root, "old.txt"), "x");
    await host.files.rm(join(root, "old.txt"));
    expect(await host.files.stat(join(root, "old.txt"))).toBeNull();
    await expect(host.files.rm(join(root, "build"))).rejects.toMatchObject({ code: "not_a_file" });
    await expect(host.files.rm(join(root, "old.txt"))).rejects.toMatchObject({ code: "not_found" });
    await host.files.rm(join(root, "old.txt"), { force: true });
    await host.files.rm(join(root, "build"), { recursive: true });
    expect(await host.files.stat(join(root, "build"))).toBeNull();
  });

  it("reads a file as large as the caller allows", async () => {
    const { host, root } = await setup();
    const bytes = Buffer.alloc(17 * 1024 * 1024, 7);
    writeFileSync(join(root, "episode.mp4"), bytes);
    const read = await host.files.readFile(join(root, "episode.mp4"), { maxBytes: 25 * 1024 * 1024 });
    expect(Buffer.from(read).equals(bytes)).toBe(true);
  });

  it("says why a file operation failed", async () => {
    const { host, root } = await setup();
    writeFileSync(join(root, "big.txt"), "x".repeat(2000));
    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => "resolved",
        (error: unknown) => (error instanceof WorkspaceFileError ? error.code : "other"),
      );
    expect(await code(host.files.readFile(join(root, "big.txt"), { maxBytes: 1000 }))).toBe("too_large");
    expect(await code(host.files.readFile(join(root, "missing.txt")))).toBe("not_found");
    expect(await code(host.files.readFile(root))).toBe("not_a_file");
    expect(await code(host.files.readdir(join(root, "big.txt")))).toBe("not_a_directory");
    expect(await code(host.files.mkdir(join(root, "x", "y")))).toBe("not_found");
    expect(await code(host.files.realpath(join(root, "missing")))).toBe("not_found");
  });

  it.skipIf(!ptyReady)("opens a terminal in the folder", async () => {
    const { host, root } = await setup();
    const terminal = await host.processes.spawnPty({
      file: "/bin/sh",
      args: [],
      cwd: root,
      env: { ...process.env, TERM: "xterm-256color" },
      cols: 80,
      rows: 24,
    });
    let screen = "";
    const answered = new Promise<void>((resolve) =>
      terminal.onData((data) => {
        screen += data;
        if (screen.includes("northwind-42")) resolve();
      }),
    );
    const exited = new Promise<number | null>((resolve) => terminal.onExit(({ exitCode }) => resolve(exitCode)));
    terminal.write("pwd; echo northwind-$((40+2))\r");
    await answered;
    expect(screen).toContain(root);
    terminal.write("exit 0\r");
    expect(await exited).toBe(0);
  });
});

describe("workbench workspace host", () => {
  it("keeps every file outside the work folder out of reach", async () => {
    const { host, root, outside } = await workbenchSetup();
    writeFileSync(join(outside, "login.json"), "secret");
    symlinkSync(outside, join(root, "escape"));
    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => "resolved",
        (error: unknown) => (error instanceof WorkspaceFileError ? error.code : "other"),
      );
    for (const path of [join(outside, "login.json"), join(root, "escape", "login.json")]) {
      expect(await code(host.files.readFile(path))).toBe("outside_root");
      expect(await code(host.files.writeFile(path, "changed"))).toBe("outside_root");
      expect(await code(host.files.stat(path))).toBe("outside_root");
    }
    expect(await code(host.files.mkdir(join(root, "escape", "new"), { recursive: true }))).toBe("outside_root");
    expect(readFileSync(join(outside, "login.json"), "utf8")).toBe("secret");
    const command = await host.processes.runShell({
      command: "true",
      cwd: outside,
      env: process.env,
      timeoutMs: 5000,
      signal: signal(),
    });
    expect(command.exitCode).toBeNull();
  });

  it("keeps a session's host inside the session folder", async () => {
    const { host, root } = await workbenchSetup();
    const session = join(root, "session");
    mkdirSync(session);
    mkdirSync(join(root, "other"));
    writeFileSync(join(root, "other", "notes.txt"), "other session");
    symlinkSync(join(root, "other"), join(session, "to-other"));
    const scoped = host.within(session);
    expect(scoped.kind).toBe("workbench");
    await scoped.files.writeFile(join(session, "a.txt"), "mine");
    expect((await scoped.files.readFile(join(session, "a.txt"))).toString("utf8")).toBe("mine");
    await expect(scoped.files.readFile(join(root, "other", "notes.txt"))).rejects.toMatchObject({
      code: "outside_root",
    });
    await expect(scoped.files.readFile(join(session, "to-other", "notes.txt"))).rejects.toMatchObject({
      code: "outside_root",
    });
    await expect(scoped.files.rm(join(root, "other"), { recursive: true })).rejects.toMatchObject({
      code: "outside_root",
    });
    const outside = await scoped.processes.runShell({
      command: "pwd",
      cwd: join(root, "other"),
      env: process.env,
      timeoutMs: 5000,
      signal: signal(),
    });
    expect(outside.exitCode).toBeNull();
    const git = await runGit(join(root, "other"), ["status"], { host: scoped.processes });
    expect(git.code).not.toBe(0);
    expect((await host.files.readFile(join(root, "other", "notes.txt"))).toString("utf8")).toBe("other session");
    expect(localWorkspace.within(session)).toBe(localWorkspace);
    expect(unavailableWorkspace.within(session)).toBe(unavailableWorkspace);
  });

  it("sends only the variables the caller added, never the engine's own or a secret", async () => {
    const { host, root } = await workbenchSetup();
    const result = await host.processes.runShell({
      command: "env",
      cwd: root,
      env: {
        ...process.env,
        HOME: "/home/engine",
        PATH: "/engine/bin",
        GIT_TERMINAL_PROMPT: "0",
        ANTHROPIC_API_KEY: "never",
        NORTHWIND_TOKEN: "never",
      },
      timeoutMs: 5000,
      signal: signal(),
    });
    expect(result.output).toContain("GIT_TERMINAL_PROMPT=0");
    expect(result.output).toContain(`HOME=${root}`);
    expect(result.output).not.toContain("/engine/bin");
    expect(result.output).not.toContain("/home/engine");
    expect(result.output).not.toContain("never");
    expect(
      remoteEnv(
        { HOME: "/home/moss", SHELL: "/bin/bash", LANG: "C", TERM: "xterm-256color", "bad-name": "x" },
        { LANG: "C" },
      ),
    ).toEqual({ TERM: "xterm-256color" });
  });

  it("reports an unreachable workbench as unavailable", async () => {
    const host = workbenchWorkspace(new WorkbenchClient({ socketPath: "/nonexistent/moss/w.sock" }));
    await expect(host.files.readFile("/work/a.txt")).rejects.toMatchObject({ code: "unavailable" });
    expect(await host.processes.ptyAvailable()).toBe(false);
    const result = await host.processes.execFile({
      file: "git",
      args: ["status"],
      cwd: "/work",
      env: {},
      timeoutMs: 5000,
      maxBuffer: 1024,
    });
    expect(result.code).toBe(1);
  });
});

describe("commands that wait for the computer to be ready", () => {
  it("holds the agent's commands, also in a scoped folder, and leaves the files alone", async () => {
    const { host, root } = await localSetup();
    let open = () => undefined as void;
    const ready = new Promise<void>((resolve) => {
      open = resolve;
    });
    const waiting = commandsAfter(() => ready, host).within(root);
    let done = false;
    const command = waiting.processes
      .runShell({ command: "echo ready", cwd: root, env: process.env, timeoutMs: 5000, signal: signal() })
      .then((result) => {
        done = true;
        return result;
      });
    expect(await waiting.files.readdir(root)).toEqual([]);
    expect(done).toBe(false);
    open();
    expect((await command).output).toBe("ready\n");
    expect(waiting.kind).toBe("local");
  });
});

describe("choosing the workspace host", () => {
  it("runs locally on the desktop and in the workbench on a server, never in the engine's container", async () => {
    expect(workspaceFor(loadConfig({ POLEN_DATA_DIR: "/tmp/moss-test" })).kind).toBe("local");
    const server = {
      POLEN_MODE: "server",
      POLEN_COMPUTER: "moss-0a1b2c3d4e5f60718293",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PUBLIC_ORIGIN: "https://polen.example.com",
    };
    expect(
      workspaceFor(loadConfig({ ...server, POLEN_WORKBENCH_SOCKET: "/run/polen-workbench/workbench.sock" })).kind,
    ).toBe("workbench");
    const missing = workspaceFor(loadConfig(server));
    expect(missing.kind).toBe("unavailable");
    expect(missing).toBe(unavailableWorkspace);
    await expect(
      missing.processes.runShell({ command: "id", cwd: "/", env: {}, timeoutMs: 1000, signal: signal() }),
    ).rejects.toBeInstanceOf(WorkspaceUnavailableError);
    await expect(missing.files.readFile("/etc/hostname")).rejects.toBeInstanceOf(WorkspaceUnavailableError);
    expect(await missing.processes.ptyAvailable()).toBe(false);
  });
});
