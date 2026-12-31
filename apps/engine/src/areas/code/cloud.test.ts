import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalService } from "../../approvals/service.ts";
import { WorkbenchClient } from "@polen/workbench";
import { createWorkbenchServer } from "@polen/workbench/server";
import { connections } from "../../db/schema.ts";
import type { ProviderAdapter, ProviderEvent } from "../../providers/types.ts";
import { ToolBridge } from "../../tools/bridge.ts";
import { workbenchWorkspace } from "../../workspace-host/index.ts";
import { AgentConsole } from "./agent-console.ts";
import { agentTools } from "./agent-tools.ts";
import { WorkspaceClaudeAdapter } from "./engines/claude-code.ts";
import { emptyCliFolder } from "./engines/types.ts";
import { CodeGate } from "./gate.ts";
import { codeInstructions } from "./instructions.ts";
import type { CodeSessionRow } from "./schema.ts";
import { commitAll, git, startTestEngine } from "./test-engine.ts";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function cloudComputer() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-cloud-")));
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "work");
  const outside = join(base, "home");
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(outside, "logins.json"), "secret");
  const socketPath = join(base, "w.sock");
  const server = createWorkbenchServer({
    root,
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root, LANG: "C" },
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const workspace = workbenchWorkspace(new WorkbenchClient({ socketPath }));
  return { base, root, outside, workspace };
}

async function cloudEngine() {
  const computer = await cloudComputer();
  const { engine, database, call, close } = await startTestEngine(join(computer.base, "data"), {
    workspace: computer.workspace,
    workRoot: computer.root,
  });
  cleanups.push(close);
  await database.db.insert(connections).values({
    id: "con_local",
    provider: "ollama",
    kind: "local",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:9",
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    modelsJson: JSON.stringify([
      {
        modelId: "qwen3-coder",
        label: "qwen3-coder",
        contextTokens: null,
        supportsEffort: false,
        supportsImages: false,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
      },
    ]),
    createdAt: new Date().toISOString(),
  });
  return { ...computer, engine, call };
}

const model = { connectionId: "con_local", modelId: "qwen3-coder" };

describe("code sessions on the cloud computer", () => {
  it("offers the cloud sandbox with every engine", async () => {
    const { call } = await cloudEngine();
    const capabilities = await call("GET", "/api/code/capabilities");
    expect(capabilities.body).toMatchObject({
      local: false,
      cloud: { available: true },
      engines: { claude_code: { supported: true }, codex: { supported: true }, moss_agent: { supported: true } },
    });
  });

  it("creates and lists folders only inside the work folder", async () => {
    const { root, outside, call } = await cloudEngine();
    const added = await call("POST", "/api/code/folders", { path: join(root, "billing-api") });
    expect(added.status).toBe(201);
    expect(existsSync(join(root, "billing-api"))).toBe(true);
    expect((await call("POST", "/api/code/folders", { path: join(outside, "stolen") })).body).toEqual({
      error: "folder_missing",
    });
    expect((await call("POST", "/api/code/folders", { path: root })).body).toEqual({ error: "folder_missing" });
    expect(existsSync(join(outside, "stolen"))).toBe(false);
    const suggested = await call("GET", "/api/code/folders/suggest?prefix=");
    expect(suggested.body).toEqual({ suggestions: [{ name: "billing-api", path: join(root, "billing-api") }] });
    const escaped = await call("GET", `/api/code/folders/suggest?prefix=${encodeURIComponent(`${outside}/`)}`);
    expect(escaped.body).toEqual({ suggestions: [] });
  });

  it("runs a session in a worktree on the workbench and shows its files and diff", async () => {
    const { root, call } = await cloudEngine();
    const repo = join(root, "billing-api");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "totals.ts"), "export const total = 1;\n");
    git(repo, "init", "-q", "-b", "main");
    commitAll(repo, "start");
    git(repo, "branch", "release");

    const created = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model,
      baseBranch: "release",
      text: "Fix totals",
    });
    expect(created.status).toBe(201);
    const session = created.body.session as Record<string, unknown>;
    expect(session).toMatchObject({ runsOn: "cloud", isGit: true, branch: "moss/fix-totals", baseBranch: "release" });
    const workPath = String(session.workPath);
    expect(workPath).toBe(join(root, ".moss", "worktrees", String(session.id)));
    expect(git(repo, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");

    const listed = await call("GET", `/api/code/sessions/${String(session.id)}/files?path=src`);
    expect(listed.body.entries).toMatchObject([{ name: "totals.ts", path: "src/totals.ts", type: "file" }]);
    const file = await call("GET", `/api/code/sessions/${String(session.id)}/file?path=src/totals.ts`);
    expect(file.body.file).toMatchObject({ text: "export const total = 1;\n", binary: false });
    const escaped = await call("GET", `/api/code/sessions/${String(session.id)}/file?path=../../../home/logins.json`);
    expect(escaped.status).toBe(400);

    writeFileSync(join(workPath, "src", "totals.ts"), "export const total = 2;\n");
    writeFileSync(join(workPath, "README.md"), "# Billing\n");
    const diff = await call("GET", `/api/code/sessions/${String(session.id)}/diff`);
    const files = (diff.body.diff as { files: { path: string; status: string }[] }).files;
    expect(files.map((entry) => [entry.path, entry.status])).toEqual([
      ["README.md", "added"],
      ["src/totals.ts", "modified"],
    ]);

    expect((await call("DELETE", `/api/code/sessions/${String(session.id)}`)).status).toBe(200);
    expect(existsSync(workPath)).toBe(false);
  });

  it("refuses a folder on this computer when the session runs in the cloud", async () => {
    const { outside, call } = await cloudEngine();
    const created = await call("POST", "/api/code/sessions", { folderPath: outside, model, text: "Read the logins" });
    expect(created.body).toEqual({ error: "folder_missing" });
  });
});

