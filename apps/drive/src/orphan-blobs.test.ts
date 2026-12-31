import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { orphanGraceMs, purgeOrphanBlobs } from "./orphan-blobs.ts";
import { purgeExpiredTrash } from "./trash.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;

const page = (text: string) => new TextEncoder().encode(`<h1>${text}</h1>`);
const refOf = (text: string) => blobRefOf(page(text), "index.html", "text/html");
const later = (days: number) => () => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

async function save(who: string, title: string, text: string): Promise<DriveItem> {
  await drive.upload(who, refOf(text).sha256, page(text));
  return (
    await drive.call(who, "POST", "/items", {
      title,
      parentId: null,
      manifest: { kind: "artifact", artifactKind: "html", language: null, content: refOf(text) },
    })
  ).json as DriveItem;
}

async function stored(text: string): Promise<boolean> {
  return (await drive.blobs.get(refOf(text).sha256)) !== null;
}

async function age(text: string, days: number): Promise<void> {
  const at = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  await drive.database.query("UPDATE blobs SET created_at = $2 WHERE sha256 = $1", [refOf(text).sha256, at]);
  await drive.database.query("UPDATE blob_uploads SET created_at = $2 WHERE sha256 = $1", [refOf(text).sha256, at]);
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
});

afterAll(async () => {
  await drive.close();
});

describe("deleting files nothing points to", () => {
  it("deletes the contents of purged items from the tables and the store, and records each one", async () => {
    const old = await save("ada", "Old quote", "Old quote");
    await save("ada", "Live quote", "Live quote");
    await drive.call("ada", "POST", "/trash", { itemIds: [old.id] });
    expect(await purgeExpiredTrash(drive.database, later(60))).toMatchObject({ roots: 1 });
    await age("Old quote", 2);
    await age("Live quote", 2);

    expect(await purgeOrphanBlobs(drive.database, drive.blobs)).toEqual({
      blobs: 1,
      bytes: page("Old quote").byteLength,
    });
    expect(await stored("Old quote")).toBe(false);
    expect(await stored("Live quote")).toBe(true);
    const rows = await drive.database.query("SELECT 1 FROM blobs WHERE sha256 = $1", [refOf("Old quote").sha256]);
    expect(rows.rows).toEqual([]);
    const audit = await drive.database.query(
      "SELECT details FROM audit_events WHERE action = 'blob.purged' ORDER BY seq",
    );
    expect(audit.rows.map((row) => row.details)).toEqual([
      { sha256: refOf("Old quote").sha256, size: page("Old quote").byteLength },
    ]);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });

  it("keeps a file uploaded within the grace period, even when nothing points to it yet", async () => {
    await drive.upload("grace", refOf("Draft").sha256, page("Draft"));
    expect(await purgeOrphanBlobs(drive.database, drive.blobs)).toEqual({ blobs: 0, bytes: 0 });
    expect(await stored("Draft")).toBe(true);
    expect(
      await purgeOrphanBlobs(drive.database, drive.blobs, () => new Date(Date.now() + orphanGraceMs + 60_000)),
    ).toEqual({ blobs: 1, bytes: page("Draft").byteLength });
    expect(await stored("Draft")).toBe(false);
  });

  it("counts a new upload of an old file as fresh, and stores it again after it was deleted", async () => {
    await drive.upload("grace", refOf("Again").sha256, page("Again"));
    await age("Again", 3);
    await drive.upload("grace", refOf("Again").sha256, page("Again"));
    expect(await purgeOrphanBlobs(drive.database, drive.blobs)).toEqual({ blobs: 0, bytes: 0 });
    await age("Again", 3);
    expect(await purgeOrphanBlobs(drive.database, drive.blobs)).toMatchObject({ blobs: 1 });
    expect((await drive.upload("grace", refOf("Again").sha256, page("Again"))).status).toBe(201);
    expect(await stored("Again")).toBe(true);
  });

  it("never deletes a file uploaded by a person under a legal hold, until the hold is released", async () => {
    await drive.upload("lin", refOf("Lin's notes").sha256, page("Lin's notes"));
    await age("Lin's notes", 5);
    const hold = (
      await drive.call("ada", "POST", "/admin/holds", {
        name: "Contract dispute",
        target: { kind: "person", id: await drive.personId("lin") },
      })
    ).json as { id: string };
    expect(await purgeOrphanBlobs(drive.database, drive.blobs)).toEqual({ blobs: 0, bytes: 0 });
    expect(await stored("Lin's notes")).toBe(true);
    await drive.call("ada", "DELETE", `/admin/holds/${hold.id}`);
    expect(await purgeOrphanBlobs(drive.database, drive.blobs)).toMatchObject({ blobs: 1 });
  });
});
