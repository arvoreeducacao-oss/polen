import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalDecision, PermissionMode } from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../approvals/service.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { AgentConsole } from "./agent-console.ts";
import { agentTools } from "./agent-tools.ts";
import { CodeGate } from "./gate.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

function setup(options: { mode?: PermissionMode; answer?: ApprovalDecision } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-tools-")));
  folders.push(base);
  const root = join(base, "repo");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "totals.ts"), "export const total = 1;\nexport const tax = 2;\n");
  writeFileSync(join(base, "outside.txt"), "secret");
  const asked: ApprovalRequest[] = [];
  const approvals: Pick<ApprovalService, "request" | "companyRequires"> = {
    request: async (request: ApprovalRequest) => {
      asked.push(request);
      return options.answer ?? "allow_once";
    },
    companyRequires: async () => false,
  };
  const agentConsole = new AgentConsole();
  const tools = agentTools({
    gate: new CodeGate(approvals),
    console: agentConsole,
    environment: () => ({ PATH: process.env.PATH ?? "/usr/bin:/bin", SECRET_TOKEN: undefined }),
    session: async (conversationId) =>
      conversationId === "chat_1"
        ? { id: "chat_1", workPath: root, folderName: "repo", isGit: false, permissionMode: options.mode ?? "ask" }
        : null,
  });
  const run = (name: string, input: unknown) => {
    const tool = tools.find((candidate: ToolHandler) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId: "chat_1", signal: new AbortController().signal });
  };
  return { base, root, asked, run, agentConsole };
}

describe("agent tools", () => {
  it("reads numbered lines and refuses paths outside the folder", async () => {
    const { run } = setup();
    const result = await run("read_file", { path: "src/totals.ts" });
    expect(result.isError).toBe(false);
    expect(result.output).toContain("     1\texport const total = 1;");
    const outside = await run("read_file", { path: "../outside.txt" });
    expect(outside.isError).toBe(true);
    expect(outside.output).not.toContain("secret");
  });

  it("shows a picture instead of calling it a binary file", async () => {
    const { root, run } = setup();
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
    writeFileSync(join(root, "after.png"), png);
    expect(await run("read_file", { path: "after.png" })).toEqual({
      output: "after.png\n[Image attached to this result.]",
      isError: false,
      images: [{ mime: "image/png", base64: png.toString("base64") }],
    });
  });

  it("refuses a file that only has the name of a picture, and one outside the folder", async () => {
    const { base, root, run } = setup();
    writeFileSync(join(root, "notes.png"), "this is not a picture at all");
    const wrong = await run("read_file", { path: "notes.png" });
    expect(wrong).toMatchObject({ isError: true });
    expect("images" in wrong).toBe(false);
    writeFileSync(join(base, "outside.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect((await run("read_file", { path: "../outside.png" })).isError).toBe(true);
  });

  it("asks before writing in ask mode and reports the line counts", async () => {
    const { root, asked, run } = setup({ mode: "ask" });
    const result = await run("edit_file", {
      path: "src/totals.ts",
      old_string: "export const total = 1;",
      new_string: "export const total = 10;\nexport const extra = 3;",
    });
    expect(result).toMatchObject({ isError: false, output: "Edited src/totals.ts (+2 -1)" });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      kind: "file_write",
      title: "Change this file?",
      message: { key: "code.approval.file_write", params: {} },
    });
    expect(readFileSync(join(root, "src", "totals.ts"), "utf8")).toContain("total = 10");
  });

  it("writes without asking in edits mode", async () => {
    const { root, asked, run } = setup({ mode: "edits" });
    const result = await run("write_file", { path: "src/new/file.ts", content: "a\nb\n" });
    expect(result.output).toBe("Created src/new/file.ts (+2 -0)");
    expect(asked).toHaveLength(0);
    expect(readFileSync(join(root, "src", "new", "file.ts"), "utf8")).toBe("a\nb\n");
  });

  it("never writes inside .git", async () => {
    const { run } = setup({ mode: "auto" });
    const result = await run("write_file", { path: ".git/hooks/pre-commit", content: "echo hi" });
    expect(result.isError).toBe(true);
  });

  it("does not change anything when the person denies", async () => {
    const { root, run } = setup({ answer: "deny" });
    const result = await run("write_file", { path: "src/totals.ts", content: "gone" });
    expect(result.isError).toBe(true);
    expect(readFileSync(join(root, "src", "totals.ts"), "utf8")).toContain("total = 1");
  });

  it("rejects an ambiguous edit", async () => {
    const { run } = setup({ mode: "edits" });
    const result = await run("edit_file", { path: "src/totals.ts", old_string: "export const", new_string: "const" });
    expect(result.isError).toBe(true);
    expect(result.output).toContain("2 times");
  });

  it("runs commands in the folder, without secrets, and shows them in the agent console", async () => {
    const { root, asked, run, agentConsole } = setup({ mode: "ask" });
    const result = await run("bash", { command: "pwd && echo ${SECRET_TOKEN:-none}" });
    expect(result.isError).toBe(false);
    expect(result.output).toContain(root);
    expect(result.output).toContain("none");
    expect(asked[0]).toMatchObject({
      kind: "command",
      detail: "pwd && echo ${SECRET_TOKEN:-none}",
      message: { key: "code.approval.command" },
    });
    expect(agentConsole.history("chat_1")).toContain("pwd && echo");
  });

  it("asks for deleting even in auto mode, by the exact command", async () => {
    const { asked, run } = setup({ mode: "auto" });
    await run("bash", { command: "rm -f src/totals.ts" });
    expect(asked[0]).toMatchObject({ kind: "command", scopeKey: "rm -f src/totals.ts" });
  });

  it("lists and searches", async () => {
    const { run } = setup();
    const listed = await run("list_files", {});
    expect(listed.output).toContain("src/");
    expect(listed.output).toContain("  totals.ts");
    const found = await run("search_files", { pattern: "tax", glob: "*.ts" });
    expect(found.output).toBe("src/totals.ts:2: export const tax = 2;");
  });

  it("rejects invalid input", async () => {
    const { run } = setup();
    expect((await run("bash", { command: "" })).isError).toBe(true);
    expect((await run("read_file", {})).isError).toBe(true);
  });
});