describe("agent tools on the workbench", () => {
  it("reads, writes and runs commands in the session folder and nowhere else", async () => {
    const { root, outside, workspace } = await cloudComputer();
    const folder = join(root, "notes");
    mkdirSync(folder);
    writeFileSync(join(folder, "todo.md"), "- ship\n");
    const approvals: Pick<ApprovalService, "request" | "companyRequires"> = {
      request: async () => "allow_once",
      companyRequires: async () => false,
    };
    const tools = agentTools({
      gate: new CodeGate(approvals),
      console: new AgentConsole(),
      workspace,
      environment: () => ({}),
      session: async () => ({
        id: "chat_1",
        workPath: folder,
        folderName: "notes",
        isGit: false,
        permissionMode: "ask",
      }),
    });
    const run = (name: string, input: unknown) => {
      const tool = tools.find((candidate) => candidate.definition.name === name);
      if (!tool) throw new Error(name);
      return tool.run(input, { conversationId: "chat_1", signal: new AbortController().signal });
    };

    expect((await run("read_file", { path: "todo.md" })).output).toContain("     1\t- ship");
    expect((await run("write_file", { path: "src/plan.md", content: "plan\n" })).isError).toBe(false);
    expect(readFileSync(join(folder, "src", "plan.md"), "utf8")).toBe("plan\n");
    expect((await run("edit_file", { path: "todo.md", old_string: "ship", new_string: "ship it" })).isError).toBe(
      false,
    );
    expect(readFileSync(join(folder, "todo.md"), "utf8")).toBe("- ship it\n");
    expect((await run("list_files", {})).output).toContain("src/");
    expect((await run("search_files", { pattern: "ship it" })).output).toContain("todo.md:1:");

    const outsideRead = await run("read_file", { path: "../../home/logins.json" });
    expect(outsideRead.isError).toBe(true);
    expect(outsideRead.output).not.toContain("secret");
    expect((await run("write_file", { path: `${outside}/planted.txt`, content: "x" })).isError).toBe(true);
    expect(existsSync(join(outside, "planted.txt"))).toBe(false);

    const shell = await run("bash", { command: "pwd && cat todo.md" });
    expect(shell.output).toContain(folder);
    expect(shell.output).toContain("- ship it");
  });

  it("refuses a link that leads into another session's folder", async () => {
    const { root, workspace } = await cloudComputer();
    const mine = join(root, "mine");
    const theirs = join(root, "theirs");
    mkdirSync(mine);
    mkdirSync(theirs);
    writeFileSync(join(theirs, "plan.md"), "their plan");
    symlinkSync(theirs, join(mine, "peek"));
    const approvals: Pick<ApprovalService, "request" | "companyRequires"> = {
      request: async () => "allow_once",
      companyRequires: async () => false,
    };
    const tools = agentTools({
      gate: new CodeGate(approvals),
      console: new AgentConsole(),
      workspace,
      environment: () => ({}),
      session: async () => ({ id: "chat_1", workPath: mine, folderName: "mine", isGit: false, permissionMode: "ask" }),
    });
    const read = tools.find((tool) => tool.definition.name === "read_file");
    const result = await read?.run(
      { path: "peek/plan.md" },
      { conversationId: "chat_1", signal: new AbortController().signal },
    );
    expect(result?.isError).toBe(true);
    expect(result?.output).not.toContain("their plan");
  });
});

