import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveClient } from "./client.ts";
import { DriveLinks } from "./links.ts";
import { OfflineCopies, maxOfflineBlobBytes } from "./offline.ts";
import { driveRoutes } from "./routes.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const page = new TextEncoder().encode("<h1>Pricing calculator</h1>");
const sha = createHash("sha256").update(page).digest("hex");
const big = new Uint8Array(maxOfflineBlobBytes + 1);
const bigSha = createHash("sha256").update(big).digest("hex");

const item = (id: string, title: string): DriveItem => ({
  id,
  kind: "artifact",
  title,
  parentId: null,
  ownerId: "person_bruno_01",
  ownerName: "Bruno Sato",
  teamFolder: false,
  currentVersion: 1,
  access: { owner: false, role: "viewer" },
  starred: false,
  createdAt: "2026-11-20T12:00:00.000Z",
  updatedAt: "2026-11-24T12:00:00.000Z",
  trashedAt: null,
});

const version = (itemId: string, blobSha: string, size: number) => ({
  itemId,
  number: 1,
  authorId: "person_bruno_01",
  manifest: {
    kind: "artifact",
    artifactKind: "html",
    language: null,
    content: { sha256: blobSha, size, mediaType: "text/html", name: "index.html" },
  },
  createdAt: "2026-11-24T12:00:00.000Z",
});

type Drive = {
  online: boolean;
  days: number | null;
  gone: Set<string>;
  revoked: boolean;
  adminAuthor: boolean;
};

async function setup() {
  current = await testEngine();
  const drive: Drive = { online: true, days: 7, gone: new Set(), revoked: false, adminAuthor: false };
  let clock = new Date("2026-11-26T12:00:00.000Z");
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request) => {
      if (!drive.online) throw new TypeError("fetch failed");
      const url = new URL(String(input));
      const path = url.pathname.replace("/drive/api", "");
      if (drive.revoked) return Response.json({ error: "device_revoked" }, { status: 401 });
      if (path === "/client-policy") return Response.json({ offlineCopyDays: drive.days });
      if (path === "/me")
        return Response.json({ id: "person_iara_001", email: "iara@northwind.example.com", name: null });
      const id = path.split("/")[2] ?? "";
      if (drive.gone.has(id)) return Response.json({ error: "not_found" }, { status: 404 });
      if (path === "/items/item_pricing_01") return Response.json(item(id, "Pricing calculator"));
      if (path === "/items/item_big_file_1") return Response.json(item(id, "Big export"));
      if (path === "/items/item_pricing_01/versions/1") {
        return Response.json({
          ...version(id, sha, page.byteLength),
          ...(drive.adminAuthor ? { adminAuthorIds: ["person_bruno_01"] } : {}),
        });
      }
      if (path === "/items/item_big_file_1/versions/1") return Response.json(version(id, bigSha, big.byteLength));
      if (path === `/items/item_pricing_01/blobs/${sha}`) return new Response(page);
      if (path === `/items/item_big_file_1/blobs/${bigSha}`) return new Response(big);
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  const offline = new OfflineCopies({ db: current.engine.database.db, client, now: () => clock });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null, offline });
  const open = async (id: string, blobSha: string) => {
    await routes.request(`/items/${id}`);
    await routes.request(`/items/${id}/versions/1`);
    await routes.request(`/items/${id}/blobs/${blobSha}`);
  };
  const later = (days: number) => {
    clock = new Date(clock.getTime() + days * 24 * 60 * 60 * 1000);
  };
  return { routes, drive, offline, open, later };
}

describe("offline copies of Drive items", () => {
  it("keep what the person opened and serve it, read only, while the Drive is out of reach", async () => {
    const { routes, drive, open } = await setup();
    await open("item_pricing_01", sha);
    drive.online = false;

    const kept = await (await routes.request("/items/item_pricing_01")).json();
    expect(kept).toMatchObject({ id: "item_pricing_01", offlineCopyOf: "2026-11-26T12:00:00.000Z" });
    expect(await (await routes.request("/items/item_pricing_01/versions/1")).json()).toMatchObject({ number: 1 });
    const blob = await routes.request(`/items/item_pricing_01/blobs/${sha}`);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(page);
    expect(await (await routes.request("/offline")).json()).toEqual({
      days: 7,
      items: [{ item: expect.objectContaining({ title: "Pricing calculator" }), openedAt: "2026-11-26T12:00:00.000Z" }],
    });
    expect((await routes.request("/items/item_never_seen")).status).toBe(503);
  });

  it("never keep which authors were admins, so a copy cannot open links after the role is gone", async () => {
    const { routes, drive, open } = await setup();
    drive.adminAuthor = true;
    await open("item_pricing_01", sha);
    expect(await (await routes.request("/items/item_pricing_01/versions/1")).json()).toMatchObject({
      adminAuthorIds: ["person_bruno_01"],
    });
    drive.online = false;
    const kept = (await (await routes.request("/items/item_pricing_01/versions/1")).json()) as Record<string, unknown>;
    expect(kept).toMatchObject({ number: 1 });
    expect(kept).not.toHaveProperty("adminAuthorIds");
  });

  it("skip files too big to keep, and let copies go after the company's number of days", async () => {
    const { routes, drive, offline, open, later } = await setup();
    await open("item_pricing_01", sha);
    await open("item_big_file_1", bigSha);
    drive.online = false;
    expect((await routes.request(`/items/item_big_file_1/blobs/${bigSha}`)).status).toBe(503);

    later(6);
    expect((await routes.request("/items/item_pricing_01")).status).toBe(200);
    later(2);
    expect((await routes.request("/items/item_pricing_01")).status).toBe(503);
    expect(await offline.purgeExpired()).toBe(2);
    expect(await (await routes.request("/offline")).json()).toEqual({ days: 7, items: [] });
  });

  it("forget an item the person can no longer open, and everything when the company turns copies off", async () => {
    const { routes, drive, offline, open, later } = await setup();
    await open("item_pricing_01", sha);
    drive.gone.add("item_pricing_01");
    await routes.request("/items/item_pricing_01");
    drive.online = false;
    expect((await routes.request("/items/item_pricing_01")).status).toBe(503);

    drive.online = true;
    drive.gone.clear();
    await open("item_pricing_01", sha);
    drive.days = null;
    later(1);
    expect(await offline.days()).toBeNull();
    drive.online = false;
    expect((await routes.request("/items/item_pricing_01")).status).toBe(503);
    expect(await (await routes.request("/offline")).json()).toEqual({ days: null, items: [] });
  });

  it("wipe everything when this device is removed from the Drive", async () => {
    const { routes, drive, open } = await setup();
    await open("item_pricing_01", sha);
    drive.revoked = true;
    expect(await (await routes.request("/status")).json()).toEqual({ state: "device_revoked" });
    drive.revoked = false;
    drive.online = false;
    expect((await routes.request("/items/item_pricing_01")).status).toBe(503);
  });
});
