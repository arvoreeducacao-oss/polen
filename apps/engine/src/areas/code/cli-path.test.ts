import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CodeSession } from "@polen/shared";
import { connections } from "../../db/schema.ts";
import { commitAll, git, startTestEngine } from "./test-engine.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const fakeClaude = (record: string) => `#!/bin/sh
printf '%s\\n' "$PWD" > "${record}"
cat > /dev/null
printf '%s\\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello from Northwind."}}}'
printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":3,"output_tokens":4}}'
`;

describe("Claude Code in a folder", () => {
  it("finds the CLI on the PATH the desktop hands the engine, not only on the app's own PATH", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-cli-path-")));
    const bin = join(base, "shell-bin");
    const record = join(base, "ran-in.txt");
    mkdirSync(bin);
    writeFileSync(join(bin, "claude"), fakeClaude(record));
    chmodSync(join(bin, "claude"), 0o755);
    const repo = join(base, "billing-api");
    mkdirSync(repo);
    writeFileSync(join(repo, "README.md"), "Northwind billing\n");
    git(repo, "init", "-q", "-b", "main");
    commitAll(repo, "start");

    expect(process.env.PATH ?? "").not.toContain(bin);
    const { engine, database, call, close } = await startTestEngine(join(base, "data"), {
      cliEnv: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
    });
    cleanups.push(async () => {
      await close();
      rmSync(base, { recursive: true, force: true });
    });
    await database.db.insert(connections).values({
      id: "con_claude_plan",
      provider: "claude_code",
      kind: "plan",
      label: "Claude Code",
      baseUrl: null,
      account: null,
      status: "ready",
      errorCode: null,
      limitResetsAt: null,
      usageWindow: null,
      position: 0,
      modelsJson: JSON.stringify([
        {
          modelId: "claude-sonnet-5-5",
          label: "Claude Sonnet 5.5",
          contextTokens: null,
          supportsEffort: false,
          supportsImages: false,
          inputPerMillionUsd: null,
          outputPerMillionUsd: null,
        },
      ]),
      createdAt: new Date().toISOString(),
    });

    const created = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model: { connectionId: "con_claude_plan", modelId: "claude-sonnet-5-5" },
      text: "What can you do?",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const session = created.body.session as CodeSession;
    expect(session.engine).toBe("claude_code");

    const deadline = Date.now() + 10_000;
    while (engine.services.runner.isRunning(session.id) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const conversation = await call("GET", `/api/conversations/${session.id}`);
    const messages = conversation.body.messages as { role: string; status: string; errorCode: string | null }[];
    expect(messages.at(-1)).toMatchObject({ role: "assistant", status: "done", errorCode: null });
    expect(readFileSync(record, "utf8").trim()).toBe(session.workPath);
  });
});
