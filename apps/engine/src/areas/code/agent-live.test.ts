import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Approval, CodeSession, Connection, ModelOption } from "@polen/shared";
import { commitAll, git, startTestEngine } from "./test-engine.ts";

const live = {
  apiKey: process.env.POLEN_LIVE_API_KEY ?? "",
  provider: process.env.POLEN_LIVE_PROVIDER ?? "vercel",
  baseUrl: process.env.POLEN_LIVE_BASE_URL,
  model: process.env.POLEN_LIVE_MODEL,
};

const brokenTotals = `export function invoiceTotal(lines) {
  return lines.reduce((sum, line) => sum + Math.round(line * 100) / 100, 0);
}
`;

const totalsTest = `import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceTotal } from "./totals.js";

test("adds up lines and rounds once at the end", () => {
  assert.equal(invoiceTotal([0.125, 0.125, 0.125]), 0.38);
});
`;

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function pickModel(connection: Connection, options: ModelOption[]): string {
  if (live.model) return live.model;
  const ids = options.filter((option) => option.connectionId === connection.id).map((option) => option.modelId);
  return ids.find((id) => /haiku|mini|flash/i.test(id)) ?? ids[0] ?? "";
}

function testsPass(cwd: string): boolean {
  try {
    execFileSync(process.execPath, ["--test"], { cwd, stdio: "ignore", timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!live.apiKey)("Pólen agent with a real model", () => {
  it("fixes a failing test in its own worktree, asking before each change and command", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-live-")));
    const repo = join(base, "billing-api");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "billing-api", type: "module" }, null, 2));
    writeFileSync(join(repo, "src", "totals.js"), brokenTotals);
    writeFileSync(join(repo, "src", "totals.test.js"), totalsTest);
    git(repo, "init", "-q", "-b", "main");
    commitAll(repo, "Invoice totals");
    expect(testsPass(repo)).toBe(false);

    const { engine, call, close } = await startTestEngine(join(base, "data"));
    const asked: Approval[] = [];
    const stopApproving = engine.services.approvals.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push(approval);
      void engine.services.approvals.decide(approval.id, "allow_once");
    });
    cleanups.push(async () => {
      stopApproving();
      await close();
      rmSync(base, { recursive: true, force: true });
    });

    const added = await call("POST", "/api/connections", {
      provider: live.provider,
      apiKey: live.apiKey,
      ...(live.baseUrl ? { baseUrl: live.baseUrl } : {}),
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const connection = added.body.connection as Connection;
    const listed = await call("GET", "/api/models");
    const modelId = pickModel(connection, listed.body.models as ModelOption[]);
    expect(modelId).not.toBe("");

    const created = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model: { connectionId: connection.id, modelId },
      permissionMode: "ask",
      text: "The invoice total test fails. Fix src/totals.js so that `node --test` passes, then run `node --test` to check.",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body.session as CodeSession).id;

    const deadline = Date.now() + 240_000;
    let session = created.body.session as CodeSession;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      session = (await call("GET", `/api/code/sessions/${id}`)).body.session as CodeSession;
      if (!engine.services.runner.isRunning(id) && session.status !== "running") break;
    }

    expect(session.status).toBe("done");
    expect(asked.some((approval) => approval.kind === "file_write")).toBe(true);
    expect(asked.some((approval) => approval.kind === "command" && approval.detail.includes("node --test"))).toBe(true);
    expect(testsPass(session.workPath)).toBe(true);
    expect(readFileSync(join(repo, "src", "totals.js"), "utf8")).toBe(brokenTotals);
    expect(git(repo, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");
  }, 300_000);
});
