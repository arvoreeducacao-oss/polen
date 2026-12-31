import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DriveItem } from "@polen/shared";
import {
  canDrawFrame,
  designPictureContent,
  designPictureKey,
  pruneDesignPictures,
  referencedFiles,
} from "./design-pictures.ts";
import { purgeOrphanBlobs } from "./orphan-blobs.ts";
import type { RenderRequest, ScreenRenderer } from "./screen-render.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

const renders: RenderRequest[] = [];
let failing = false;
let fontsLocal: string[] = [];
let attempts = 0;
let gate: Promise<void> = Promise.resolve();
const renderer: ScreenRenderer = {
  render: async (request) => {
    attempts += 1;
    if (failing) throw new Error("chromium is down");
    renders.push(request);
    await gate;
    const pictures: Record<number, Uint8Array> = {};
    for (const width of request.pictureWidths ?? []) {
      pictures[width] = new TextEncoder().encode(`picture ${width} of ${request.width}x${request.height}`);
    }
    return { png: new Uint8Array([1]), thumb: new Uint8Array([2]), fontsMissing: [], fontsLocal, pictures };
  },
  thumbnail: async () => new Uint8Array([2]),
  inspect: async () => ({}),
  close: async () => {},
};

const css = ".moss-frame{font-family:Inter}";
const phone = {
  id: "f_phone01",
  name: "Phone",
  device: "phone",
  x: 0,
  y: 0,
  width: 375,
  height: 812,
  html: "<h1>Hi</h1>",
};
const desktop = {
  id: "f_desk001",
  name: "Desktop",
  device: "desktop",
  x: 500,
  y: 0,
  width: 1440,
  height: 900,
  html: "<h1>Wide</h1>",
};
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const contentOf = (frame: { html: string }) => designPictureContent({ css }, frame);

let drive: TestDrive;
let design: DriveItem;

const picture = (who: "ada" | "grace", frameId: string, width: number, content: string, itemId = design.id) =>
  drive.rawAs(who, "GET", `/items/${itemId}/design-pictures/${frameId}?width=${width}&content=${content}`);

const drawnPicture = (frameId: string, width: number, content: string, itemId = design.id) =>
  vi.waitFor(async () => {
    const found = await picture("ada", frameId, width, content, itemId);
    expect(found.status).toBe(200);
    return found;
  });

async function designManifest(frames: readonly unknown[]) {
  const bytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, css, start: null, frames }));
  const sha256 = digest(new TextDecoder().decode(bytes));
  await drive.upload("ada", sha256, bytes);
  return {
    kind: "artifact",
    artifactKind: "design",
    language: null,
    content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "signup.polen-design.json" },
  };
}

async function newDesign(title: string, frames: readonly unknown[]): Promise<DriveItem> {
  const manifest = await designManifest(frames);
  return (await drive.call("ada", "POST", "/items", { title, parentId: null, manifest })).json as DriveItem;
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"], { renderer });
  for (const who of ["ada", "grace"] as const) await drive.personId(who);
  design = await newDesign("Signup flow", [phone, desktop]);
});

afterAll(async () => {
  await drive.close();
});

