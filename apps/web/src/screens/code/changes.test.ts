import { describe, expect, it } from "vitest";
import type { Message, MessagePart, SessionDiff } from "@polen/shared";
import { sessionChanges } from "./changes.ts";

function reply(parts: MessagePart[]): Message {
  return {
    id: "msg_1",
    conversationId: "chat_billing",
    role: "assistant",
    parts,
    model: null,
    modelLabel: null,
    connectionLabel: null,
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt: "2026-11-26T00:00:00.000Z",
  };
}

function tool(name: string, input: unknown, status: "done" | "denied" = "done"): MessagePart {
  return { type: "tool", id: `${name}-${JSON.stringify(input)}`, name, title: null, input, output: null, status };
}

function diff(files: number, available = true): SessionDiff {
  return {
    available,
    reason: available ? null : "no_base",
    baseBranch: "main",
    branch: available ? "moss/round-totals" : null,
    files: Array.from({ length: files }, (_, index) => ({
      path: `src/file-${index}.ts`,
      oldPath: null,
      status: "modified" as const,
      additions: 1,
      deletions: 0,
      binary: false,
      truncated: false,
      hunks: [],
    })),
    uncommitted: files,
    ahead: 0,
  };
}

describe("the changes button of a conversation in a folder", () => {
  it("stays hidden for a plain question, even after the agent read files", () => {
    const messages = [
      reply([tool("Read", { file_path: "/work/billing-api/README.md" }), { type: "text", text: "Hi" }]),
    ];
    expect(sessionChanges({ diff: diff(0, false), messages, hasPullRequest: false })).toEqual({
      count: 0,
      visible: false,
    });
  });

  it("counts the files in the diff of a repository", () => {
    const messages = [reply([tool("Edit", { file_path: "/work/src/totals.ts" })])];
    expect(sessionChanges({ diff: diff(2), messages, hasPullRequest: false })).toEqual({ count: 2, visible: true });
  });

  it("counts the files the agent changed in a folder without git, once each, leaving denied changes out", () => {
    const messages = [
      reply([
        tool("write_file", { path: "notes.md" }),
        tool("edit_file", { path: "notes.md", old_string: "a" }),
        tool("mcp__moss__write_file", { path: "summary.md" }),
        tool("file_change", { path: "a.ts", paths: ["a.ts", "b.ts"] }),
        tool("Edit", { file_path: "c.ts" }, "denied"),
      ]),
    ];
    expect(sessionChanges({ diff: undefined, messages, hasPullRequest: false })).toEqual({ count: 4, visible: true });
  });

  it("shows up for a running app or an open pull request even with nothing left to show in the diff", () => {
    const server = [reply([tool("dev_server", { command: "pnpm dev" })])];
    expect(sessionChanges({ diff: diff(0), messages: server, hasPullRequest: false })).toEqual({
      count: 0,
      visible: true,
    });
    expect(sessionChanges({ diff: diff(0), messages: [], hasPullRequest: true }).visible).toBe(true);
  });
});
