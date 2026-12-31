import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultCompanyPolicies, type CompanyPolicies, type MyCompany } from "@polen/shared";
import { CompanyClient } from "../../company/client.ts";
import { connections } from "../../db/schema.ts";
import { companyAllowsCode } from "./sessions.ts";
import { commitAll, git, startTestEngine } from "./test-engine.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setup(options: { company?: CompanyClient } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-code-")));
  const dataDir = join(base, "data");
  const repo = join(base, "billing-api");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "totals.ts"), "export const total = 1;\n");
  git(repo, "init", "-q", "-b", "main");
  commitAll(repo, "start");
  git(repo, "branch", "release");
  const plain = join(base, "notes");
  mkdirSync(plain);
  const { engine, database, call, close } = await startTestEngine(dataDir, options);
  await database.db.insert(connections).values({
    id: "con_local",
    provider: "ollama",
    kind: "local",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:9",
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
  cleanups.push(async () => {
    await close();
    rmSync(base, { recursive: true, force: true });
  });
  return { base, repo, plain, dataDir, engine, call };
}

const model = { connectionId: "con_local", modelId: "qwen3-coder" };

describe("code sessions", () => {
  it("starts a session on another base branch in its own worktree and branch, leaving the checkout alone", async () => {
    const { repo, dataDir, call } = await setup();
    const created = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model,
      baseBranch: "release",
      text: "Fix rounding in invoice totals",
    });
    expect(created.status).toBe(201);
    const session = created.body.session as Record<string, unknown>;
    expect(session).toMatchObject({
      folderPath: repo,
      isGit: true,
      baseBranch: "release",
      branch: "moss/fix-rounding-in-invoice-totals",
      title: "Fix rounding in invoice totals",
      engine: "moss_agent",
      permissionMode: "ask",
    });
    expect(session.workPath).toBe(join(dataDir, "code", "worktrees", String(session.id)));
    expect(existsSync(join(String(session.workPath), "src", "totals.ts"))).toBe(true);
    expect(git(repo, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");

    const second = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model,
      baseBranch: "release",
      text: "Fix rounding in invoice totals",
    });
    expect((second.body.session as Record<string, unknown>).branch).toBe("moss/fix-rounding-in-invoice-totals-2");

    const listed = await call("GET", "/api/code/sessions");
    expect((listed.body.sessions as unknown[]).length).toBe(2);

    const folders = await call("GET", "/api/code/folders");
    expect(folders.body.folders).toMatchObject([{ path: repo, name: "billing-api", isGit: true, branch: "main" }]);
  });

  it("works in place for a folder without git", async () => {
    const { plain, call } = await setup();
    const created = await call("POST", "/api/code/sessions", { folderPath: plain, model, text: "Write a README" });
    expect(created.body.session).toMatchObject({ workPath: plain, isGit: false, branch: null });
  });

  it("serves files only from inside the session folder", async () => {
    const { repo, call } = await setup();
    const created = await call("POST", "/api/code/sessions", { folderPath: repo, model, text: "Look around" });
    const id = String((created.body.session as Record<string, unknown>).id);
    const entries = await call("GET", `/api/code/sessions/${id}/files?path=`);
    expect(entries.body.entries).toMatchObject([{ name: "src", type: "directory" }]);
    const file = await call("GET", `/api/code/sessions/${id}/file?path=src/totals.ts`);
    expect(file.body.file).toMatchObject({ path: "src/totals.ts", text: "export const total = 1;\n" });
    const outside = await call(
      "GET",
      `/api/code/sessions/${id}/file?path=${encodeURIComponent("../../../../etc/hosts")}`,
    );
    expect(outside).toMatchObject({ status: 400, body: { error: "outside_workspace" } });
  });

  it("refuses the cloud, unknown branches and missing folders", async () => {
    const { repo, base, call } = await setup();
    expect(
      (await call("POST", "/api/code/sessions", { folderPath: repo, model, text: "x", runsOn: "cloud" })).body,
    ).toEqual({
      error: "cloud_unavailable",
    });
    expect(
      (await call("POST", "/api/code/sessions", { folderPath: repo, model, text: "x", baseBranch: "--upload-pack=x" }))
        .body,
    ).toEqual({ error: "branch_missing" });
    expect(
      (await call("POST", "/api/code/sessions", { folderPath: join(base, "nope"), model, text: "x" })).body,
    ).toEqual({
      error: "folder_missing",
    });
  });

  it("keeps the engine the person picked, and refuses one the connection cannot run", async () => {
    const { plain, call } = await setup();
    expect(
      (await call("POST", "/api/code/sessions", { folderPath: plain, model, text: "Sum it up", engine: "codex" })).body,
    ).toEqual({ error: "engine_unsupported" });
    const created = await call("POST", "/api/code/sessions", {
      folderPath: plain,
      model,
      text: "Sum it up",
      engine: "moss_agent",
    });
    const id = String((created.body.session as Record<string, unknown>).id);
    expect(created.body.session).toMatchObject({ engine: "moss_agent" });
    expect((await call("PATCH", `/api/code/sessions/${id}`, { engine: "claude_code" })).body).toEqual({
      error: "engine_unsupported",
    });
    expect((await call("PATCH", `/api/code/sessions/${id}`, { engine: "moss_agent" })).body.session).toMatchObject({
      engine: "moss_agent",
    });
  });

  it("removes the worktree with the session", async () => {
    const { repo, call } = await setup();
    const created = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model,
      baseBranch: "release",
      text: "Temporary",
    });
    const session = created.body.session as Record<string, unknown>;
    expect((await call("DELETE", `/api/code/sessions/${String(session.id)}`)).status).toBe(200);
    expect(existsSync(String(session.workPath))).toBe(false);
    expect((await call("GET", `/api/code/sessions/${String(session.id)}`)).status).toBe(404);
  });

  it("links a folder to a project, and sessions started there belong to the project", async () => {
    const { repo, call } = await setup();
    const path = "/api/code/projects/prj_billing/folder";
    expect((await call("GET", path)).body).toEqual({ folder: null });
    expect((await call("PATCH", path, { startsChats: false })).body).toEqual({ error: "not_found" });

    const linked = await call("PUT", path, { folderPath: repo });
    expect(linked.body.folder).toEqual({
      path: repo,
      name: "billing-api",
      isGit: true,
      branch: "main",
      missing: false,
      startsChats: true,
    });
    expect((await call("PATCH", path, { startsChats: false })).body.folder).toMatchObject({ startsChats: false });

    const created = await call("POST", "/api/code/sessions", {
      folderPath: repo,
      model,
      text: "Round the totals",
      projectId: "prj_billing",
    });
    const id = String((created.body.session as Record<string, unknown>).id);
    expect((await call("GET", `/api/conversations/${id}`)).body.conversation).toMatchObject({
      projectId: "prj_billing",
    });

    renameSync(repo, `${repo}-moved`);
    expect((await call("GET", path)).body.folder).toMatchObject({ name: "billing-api", missing: true });
    expect((await call("DELETE", path)).status).toBe(200);
    expect((await call("GET", path)).body).toEqual({ folder: null });
  });

  it("lets an ordinary chat take a folder, shows it among the chats, and drops it when clean", async () => {
    const { repo, dataDir, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const chat = created.body.conversation as Record<string, unknown>;
    const id = String(chat.id);

    const attached = await call("POST", `/api/code/conversations/${id}/folder`, {
      folderPath: repo,
      baseBranch: "release",
    });
    expect(attached.status).toBe(201);
    const session = attached.body.session as Record<string, unknown>;
    expect(session).toMatchObject({ id, folderPath: repo, isGit: true, baseBranch: "release" });
    expect(String(session.branch)).toMatch(/^moss\//);
    expect(session.workPath).toBe(join(dataDir, "code", "worktrees", id));
    expect(existsSync(join(String(session.workPath), "src", "totals.ts"))).toBe(true);
    expect((await call("POST", `/api/code/conversations/${id}/folder`, { folderPath: repo })).body).toEqual({
      error: "already_attached",
    });

    const listed = await call("GET", "/api/conversations?limit=10");
    expect((listed.body.conversations as { id: string; kind: string }[]).find((item) => item.id === id)?.kind).toBe(
      "code",
    );

    writeFileSync(join(String(session.workPath), "src", "totals.ts"), "export const total = 2;\n");
    expect((await call("DELETE", `/api/code/conversations/${id}/folder`)).body).toEqual({ error: "worktree_dirty" });
    git(String(session.workPath), "checkout", "--", "src/totals.ts");

    expect((await call("DELETE", `/api/code/conversations/${id}/folder`)).status).toBe(200);
    expect(existsSync(String(session.workPath))).toBe(false);
    expect((await call("GET", `/api/conversations/${id}`)).body.conversation).toMatchObject({ id, kind: "chat" });
    expect((await call("GET", `/api/code/sessions/${id}`)).status).toBe(404);
  });

  it("attaches a repository to a chat without a branch or worktree until the first change", async () => {
    const { repo, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const attached = await call("POST", `/api/code/conversations/${id}/folder`, { folderPath: repo });
    expect(attached.body.session).toMatchObject({ workPath: repo, isGit: true, baseBranch: "main", branch: null });
    expect(git(repo, "branch", "--list", "moss/*").trim()).toBe("");
    expect((await call("DELETE", `/api/code/conversations/${id}/folder`)).status).toBe(200);
    expect(existsSync(join(repo, "src", "totals.ts"))).toBe(true);
  });

  it("attaches a plain folder in place and refuses chats that do not exist", async () => {
    const { plain, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const attached = await call("POST", `/api/code/conversations/${id}/folder`, { folderPath: plain });
    expect(attached.body.session).toMatchObject({ folderPath: plain, workPath: plain, isGit: false });
    expect((await call("DELETE", `/api/code/conversations/${id}/folder`)).status).toBe(200);
    expect(existsSync(plain)).toBe(true);
    expect((await call("POST", "/api/code/conversations/chat_missing/folder", { folderPath: plain })).status).toBe(404);
  });

  it("says when the folder is gone and still lets the chat continue without it", async () => {
    const { plain, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    await call("POST", `/api/code/conversations/${id}/folder`, { folderPath: plain });
    expect((await call("GET", `/api/code/sessions/${id}`)).body.session).toMatchObject({ folderMissing: false });
    rmSync(plain, { recursive: true, force: true });
    expect((await call("GET", `/api/code/sessions/${id}`)).body.session).toMatchObject({ folderMissing: true });
    expect((await call("DELETE", `/api/code/conversations/${id}/folder`)).status).toBe(200);
    expect((await call("GET", `/api/conversations/${id}`)).body.conversation).toMatchObject({ kind: "chat" });
  });

  it("drops a repository worktree that disappeared without asking for a clean tree", async () => {
    const { repo, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const attached = await call("POST", `/api/code/conversations/${id}/folder`, {
      folderPath: repo,
      baseBranch: "release",
    });
    const workPath = String((attached.body.session as Record<string, unknown>).workPath);
    rmSync(workPath, { recursive: true, force: true });
    expect((await call("GET", `/api/code/sessions/${id}`)).body.session).toMatchObject({ folderMissing: true });
    expect((await call("DELETE", `/api/code/conversations/${id}/folder`)).status).toBe(200);
    expect(git(repo, "worktree", "list")).not.toContain(workPath);
  });

  it("finds a plain folder that moved and keeps working there", async () => {
    const { plain, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    await call("POST", `/api/code/conversations/${id}/folder`, { folderPath: plain });
    const moved = `${plain}-moved`;
    renameSync(plain, moved);
    expect((await call("GET", `/api/code/sessions/${id}`)).body.session).toMatchObject({ folderMissing: true });
    expect((await call("POST", `/api/code/sessions/${id}/steer`, { text: "Keep going" })).body).toEqual({
      error: "folder_missing",
    });

    const relocated = await call("POST", `/api/code/conversations/${id}/folder/relocate`, { folderPath: moved });
    expect(relocated.status).toBe(200);
    expect(relocated.body.session).toMatchObject({ folderPath: moved, workPath: moved, folderMissing: false });
    expect((await call("POST", `/api/code/conversations/${id}/folder/relocate`, { folderPath: moved })).body).toEqual({
      error: "folder_present",
    });
  });

  it("relinks the worktree when the repository moved, keeping work that is not committed", async () => {
    const { repo, plain, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const attached = await call("POST", `/api/code/conversations/${id}/folder`, {
      folderPath: repo,
      baseBranch: "release",
    });
    const workPath = String((attached.body.session as Record<string, unknown>).workPath);
    writeFileSync(join(workPath, "src", "totals.ts"), "export const total = 2;\n");
    const moved = `${repo}-moved`;
    renameSync(repo, moved);
    expect((await call("GET", `/api/code/sessions/${id}`)).body.session).toMatchObject({ folderMissing: true });

    expect((await call("POST", `/api/code/conversations/${id}/folder/relocate`, { folderPath: plain })).body).toEqual({
      error: "folder_mismatch",
    });
    const relocated = await call("POST", `/api/code/conversations/${id}/folder/relocate`, { folderPath: moved });
    expect(relocated.status).toBe(200);
    expect(relocated.body.session).toMatchObject({ folderPath: moved, workPath, folderMissing: false });
    expect(git(workPath, "status", "--porcelain")).toContain("src/totals.ts");
    expect(git(moved, "worktree", "list")).toContain(workPath);
  });

  it("brings back a worktree that disappeared, from its own branch", async () => {
    const { repo, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const attached = await call("POST", `/api/code/conversations/${id}/folder`, {
      folderPath: repo,
      baseBranch: "release",
    });
    const session = attached.body.session as Record<string, unknown>;
    const workPath = String(session.workPath);
    writeFileSync(join(workPath, "src", "totals.ts"), "export const total = 3;\n");
    commitAll(workPath, "round totals");
    rmSync(workPath, { recursive: true, force: true });

    const relocated = await call("POST", `/api/code/conversations/${id}/folder/relocate`, { folderPath: repo });
    expect(relocated.status).toBe(200);
    expect(relocated.body.session).toMatchObject({ branch: session.branch, workPath, folderMissing: false });
    expect(readFileSync(join(workPath, "src", "totals.ts"), "utf8")).toBe("export const total = 3;\n");
  });
});

describe("the company's rules for code", () => {
  const rules = {
    where: { computer: false, cloud: true },
    agents: ["moss", "codex"] as ("moss" | "claude_code" | "codex")[],
  };

  it("allows code only where and with the agents the company allows", () => {
    expect(companyAllowsCode(null, "this_computer", "claude_code")).toBe(true);
    expect(companyAllowsCode(rules, "this_computer", "codex")).toBe(false);
    expect(companyAllowsCode(rules, "cloud", "codex")).toBe(true);
    expect(companyAllowsCode(rules, "cloud", "moss_agent")).toBe(true);
    expect(companyAllowsCode(rules, "cloud", "claude_code")).toBe(false);
    expect(companyAllowsCode(rules, null, "claude_code")).toBe(false);
    expect(companyAllowsCode(rules, null, "codex")).toBe(true);
    expect(companyAllowsCode(rules, "cloud", null)).toBe(true);
    expect(companyAllowsCode(rules, "this_computer", null)).toBe(false);
  });

  it("refuses a folder in a place the company blocks, and a message once the company takes the agent or the place away", async () => {
    let code: CompanyPolicies["code"] = defaultCompanyPolicies.code;
    const company = new CompanyClient({
      upstream: () => ({ base: "http://org.northwind.example.com", sign: () => "signed" }),
      fetch: async () => Response.json(northwind({ ...defaultCompanyPolicies, code })),
      freshMs: 0,
    });
    const { repo, plain, call, engine } = await setup({ company });
    const settled = async (conversationId: string) => {
      const deadline = Date.now() + 5000;
      while (engine.services.runner.isRunning(conversationId) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };

    const created = await call("POST", "/api/code/sessions", { folderPath: repo, model, text: "Fix rounding" });
    expect(created.status).toBe(201);
    const id = String((created.body.session as Record<string, unknown>).id);

    code = { ...defaultCompanyPolicies.code, agents: ["claude_code", "codex"] };
    const withoutAgent = await call("POST", `/api/code/sessions/${id}/steer`, { text: "Keep going" });
    expect(withoutAgent).toEqual({ status: 403, body: { error: "company_blocked" } });
    await settled(id);
    const throughChat = await call("POST", `/api/conversations/${id}/messages`, {
      text: "Keep going",
      attachmentIds: [],
      tools: { webSearch: false, research: false },
    });
    expect(throughChat).toEqual({ status: 403, body: { error: "company_blocked" } });
    const plainChat = await call("POST", "/api/conversations", { kind: "chat", model });
    const plainId = String((plainChat.body.conversation as Record<string, unknown>).id);
    const plainMessage = await call("POST", `/api/conversations/${plainId}/messages`, {
      text: "Hello",
      attachmentIds: [],
      tools: { webSearch: false, research: false },
    });
    expect(plainMessage.status).not.toBe(403);

    code = { ...defaultCompanyPolicies.code, where: { computer: false, cloud: true } };
    expect((await call("POST", `/api/code/sessions/${id}/steer`, { text: "Keep going" })).body).toEqual({
      error: "company_blocked",
    });
    const chat = await call("POST", "/api/conversations", { kind: "chat", model });
    const chatId = String((chat.body.conversation as Record<string, unknown>).id);
    const attached = await call("POST", `/api/code/conversations/${chatId}/folder`, { folderPath: plain });
    expect(attached).toEqual({ status: 403, body: { error: "company_blocked" } });
    expect((await call("GET", `/api/conversations/${chatId}`)).body.conversation).toMatchObject({ kind: "chat" });
  });
});

function northwind(policies: CompanyPolicies): MyCompany {
  return {
    version: "v1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
    connections: [],
    limit: {
      spentMicros: 0,
      limitMicros: null,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies,
    connectors: { allowed: [], custom: "blocked" },
    skills: [],
    ownSkills: true,
  };
}