describe("Claude Code in the cloud sandbox", () => {
  it("tells a CLI engine in the cloud to use the Pólen tools, and leaves the desktop prompt alone", () => {
    const row = {
      conversationId: "code_1",
      workPath: "/work/billing-api",
      folderPath: "/work/billing-api",
      isGit: false,
      worktree: false,
      planFirst: false,
    } as CodeSessionRow;
    const cloud = codeInstructions(row, "claude_code", { remote: true });
    expect(cloud).toContain("Your own file and shell tools are off");
    expect(cloud).toContain("mcp__polen__bash");
    expect(codeInstructions(row, "claude_code")).not.toContain("mcp__polen__bash");
  });

  it("runs in an empty engine folder with its own tools off and only the Pólen tools on the bridge", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-cli-")));
    cleanups.push(() => rmSync(base, { recursive: true, force: true }));
    const bin = join(base, "bin");
    mkdirSync(bin);
    const log = join(base, "claude.log");
    writeFileSync(
      join(bin, "claude"),
      [
        "#!/bin/sh",
        'pwd -P > "$FAKE_LOG"',
        'for arg in "$@"; do printf "%s\\n" "$arg" >> "$FAKE_LOG"; done',
        "cat > /dev/null",
        `printf '%s\\n' '${JSON.stringify({ type: "result", subtype: "success", result: "done", usage: { input_tokens: 1, output_tokens: 1 } })}'`,
      ].join("\n"),
    );
    chmodSync(join(bin, "claude"), 0o755);
    const workPath = join(base, "work", "billing-api");
    mkdirSync(workPath, { recursive: true });
    const row = { conversationId: "code_1", workPath, folderPath: workPath, permissionMode: "ask" } as CodeSessionRow;
    const approvals: Pick<ApprovalService, "request" | "companyRequires"> = {
      request: async () => "allow_once",
      companyRequires: async () => false,
    };
    const gate = new CodeGate(approvals);
    const tools = agentTools({ gate, console: new AgentConsole(), session: async () => null });
    const bridge = new ToolBridge();
    const opened: string[][] = [];
    const open = bridge.open.bind(bridge);
    bridge.open = (input) => {
      opened.push(input.tools.map((tool) => tool.definition.name));
      return open(input);
    };
    const dataDir = join(base, "data");
    const adapter = new WorkspaceClaudeAdapter({
      connectionId: "con_plan",
      base: {} as ProviderAdapter,
      deps: {
        session: async () => row,
        gate,
        console: new AgentConsole(),
        bridge,
        baseUrl: () => "http://127.0.0.1:4310",
        dataDir,
        cliSessions: { get: async () => null, save: async () => undefined },
        env: () => ({ PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`, FAKE_LOG: log }),
        extraTools: () => tools,
        remote: true,
      },
    });
    const events: ProviderEvent[] = [];
    for await (const event of adapter.stream({
      modelId: "claude-haiku-5-5",
      system: "rules",
      turns: [{ role: "user", blocks: [{ type: "text", text: "Fix totals" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: "code_1",
      toolBridge: null,
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    const [cwd = "", ...args] = readFileSync(log, "utf8").split("\n");
    expect(cwd).toBe(realpathSync(emptyCliFolder(dataDir, "code_1")));
    expect(cwd).not.toContain("billing-api");
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__polen");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args).not.toContain("--permission-prompt-tool");
    expect(opened).toEqual([["bash", "read_file", "write_file", "edit_file", "list_files", "search_files"]]);
    expect(events.some((event) => event.type === "usage")).toBe(true);
  });
});
