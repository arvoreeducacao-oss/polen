import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../../../providers/types.ts";
import { ToolBridge } from "../../../tools/bridge.ts";
import { AgentConsole } from "../agent-console.ts";
import { CodeGate } from "../gate.ts";
import type { CodeSessionRow } from "../schema.ts";
import { WorkspaceClaudeAdapter } from "./claude-code.ts";
import { movedMessage } from "./permission-tool.ts";
import type { EngineDeps } from "./types.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

type Run = { cwd: string; args: string[]; stdin: string };

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-first-change-")));
  folders.push(base);
  const bin = join(base, "bin");
  const checkout = join(base, "billing-api");
  const worktree = join(base, "worktrees", "chat_billing");
  for (const path of [bin, checkout, worktree]) mkdirSync(path, { recursive: true });
  const record = join(base, "runs.jsonl");
  const inCheckout = [
    {
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "Looking at totals.ts. " } },
    },
    {
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", id: "read_1", name: "Read", input: { file_path: join(checkout, "src/totals.ts") } },
        ],
      },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "read_1", content: "1\texport const total = 1;" }] },
    },
    {
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", id: "edit_1", name: "Edit", input: { file_path: join(checkout, "src/totals.ts") } },
        ],
      },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "edit_1", is_error: true, content: movedMessage }] },
    },
    {
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "Waiting for Moss." } },
    },
    { type: "result", is_error: false, result: "ok" },
  ];
  const inWorktree = [
    {
      type: "assistant",
      message: {
        content: [
          { type: "tool_use", id: "edit_2", name: "Edit", input: { file_path: join(worktree, "src/totals.ts") } },
        ],
      },
    },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "edit_2", content: "The file was updated." }] },
    },
    {
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "Rounded once, at the end." } },
    },
    { type: "result", is_error: false, result: "ok", usage: { input_tokens: 5, output_tokens: 4 } },
  ];
  writeFileSync(
    join(bin, "claude"),
    `#!/usr/bin/env node
const fs = require("node:fs");
let stdin = "";
process.stdin.on("data", (chunk) => { stdin += chunk; });
process.stdin.on("end", () => {
  fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2), stdin }) + "\\n");
  const lines = process.cwd() === ${JSON.stringify(worktree)} ? ${JSON.stringify(inWorktree)} : ${JSON.stringify(inCheckout)};
  for (const line of lines) console.log(JSON.stringify(line));
});
`,
  );
  chmodSync(join(bin, "claude"), 0o755);
  const pending: CodeSessionRow = {
    conversationId: "chat_billing",
    folderPath: checkout,
    workPath: checkout,
    isGit: true,
    worktree: false,
    baseBranch: "main",
    baseCommit: null,
    branch: null,
    runsOn: "this_computer",
    permissionMode: "edits",
    planFirst: false,
    scratch: false,
    deviceId: null,
    prNumber: null,
    prUrl: null,
    prDraft: null,
    turnStartedAt: null,
    turnFinishedAt: null,
    engine: "claude_code",
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
  };
  const moved: CodeSessionRow = {
    ...pending,
    workPath: worktree,
    worktree: true,
    baseCommit: "abc1234",
    branch: "moss/round-the-totals",
  };
  let lookups = 0;
  const saved: { sessionId: string; seenSeq: number }[] = [];
  const deps: EngineDeps = {
    session: async () => (lookups++ === 0 ? pending : moved),
    prepareChange: async () => moved,
    gate: new CodeGate({
      request: async () => "allow_once",
      companyRequires: async () => false,
    }),
    console: new AgentConsole(),
    bridge: new ToolBridge(),
    baseUrl: () => "http://127.0.0.1:4310",
    dataDir: join(base, "data"),
    cliSessions: {
      get: async () => null,
      save: async (_conversationId, _connectionId, session) => {
        saved.push(session);
      },
    },
    env: () => ({ PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` }),
    extraTools: () => [],
  };
  const runs = (): Run[] =>
    readFileSync(record, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Run);
  return { deps, checkout, worktree, runs, saved };
}

const request: ProviderRequest = {
  modelId: "claude-sonnet-5-5",
  system: "Work in the billing-api folder.",
  turns: [{ role: "user", seq: 1, blocks: [{ type: "text", text: "Round the totals once, at the end." }] }],
  pendingRounds: [],
  tools: [],
  effort: null,
  supportsEffort: false,
  webSearch: false,
  conversationId: "chat_billing",
  toolBridge: null,
  signal: new AbortController().signal,
};

const base = {
  check: async () => ({ ok: true, account: null }),
  listModels: async () => [],
} as unknown as ProviderAdapter;

describe("Claude Code at the first change in a repository", () => {
  it("stops in the person's checkout and carries on in the new worktree within the same reply", async () => {
    const { deps, checkout, worktree, runs, saved } = setup();
    const adapter = new WorkspaceClaudeAdapter({ deps, connectionId: "con_claude_plan", base });
    const events: ProviderEvent[] = [];
    for await (const event of adapter.stream(request)) events.push(event);

    const texts = events.flatMap((event) => (event.type === "text" ? [event.text] : []));
    expect(texts).toEqual(["Looking at totals.ts. ", "Rounded once, at the end."]);
    const activityIds = events.flatMap((event) => (event.type === "activity" ? [event.id] : []));
    expect(activityIds).toContain("read_1");
    expect(activityIds).not.toContain("edit_1");
    expect(activityIds).toContain("edit_2");
    expect(events.at(-1)).toEqual({ type: "stop", reason: "end" });

    const [first, second] = runs();
    expect(first?.cwd).toBe(checkout);
    expect(second?.cwd).toBe(worktree);
    const firstSession = first?.args[first.args.indexOf("--session-id") + 1];
    const secondSession = second?.args[second.args.indexOf("--session-id") + 1];
    expect(second?.args).not.toContain("--resume");
    expect(secondSession).not.toBe(firstSession);
    expect(saved).toEqual([{ sessionId: secondSession, seenSeq: 1 }]);

    const prompt = second?.stdin ?? "";
    expect(prompt).toContain("Round the totals once, at the end.");
    expect(prompt).toContain(worktree);
    expect(prompt).toContain("moss/round-the-totals");
    expect(prompt).toContain("Looking at totals.ts.");
    expect(prompt).toContain(`Read ${join(checkout, "src/totals.ts")}`);
  });
});
