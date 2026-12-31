import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../db/client.ts";
import { macCoworkHandler } from "../../../executor/cowork.ts";
import {
  coworkRoot,
  coworkRoots,
  coworkSessionPaths,
  coworkTurns,
  parseCoworkSession,
  readCoworkSession,
} from "./cowork.ts";
import { readHistoryFiles, saveHistory } from "./history.ts";

const session = {
  sessionId: "local_3f2a9c1e-0000-4000-8000-000000000001",
  title: "Weekly sales summary",
  createdAt: 1_796_000_000_000,
  lastActivityAt: 1_796_000_600_000,
  isArchived: false,
  initialMessage: "Summarize this week's sales",
  systemPrompt: "internal instructions",
  emailAddress: "ana@northwind.example",
};

const audit = [
  { type: "system", subtype: "init", session_id: "s" },
  {
    type: "user",
    message: { role: "user", content: "Summarize this week's sales" },
    parent_tool_use_id: null,
    timestamp: "2026-12-01T10:00:00.000Z",
  },
  { type: "assistant", message: { role: "assistant", content: [{ type: "thinking", thinking: "hidden" }] } },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "tool_use", name: "Read" }] },
    parent_tool_use_id: null,
  },
  { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "rows" }] } },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "Inner agent note" }] },
    parent_tool_use_id: "toolu_1",
  },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "Sales grew 12%." }] },
    parent_tool_use_id: null,
    _audit_timestamp: "2026-12-01T10:01:00.000Z",
  },
  {
    type: "user",
    isReplay: true,
    message: { role: "user", content: "Summarize this week's sales" },
    timestamp: "2026-12-01T10:02:00.000Z",
  },
  "not json",
  {
    type: "user",
    message: { role: "user", content: "Now by region" },
    parent_tool_use_id: null,
    timestamp: "2026-12-01T10:03:00.000Z",
  },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "North leads." }] },
    parent_tool_use_id: null,
    _audit_timestamp: "2026-12-01T10:04:00.000Z",
  },
]
  .map((line) => (typeof line === "string" ? line : JSON.stringify(line)))
  .join("\n");

