import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ProxyToken } from "@polen/shared";
import { CompanyUnavailable, type CompanyClient } from "../../../company/client.ts";
import { ProviderError, type ProviderAdapter, type ProviderRequest } from "../../../providers/types.ts";
import { ToolBridge } from "../../../tools/bridge.ts";
import { AgentConsole } from "../agent-console.ts";
import { CodeGate } from "../gate.ts";
import type { CodeSessionRow } from "../schema.ts";
import { WorkspaceClaudeAdapter } from "./claude-code.ts";
import { WorkspaceCodexAdapter } from "./codex.ts";
import { claudeCompanyEnv, codexCompanyConfig, codexCompanyEnv, companyRefusal } from "./company-run.ts";
import type { EngineDeps } from "./types.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

const token: ProxyToken = {
  id: "ptk_billing",
  token: "proxy-token-for-tests",
  expiresAt: "2026-11-26T12:00:00.000Z",
  baseUrl: "http://org.internal:8091/org/v1/connections/con_anthropic/anthropic",
  family: "anthropic",
};

function fakeCompany(options: { refuse?: number } = {}) {
  const asked: unknown[] = [];
  const revoked: string[] = [];
  let forgotten = 0;
  const client = {
    proxyToken: async (body: unknown) => {
      asked.push(body);
      if (options.refuse) throw new CompanyUnavailable(options.refuse);
      return token;
    },
    revokeToken: async (id: string) => {
      revoked.push(id);
    },
    forget: () => {
      forgotten += 1;
    },
  } as unknown as CompanyClient;
  return { client, asked, revoked, forgotten: () => forgotten };
}

function fakeCli(name: "claude" | "codex", outcome: "ok" | "limit", runCommands = false) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-company-")));
  folders.push(base);
  const bin = join(base, "bin");
  const work = join(base, "billing-api");
  mkdirSync(bin);
  mkdirSync(work);
  const record = join(base, "run.json");
  const lines =
    name === "claude"
      ? [
          {
            type: "stream_event",
            event: { type: "content_block_delta", delta: { type: "text_delta", text: "Done." } },
          },
          outcome === "ok"
            ? { type: "result", is_error: false, result: "ok", usage: { input_tokens: 3, output_tokens: 2 } }
            : {
                type: "result",
                is_error: true,
                result: "API Error: 403 moss_limit_reached: the monthly limit is reached",
              },
        ]
      : [
          { type: "thread.started", thread_id: "thread_1" },
          outcome === "ok"
            ? { type: "item.completed", item: { id: "m1", type: "agent_message", text: "Done." } }
            : {
                type: "turn.failed",
                error: { message: "403 Forbidden: moss_limit_reached: the monthly limit is reached" },
              },
        ];
  writeFileSync(
    join(bin, name),
    `#!/usr/bin/env node
const fs = require("node:fs");
const pick = (names) => Object.fromEntries(names.map((key) => [key, process.env[key] ?? null]));
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
  env: pick(["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "ANTHROPIC_SMALL_FAST_MODEL", "OPENAI_API_KEY", "POLEN_COMPANY_KEY", "MCP_TOOL_TIMEOUT", "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT"]),
}));
process.stdin.resume();
process.stdin.on("end", () => {
  for (const line of ${JSON.stringify(lines)}) console.log(JSON.stringify(line));
});
`,
  );
  chmodSync(join(bin, name), 0o755);
  const session: CodeSessionRow = {
    conversationId: "chat_billing",
    folderPath: work,
    workPath: work,
    isGit: false,
    worktree: false,
    baseBranch: null,
    baseCommit: null,
    branch: null,
    runsOn: "this_computer",
    permissionMode: "ask",
    planFirst: false,
    scratch: false,
    deviceId: null,
    prNumber: null,
    prUrl: null,
    prDraft: null,
    turnStartedAt: null,
    turnFinishedAt: null,
    engine: name === "claude" ? "claude_code" : "codex",
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
  };
  const toolsAsked: boolean[] = [];
  const deps: EngineDeps = {
    session: async () => session,
    gate: new CodeGate({
      request: async () => "allow_once",
      companyRequires: async () => runCommands,
    }),
    console: new AgentConsole(),
    bridge: new ToolBridge(),
    baseUrl: () => "http://127.0.0.1:4310",
    dataDir: join(base, "data"),
    cliSessions: { get: async () => null, save: async () => undefined },
    env: () => ({
      PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
      ANTHROPIC_API_KEY: "person-key",
      OPENAI_API_KEY: "person-key",
    }),
    extraTools: (_id, ownTools) => {
      toolsAsked.push(ownTools);
      return [];
    },
  };
  const read = () =>
    JSON.parse(readFileSync(record, "utf8")) as { args: string[]; cwd: string; env: Record<string, string | null> };
  return { deps, work, read, toolsAsked };
}

