import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CodeSession } from "@polen/shared";
import { connections } from "../../db/schema.ts";
import { commitAll, git, startTestEngine, type TestCall } from "./test-engine.ts";
import { startTestModel, type ModelStep } from "./test-model.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setup(steps: ModelStep[]) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-first-change-")));
  const repo = join(base, "billing-api");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "totals.ts"), "export const total = 1;\n");
  git(repo, "init", "-q", "-b", "main");
  commitAll(repo, "start");
  const model = await startTestModel(steps);
  const { engine, database, call, close } = await startTestEngine(join(base, "data"));
  cleanups.push(async () => {
    await close();
    await model.close();
    rmSync(base, { recursive: true, force: true });
  });
  await database.db.insert(connections).values({
    id: "con_local",
    provider: "ollama",
    kind: "local",
    label: "Ollama",
    baseUrl: model.baseUrl,
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    modelsJson: JSON.stringify([
      {
        modelId: "qwen3-coder",
        label: "qwen3-coder",
        contextTokens: null,
        supportsEffort: false,
        supportsImages: false,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
      },
    ]),
    createdAt: new Date().toISOString(),
  });
  const finished = async (id: string): Promise<CodeSession> => {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const session = (await call("GET", `/api/code/sessions/${id}`)).body.session as CodeSession;
      if (!engine.services.runner.isRunning(id) && session.status !== "running") return session;
      if (Date.now() > deadline) throw new Error("the turn did not finish");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  return { base, repo, call, finished };
}

async function start(call: TestCall, repo: string, text: string): Promise<CodeSession> {
  const created = await call("POST", "/api/code/sessions", {
    folderPath: repo,
    model: { connectionId: "con_local", modelId: "qwen3-coder" },
    permissionMode: "edits",
    text,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return created.body.session as CodeSession;
}

function mossBranches(repo: string): string {
  return git(repo, "branch", "--list", "moss/*").trim();
}

describe("a conversation in a repository", () => {
  it("answers a question from the person's own checkout, with no branch or worktree", async () => {
    const { repo, call, finished } = await setup([
      { call: { name: "bash", input: { command: "ls src" } } },
      { text: "billing-api adds up Northwind's invoices." },
    ]);
    const opened = await start(call, repo, "What does this repository do?");
    expect(opened).toMatchObject({ workPath: repo, isGit: true, baseBranch: "main", branch: null });

    const session = await finished(opened.id);
    expect(session).toMatchObject({ status: "done", workPath: repo, branch: null });
    const conversation = await call("GET", `/api/conversations/${opened.id}`);
    expect(JSON.stringify(conversation.body.messages)).toContain("totals.ts");
    expect(mossBranches(repo)).toBe("");
    expect(git(repo, "worktree", "list").trim().split("\n")).toHaveLength(1);
    expect((await call("GET", `/api/code/sessions/${opened.id}/diff`)).body.diff).toMatchObject({
      available: false,
      files: [],
    });
  });

  it("moves to its own branch and worktree at the first change, leaving the checkout untouched", async () => {
    const { base, repo, call, finished } = await setup([
      { call: { name: "bash", input: { command: "ls src" } } },
      { call: { name: "write_file", input: { path: "NOTES.md", content: "Round once, at the end.\n" } } },
      { text: "Wrote NOTES.md." },
    ]);
    const opened = await start(call, repo, "Write down how totals are rounded");
    const session = await finished(opened.id);

    const worktree = join(base, "data", "code", "worktrees", opened.id);
    expect(session).toMatchObject({
      status: "done",
      folderPath: repo,
      workPath: worktree,
      baseBranch: "main",
    });
    expect(session.branch).toMatch(/^moss\/write-down-how-totals/);
    expect(existsSync(join(worktree, "NOTES.md"))).toBe(true);
    expect(existsSync(join(repo, "NOTES.md"))).toBe(false);
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(git(repo, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");
    expect(mossBranches(repo)).toContain(String(session.branch));
    const diff = await call("GET", `/api/code/sessions/${opened.id}/diff`);
    expect(diff.body.diff).toMatchObject({ available: true, files: [{ path: "NOTES.md", status: "added" }] });
  });

  it("starts in its own worktree at once when the person picks another base branch", async () => {
    const { base, repo, call } = await setup([{ text: "On release." }]);
    git(repo, "branch", "release");
    const created = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model: { connectionId: "con_local", modelId: "qwen3-coder" },
      baseBranch: "release",
      text: "Check the release branch",
    });
    const session = created.body.session as CodeSession;
    expect(session).toMatchObject({
      workPath: join(base, "data", "code", "worktrees", session.id),
      baseBranch: "release",
    });
    expect(session.branch).toMatch(/^moss\/check-the-release/);
  });

  it("refuses to commit before the agent changed anything, so the person's own work stays out", async () => {
    const { repo, call, finished } = await setup([{ text: "Nothing to change." }]);
    writeFileSync(join(repo, "src", "totals.ts"), "export const total = 2;\n");
    const opened = await start(call, repo, "Is the total right?");
    await finished(opened.id);
    expect((await call("POST", `/api/code/sessions/${opened.id}/commit`, { message: "Northwind totals" })).status).toBe(
      202,
    );
    const deadline = Date.now() + 5000;
    let job = (await call("GET", `/api/code/sessions/${opened.id}/git-job`)).body.job as {
      stage: string;
      error?: string;
    };
    while (job.stage !== "error" && job.stage !== "done" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      job = (await call("GET", `/api/code/sessions/${opened.id}/git-job`)).body.job as {
        stage: string;
        error?: string;
      };
    }
    expect(job).toMatchObject({ stage: "error", error: "nothing_to_commit" });
    expect(git(repo, "log", "--oneline").trim().split("\n")).toHaveLength(1);
    expect(git(repo, "status", "--porcelain")).toContain("src/totals.ts");
  });
});
