import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let calculator: DriveItem;

const page = new TextEncoder().encode("<html><body>Pricing calculator</body></html>");
const pageRef = blobRefOf(page, "index.html", "text/html");
const deck = new TextEncoder().encode("Board deck, Q4");
const deckRef = blobRefOf(deck, "deck.txt", "text/plain");

function artifactOf(content: typeof pageRef) {
  return { kind: "artifact", artifactKind: "html", language: null, content };
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
});

afterAll(async () => {
  await drive.close();
});

describe("blobs", () => {
  it("stores a blob only when the body matches its digest", async () => {
    expect((await drive.upload("ada", deckRef.sha256, page)).json).toEqual({ error: "invalid" });
    expect((await drive.upload("ada", "not-a-digest", page)).status).toBe(400);
    const stored = await drive.upload("ada", pageRef.sha256, page);
    expect(stored).toEqual({ status: 201, json: { sha256: pageRef.sha256, size: page.byteLength } });
    expect((await drive.upload("ada", pageRef.sha256, page)).status).toBe(201);
  });

  it("refuses a version that points to a blob nobody uploaded, or with the wrong size", async () => {
    const missing = await drive.call("ada", "POST", "/items", {
      title: "Board deck",
      parentId: null,
      manifest: { kind: "file", blob: deckRef },
    });
    expect(missing.json).toEqual({ error: "blob_missing" });
    const wrongSize = await drive.call("ada", "POST", "/items", {
      title: "Pricing calculator",
      parentId: null,
      manifest: artifactOf({ ...pageRef, size: pageRef.size + 1 }),
    });
    expect(wrongSize.json).toEqual({ error: "invalid" });
  });

  it("streams a blob to someone who can read the item, as opaque bytes", async () => {
    calculator = (
      await drive.call("ada", "POST", "/items", {
        title: "Pricing calculator",
        parentId: null,
        manifest: artifactOf(pageRef),
      })
    ).json as unknown as DriveItem;
    const download = await drive.download("ada", calculator.id, pageRef.sha256);
    expect(download.status).toBe(200);
    expect(new TextDecoder().decode(download.bytes)).toBe("<html><body>Pricing calculator</body></html>");
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(download.headers.get("cache-control")).toBe("private, no-store");
  });

  it("hides a blob from someone who cannot read the item", async () => {
    expect((await drive.download("grace", calculator.id, pageRef.sha256)).status).toBe(404);
  });

  it("does not let someone who only knows a digest attach the blob to their own item", async () => {
    const stolen = await drive.call("lin", "POST", "/items", {
      title: "Not mine",
      parentId: null,
      manifest: artifactOf(pageRef),
    });
    expect(stolen.json).toEqual({ error: "blob_missing" });
  });

  it("serves a blob only through an item that points to it", async () => {
    await drive.upload("ada", deckRef.sha256, deck);
    await drive.call("ada", "POST", "/items", {
      title: "Board deck",
      parentId: null,
      manifest: { kind: "file", blob: deckRef },
    });
    expect((await drive.download("ada", calculator.id, deckRef.sha256)).status).toBe(404);
  });

  it("lets an editor keep the blobs already on the item in a new version", async () => {
    await drive.database.query(
      "INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ($1, 'person', $2, 'editor', $3)",
      [calculator.id, await drive.personId("grace"), await drive.personId("ada")],
    );
    const edited = await drive.call("grace", "POST", `/items/${calculator.id}/versions`, {
      baseVersion: 1,
      manifest: artifactOf({ ...pageRef, name: "calculator.html" }),
    });
    expect(edited.status).toBe(201);
    expect((await drive.download("grace", calculator.id, pageRef.sha256)).status).toBe(200);
  });

  it("accepts a blob larger than an ordinary request", async () => {
    const big = randomBytes(1_500_000);
    const ref = blobRefOf(big, "export.bin", "application/octet-stream");
    expect((await drive.upload("ada", ref.sha256, big)).status).toBe(201);
  });
});