describe("frame pictures drawn by the Drive", () => {
  it("answers at once that a picture is not ready, and draws it meanwhile for the next ask", async () => {
    renders.length = 0;
    let open: () => void = () => undefined;
    gate = new Promise((resolve) => (open = resolve));
    const item = await newDesign("Waiting", [phone]);
    expect((await picture("ada", phone.id, 320, contentOf(phone), item.id)).status).toBe(409);
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    expect((await picture("ada", phone.id, 320, contentOf(phone), item.id)).status).toBe(409);
    open();
    await drawnPicture(phone.id, 320, contentOf(phone), item.id);
    expect(renders).toHaveLength(1);
  });

  it("skips a frame that changed while it waited its turn, and draws the saved one", async () => {
    renders.length = 0;
    let open: () => void = () => undefined;
    gate = new Promise((resolve) => (open = resolve));
    const before = { ...desktop, html: "<h1>Before</h1>" };
    const after = { ...desktop, html: "<h1>After</h1>" };
    const item = await newDesign("Edited", [phone, before]);
    await picture("ada", phone.id, 320, contentOf(phone), item.id);
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    await picture("ada", before.id, 320, contentOf(before), item.id);
    const saved = await drive.call("ada", "POST", `/items/${item.id}/versions`, {
      baseVersion: item.currentVersion,
      manifest: await designManifest([phone, after]),
    });
    expect(saved.status).toBe(201);
    open();
    await drawnPicture(after.id, 320, contentOf(after), item.id);
    await drawnPicture(phone.id, 320, contentOf(phone), item.id);
    expect(renders.some((each) => each.html.includes("<h1>Before</h1>"))).toBe(false);
    expect(renders).toHaveLength(2);
  });

  it("draws every width of a frame in one render, keeps them, and answers later asks without drawing", async () => {
    renders.length = 0;
    const first = await drawnPicture(phone.id, 320, contentOf(phone));
    expect(first.headers.get("content-type")).toBe("image/webp");
    expect(new TextDecoder().decode(first.bytes)).toBe("picture 320 of 375x812");
    expect(renders).toHaveLength(1);
    expect(renders[0]).toMatchObject({ width: 375, height: 812, pictureWidths: [320, 750] });
    expect(renders[0]?.html).toContain("<h1>Hi</h1>");

    const larger = await picture("ada", phone.id, 1920, contentOf(phone));
    expect(new TextDecoder().decode(larger.bytes)).toBe("picture 750 of 375x812");
    const again = await picture("ada", phone.id, 320, contentOf(phone));
    expect(again.status).toBe(200);
    expect(renders).toHaveLength(1);
  });

  it("draws the same frame once when several people ask at the same moment", async () => {
    renders.length = 0;
    const asks = await Promise.all(
      [960, 320, 1920].map((width) => picture("ada", desktop.id, width, contentOf(desktop))),
    );
    expect(asks.map((each) => each.status)).toEqual([409, 409, 409]);
    await Promise.all([960, 320, 1920].map((width) => drawnPicture(desktop.id, width, contentOf(desktop))));
    expect(renders).toHaveLength(1);
    expect(renders[0]?.pictureWidths).toEqual([320, 960, 1920]);
  });

  it("refuses a frame whose content is not the saved one, so the canvas draws it itself", async () => {
    renders.length = 0;
    const stale = await picture("ada", phone.id, 320, digest("something else"));
    expect(stale.status).toBe(409);
    expect(renders).toHaveLength(0);
  });

  it("refuses a frame of another size, so a picture of the old size never reaches the new one", async () => {
    const ask = (size: string) =>
      drive.rawAs(
        "ada",
        "GET",
        `/items/${design.id}/design-pictures/${phone.id}?width=320&frame=${size}&content=${contentOf(phone)}`,
      );
    await drawnPicture(phone.id, 320, contentOf(phone));
    expect((await ask("375x812")).status).toBe(200);
    expect((await ask("572x733")).status).toBe(409);
    expect((await ask("wide")).status).toBe(400);
  });

  it("leaves a frame in a font only the person's computer has to each browser, and tries it once", async () => {
    renders.length = 0;
    fontsLocal = ["Georgia"];
    const item = await newDesign("Local font", [{ ...phone, html: "<p style='font-family:Georgia'>Hi</p>" }]);
    const content = contentOf({ html: "<p style='font-family:Georgia'>Hi</p>" });
    expect((await picture("ada", phone.id, 320, content, item.id)).status).toBe(409);
    await vi.waitFor(async () => {
      const marks = await drive.database.query("SELECT 1 FROM design_frame_pictures WHERE item_id = $1", [item.id]);
      expect(marks.rows).toHaveLength(3);
    });
    fontsLocal = [];
    for (const width of [320, 960, 1920]) {
      expect((await picture("ada", phone.id, width, content, item.id)).status).toBe(409);
    }
    expect(renders).toHaveLength(1);
  });

  it("keeps the frame to people who can open the design, and refuses odd widths and frames", async () => {
    expect((await picture("grace", phone.id, 320, contentOf(phone))).status).toBe(404);
    expect((await picture("ada", phone.id, 500, contentOf(phone))).status).toBe(400);
    expect((await picture("ada", "f_missing", 320, contentOf(phone))).status).toBe(404);
    expect((await picture("ada", "F-Bad", 320, contentOf(phone))).status).toBe(400);
    expect((await picture("ada", phone.id, 320, "not-a-digest")).status).toBe(400);
  });

  it("answers unavailable when the renderer fails, and draws again once it is back", async () => {
    const item = await newDesign("Renderer down", [phone]);
    attempts = 0;
    failing = true;
    expect((await picture("ada", phone.id, 320, contentOf(phone), item.id)).status).toBe(409);
    await vi.waitFor(() => expect(attempts).toBe(1));
    failing = false;
    await drawnPicture(phone.id, 320, contentOf(phone), item.id);
  });

  it("forgets pictures nobody asked for in 30 days, and their files go with the next storage cleanup", async () => {
    const kept = await drive.database.query("SELECT sha256 FROM design_frame_pictures");
    expect(kept.rows.length).toBeGreaterThan(0);
    const later = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000);
    expect(await pruneDesignPictures(drive.database, later)).toBe(kept.rows.length);
    const purged = await purgeOrphanBlobs(drive.database, drive.blobs, () => later);
    expect(purged.blobs).toBeGreaterThan(0);
  });
});

describe("frame picture keys", () => {
  it("change with the content, the company fonts, the images, the frame size and the width", () => {
    const base = { content: "a".repeat(64), companyCss: "", files: [], frame: { width: 375, height: 812 }, width: 320 };
    const key = designPictureKey(base);
    expect(designPictureKey({ ...base })).toBe(key);
    for (const changed of [
      { content: "b".repeat(64) },
      { companyCss: "@font-face{}" },
      { files: ["file_1:abc"] },
      { frame: { width: 375, height: 900 } },
      { width: 960 },
    ]) {
      expect(designPictureKey({ ...base, ...changed })).not.toBe(key);
    }
  });

  it("count only the images the frame uses", () => {
    const held = [
      { id: "file_a", blob: { sha256: "1".repeat(64) } },
      { id: "file_b", blob: { sha256: "2".repeat(64) } },
    ] as const;
    expect(referencedFiles('<img src="moss-file:file_b">', held)).toEqual([`file_b:${"2".repeat(64)}`]);
  });

  it("leave out frames the renderer cannot draw", () => {
    expect(canDrawFrame({ width: 375, height: 812 })).toBe(true);
    expect(canDrawFrame({ width: 1440, height: 6000 })).toBe(false);
    expect(canDrawFrame({ width: 80, height: 80 })).toBe(false);
  });
});
