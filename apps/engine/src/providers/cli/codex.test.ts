import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CliSession, CliSessionStore, ProviderEvent } from "../types.ts";
import { CodexAdapter } from "./codex.ts";
import { codexWithoutShell } from "./codex-run.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const fakeCodex = (argsFile: string) => `
require("node:fs").writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
process.stdout.write(JSON.stringify({ type: "thread.started", thread_id: "thread-northwind" }) + "\\n");
process.stdout.write(JSON.stringify({ type: "item.completed", item: { id: "i1", type: "agent_message", text: "Hello" } }) + "\\n");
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

async function runTurn(
  shell: boolean | undefined,
  toolBridge: { url: string; token: string } | null = null,
): Promise<{ args: string[]; events: ProviderEvent[] }> {
  const root = mkdtempSync(join(tmpdir(), "polen-codex-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  const argsFile = join(root, "args.json");
  writeFileSync(join(bin, "codex"), `#!${process.execPath}\n${fakeCodex(argsFile)}`);
  chmodSync(join(bin, "codex"), 0o755);
  const adapter = new CodexAdapter({
    connectionId: "con_codex",
    workRoot: join(root, "work"),
    sessions: new MemorySessions(),
    env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root },
    shell,
  });
  const events: ProviderEvent[] = [];
  for await (const event of adapter.stream({
    modelId: "default",
    system: "You are Moss.",
    turns: [{ role: "user", blocks: [{ type: "text", text: "Hi" }], seq: 1 }],
    pendingRounds: [],
    tools: [],
    effort: null,
    supportsEffort: false,
    webSearch: false,
    conversationId: "chat_northwind",
    toolBridge,
    signal: new AbortController().signal,
  })) {
    events.push(event);
  }
  return { args: JSON.parse(readFileSync(argsFile, "utf8")) as string[], events };
}

describe("Codex plan in chat", () => {
  it("runs without its shell when the engine is a cloud computer", async () => {
    const { args, events } = await runTurn(false);
    expect(args.join(" ")).toContain(codexWithoutShell.join(" "));
    expect(args).toEqual(expect.arrayContaining(["--sandbox", "read-only"]));
    expect(events).toContainEqual({ type: "text", text: "Hello" });
  });

  it("keeps its read-only shell on the person's own computer", async () => {
    const { args } = await runTurn(undefined);
    expect(args).not.toContain("features.shell_tool=false");
    expect(args).toEqual(expect.arrayContaining(["--sandbox", "read-only"]));
  });

  it("lets a bridged tool wait for the person's answer with no time limit", async () => {
    const { args } = await runTurn(undefined, {
      url: "http://127.0.0.1:4310/mcp/turn/northwind01",
      token: "bridge-token-for-tests",
    });
    expect(args).toContain("mcp_servers.polen.tool_timeout_sec=2147483");
  });
});
