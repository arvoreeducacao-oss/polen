import { createHash, randomBytes } from "node:crypto";
import { deriveDriveKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeaderValue, signDeviceCall } from "@polen/identity/device";
import type { DriveItemKind, DriveManifest } from "@polen/shared";
import { DriveClient } from "./client.ts";

const driveMaster = randomBytes(32);
const computer = "moss-ada";

export type DriveCall = { method: string; path: string; body: Uint8Array; header: string | null };

export type SharedItem = {
  id: string;
  kind: DriveItemKind;
  title: string;
  manifest: DriveManifest;
  adminAuthorIds?: string[];
};

export function fakeDrive(options: { failVersion?: number } = {}) {
  const calls: DriveCall[] = [];
  const blobs = new Map<string, Uint8Array>();
  const versions = new Map<string, number>();
  const shared = new Map<string, SharedItem>();
  let offline = false;
  const verifier = new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "computer" ? deriveDriveKey(driveMaster, device.name) : null),
    firstUse: async () => true,
  });
  const item = (id: string, current: number, sharedItem?: SharedItem) => ({
    id,
    kind: sharedItem?.kind ?? "artifact",
    title: sharedItem?.title ?? "Quote builder",
    parentId: null,
    ownerId: sharedItem ? "person_00002" : "person_00001",
    teamFolder: false,
    currentVersion: current,
    access: sharedItem ? { owner: false, role: "viewer" } : { owner: true, role: null },
    starred: false,
    createdAt: "2026-11-25T12:00:00.000Z",
    updatedAt: "2026-11-25T12:00:00.000Z",
    trashedAt: null,
  });
  const fetchImpl: typeof fetch = async (input, init) => {
    if (offline) throw new TypeError("fetch failed");
    const url = new URL(String(input));
    const raw = init?.body;
    const body = typeof raw === "string" ? new TextEncoder().encode(raw) : new Uint8Array(raw as Uint8Array);
    const header = deviceHeaderValue((name) => new Headers(init?.headers).get(name)) ?? null;
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname, body, header });
    const signed = await verifier.verify({ method, target: url.pathname, body, header });
    if (!signed.ok) return Response.json({ error: "signed_out" }, { status: 401 });
    if (method === "PUT" && url.pathname.startsWith("/drive/api/blobs/")) {
      const sha256 = url.pathname.split("/").pop() ?? "";
      if (createHash("sha256").update(body).digest("hex") !== sha256) {
        return Response.json({ error: "invalid" }, { status: 400 });
      }
      blobs.set(sha256, body);
      return Response.json({ sha256, size: body.byteLength }, { status: 201 });
    }
    if (method === "POST" && url.pathname === "/drive/api/items") {
      const id = `item_saved_${String(versions.size + 1).padStart(2, "0")}`;
      versions.set(id, 1);
      return Response.json(item(id, 1), { status: 201 });
    }
    const versionPath = /^\/drive\/api\/items\/([^/]+)\/versions$/.exec(url.pathname);
    const known = versionPath ? versions.get(versionPath[1] ?? "") : undefined;
    if (method === "POST" && versionPath && known !== undefined) {
      const id = versionPath[1] ?? "";
      const sent = JSON.parse(new TextDecoder().decode(body)) as { baseVersion: number };
      if (options.failVersion !== undefined && sent.baseVersion === options.failVersion) {
        return Response.json({ error: "version_conflict" }, { status: 409 });
      }
      if (sent.baseVersion !== known) return Response.json({ error: "version_conflict" }, { status: 409 });
      versions.set(id, known + 1);
      return Response.json(item(id, known + 1), { status: 201 });
    }
    const sharedPath = /^\/drive\/api\/items\/([^/]+)(\/versions\/1|\/blobs\/([a-f0-9]{64}))?$/.exec(url.pathname);
    const sharedItem = sharedPath ? shared.get(sharedPath[1] ?? "") : undefined;
    if (method === "GET" && sharedPath && sharedItem) {
      if (!sharedPath[2]) return Response.json(item(sharedItem.id, 1, sharedItem));
      const digest = sharedPath[3];
      if (!digest) {
        return Response.json({
          itemId: sharedItem.id,
          number: 1,
          authorId: "person_00002",
          manifest: sharedItem.manifest,
          createdAt: "2026-11-25T12:00:00.000Z",
          adminAuthorIds: sharedItem.adminAuthorIds ?? [],
        });
      }
      const bytes = blobs.get(digest);
      if (!bytes) return Response.json({ error: "not_found" }, { status: 404 });
      return new Response(bytes, { headers: { "content-type": "application/octet-stream" } });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const share = (sharedItem: SharedItem, files: Uint8Array[] = []) => {
    shared.set(sharedItem.id, sharedItem);
    for (const bytes of files) blobs.set(createHash("sha256").update(bytes).digest("hex"), bytes);
  };
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: (method, target, body) =>
      signDeviceCall({
        key: deriveDriveKey(driveMaster, computer),
        device: { kind: "computer", name: computer },
        method,
        target,
        body,
      }),
    fetch: fetchImpl,
  });
  const lastManifest = (): DriveManifest | null => {
    const write = [...calls].reverse().find((call) => call.method === "POST");
    if (!write) return null;
    return (JSON.parse(new TextDecoder().decode(write.body)) as { manifest: DriveManifest }).manifest;
  };
  const setOffline = (value: boolean) => {
    offline = value;
  };
  return { calls, blobs, client, lastManifest, share, setOffline };
}
