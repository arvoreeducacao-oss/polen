import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkbenchClient } from "@polen/workbench";
import { createWorkbenchServer } from "@polen/workbench/server";
import { connections } from "../../db/schema.ts";
import type { ProviderAdapter, ProviderEvent, ProviderRequest } from "../../providers/types.ts";
import { localWorkspace, workbenchWorkspace } from "../../workspace-host/index.ts";
import { codePlace } from "./place.ts";
import { ScratchFolders, projectFolderName, scratchFileName } from "./scratch.ts";
import { autonomousScratchLine, scratchInstructions } from "./scratch-tools.ts";
import { CodeStore } from "./store.ts";
import { startTestEngine } from "./test-engine.ts";
import { brand } from "@polen/shared/brand";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const model = { connectionId: "con_local", modelId: "qwen3-coder" };

type Step = (request: ProviderRequest) => ProviderEvent[];

function scripted(steps: Step[]) {
  const seen: string[][] = [];
  let turnRound = 0;
  const adapter: ProviderAdapter = {
    runsOwnTools: false,
    async *stream(request) {
      if (request.pendingRounds.length === 0) turnRound = 0;
      seen.push(request.tools.map((tool) => tool.name));
      const step = steps[Math.min(turnRound, steps.length - 1)];
      turnRound += 1;
      for (const event of step?.(request) ?? [{ type: "stop", reason: "end" }]) yield event;
    },
    listModels: async () => [],
    check: async () => ({ ok: true, account: null }),
  };
  return { adapter, seen };
}

async function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-scratch-")));
  const dataDir = join(base, "data");
  const { engine, database, call, close } = await startTestEngine(dataDir);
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
  return { base, dataDir, engine, database, call };
}