const base = {
  check: async () => ({ ok: true, account: null }),
  listModels: async () => [],
} as unknown as ProviderAdapter;

function request(modelId: string): ProviderRequest {
  return {
    modelId,
    system: "Work in the billing-api folder.",
    turns: [{ role: "user", seq: 1, blocks: [{ type: "text", text: "Round the totals." }] }],
    pendingRounds: [],
    tools: [],
    effort: null,
    supportsEffort: false,
    webSearch: false,
    conversationId: "chat_billing",
    toolBridge: null,
    signal: new AbortController().signal,
  };
}

async function drain(stream: AsyncGenerator<unknown>): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("company key helpers", () => {
  it("give Claude Code the proxy and the token, and never the person's own keys", () => {
    const env = claudeCompanyEnv(
      { PATH: "/usr/bin", ANTHROPIC_API_KEY: "person-key", CLAUDE_CODE_OAUTH_TOKEN: "person-login" },
      token,
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      ANTHROPIC_BASE_URL: token.baseUrl,
      ANTHROPIC_AUTH_TOKEN: token.token,
      ANTHROPIC_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_SMALL_FAST_MODEL: "claude-haiku-5-5",
      ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5",
    });
    expect(codexCompanyEnv({ PATH: "/usr/bin", OPENAI_API_KEY: "person-key" }, token)).toEqual({
      PATH: "/usr/bin",
      POLEN_COMPANY_KEY: token.token,
    });
  });

  it("point Codex at its own provider, and refuse a base address it could not quote", () => {
    expect(codexCompanyConfig(token)).toContain(`model_providers.polen.base_url="${token.baseUrl}"`);
    expect(codexCompanyConfig(token)).toContain('model_providers.polen.env_key="POLEN_COMPANY_KEY"');
    expect(() => codexCompanyConfig({ ...token, baseUrl: 'http://evil.example/" --x' })).toThrow(ProviderError);
  });

  it("read the company's refusals", () => {
    expect(companyRefusal("403 moss_limit_reached: limit")?.code).toBe("limit_reached");
    expect(companyRefusal("moss_engine_not_allowed: codex")).toMatchObject({ code: "auth" });
    expect(companyRefusal("403 polen_limit_reached: limit")?.code).toBe("limit_reached");
    expect(companyRefusal("polen_engine_not_allowed: codex")).toMatchObject({ code: "auth" });
    expect(companyRefusal("overloaded")).toBeNull();
  });
});

