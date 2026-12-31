import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveComputerKey } from "@polen/identity";
import { DeviceCallVerifier, computerKeyResolver, signDeviceCall } from "@polen/identity/device";
import { DriveItem } from "@polen/shared";
import { DriveClient, type DriveSigner } from "./client.ts";
import type { DriveLinks } from "./links.ts";
import { driveRoutes, type DriveLocal } from "./routes.ts";

const noLocal: DriveLocal = { links: { get: async () => null } as unknown as DriveLinks, saver: null };

const master = randomBytes(32);
const computer = "moss-ada";
const sign: DriveSigner = (method, target, body) =>
  signDeviceCall({
    key: deriveComputerKey(master, computer),
    device: { kind: "computer", name: computer },
    method,
    target,
    body,
  });

const folder = {
  id: "folder_000001",
  kind: "folder",
  title: "Pricing",
  parentId: null,
  ownerId: "person_00001",
  teamFolder: false,
  currentVersion: 0,
  access: { owner: true, role: null },
  starred: false,
  createdAt: "2026-11-25T12:00:00.000Z",
  updatedAt: "2026-11-25T12:00:00.000Z",
  trashedAt: null,
};

type Seen = { url: string; method: string; headers: Headers; body: string };

function fakeDrive(answer: (seen: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : "",
    };
    seen.push(call);
    return answer(call);
  };
  return { seen, client: new DriveClient({ baseUrl: "http://drive.internal:8090", sign, fetch: fetchImpl }) };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("DriveClient", () => {
  it("signs every call so the Drive can check the computer, the path and the body", async () => {
    const { seen, client } = fakeDrive(() => json(201, folder));
    const result = await client.request("POST", "/folders", DriveItem, { title: "Pricing", parentId: null });
    expect(result).toMatchObject({ ok: true, data: { title: "Pricing" } });
    const call = seen[0]!;
    expect(call.url).toBe("http://drive.internal:8090/drive/api/folders");
    const verifier = new DeviceCallVerifier({ keyFor: computerKeyResolver(master), firstUse: async () => true });
    const verdict = await verifier.verify({
      method: "POST",
      target: "/drive/api/folders",
      body: call.body,
      header: call.headers.get("x-moss-device"),
    });
    expect(verdict.ok).toBe(true);
  });

  it("reports an unreachable Drive, a Drive error and an answer that does not match the contract", async () => {
    const down = new DriveClient({
      baseUrl: "http://drive.internal:8090",
      sign,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(await down.request("GET", "/mine", DriveItem)).toEqual({ ok: false, status: 503, error: "unreachable" });
    const refused = fakeDrive(() => json(404, { error: "not_found" })).client;
    expect(await refused.request("GET", "/items/folder_000001", DriveItem)).toEqual({
      ok: false,
      status: 404,
      error: "not_found",
    });
    const odd = fakeDrive(() => json(200, { title: 42 })).client;
    expect(await odd.request("GET", "/items/folder_000001", DriveItem)).toEqual({
      ok: false,
      status: 502,
      error: "invalid",
    });
  });
});

describe("DriveClient waiting", () => {
  it("gives up after its own wait, unless a call asks for a longer one", async () => {
    const slow: typeof fetch = (_input, init) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(json(200, folder)), 40);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("timed out", "TimeoutError"));
        });
      });
    const client = new DriveClient({ baseUrl: "http://drive.internal:8090", sign, fetch: slow, timeoutMs: 10 });
    expect(await client.request("GET", "/items/folder_000001", DriveItem)).toEqual({
      ok: false,
      status: 503,
      error: "unreachable",
    });
    expect(
      await client.request("GET", "/items/folder_000001", DriveItem, undefined, { timeoutMs: 1_000 }),
    ).toMatchObject({ ok: true, data: { title: "Pricing" } });
  });
});

describe("drive routes", () => {
  it("says the Drive is not connected and refuses the rest when there is no client", async () => {
    const app = driveRoutes(null, noLocal);
    expect(await (await app.request("/status")).json()).toEqual({ state: "not_connected" });
    const mine = await app.request("/mine");
    expect(mine.status).toBe(409);
    expect(await mine.json()).toEqual({ error: "not_connected" });
  });

  it("passes the person's items through, checked against the contract", async () => {
    const { client } = fakeDrive((call) =>
      call.url.endsWith("/me")
        ? json(200, { id: "person_00001", email: "ada@northwind.example.com", name: "Ada" })
        : json(200, { items: [folder] }),
    );
    const app = driveRoutes(client, noLocal);
    expect(await (await app.request("/status")).json()).toMatchObject({ state: "ready", person: { name: "Ada" } });
    const mine = await app.request("/mine");
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual({ items: [folder] });
    const shared = await app.request("/shared");
    expect(await shared.json()).toEqual({ items: [folder] });
  });

  it("never answers 401 to the interface, which would send the person to sign in", async () => {
    const { client } = fakeDrive(() => json(401, { error: "device_revoked" }));
    const app = driveRoutes(client, noLocal);
    expect(await (await app.request("/status")).json()).toEqual({ state: "device_revoked" });
    const item = await app.request("/items/folder_000001");
    expect(item.status).toBe(403);
    expect(await item.json()).toEqual({ error: "device_revoked" });
  });

  it("checks the body before calling the Drive, and keeps conflicts as conflicts", async () => {
    const { seen, client } = fakeDrive(() => json(409, { error: "access_change_unconfirmed" }));
    const app = driveRoutes(client, noLocal);
    const bad = await app.request("/move", { method: "POST", body: JSON.stringify({ itemIds: [] }) });
    expect(bad.status).toBe(400);
    expect(seen).toHaveLength(0);
    const conflict = await app.request("/move", {
      method: "POST",
      body: JSON.stringify({ itemIds: ["folder_000001"], parentId: null }),
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: "access_change_unconfirmed" });
  });

  it("refuses an id that is not a Drive id without calling the Drive", async () => {
    const { seen, client } = fakeDrive(() => json(200, folder));
    const response = await driveRoutes(client, noLocal).request("/items/..%2F..%2Fadmin");
    expect(response.status).toBe(404);
    expect(seen).toHaveLength(0);
  });
});