describe("Cowork tasks", () => {
  it("keeps only the visible turns of the main task", () => {
    const turns = coworkTurns(audit, "2026-12-01T00:00:00.000Z");
    expect(turns.map((turn) => [turn.role, turn.text])).toEqual([
      ["user", "Summarize this week's sales"],
      ["assistant", "Sales grew 12%."],
      ["user", "Now by region"],
      ["assistant", "North leads."],
    ]);
    expect(turns[1]?.createdAt).toBe("2026-12-01T10:01:00.000Z");
  });

  it("names the files a task got instead of showing their markup", () => {
    const line = JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content:
          "<uploaded_files>\n<file><file_path>/sessions/x/uploads/Q3 report.pdf</file_path></file>\n</uploaded_files>\n\nReview this",
      },
      parent_tool_use_id: null,
    });
    expect(coworkTurns(line, "2026-12-01T00:00:00.000Z")[0]?.text).toBe("**Q3 report.pdf**\n\nReview this");
  });

  it("turns a session into a chat without its instructions or account", () => {
    const chat = parseCoworkSession(session, audit);
    expect(chat).toMatchObject({
      source: "claude",
      externalId: `cowork:${session.sessionId}`,
      title: "Weekly sales summary",
      createdAt: new Date(session.createdAt).toISOString(),
      updatedAt: new Date(session.lastActivityAt).toISOString(),
    });
    expect(JSON.stringify(chat)).not.toContain("internal instructions");
    expect(JSON.stringify(chat)).not.toContain("northwind");
  });

  it("falls back to the first message when the task has no audit", () => {
    expect(parseCoworkSession(session, null)?.messages).toEqual([
      { role: "user", text: "Summarize this week's sales", createdAt: new Date(session.createdAt).toISOString() },
    ]);
    expect(parseCoworkSession({ ...session, initialMessage: "" }, null)).toBeNull();
    expect(parseCoworkSession({ title: "no id" }, audit)).toBeNull();
  });

  it("reads the zipped Cowork folder and skips what the task made", () => {
    const folder = "local-agent-mode-sessions/acct/org";
    const zip = zipSync({
      [`${folder}/${session.sessionId}.json`]: strToU8(JSON.stringify(session)),
      [`${folder}/${session.sessionId}/audit.jsonl`]: strToU8(audit),
      [`${folder}/${session.sessionId}/outputs/report.json`]: strToU8(JSON.stringify([{ uuid: "x" }])),
      [`${folder}/cowork-gb-cache.json`]: strToU8("{}"),
    });
    const files = readHistoryFiles([{ name: "local-agent-mode-sessions.zip", bytes: zip }]);
    expect(files.items).toEqual([]);
    expect(files.cowork).toHaveLength(1);
    expect(files.cowork[0]?.messages).toHaveLength(4);
  });

  it("reads a folder zipped on Windows, whose paths use backslashes", () => {
    const folder = "local-agent-mode-sessions\\acct\\org";
    const zip = zipSync({
      [`${folder}\\${session.sessionId}.json`]: strToU8(JSON.stringify(session)),
      [`${folder}\\${session.sessionId}\\audit.jsonl`]: strToU8(audit),
    });
    const files = readHistoryFiles([{ name: "local-agent-mode-sessions.zip", bytes: zip }]);
    expect(files.cowork).toHaveLength(1);
    expect(files.cowork[0]?.messages).toHaveLength(4);
  });

  it("brings a task again only when it has new turns", async () => {
    const { db } = await openDatabase({ memory: true });
    const first = parseCoworkSession(session, audit);
    expect(first).not.toBeNull();
    if (!first) return;
    expect(await saveHistory(db, [first])).toMatchObject({ imported: 1, messages: 4 });
    expect(await saveHistory(db, [first])).toMatchObject({ imported: 0, skipped: 1 });
    const longer = `${audit}\n${JSON.stringify({
      type: "user",
      message: { role: "user", content: "And next week?" },
      parent_tool_use_id: null,
      timestamp: "2026-12-02T09:00:00.000Z",
    })}`;
    const next = parseCoworkSession(session, longer);
    if (!next) return;
    expect(await saveHistory(db, [next])).toMatchObject({ imported: 0, updated: 1, messages: 1 });
  });

  it("finds the sessions on disk and reads each with its audit", async () => {
    const root = mkdtempSync(join(tmpdir(), "cowork-"));
    const folder = join(root, "acct", "org");
    mkdirSync(join(folder, session.sessionId, "outputs"), { recursive: true });
    writeFileSync(join(folder, `${session.sessionId}.json`), JSON.stringify(session));
    writeFileSync(join(folder, session.sessionId, "audit.jsonl"), audit);
    writeFileSync(join(folder, session.sessionId, "outputs", "local_ffffffff-0000.json"), "{}");
    const paths = await coworkSessionPaths(root);
    expect(paths).toEqual([join(folder, `${session.sessionId}.json`)]);
    expect((await readCoworkSession(paths[0] ?? ""))?.messages).toHaveLength(4);
    expect(await coworkSessionPaths(join(root, "missing"))).toEqual([]);
  });

  it("knows where Claude keeps Cowork on each system", () => {
    expect(coworkRoot("darwin", {}, "/Users/ana")).toBe(
      "/Users/ana/Library/Application Support/Claude/local-agent-mode-sessions",
    );
    expect(coworkRoot("linux", {}, "/home/ana")).toBe("/home/ana/.config/Claude/local-agent-mode-sessions");
  });

  it("also looks where the Windows Store install of Claude keeps Cowork", async () => {
    const local = mkdtempSync(join(tmpdir(), "cowork-win-"));
    mkdirSync(join(local, "Packages", "Claude_pzs8sxrjxfjjc"), { recursive: true });
    mkdirSync(join(local, "Packages", "Microsoft.Photos_8wekyb3d8bbwe"), { recursive: true });
    const roots = await coworkRoots("win32", { APPDATA: "/roaming", LOCALAPPDATA: local }, "/home/ana");
    expect(roots).toEqual([
      join("/roaming", "Claude", "local-agent-mode-sessions"),
      join(local, "Packages", "Claude_pzs8sxrjxfjjc", "LocalCache", "Roaming", "Claude", "local-agent-mode-sessions"),
    ]);
    expect(await coworkRoots("darwin", {}, "/Users/ana")).toEqual([coworkRoot("darwin", {}, "/Users/ana")]);
  });

  it("asks on the computer before sending the tasks", async () => {
    const root = mkdtempSync(join(tmpdir(), "cowork-"));
    writeFileSync(join(root, `${session.sessionId}.json`), JSON.stringify(session));
    const asked: unknown[] = [];
    const emitted: unknown[] = [];
    const call = {
      signal: new AbortController().signal,
      emit: (data: unknown) => emitted.push(data),
      onFeed: () => {},
    };
    const allow = macCoworkHandler({
      prompt: async (question) => {
        asked.push(question);
        return "allow";
      },
      sessionPaths: () => coworkSessionPaths(root),
    });
    expect(await allow.run({}, call)).toEqual({ sessions: 1 });
    expect(asked).toEqual([{ kind: "cowork", sessions: 1 }]);
    expect(emitted.filter((event) => typeof event === "object" && event && "session" in event)).toHaveLength(1);
    const deny = macCoworkHandler({ prompt: async () => "deny", sessionPaths: () => coworkSessionPaths(root) });
    await expect(deny.run({}, call)).rejects.toThrow("executor_denied_on_mac");
    const empty = macCoworkHandler({ prompt: null, sessionPaths: async () => [] });
    expect(await empty.run({}, call)).toEqual({ sessions: 0 });
  });
});