async function finished(engine: Awaited<ReturnType<typeof setup>>["engine"], conversationId: string) {
  const deadline = Date.now() + 10_000;
  while (engine.services.runner.isRunning(conversationId) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("a chat that turns into code work", () => {
  it("keeps taking messages on Automatic once the chat has its own folder", async () => {
    const { engine, call } = await setup();
    const auto = { connectionId: "auto", modelId: "auto" };
    const created = await call("POST", "/api/conversations", { kind: "chat", model: auto });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const { adapter } = scripted([
      (request) =>
        request.tools.some((tool) => tool.name === "start_code_work")
          ? [
              { type: "tool_call", call: { id: "call_1", name: "start_code_work", input: { reason: "build slides" } } },
              { type: "stop", reason: "tool_calls" },
            ]
          : [
              { type: "text", text: "Done." },
              { type: "stop", reason: "end" },
            ],
      () => [
        { type: "text", text: "Folder ready." },
        { type: "stop", reason: "end" },
      ],
    ]);
    engine.services.runner.addAdapterResolver(async () => adapter);

    await engine.services.chat.send(id, {
      text: "Build the December deck",
      attachmentIds: [],
      model: auto,
      tools: { webSearch: false, research: false },
    });
    await finished(engine, id);

    const session = await call("GET", `/api/code/sessions/${id}`);
    expect(session.body.session).toMatchObject({ scratch: true, engine: "moss_agent", model: auto });

    const steered = await call("POST", `/api/code/sessions/${id}/steer`, {
      text: "Now add the totals",
      attachmentIds: [],
      model: auto,
    });
    expect(steered.status).toBe(201);
    await finished(engine, id);

    const conversation = await call("GET", `/api/conversations/${id}`);
    const messages = conversation.body.messages as { role: string; status: string }[];
    expect(messages.filter((message) => message.role === "user")).toHaveLength(2);
    expect(messages.at(-1)).toMatchObject({ role: "assistant", status: "done" });
  });

  it("opens the chat's own folder mid-turn, copies the attachments and hands the agent the file tools", async () => {
    const { dataDir, engine, call } = await setup();
    const sheet = await engine.services.files.save({
      name: "subscriptions.csv",
      mime: "text/csv",
      bytes: Buffer.from("plan,lost\nStarter,1284\nTeam,412\n"),
    });
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const { adapter, seen } = scripted([
      () => [
        { type: "tool_call", call: { id: "call_1", name: "start_code_work", input: { reason: "count churn" } } },
        { type: "stop", reason: "tool_calls" },
      ],
      () => [
        {
          type: "tool_call",
          call: {
            id: "call_2",
            name: "write_file",
            input: { path: "output/summary.txt", content: "Starter lost the most\n" },
          },
        },
        { type: "stop", reason: "tool_calls" },
      ],
      () => [
        { type: "text", text: "Starter lost the most customers." },
        { type: "stop", reason: "end" },
      ],
    ]);
    engine.services.runner.addAdapterResolver(async () => adapter);

    await engine.services.chat.send(id, {
      text: "Which plan lost the most customers?",
      attachmentIds: [sheet.id],
      model,
      tools: { webSearch: false, research: false },
    });
    await finished(engine, id);

    expect(seen[0]).toContain("start_code_work");
    expect(seen[0]).toContain("browser");
    expect(seen[0]).not.toContain("bash");
    expect(seen[1]).toEqual(expect.arrayContaining(["bash", "read_file", "write_file"]));

    const folder = join(dataDir, "code", "scratch", id);
    expect(readFileSync(join(folder, "input", "subscriptions.csv"), "utf8")).toContain("Starter,1284");
    expect(readFileSync(join(folder, "output", "summary.txt"), "utf8")).toBe("Starter lost the most\n");

    const conversation = await call("GET", `/api/conversations/${id}`);
    expect(conversation.body.conversation).toMatchObject({ kind: "code" });
    const session = await call("GET", `/api/code/sessions/${id}`);
    expect(session.body.session).toMatchObject({
      scratch: true,
      isGit: false,
      permissionMode: "edits",
      workPath: folder,
    });
    const messages = conversation.body.messages as { role: string; parts: { type: string; status?: string }[] }[];
    const tools = messages.flatMap((message) => message.parts.filter((part) => part.type === "tool"));
    expect(tools.map((part) => part.status)).toEqual(["done", "done"]);
    expect((await call("GET", "/api/code/folders")).body.folders).toEqual([]);
  });

  it("keeps every chat tool on later turns when the model runs on a Claude plan", async () => {
    const { engine, database, call } = await setup();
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
      position: 1,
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
    const plan = { connectionId: "con_claude_plan", modelId: "claude-sonnet-5-5" };
    const created = await call("POST", "/api/conversations", { kind: "chat", model: plan });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const { adapter, seen } = scripted([
      (request) =>
        request.pendingRounds.length === 0 && !request.tools.some((tool) => tool.name === "bash")
          ? [
              { type: "tool_call", call: { id: "call_1", name: "start_code_work", input: { reason: "read a PDF" } } },
              { type: "stop", reason: "tool_calls" },
            ]
          : [
              { type: "text", text: "Done." },
              { type: "stop", reason: "end" },
            ],
      () => [
        { type: "text", text: "Done." },
        { type: "stop", reason: "end" },
      ],
    ]);
    engine.services.runner.addAdapterResolver(async () => adapter);

    await engine.services.chat.send(id, {
      text: "Read the contract in the attached PDF.",
      attachmentIds: [],
      model: plan,
      tools: { webSearch: false, research: false },
    });
    await finished(engine, id);
    const firstTurnRounds = seen.length;

    await engine.services.chat.send(id, {
      text: "Read the new messages again and update it.",
      attachmentIds: [],
      model: plan,
      tools: { webSearch: false, research: false },
    });
    await finished(engine, id);

    expect(seen.length).toBeGreaterThan(firstTurnRounds);
    const laterTurn = seen[firstTurnRounds] ?? [];
    expect(laterTurn).toContain("browser");
    expect(laterTurn).toEqual(expect.arrayContaining(["bash", "read_file", "write_file"]));
  });

  it("refuses the file tools until the folder exists", async () => {
    const { engine, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const { adapter } = scripted([
      () => [
        { type: "tool_call", call: { id: "call_1", name: "bash", input: { command: "ls" } } },
        { type: "stop", reason: "tool_calls" },
      ],
      () => [{ type: "stop", reason: "end" }],
    ]);
    engine.services.runner.addAdapterResolver(async () => adapter);
    await engine.services.chat.send(id, {
      text: "List the files",
      attachmentIds: [],
      model,
      tools: { webSearch: false, research: false },
    });
    await finished(engine, id);

    const conversation = await call("GET", `/api/conversations/${id}`);
    expect(conversation.body.conversation).toMatchObject({ kind: "chat" });
    const messages = conversation.body.messages as { parts: { type: string; status?: string }[] }[];
    const tools = messages.flatMap((message) => message.parts.filter((part) => part.type === "tool"));
    expect(tools.map((part) => part.status)).toEqual(["error"]);
  });

  it("opens the folder in the permission mode it is given, so an agent working alone runs its scripts", async () => {
    const { engine, database, call } = await setup();
    const place = codePlace({ config: engine.config, workspace: localWorkspace });
    if (!place) throw new Error("no place");
    const open = async (permissionMode?: () => Promise<"auto" | "edits">) => {
      const created = await call("POST", "/api/conversations", { kind: "chat", model });
      const id = String((created.body.conversation as Record<string, unknown>).id);
      const scratch = new ScratchFolders({
        repository: engine.services.repository,
        files: engine.services.files,
        store: new CodeStore(database.db),
        place,
        allowed: async () => true,
        ...(permissionMode ? { permissionMode } : {}),
      });
      return (await scratch.start(id)).permissionMode;
    };
    expect(await open()).toBe("edits");
    expect(await open(async () => "auto")).toBe("auto");
    expect(await open(() => Promise.reject(new Error("company unreachable")))).toBe("edits");
  });

  it("reads the output files changed since a moment, within the limits", async () => {
    const { engine, database, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const place = codePlace({ config: engine.config, workspace: localWorkspace });
    if (!place) throw new Error("no place");
    const scratch = new ScratchFolders({
      repository: engine.services.repository,
      files: engine.services.files,
      store: new CodeStore(database.db),
      place,
      allowed: async () => true,
    });
    const limits = { maxFiles: 2, maxFileBytes: 10, maxTotalBytes: 12 };
    expect(await scratch.outputFilesSince(id, 0, limits)).toEqual([]);
    const row = await scratch.start(id);
    const output = join(row.workPath, "output");
    writeFileSync(join(output, "old.txt"), "old");
    utimesSync(join(output, "old.txt"), new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
    writeFileSync(join(output, "b-report.csv"), "a,b\n1,2");
    writeFileSync(join(output, "a-chart.png"), "png");
    writeFileSync(join(output, "huge.bin"), "x".repeat(11));
    writeFileSync(join(output, "c-extra.txt"), "extra");
    const since = Date.parse("2026-06-01T00:00:00Z");
    const files = await scratch.outputFilesSince(id, since, limits);
    expect(files.map((file) => [file.name, file.mime, Buffer.from(file.bytes).toString()])).toEqual([
      ["a-chart.png", "image/png", "png"],
      ["b-report.csv", "text/csv", "a,b\n1,2"],
    ]);
  });

  it("still sends the other output files when one cannot be read, and logs it", async () => {
    const { engine, database, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const host = {
      ...localWorkspace,
      files: {
        ...localWorkspace.files,
        readFile: (path: string, options?: { maxBytes?: number }) =>
          path.endsWith("broken.mp4")
            ? Promise.reject(new Error("too_large"))
            : localWorkspace.files.readFile(path, options),
      },
    };
    const place = codePlace({ config: engine.config, workspace: host });
    if (!place) throw new Error("no place");
    const scratch = new ScratchFolders({
      repository: engine.services.repository,
      files: engine.services.files,
      store: new CodeStore(database.db),
      place,
      allowed: async () => true,
    });
    const row = await scratch.start(id);
    writeFileSync(join(row.workPath, "output", "broken.mp4"), "video");
    writeFileSync(join(row.workPath, "output", "post.json"), "{}");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const files = await scratch.outputFilesSince(id, 0, { maxFiles: 5, maxFileBytes: 100, maxTotalBytes: 100 });
    expect(files.map((file) => file.name)).toEqual(["post.json"]);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("broken.mp4"));
    logged.mockRestore();
  });

  it("copies files attached later once, and deletes the folder when the chat is gone", async () => {
    const { dataDir, engine, database, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const place = codePlace({ config: engine.config, workspace: localWorkspace });
    if (!place) throw new Error("no place");
    const scratch = new ScratchFolders({
      repository: engine.services.repository,
      files: engine.services.files,
      store: new CodeStore(database.db),
      place,
      allowed: async () => true,
    });
    await scratch.start(id);
    const folder = join(dataDir, "code", "scratch", id);
    expect(existsSync(join(folder, "output"))).toBe(true);

    const report = await engine.services.files.save({
      name: "../report.pdf",
      mime: "application/pdf",
      bytes: Buffer.from("%PDF-1.7"),
    });
    await engine.services.repository.insertMessage({
      conversationId: id,
      seq: 1,
      role: "user",
      parts: [{ type: "attachment", fileId: report.id, name: "../report.pdf", mime: "application/pdf", size: 8 }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    expect(await scratch.copyAttachments(id)).toEqual(["report.pdf"]);
    expect(await scratch.copyAttachments(id)).toEqual([]);
    expect(await scratch.inputFiles(id)).toEqual(["report.pdf"]);

    expect(await scratch.sweep()).toBe(0);
    await call("DELETE", `/api/conversations/${id}`);
    expect(await scratch.sweep()).toBe(1);
    expect(existsSync(folder)).toBe(false);
    expect(await new CodeStore(database.db).get(id)).toBeNull();
  });

  it("copies the files a connector saved, and not the files the assistant made", async () => {
    const { engine, database, call } = await setup();
    const created = await call("POST", "/api/conversations", { kind: "chat", model });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const other = await call("POST", "/api/conversations", { kind: "chat", model });
    const otherId = String((other.body.conversation as Record<string, unknown>).id);
    const place = codePlace({ config: engine.config, workspace: localWorkspace });
    if (!place) throw new Error("no place");
    const scratch = new ScratchFolders({
      repository: engine.services.repository,
      files: engine.services.files,
      store: new CodeStore(database.db),
      place,
      allowed: async () => true,
    });
    const save = async (name: string, mime: string) => {
      const file = await engine.services.files.save({ name, mime, bytes: Buffer.from("region,total\nnorth,10\n") });
      return { type: "attachment" as const, fileId: file.id, name: file.name, mime: file.mime, size: file.size };
    };
    const pipeline = { ...(await save("pipeline.csv", "text/csv")), origin: "connector" as const };
    const chart = await save("chart.png", "image/png");
    await engine.services.repository.insertMessage({
      conversationId: id,
      seq: 1,
      role: "assistant",
      parts: [pipeline, chart],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    await scratch.start(id);
    expect(await scratch.inputFiles(id)).toEqual(["pipeline.csv"]);

    const leads = { ...(await save("leads.csv", "text/csv")), origin: "connector" as const };
    expect(await scratch.copyAttachment(id, leads)).toBe("leads.csv");
    expect(await scratch.inputFiles(id)).toEqual(["leads.csv", "pipeline.csv"]);
    expect(await scratch.copyAttachment(otherId, leads)).toBeNull();
  });

  it("names copied files safely and never overwrites a different file with the same name", () => {
    expect(scratchFileName("../../etc/passwd", new Set())).toBe("passwd");
    expect(scratchFileName(".env", new Set())).toBe("env");
    expect(scratchFileName("", new Set())).toBe("file");
    expect(scratchFileName("sales.csv", new Set(["sales.csv"]))).toBe("sales (2).csv");
    expect(scratchFileName("sales.csv", new Set(["sales.csv", "sales (2).csv"]))).toBe("sales (3).csv");
  });
});

describe("files from the chat's folder", () => {
  async function scratchChat(incognito = false) {
    const context = await setup();
    const created = await context.call("POST", "/api/conversations", { kind: "chat", model, incognito });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const place = codePlace({ config: context.engine.config, workspace: localWorkspace });
    if (!place) throw new Error("no place");
    await new ScratchFolders({
      repository: context.engine.services.repository,
      files: context.engine.services.files,
      store: new CodeStore(context.database.db),
      place,
      allowed: async () => true,
    }).start(id);
    const folder = join(context.dataDir, "code", "scratch", id);
    writeFileSync(join(folder, "output", "churn by plan.csv"), "plan,lost\nStarter,1284\n");
    const token = await context.engine.auth.createSession();
    const raw = (path: string) =>
      context.engine.app.request(`http://127.0.0.1:4310${path}`, {
        headers: { host: "127.0.0.1:4310", cookie: `${context.engine.auth.cookieName()}=${token}` },
      });
    return { ...context, id, folder, raw };
  }

  it("downloads a file as an attachment and saves it to Files", async () => {
    const { engine, call, id, raw } = await scratchChat();
    const listed = await call("GET", `/api/code/sessions/${id}/files?path=output`);
    expect(listed.body.entries).toMatchObject([{ name: "churn by plan.csv", path: "output/churn by plan.csv" }]);

    const download = await raw(
      `/api/code/sessions/${id}/download?path=${encodeURIComponent("output/churn by plan.csv")}`,
    );
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(download.headers.get("content-disposition")).toContain("attachment;");
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await download.text()).toBe("plan,lost\nStarter,1284\n");

    const outside = await raw(`/api/code/sessions/${id}/download?path=${encodeURIComponent("../../moss.db")}`);
    expect(outside.status).toBe(400);

    const saved = await call("POST", `/api/code/sessions/${id}/save-file`, { path: "output/churn by plan.csv" });
    expect(saved.status).toBe(201);
    expect(saved.body.file).toMatchObject({ name: "churn by plan.csv", mime: "text/csv", size: 23 });
    expect(saved.body.file).not.toHaveProperty("storagePath");
    const library = await engine.services.files.library({ limit: 10 });
    expect(library.map((file) => file.name)).toContain("churn by plan.csv");
  });

  it("plays a video in the chat, whole or in the parts a player asks for", async () => {
    const { engine, folder, id } = await scratchChat();
    writeFileSync(join(folder, "output", "launch.mp4"), "0123456789");
    const token = await engine.auth.createSession();
    const media = (path: string, range?: string) =>
      engine.app.request(`http://127.0.0.1:4310/api/code/sessions/${id}/media?path=${encodeURIComponent(path)}`, {
        headers: {
          host: "127.0.0.1:4310",
          cookie: `${engine.auth.cookieName()}=${token}`,
          ...(range ? { range } : {}),
        },
      });
    const whole = await media("output/launch.mp4");
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("video/mp4");
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("content-disposition")).toContain("inline;");
    expect(whole.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await whole.text()).toBe("0123456789");

    const part = await media("output/launch.mp4", "bytes=2-5");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(part.headers.get("content-length")).toBe("4");
    expect(await part.text()).toBe("2345");

    expect((await media("output/launch.mp4", "bytes=50-")).status).toBe(416);
    expect((await media("output/churn by plan.csv")).status).toBe(400);
    expect((await media("../../moss.mp4")).status).toBe(400);
    expect((await media("output/none.mp4")).status).toBe(404);
  });

  it("keeps an incognito chat's files out of Files and out of projects", async () => {
    const { call, id } = await scratchChat(true);
    const saved = await call("POST", `/api/code/sessions/${id}/save-file`, { path: "output/churn by plan.csv" });
    expect(saved).toMatchObject({ status: 403, body: { error: "incognito" } });
    const moved = await call("POST", `/api/code/sessions/${id}/move-to-project`, {
      projectId: "prj_1",
      name: "Churn analysis",
    });
    expect(moved).toMatchObject({ status: 403, body: { error: "incognito" } });
  });

  it("moves the work into a project, folder and chat together", async () => {
    const { base, call, id, folder } = await scratchChat();
    const project = await call("POST", "/api/projects", { name: "Churn analysis" });
    const projectId = String((project.body.project as Record<string, unknown>).id);
    const target = join(base, "Documents", brand.slug, "Churn analysis");
    mkdirSync(join(base, "Documents"), { recursive: true });

    const moved = await call("POST", `/api/code/sessions/${id}/move-to-project`, {
      projectId,
      name: "Churn analysis",
      path: target,
    });
    expect(moved.status).toBe(200);
    expect(moved.body.session).toMatchObject({ scratch: false, workPath: target, folderPath: target });
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(target, "output", "churn by plan.csv"), "utf8")).toContain("Starter");
    expect((await call("GET", `/api/conversations/${id}`)).body.conversation).toMatchObject({ projectId });
    expect((await call("GET", `/api/code/projects/${projectId}/folder`)).body.folder).toMatchObject({ path: target });

    const again = await call("POST", `/api/code/sessions/${id}/move-to-project`, { projectId, name: "Other" });
    expect(again.status).toBe(404);
  });

  it("refuses to move onto a folder that already exists", async () => {
    const { base, call, id, folder } = await scratchChat();
    const taken = join(base, "taken");
    mkdirSync(taken);
    const moved = await call("POST", `/api/code/sessions/${id}/move-to-project`, {
      projectId: "prj_1",
      name: "Churn analysis",
      path: taken,
    });
    expect(moved).toMatchObject({ status: 409, body: { error: "destination_taken" } });
    expect(existsSync(folder)).toBe(true);
  });

  it("turns a project name into a safe folder name", () => {
    expect(projectFolderName("Churn: Q3/Q4 ")).toBe("Churn Q3 Q4");
    expect(projectFolderName("..hidden")).toBe("hidden");
    expect(projectFolderName("   ")).toBe("Project");
  });
});

describe("the chat's folder on the cloud computer", () => {
  it("lives under the work root, sends files over the workbench limit in parts and moves next to the other folders", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-scratch-cloud-")));
    const root = join(base, "work");
    mkdirSync(root);
    const socketPath = join(base, "w.sock");
    const server = createWorkbenchServer({ root, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: root } });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    const workspace = workbenchWorkspace(new WorkbenchClient({ socketPath }));
    const { engine, database, call, close } = await startTestEngine(join(base, "data"), { workspace, workRoot: root });
    cleanups.push(async () => {
      await close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(base, { recursive: true, force: true });
    });
    const created = await call("POST", "/api/conversations", { kind: "chat" });
    const id = String((created.body.conversation as Record<string, unknown>).id);
    const place = codePlace({ config: engine.config, workspace });
    if (!place) throw new Error("no place");
    await new ScratchFolders({
      repository: engine.services.repository,
      files: engine.services.files,
      store: new CodeStore(database.db),
      place,
      allowed: async () => true,
    }).start(id);
    const folder = join(root, ".moss", "scratch", id);
    expect(existsSync(join(folder, "input"))).toBe(true);
    writeFileSync(join(folder, "output", "video.bin"), Buffer.alloc(17 * 1024 * 1024));

    const token = await engine.auth.createSession();
    const fetchOutput = (name: string) =>
      engine.app.request(
        `http://127.0.0.1:4310/api/code/sessions/${id}/download?path=${encodeURIComponent(`output/${name}`)}`,
        { headers: { host: "127.0.0.1:4310", cookie: `${engine.auth.cookieName()}=${token}` } },
      );
    const video = await fetchOutput("video.bin");
    expect(video.status).toBe(200);
    expect((await video.arrayBuffer()).byteLength).toBe(17 * 1024 * 1024);
    const big = Buffer.alloc(31 * 1024 * 1024);
    big.write("the end", big.length - 7);
    writeFileSync(join(folder, "output", "big.bin"), big);
    const download = await fetchOutput("big.bin");
    expect(download.status).toBe(200);
    expect(download.headers.get("content-length")).toBe(String(big.length));
    const received = Buffer.from(await download.arrayBuffer());
    expect(received.length).toBe(big.length);
    expect(received.subarray(-7).toString()).toBe("the end");
    const tooBig = await call("POST", `/api/code/sessions/${id}/save-file`, { path: "output/big.bin" });
    expect(tooBig).toMatchObject({ status: 413, body: { error: "too_large" } });

    const project = await call("POST", "/api/projects", { name: "Churn analysis" });
    const projectId = String((project.body.project as Record<string, unknown>).id);
    const moved = await call("POST", `/api/code/sessions/${id}/move-to-project`, {
      projectId,
      name: "Churn analysis",
      path: "/somewhere/else",
    });
    expect(moved.status).toBe(200);
    expect(moved.body.session).toMatchObject({ scratch: false, workPath: join(root, "Churn analysis") });
    expect(existsSync(join(root, "Churn analysis", "output", "big.bin"))).toBe(true);
    expect(existsSync(folder)).toBe(false);
  });
});

describe("the code work instructions", () => {
  it("tell an agent working alone what is refused, and leave a person's chat as it was", () => {
    expect(scratchInstructions({ autonomous: true })).toContain(autonomousScratchLine);
    expect(scratchInstructions()).not.toContain(autonomousScratchLine);
  });
});
