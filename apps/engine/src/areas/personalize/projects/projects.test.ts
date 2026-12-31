import { describe, expect, it } from "vitest";
import { ChatRepository } from "../../../chat/repository.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { SettingsService } from "../../../settings/service.ts";
import { ConnectorManager } from "../connectors/manager.ts";
import { PendingSignIns } from "../connectors/oauth.ts";
import { connectorRoutes } from "../connectors/routes.ts";
import { ConnectorStore } from "../connectors/store.ts";
import { memoryRoutes } from "../memory/routes.ts";
import { MemoryStore } from "../memory/store.ts";
import { ProjectSettingsStore } from "./store.ts";

async function setup() {
  const { db } = await openDatabase({ memory: true });
  const store = new ConnectorStore(db);
  const projects = new ProjectSettingsStore(db);
  const keys = new MemoryKeyStore();
  const pending = new PendingSignIns();
  const manager = new ConnectorManager({ store, keys, mode: "local", pending });
  const connectors = connectorRoutes({
    store,
    manager,
    projects,
    keys,
    pending,
    mode: "local",
    fallbackOrigin: () => "http://127.0.0.1:0",
  });
  const memory = memoryRoutes(new MemoryStore({ db, settings: new SettingsService(db) }), projects);
  const drive = await store.create({
    name: "Drive",
    transport: "http",
    url: "https://drive.example.com/mcp",
    command: null,
    args: [],
    envNames: [],
    catalogId: null,
  });
  const put = (app: typeof connectors, path: string, body: unknown) =>
    app.request(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { db, projects, connectors, memory, drive, put };
}

describe("project connectors and memory", () => {
  it("starts with every connector and shared memory", async () => {
    const { connectors, memory } = await setup();

    expect(await (await connectors.request("/projects/prj_1")).json()).toEqual({ connectorIds: null });
    expect(await (await memory.request("/projects/prj_1")).json()).toEqual({ scope: "shared" });
  });

  it("saves the project's connectors, drops unknown ones and forgets a removed connector", async () => {
    const { connectors, drive, put } = await setup();

    const saved = await put(connectors, "/projects/prj_1", { connectorIds: [drive.id, "mcp_gone", drive.id] });
    expect(await saved.json()).toEqual({ connectorIds: [drive.id] });

    await connectors.request(`/${drive.id}`, { method: "DELETE" });
    expect(await (await connectors.request("/projects/prj_1")).json()).toEqual({ connectorIds: [] });

    await put(connectors, "/projects/prj_1", { connectorIds: null });
    expect(await (await connectors.request("/projects/prj_1")).json()).toEqual({ connectorIds: null });
  });

  it("keeps the memory mode apart from the connectors", async () => {
    const { connectors, memory, drive, put } = await setup();
    await put(connectors, "/projects/prj_1", { connectorIds: [drive.id] });

    const saved = await put(memory, "/projects/prj_1", { scope: "project" });

    expect(await saved.json()).toEqual({ scope: "project" });
    expect(await (await connectors.request("/projects/prj_1")).json()).toEqual({ connectorIds: [drive.id] });
  });

  it("refuses a malformed project id or body", async () => {
    const { connectors, memory, put } = await setup();

    expect((await connectors.request("/projects/..%2Fetc")).status).toBe(400);
    expect((await put(memory, "/projects/prj_1", { scope: "everyone" })).status).toBe(400);
  });

  it("finds the settings of a chat through its project", async () => {
    const { db, projects } = await setup();
    const repository = new ChatRepository(db);
    await projects.setMemoryScope("prj_1", "project");
    const inside = await repository.createConversation({ kind: "chat", projectId: "prj_1", model: null, effort: null });
    const outside = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const lookup = projects.lookup(repository);

    expect(await lookup(inside.id)).toEqual({ projectId: "prj_1", connectorIds: null, memoryScope: "project" });
    expect(await lookup(outside.id)).toBeNull();
  });
});
