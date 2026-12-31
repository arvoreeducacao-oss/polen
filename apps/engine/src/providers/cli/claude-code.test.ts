import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ProviderError, type CliSession, type CliSessionStore, type ProviderEvent } from "../types.ts";
import { ClaudeCodeAdapter } from "./claude-code.ts";
import { runClaude } from "./claude-run.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const fakeClaude = (envFile: string) => `
const fs = require("node:fs");
const pick = (names) => Object.fromEntries(names.map((name) => [name, process.env[name] ?? null]));
fs.writeFileSync(${JSON.stringify(envFile)}, JSON.stringify(pick(["POLEN_MCP_TOKEN", "MCP_TOOL_TIMEOUT", "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT"])));
process.stdin.resume();
process.stdin.on("end", () => {
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, result: "Hello" }) + "\\n");
});
`;

class MemorySessions implements CliSessionStore {
  private readonly saved = new Map<string, CliSession>();
  async get(conversationId: string, connectionId: string) {
    return this.saved.get(`${conversationId}:${connectionId}`) ?? null;
  }
  async save(conversationId: string, connectionId: string, session: CliSession) {
    this.saved.set(`${conversationId}:${connectionId}`, session);
  }
}

describe("Claude Code plan in chat", () => {
  it("lets a bridged tool wait for the person's answer with no time limit", async () => {
    const root = mkdtempSync(join(tmpdir(), "polen-claude-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const bin = join(root, "bin");
    mkdirSync(bin);
    const envFile = join(root, "env.json");
    writeFileSync(join(bin, "claude"), `#!${process.execPath}\n${fakeClaude(envFile)}`);
    chmodSync(join(bin, "claude"), 0o755);
    const adapter = new ClaudeCodeAdapter({
      connectionId: "con_claude",
      workRoot: join(root, "work"),
      sessions: new MemorySessions(),
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root },
    });
    const events: ProviderEvent[] = [];
    for await (const event of adapter.stream({
      modelId: "sonnet",
      system: "You are Moss.",
      turns: [{ role: "user", blocks: [{ type: "text", text: "Hi" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: "chat_northwind",
      toolBridge: { url: "http://127.0.0.1:4310/mcp/turn/northwind01", token: "bridge-token-for-tests" },
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    expect(JSON.parse(readFileSync(envFile, "utf8"))).toEqual({
      POLEN_MCP_TOKEN: "bridge-token-for-tests",
      MCP_TOOL_TIMEOUT: "2147483647",
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: "0",
    });
    expect(events).toContainEqual({ type: "stop", reason: "end" });
  });

  it("sends the turn context at the end of the person's message, not in the system prompt", async () => {
    const root = mkdtempSync(join(tmpdir(), "polen-claude-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const bin = join(root, "bin");
    mkdirSync(bin);
    const seen = join(root, "seen.json");
    writeFileSync(
      join(bin, "claude"),
      `#!${process.execPath}
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ system: args[args.indexOf("--system-prompt") + 1], stdin: JSON.parse(input) }));
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, result: "Hello" }) + "\\n");
});
`,
    );
    chmodSync(join(bin, "claude"), 0o755);
    const adapter = new ClaudeCodeAdapter({
      connectionId: "con_claude",
      workRoot: join(root, "work"),
      sessions: new MemorySessions(),
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root },
    });
    expect(adapter.placesTurnContext).toBe(true);
    for await (const _event of adapter.stream({
      modelId: "sonnet",
      system: "You are Moss.",
      context: "<clock>It is Monday.</clock>",
      turns: [{ role: "user", blocks: [{ type: "text", text: "[agent:brief]" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: "chat_northwind",
      toolBridge: null,
      signal: new AbortController().signal,
    })) {
      continue;
    }
    const recorded = JSON.parse(readFileSync(seen, "utf8"));
    expect(recorded.system).toBe("You are Moss.");
    expect(recorded.stdin.message.content).toEqual([
      { type: "text", text: "[agent:brief]" },
      { type: "text", text: "<clock>It is Monday.</clock>" },
    ]);
  });

  it("starts a new session, with the conversation written out, when the turn asks for it", async () => {
    const root = mkdtempSync(join(tmpdir(), "polen-claude-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const bin = join(root, "bin");
    mkdirSync(bin);
    const seen = join(root, "seen.json");
    writeFileSync(
      join(bin, "claude"),
      `#!${process.execPath}
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ args, stdin: JSON.parse(input) }));
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, result: "Hello" }) + "\\n");
});
`,
    );
    chmodSync(join(bin, "claude"), 0o755);
    const sessions = new MemorySessions();
    await sessions.save("chat_northwind", "con_claude", { sessionId: "session-before", seenSeq: 2 });
    const adapter = new ClaudeCodeAdapter({
      connectionId: "con_claude",
      workRoot: join(root, "work"),
      sessions,
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root },
    });
    for await (const _event of adapter.stream({
      modelId: "sonnet",
      system: "You are Moss.",
      turns: [
        { role: "user", blocks: [{ type: "text", text: "And the renewal?" }], seq: 1 },
        {
          role: "assistant",
          rounds: [{ text: "Waiting for Ana.", toolCalls: [], toolResults: [], native: null }],
          seq: 2,
          connectionId: "con_claude",
        },
        { role: "user", blocks: [{ type: "text", text: "[agent:check]" }], seq: 3 },
      ],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: "chat_northwind",
      toolBridge: null,
      signal: new AbortController().signal,
      freshSession: true,
    })) {
      continue;
    }
    const recorded = JSON.parse(readFileSync(seen, "utf8"));
    expect(recorded.args).not.toContain("--resume");
    expect(JSON.stringify(recorded.stdin)).toContain("Waiting for Ana.");
    expect((await sessions.get("chat_northwind", "con_claude"))?.sessionId).not.toBe("session-before");
  });

  it("hands long instructions over in a file, and removes it when the turn ends", async () => {
    const root = mkdtempSync(join(tmpdir(), "polen-claude-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const bin = join(root, "bin");
    mkdirSync(bin);
    const seen = join(root, "seen.json");
    writeFileSync(
      join(bin, "claude"),
      `#!${process.execPath}
const fs = require("node:fs");
process.stdin.resume();
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  const path = args[args.indexOf("--system-prompt-file") + 1];
  fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ path, inline: args.includes("--system-prompt"), system: fs.readFileSync(path, "utf8"), mode: fs.statSync(path).mode & 0o777 }));
  process.stdout.write(JSON.stringify({ type: "result", is_error: false, result: "Hello" }) + "\\n");
});
`,
    );
    chmodSync(join(bin, "claude"), 0o755);
    const adapter = new ClaudeCodeAdapter({
      connectionId: "con_claude",
      workRoot: join(root, "work"),
      sessions: new MemorySessions(),
      env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root },
    });
    const system = `You are Pólen.\n${"The Northwind privacy guide. ".repeat(20_000)}`;
    for await (const _event of adapter.stream({
      modelId: "sonnet",
      system,
      turns: [{ role: "user", blocks: [{ type: "text", text: "Hi" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: "chat_northwind",
      toolBridge: null,
      signal: new AbortController().signal,
    })) {
      continue;
    }
    const recorded = JSON.parse(readFileSync(seen, "utf8"));
    expect(recorded.inline).toBe(false);
    expect(recorded.system).toBe(system);
    expect(recorded.mode).toBe(0o600);
    expect(existsSync(recorded.path)).toBe(false);
  });

  it("keeps the instructions of two runs in the same folder apart", async () => {
    const root = mkdtempSync(join(tmpdir(), "polen-claude-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const executable = join(root, "claude");
    writeFileSync(
      executable,
      `#!${process.execPath}
const fs = require("node:fs");
const path = process.argv[process.argv.indexOf("--system-prompt-file") + 1];
setTimeout(() => process.stdout.write(JSON.stringify({ path, first: fs.readFileSync(path, "utf8")[0] }) + "\\n"), 300);
`,
    );
    chmodSync(executable, 0o755);
    const run = async (letter: string) => {
      const seen: unknown[] = [];
      const options = {
        cwd: root,
        env: { PATH: process.env.PATH },
        stdin: "",
        signal: new AbortController().signal,
        systemPromptFolder: root,
      };
      for await (const line of runClaude(executable, ["--system-prompt", letter.repeat(30_000)], options)) {
        seen.push(line);
      }
      return z.object({ path: z.string(), first: z.string() }).parse(seen[0]);
    };
    const [a, b] = await Promise.all([run("a"), run("b")]);
    expect([a.first, b.first]).toEqual(["a", "b"]);
    expect(a.path).not.toBe(b.path);
    expect([existsSync(a.path), existsSync(b.path)]).toEqual([false, false]);
  });

  it("says the provider refused the subscription when Claude Code cannot use it", async () => {
    const adapter = new ClaudeCodeAdapter({
      connectionId: "con_claude",
      workRoot: "/nonexistent",
      sessions: new MemorySessions(),
      launcher: async function* () {
        yield { type: "system", subtype: "init" };
        yield { type: "assistant", error: "oauth_org_not_allowed", message: { content: [] } };
        yield { type: "result", subtype: "success", is_error: true, result: "refused" };
        return { code: 1, stderr: "" };
      },
    });
    const stream = adapter.stream({
      modelId: "sonnet",
      system: "You are Moss.",
      turns: [{ role: "user", blocks: [{ type: "text", text: "Hi" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: "chat_northwind",
      toolBridge: null,
      signal: new AbortController().signal,
    });
    const failure = await (async () => {
      for await (const event of stream) void event;
      return null;
    })().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderError);
    expect((failure as ProviderError).code).toBe("no_credit");
  });
});
