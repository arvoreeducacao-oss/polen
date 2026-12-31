import { afterEach, describe, expect, it } from "vitest";
import { maxArtifactDataValueBytes } from "@polen/shared";
import { ArtifactDataStore } from "../work/artifacts/data.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveClient } from "./client.ts";
import { DriveItemData, driveItemDataPrefix } from "./item-data.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup() {
  current = await testEngine();
  const db = current.engine.database.db;
  const seen: string[] = [];
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request) => {
      seen.push(new URL(String(input)).pathname);
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const links = new DriveLinks(db);
  const artifacts = new ArtifactRepository(db);
  const data = new ArtifactDataStore(db);
  const itemData = new DriveItemData({ data, links, artifacts });
  const routes = driveRoutes(client, { links, saver: null, itemData });
  return { routes, seen, links, artifacts, data, itemData };
}

const put = (value: unknown) => ({
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ value }),
});

describe("the person's own data of a Drive artifact, through the engine", () => {
  it("keeps the data of someone else's artifact under the Drive item, in the person's own engine", async () => {
    const { routes, seen, data } = await setup();
    expect((await routes.request("/items/item_queue_0001/data/filters")).status).toBe(404);
    const written = await routes.request("/items/item_queue_0001/data/filters", put({ owner: "me" }));
    expect(written.status).toBe(204);
    const read = await routes.request("/items/item_queue_0001/data/filters");
    expect(await read.json()).toEqual({ value: { owner: "me" } });
    expect(await data.read(`${driveItemDataPrefix}item_queue_0001`, "filters")).toEqual({ owner: "me" });
    expect((await routes.request("/items/item_queue_0001/data/filters", { method: "DELETE" })).status).toBe(204);
    expect((await routes.request("/items/item_queue_0001/data/filters")).status).toBe(404);
    expect(seen).toEqual([]);
  });

  it("uses the data of the person's own artifact when the Drive item is linked to it", async () => {
    const { routes, links, artifacts, data, itemData } = await setup();
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      kind: "html",
      title: "Support queue",
      content: "<h1>Queue</h1>",
      language: null,
    });
    await links.put({
      kind: "artifact",
      localId: artifact.id,
      itemId: "item_queue_0002",
      version: 1,
      savedAt: "2026-11-30T12:00:00.000Z",
      includeAttachments: true,
      syncError: null,
      localVersion: "1",
    });
    await data.write(artifact.id, "filters", { owner: "lin" });
    expect(await itemData.ownerOf("item_queue_0002")).toBe(artifact.id);
    expect(await (await routes.request("/items/item_queue_0002/data/filters")).json()).toEqual({
      value: { owner: "lin" },
    });
    await routes.request("/items/item_queue_0002/data/view", put("board"));
    expect(await data.read(artifact.id, "view")).toBe("board");
  });

  it("checks the key and the size of the value", async () => {
    const { routes } = await setup();
    expect((await routes.request("/items/item_queue_0001/data/bad%20key")).status).toBe(400);
    expect((await routes.request("/items/not%20an%20id/data/filters")).status).toBe(400);
    const big = await routes.request("/items/item_queue_0001/data/filters", put("x".repeat(maxArtifactDataValueBytes)));
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "value_too_large" });
  });

  it("answers not_connected without a company Drive", async () => {
    current = await testEngine();
    const db = current.engine.database.db;
    const links = new DriveLinks(db);
    const itemData = new DriveItemData({
      data: new ArtifactDataStore(db),
      links,
      artifacts: new ArtifactRepository(db),
    });
    const routes = driveRoutes(null, { links, saver: null, itemData });
    const response = await routes.request("/items/item_queue_0001/data/filters");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "not_connected" });
  });
});