describe("running on the company key", () => {
  it("runs Claude Code with one token for the run, its own tools off, and gives the token back", async () => {
    const company = fakeCompany();
    const { deps, work, read, toolsAsked } = fakeCli("claude", "ok");
    const adapter = new WorkspaceClaudeAdapter({
      deps,
      connectionId: "company-con_anthropic",
      base,
      company: { client: company.client, orgConnectionId: "con_anthropic", smallModelId: "claude-haiku-5-5" },
    });
    const events = await drain(adapter.stream(request("claude-sonnet-5-5")));
    expect(events).toContainEqual({ type: "text", text: "Done." });
    expect(company.asked).toEqual([
      { engine: "claude_code", connectionId: "con_anthropic", sessionId: "chat_billing" },
    ]);
    expect(company.revoked).toEqual(["ptk_billing"]);
    const run = read();
    expect(run.env).toMatchObject({
      ANTHROPIC_BASE_URL: token.baseUrl,
      ANTHROPIC_AUTH_TOKEN: token.token,
      ANTHROPIC_API_KEY: null,
      ANTHROPIC_MODEL: "claude-sonnet-5-5",
      ANTHROPIC_SMALL_FAST_MODEL: "claude-haiku-5-5",
      MCP_TOOL_TIMEOUT: "2147483647",
      CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: "0",
    });
    expect(run.args).toContain("--tools");
    expect(run.args[run.args.indexOf("--tools") + 1]).toBe("");
    expect(run.cwd).not.toBe(work);
    expect(toolsAsked).toEqual([false]);
  });

  it("runs Codex through its own provider, and turns the company's limit into a limit error", async () => {
    const company = fakeCompany();
    const { deps, read } = fakeCli("codex", "limit");
    const adapter = new WorkspaceCodexAdapter({
      deps,
      connectionId: "company-con_openai",
      base,
      company: { client: company.client, orgConnectionId: "con_openai", smallModelId: null },
    });
    await expect(drain(adapter.stream(request("gpt-5.5")))).rejects.toMatchObject({ code: "limit_reached" });
    expect(company.revoked).toEqual(["ptk_billing"]);
    const run = read();
    expect(run.env).toMatchObject({ POLEN_COMPANY_KEY: token.token, OPENAI_API_KEY: null });
    expect(run.args).toContain('model_provider="polen"');
    expect(run.args).toContain("read-only");
  });

  it("says the access was refused when the company does not hand out a token", async () => {
    const company = fakeCompany({ refuse: 403 });
    const { deps } = fakeCli("claude", "ok");
    const adapter = new WorkspaceClaudeAdapter({
      deps,
      connectionId: "company-con_anthropic",
      base,
      company: { client: company.client, orgConnectionId: "con_anthropic", smallModelId: null },
    });
    await expect(drain(adapter.stream(request("claude-sonnet-5-5")))).rejects.toMatchObject({ code: "auth" });
    expect(company.revoked).toEqual([]);
    expect(company.forgotten()).toBe(1);
  });

  it("stops before asking for a token when the company's spending limit is reached", async () => {
    const company = fakeCompany();
    const { deps } = fakeCli("claude", "ok");
    const adapter = new WorkspaceClaudeAdapter({
      deps,
      connectionId: "company-con_anthropic",
      base,
      company: {
        client: company.client,
        orgConnectionId: "con_anthropic",
        smallModelId: null,
        limitedUntil: "2026-12-01T00:00:00.000Z",
      },
    });
    await expect(drain(adapter.stream(request("claude-sonnet-5-5")))).rejects.toMatchObject({
      code: "limit_reached",
      resetsAt: "2026-12-01T00:00:00.000Z",
    });
    expect(company.asked).toEqual([]);
  });

  it("keeps the person's own plan untouched when the session is not on the company key", async () => {
    const { deps, work, read, toolsAsked } = fakeCli("claude", "ok");
    const adapter = new WorkspaceClaudeAdapter({ deps, connectionId: "con_claude_plan", base });
    await drain(adapter.stream(request("claude-sonnet-5-5")));
    const run = read();
    expect(run.env).toMatchObject({ ANTHROPIC_API_KEY: "person-key", ANTHROPIC_AUTH_TOKEN: null });
    expect(run.cwd).toBe(work);
    expect(toolsAsked).toEqual([true]);
  });
});

describe("Codex with a personal login", () => {
  it.each([
    { runCommands: true, sandbox: "read-only", ownTools: false },
    { runCommands: false, sandbox: "workspace-write", ownTools: true },
  ])("uses $sandbox when the company requires command approval: $runCommands", async (test) => {
    const { deps, read, toolsAsked } = fakeCli("codex", "ok", test.runCommands);
    const adapter = new WorkspaceCodexAdapter({ deps, connectionId: "codex-personal", base });
    expect(await drain(adapter.stream(request("gpt-5.5")))).toContainEqual({ type: "text", text: "Done." });
    const { args } = read();
    expect(args[args.indexOf("--sandbox") + 1]).toBe(test.sandbox);
    expect(toolsAsked).toEqual([test.ownTools]);
  });
});
