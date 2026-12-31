import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { DriveRole } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { DriveClient } from "./client.ts";
import { DriveEditor, maxEditableBytes } from "./edit.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";
import { DriveSaver } from "./save.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type Drive = {
  version: number;
  role: DriveRole | null;
  kind: "artifact" | "conversation";
  size: number | null;
  pages: Map<string, Uint8Array<ArrayBuffer>>;
  pushed: { baseVersion: number; sha256: string }[];
};

async function setup() {
  current = await testEngine();
  const { engine } = current;
  const first = new TextEncoder().encode("<h1>Seat forecast</h1>");
  const drive: Drive = {
    version: 7,
    role: "editor",
    kind: "artifact",
    size: null,
    pages: new Map([[digest(first), first]]),
    pushed: [],
  };
  let latest = digest(first);
  const item = () => ({
    id: "item_forecast_1",
    kind: drive.kind,
    title: "Seat forecast model",
    parentId: null,
    ownerId: "person_bruno_01",
    ownerName: "Bruno Sato",
    teamFolder: false,
    currentVersion: drive.version,
    access: { owner: false, role: drive.role },
    starred: false,
    createdAt: "2026-11-20T12:00:00.000Z",
    updatedAt: "2026-11-25T12:00:00.000Z",
    trashedAt: null,
  });
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace("/drive/api", "");
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : "";
      if (method === "PUT" && path.startsWith("/blobs/")) {
        const bytes = new Uint8Array(init?.body as Uint8Array);
        drive.pages.set(digest(bytes), bytes);
        return Response.json({ sha256: digest(bytes), size: bytes.byteLength }, { status: 201 });
      }
      if (path === "/items/item_forecast_1") return Response.json(item());
      if (path === `/items/item_forecast_1/versions/${drive.version}`) {
        const bytes = drive.pages.get(latest) ?? first;
        return Response.json({
          itemId: "item_forecast_1",
          number: drive.version,
          authorId: "person_bruno_01",
          manifest: {
            kind: "artifact",
            artifactKind: "html",
            language: null,
            content: {
              sha256: latest,
              size: drive.size ?? bytes.byteLength,
              mediaType: "text/html",
              name: "index.html",
            },
          },
          createdAt: "2026-11-25T12:00:00.000Z",
        });
      }
      if (path.startsWith("/items/item_forecast_1/blobs/")) {
        const bytes = drive.pages.get(path.split("/").pop() ?? "");
        return bytes ? new Response(bytes) : Response.json({ error: "not_found" }, { status: 404 });
      }
      if (method === "POST" && path === "/items/item_forecast_1/versions") {
        const sent = JSON.parse(body) as { baseVersion: number; manifest: { content: { sha256: string } } };
        drive.pushed.push({ baseVersion: sent.baseVersion, sha256: sent.manifest.content.sha256 });
        if (sent.baseVersion !== drive.version) return Response.json({ error: "version_conflict" }, { status: 409 });
        drive.version += 1;
        latest = sent.manifest.content.sha256;
        return Response.json(item(), { status: 201 });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const links = new DriveLinks(engine.database.db);
  const artifacts = new ArtifactRepository(engine.database.db);
  const saver = new DriveSaver({
    client,
    links,
    chats: engine.services.repository,
    artifacts,
    files: engine.services.files,
  });
  const nudged: string[] = [];
  const editor = new DriveEditor({
    client,
    links,
    chats: engine.services.repository,
    artifacts,
    files: engine.services.files,
    saver,
    nudge: (artifactId) => nudged.push(artifactId),
  });
  const routes = driveRoutes(client, { links, saver, editor });
  const sync = (artifactId: string) =>
    saver.save({ kind: "artifact", id: artifactId, parentId: null, includeAttachments: true }, { onlyIfChanged: true });
  const edit = async (artifactId: string) =>
    (await (await routes.request(`/edits/${artifactId}`)).json()) as { edit: Record<string, unknown> | null };
  const someoneSaves = (html: string) => {
    const bytes = new TextEncoder().encode(html);
    drive.pages.set(digest(bytes), bytes);
    latest = digest(bytes);
    drive.version += 1;
  };
  const resolve = async (artifactId: string, choice: string) =>
    routes.request(`/edits/${artifactId}/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ choice }),
    });
  return { engine, drive, routes, artifacts, links, sync, edit, nudged, someoneSaves, resolve };
}

describe("editing a Drive artifact in this Pólen", () => {
  it("opens the current version in a new chat, linked so each change goes up as the next Drive version", async () => {
    const { engine, drive, routes, artifacts, sync, edit, nudged } = await setup();
    const opened = await routes.request("/items/item_forecast_1/edit", { method: "POST" });
    expect(opened.status).toBe(201);
    const { conversationId, artifactId } = (await opened.json()) as { conversationId: string; artifactId: string };
    expect((await engine.services.repository.getConversation(conversationId))?.title).toBe("Seat forecast model");
    expect(await artifacts.version(artifactId, 1)).toMatchObject({ content: "<h1>Seat forecast</h1>" });
    expect((await edit(artifactId)).edit).toEqual({
      itemId: "item_forecast_1",
      artifactId,
      driveVersion: 7,
      state: "saved",
      error: null,
      versions: [{ local: 1, drive: 7 }],
    });

    await artifacts.addVersion(artifactId, { content: "<h1>Seat forecast</h1><input type=range>" });
    expect((await edit(artifactId)).edit).toMatchObject({ state: "saving", driveVersion: 7 });
    expect(nudged).toEqual([artifactId]);
    await sync(artifactId);
    expect(drive.pushed).toEqual([{ baseVersion: 7, sha256: expect.any(String) }]);
    expect((await edit(artifactId)).edit).toMatchObject({
      state: "saved",
      driveVersion: 8,
      versions: [
        { local: 2, drive: 8 },
        { local: 1, drive: 7 },
      ],
    });

    const again = await routes.request("/items/item_forecast_1/edit", { method: "POST" });
    expect(await again.json()).toEqual({ conversationId, artifactId });
  });

  it("opens a fresh copy when the person deleted the one this computer had", async () => {
    const { routes, artifacts, edit } = await setup();
    const first = (await (await routes.request("/items/item_forecast_1/edit", { method: "POST" })).json()) as {
      artifactId: string;
    };
    await artifacts.remove(first.artifactId);
    const second = await routes.request("/items/item_forecast_1/edit", { method: "POST" });
    expect(second.status).toBe(201);
    const { artifactId } = (await second.json()) as { artifactId: string };
    expect(artifactId).not.toBe(first.artifactId);
    expect((await edit(artifactId)).edit).toMatchObject({ state: "saved", versions: [{ local: 1, drive: 7 }] });
    expect((await edit(first.artifactId)).edit).toBeNull();
  });

  it("keeps the change in the copy when the document is open for live editing", async () => {
    const { routes, artifacts, links, edit } = await setup();
    const { artifactId } = (await (await routes.request("/items/item_forecast_1/edit", { method: "POST" })).json()) as {
      artifactId: string;
    };
    await artifacts.addVersion(artifactId, { content: "<h1>Mine</h1>" });
    await links.markFailed("artifact", artifactId, "room_live");
    expect((await edit(artifactId)).edit).toMatchObject({ state: "live", driveVersion: 7, error: "room_live" });
  });

  it("marks the edit as a conflict when someone else saved first, and saves mine on top when the person picks it", async () => {
    const { drive, routes, artifacts, links, sync, edit, someoneSaves, resolve } = await setup();
    const { artifactId } = (await (await routes.request("/items/item_forecast_1/edit", { method: "POST" })).json()) as {
      artifactId: string;
    };
    someoneSaves("<h1>Lia's renewals</h1>");
    await artifacts.addVersion(artifactId, { content: "<h1>Mine</h1>" });
    expect(await sync(artifactId)).toMatchObject({ ok: false, error: "version_conflict" });
    await links.markFailed("artifact", artifactId, "version_conflict");
    expect((await edit(artifactId)).edit).toMatchObject({
      state: "conflict",
      driveVersion: 7,
      error: "version_conflict",
    });

    const saved = await resolve(artifactId, "save_mine");
    expect(await saved.json()).toEqual({
      edit: {
        itemId: "item_forecast_1",
        artifactId,
        driveVersion: 9,
        state: "saved",
        error: null,
        versions: [
          { local: 2, drive: 9 },
          { local: 1, drive: 7 },
        ],
      },
    });
    expect(drive.pushed.map((push) => push.baseVersion)).toEqual([7, 8]);
    expect(new TextDecoder().decode(drive.pages.get(drive.pushed[1]?.sha256 ?? ""))).toBe("<h1>Mine</h1>");
  });

  it("brings the Drive's version in as the next local version when the person keeps it", async () => {
    const { drive, routes, artifacts, links, edit, someoneSaves, resolve } = await setup();
    const { artifactId } = (await (await routes.request("/items/item_forecast_1/edit", { method: "POST" })).json()) as {
      artifactId: string;
    };
    someoneSaves("<h1>Lia's renewals</h1>");
    await artifacts.addVersion(artifactId, { content: "<h1>Mine</h1>" });
    await links.markFailed("artifact", artifactId, "version_conflict");

    const kept = await resolve(artifactId, "keep_drive");
    expect(await kept.json()).toMatchObject({
      edit: {
        state: "saved",
        driveVersion: 8,
        error: null,
        versions: [
          { local: 3, drive: 8 },
          { local: 1, drive: 7 },
        ],
      },
    });
    expect(await artifacts.version(artifactId, 3)).toMatchObject({ content: "<h1>Lia's renewals</h1>" });
    expect(drive.pushed).toEqual([]);
    expect((await edit(artifactId)).edit).toMatchObject({ state: "saved", driveVersion: 8 });
    expect((await resolve(artifactId, "merge")).status).toBe(400);
    expect((await resolve("art_not_linked_01", "keep_drive")).status).toBe(404);
  });

  it("follows the Drive when the copy has nothing of its own, and leaves a copy with changes alone", async () => {
    const { drive, routes, artifacts, links, someoneSaves } = await setup();
    const { artifactId } = (await (await routes.request("/items/item_forecast_1/edit", { method: "POST" })).json()) as {
      artifactId: string;
    };
    const follow = async (id: string) => routes.request(`/edits/${id}/follow`, { method: "POST" });

    expect(await (await follow(artifactId)).json()).toMatchObject({ edit: { state: "saved", driveVersion: 7 } });
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(1);

    someoneSaves("<h1>Typed in the room</h1>");
    expect(await (await follow(artifactId)).json()).toMatchObject({
      edit: {
        state: "saved",
        driveVersion: 8,
        versions: [
          { local: 2, drive: 8 },
          { local: 1, drive: 7 },
        ],
      },
    });
    expect(await artifacts.version(artifactId, 2)).toMatchObject({ content: "<h1>Typed in the room</h1>" });

    someoneSaves("<h1>Lia's renewals</h1>");
    await artifacts.addVersion(artifactId, { content: "<h1>Mine</h1>" });
    expect(await (await follow(artifactId)).json()).toMatchObject({ edit: { state: "saving", driveVersion: 8 } });
    await links.markFailed("artifact", artifactId, "room_live");
    expect(await (await follow(artifactId)).json()).toMatchObject({ edit: { state: "live", driveVersion: 8 } });
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(3);
    expect(await artifacts.version(artifactId, 3)).toMatchObject({ content: "<h1>Mine</h1>" });
    expect(drive.pushed).toEqual([]);
    expect(await artifacts.addVersion(artifactId, { content: "<h1>Late</h1>", afterVersion: 2 })).toBeNull();
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(3);
    expect((await follow("art_not_linked_01")).status).toBe(404);
  });

  it("refuses people who cannot edit, items that are not artifacts, and files too big to open", async () => {
    const { drive, routes, edit } = await setup();
    drive.role = "commenter";
    expect(await (await routes.request("/items/item_forecast_1/edit", { method: "POST" })).json()).toEqual({
      error: "not_editable",
    });
    drive.role = "editor";
    drive.kind = "conversation";
    expect((await routes.request("/items/item_forecast_1/edit", { method: "POST" })).status).toBe(409);
    drive.kind = "artifact";
    drive.size = maxEditableBytes + 1;
    expect((await routes.request("/items/item_forecast_1/edit", { method: "POST" })).status).toBe(413);
    expect((await routes.request("/items/..%2Fadmin/edit", { method: "POST" })).status).toBe(404);
    expect((await edit("art_not_linked_01")).edit).toBeNull();
  });
});
