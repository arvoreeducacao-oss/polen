import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalDecision, PermissionMode } from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../../approvals/service.ts";
import { CodeGate } from "../gate.ts";
import type { CodeSessionRow } from "../schema.ts";
import { claudeArgs, toolResultText } from "./claude-code.ts";
import { codexActivity, codexArgs } from "./codex.ts";
import { deniedMessage, judgePermission, movedMessage, permissionTool } from "./permission-tool.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

function session(mode: PermissionMode = "ask"): CodeSessionRow {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-engine-")));
  folders.push(base);
  const workPath = join(base, "worktree");
  mkdirSync(join(workPath, "src"), { recursive: true });
  return {
    conversationId: "chat_1",
    folderPath: join(base, "billing-api"),
    workPath,
    isGit: true,
    worktree: true,
    baseBranch: "main",
    baseCommit: "abc",
    branch: "moss/fix",
    runsOn: "this_computer",
    permissionMode: mode,
    planFirst: false,
    scratch: false,
    deviceId: null,
    prNumber: null,
    prUrl: null,
    prDraft: null,
    turnStartedAt: null,
    turnFinishedAt: null,
    engine: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function gate(answer: ApprovalDecision = "allow_once") {
  const asked: ApprovalRequest[] = [];
  const approvals: Pick<ApprovalService, "request" | "companyRequires"> = {
    request: async (request: ApprovalRequest) => {
      asked.push(request);
      return answer;
    },
    companyRequires: async () => false,
  };
  return { gate: new CodeGate(approvals), asked };
}

const signal = new AbortController().signal;

describe("claudeArgs", () => {
  it("keeps Claude Code's tools confined, ignores the folder's own settings and sends every permission prompt to Pólen", () => {
    const args = claudeArgs({
      modelId: "claude-haiku-5-5",
      effort: null,
      system: "rules",
      mcpConfigPath: "/data/mcp.json",
      sessionId: "s1",
      resume: false,
    });
    expect(args).toContain("--restricted");
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("manual");
    expect(args[args.indexOf("--permission-prompt-tool") + 1]).toBe("mcp__polen__approve");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}")).toEqual({
      permissions: { ask: ["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "WebFetch", "WebSearch"] },
      disableAllHooks: true,
    });
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(args.slice(-2)).toEqual(["--session-id", "s1"]);
    expect(
      claudeArgs({
        ...{ modelId: "m", effort: "high", system: "", mcpConfigPath: "", sessionId: "s1" },
        resume: true,
      }).slice(-2),
    ).toEqual(["--resume", "s1"]);
  });

  it("turns Claude Code's own tools off and allows only the Pólen tools in the cloud", () => {
    const args = claudeArgs({
      modelId: "claude-haiku-5-5",
      effort: null,
      system: "rules",
      mcpConfigPath: "/data/mcp.json",
      sessionId: "s1",
      resume: false,
      ownTools: false,
    });
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__polen");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args).not.toContain("--permission-prompt-tool");
    expect(args.join(" ")).not.toContain("Bash");
  });

  it("reads tool results in both shapes", () => {
    expect(toolResultText("plain")).toBe("plain");
    expect(toolResultText([{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }])).toBe("a\nb");
  });
});

describe("judgePermission", () => {
  it("asks before every Bash command and passes the model's description along", async () => {
    const { gate: codeGate, asked } = gate();
    const verdict = await judgePermission({
      session: session(),
      gate: codeGate,
      toolName: "Bash",
      toolInput: { command: "pnpm test", description: "Run the tests" },
      signal,
    });
    expect(verdict).toEqual({ allow: true });
    expect(asked[0]).toMatchObject({ kind: "command", detail: "pnpm test", source: "billing-api · Run the tests" });
  });

  it("refuses edits outside the folder or inside .git without asking", async () => {
    const row = session("auto");
    const { gate: codeGate, asked } = gate();
    const outside = await judgePermission({
      session: row,
      gate: codeGate,
      toolName: "Write",
      toolInput: { file_path: "/etc/hosts", content: "x" },
      signal,
    });
    expect(outside.allow).toBe(false);
    const git = await judgePermission({
      session: row,
      gate: codeGate,
      toolName: "Edit",
      toolInput: { file_path: join(row.workPath, ".git", "config") },
      signal,
    });
    expect(git.allow).toBe(false);
    expect(asked).toHaveLength(0);
  });

  it("lets edits inside the folder through in edits mode", async () => {
    const row = session("edits");
    const { gate: codeGate, asked } = gate();
    const verdict = await judgePermission({
      session: row,
      gate: codeGate,
      toolName: "Edit",
      toolInput: { file_path: join(row.workPath, "src", "a.ts") },
      signal,
    });
    expect(verdict).toEqual({ allow: true });
    expect(asked).toHaveLength(0);
  });

  it("asks for the network one request at a time", async () => {
    const { gate: codeGate, asked } = gate();
    await judgePermission({
      session: session("auto"),
      gate: codeGate,
      toolName: "WebFetch",
      toolInput: { url: "https://example.com/docs" },
      signal,
    });
    expect(asked[0]).toMatchObject({ kind: "network", detail: "https://example.com/docs" });
  });

  it("answers Claude Code in the format it expects", async () => {
    const { gate: codeGate } = gate("deny");
    const row = session();
    const tool = permissionTool({ session: async () => row, gate: codeGate });
    const result = await tool.run(
      { tool_name: "Bash", input: { command: "rm -rf src" } },
      { conversationId: "chat_1", signal },
    );
    expect(JSON.parse(result.output)).toEqual({ behavior: "deny", message: deniedMessage });
    const allowed = await permissionTool({ session: async () => row, gate: gate().gate }).run(
      { tool_name: "Read", input: { file_path: join(row.workPath, "src", "a.ts") } },
      { conversationId: "chat_1", signal },
    );
    expect(JSON.parse(allowed.output)).toEqual({
      behavior: "allow",
      updatedInput: { file_path: join(row.workPath, "src", "a.ts") },
    });
  });
});

describe("the permission tool before the first change in a repository", () => {
  it("lets reads and read-only commands run in the checkout, and moves the session before the first write", async () => {
    const moved = session("ask");
    const pending: CodeSessionRow = { ...moved, worktree: false, baseCommit: null, branch: null };
    const prepared: string[] = [];
    const tool = permissionTool({
      session: async () => pending,
      gate: gate().gate,
      prepareChange: async (conversationId) => {
        prepared.push(conversationId);
        return moved;
      },
    });
    const ask = async (toolName: string, input: Record<string, unknown>) =>
      JSON.parse((await tool.run({ tool_name: toolName, input }, { conversationId: "chat_1", signal })).output);

    expect(await ask("Bash", { command: "git log --oneline -5" })).toMatchObject({ behavior: "allow" });
    expect(await ask("Read", { file_path: join(pending.workPath, "src", "a.ts") })).toMatchObject({
      behavior: "allow",
    });
    expect(prepared).toEqual([]);
    expect(await ask("Edit", { file_path: join(pending.workPath, "src", "a.ts") })).toEqual({
      behavior: "deny",
      message: movedMessage,
    });
    expect(await ask("Bash", { command: "pnpm test" })).toEqual({ behavior: "deny", message: movedMessage });
    expect(prepared).toEqual(["chat_1", "chat_1"]);
  });
});

describe("codex", () => {
  it("runs read-only with its shell off in the cloud, from the empty folder it is given", () => {
    const args = codexArgs({
      workPath: "/data/code/cli/code_1",
      modelId: "default",
      effort: null,
      imageArgs: [],
      bridge: { url: "http://127.0.0.1:4310/code-mcp/b1" },
      resumeId: null,
      ownTools: false,
    });
    expect(args[args.indexOf("--cd") + 1]).toBe("/data/code/cli/code_1");
    expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
    expect(args).toEqual(expect.arrayContaining(["features.shell_tool=false", "features.unified_exec=false"]));
    expect(args).not.toContain("workspace-write");
    expect(args).toContain('mcp_servers.polen.url="http://127.0.0.1:4310/code-mcp/b1"');
    expect(args).toContain("mcp_servers.polen.tool_timeout_sec=2147483");
  });

  it("runs exec in the folder with a write sandbox and no network", () => {
    const args = codexArgs({
      workPath: "/work/tree",
      modelId: "default",
      effort: null,
      imageArgs: [],
      bridge: null,
      resumeId: null,
    });
    expect(args.slice(0, 5)).toEqual(["exec", "--json", "--skip-git-repo-check", "--cd", "/work/tree"]);
    expect(args[args.indexOf("--sandbox") + 1]).toBe("workspace-write");
    expect(args).toContain("sandbox_workspace_write.network_access=false");
    expect(args).not.toContain("danger-full-access");
    expect(args.at(-1)).toBe("-");
    expect(
      codexArgs({ workPath: "/w", modelId: "gpt", effort: "high", imageArgs: [], bridge: null, resumeId: "t1" }).slice(
        -3,
      ),
    ).toEqual(["resume", "t1", "-"]);
  });

  it("turns Codex items into steps the session can show", () => {
    expect(
      codexActivity({ id: "i1", type: "command_execution", command: "npm test", aggregated_output: "ok" }, "done"),
    ).toMatchObject({ name: "command_execution", input: { command: "npm test" }, output: "ok", status: "done" });
    expect(
      codexActivity({ id: "i2", type: "file_change", changes: [{ path: "src/a.ts", kind: "update" }] }, "done"),
    ).toMatchObject({ name: "file_change", input: { path: "src/a.ts" } });
    expect(codexActivity({ id: "i3", type: "agent_message", text: "hi" }, "done")).toBeNull();
  });
});
