import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScreenBoard, ScreenBoardChange, ScreensFile } from "@polen/shared";
import { purgeOrphanBlobs } from "./orphan-blobs.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "lin" | "rita";

let drive: TestDrive;
let file: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const board = () => `/screens-files/${file.item.id}/boards/ideas`;
const write = (who: Who, ops: unknown[]) => call(who, "POST", board(), { ops });
const items = async () => ((await call("ada", "GET", board())).json as ScreenBoard).items;

function pngOf(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[40] = width % 251;
  return bytes;
}

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

beforeAll(async () => {
  drive = await openTestDrive(["ada", "lin", "rita"]);
  for (const who of ["ada", "lin", "rita"] as const) await drive.personId(who);
  file = (await call("ada", "POST", "/screens-files", { title: "Storefront", parentId: null })).json as ScreensFile;
  await call("ada", "PUT", `/items/${file.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "editor",
  });
  await call("ada", "POST", `/screens-files/${file.item.id}/pages`, { name: "Ideas", kind: "board" });
});

afterAll(async () => {
  await drive.close();
});

describe("boards with the canvas v2 items and ops", () => {
  it("keeps tables, code blocks, links and the new shapes and connector styles", async () => {
    const drawn = (
      await write("lin", [
        {
          op: "add",
          ref: "grid",
          item: {
            type: "table",
            rows: [
              ["Step", "Owner"],
              ["Pay", "Ada"],
            ],
            x: 0,
            y: 0,
          },
        },
        {
          op: "add",
          ref: "snippet",
          item: { type: "code", text: "const total = 1;\nconsole.log(total);", lang: "ts" },
        },
        { op: "add", ref: "docs", item: { type: "link", url: "https://northwind.example.com/docs", text: "Docs" } },
        { op: "add", ref: "db", item: { type: "shape", shape: "cylinder", text: "Orders", x: 600, y: 0 } },
        { op: "connect", from: "grid", to: { id: "db", side: "w" }, style: "elbow", dash: "dashed", start: "arrow" },
      ])
    ).json as ScreenBoardChange;
    expect(drawn.rev).toBe(1);
    const all = await items();
    expect(all[drawn.refs.grid ?? ""]).toMatchObject({
      type: "table",
      rows: [
        ["Step", "Owner"],
        ["Pay", "Ada"],
      ],
    });
    expect(all[drawn.refs.snippet ?? ""]).toMatchObject({ type: "code", lang: "typescript" });
    expect(all[drawn.refs.docs ?? ""]).toMatchObject({ type: "link", url: "https://northwind.example.com/docs" });
    expect(all[drawn.refs.db ?? ""]).toMatchObject({ shape: "cylinder" });
    expect(Object.values(all).find((item) => item.type === "connector")).toMatchObject({
      style: "elbow",
      dash: "dashed",
      start: "arrow",
      to: { id: drawn.refs.db, side: "w" },
    });
    expect((await write("lin", [{ op: "add", item: { type: "link", url: "ftp://northwind" } }])).status).toBe(400);
  });

  it("changes many items at once, duplicates them and draws Mermaid as items", async () => {
    await write("ada", [
      { op: "add", item: { type: "sticky", text: "One", color: "yellow", x: 0, y: 600 } },
      { op: "add", item: { type: "sticky", text: "Two", color: "yellow", x: 240, y: 600 } },
    ]);
    const recolored = (
      await write("ada", [{ op: "update", where: { type: "sticky", color: "yellow" }, set: { color: "pink" } }])
    ).json as ScreenBoardChange;
    expect(recolored.ops.filter((op) => op.op === "update")).toHaveLength(2);

    const stickies = Object.values(await items()).filter((item) => item.type === "sticky");
    const copied = (await write("ada", [{ op: "duplicate", ids: stickies.map((item) => item.id) }]))
      .json as ScreenBoardChange;
    expect(Object.keys(copied.copies ?? {}).sort()).toEqual(stickies.map((item) => item.id).sort());

    const flow = (
      await write("ada", [
        { op: "diagram", mermaid: "flowchart LR\n  A[Cart] --> B{Paid?}\n  B -->|yes| C([Done])", name: "Checkout" },
      ])
    ).json as ScreenBoardChange;
    const made = flow.ops.flatMap((op) => (op.op === "add" ? [op.item as { type: string; text?: string }] : []));
    expect(made.map((item) => item.type)).toEqual(expect.arrayContaining(["section", "shape", "connector"]));
    expect(made.find((item) => item.type === "section")?.text).toBe("Checkout");
    expect((await write("ada", [{ op: "diagram", mermaid: 'pie\n  "a": 1' }])).status).toBe(400);
  });

  it("refuses a connector that ends on itself or on another connector", async () => {
    const wires = Object.values(await items()).filter((item) => item.type === "connector");
    expect(
      (await write("ada", [{ op: "connect", from: wires[0]?.id, to: Object.keys(await items())[0] }])).status,
    ).toBe(400);
  });
});

describe("pictures on a board", () => {
  it("stores a base64 picture, sizes it from its own proportions and serves it", async () => {
    const picture = pngOf(960, 480);
    const added = (
      await write("lin", [
        { op: "add", ref: "shot", item: { type: "image", image: base64(picture), text: "Cart", w: 300 } },
      ])
    ).json as ScreenBoardChange;
    const item = (await items())[added.refs.shot ?? ""];
    const file = `${sha(picture).slice(0, 32)}.png`;
    expect(item).toMatchObject({ type: "image", src: file, w: 300, h: 150, text: "Cart" });

    const served = await drive.rawAs("rita", "GET", `${board()}/images/${file}`);
    expect(served.status).toBe(404);
    const seen = await drive.rawAs("lin", "GET", `${board()}/images/${file}`);
    expect(seen.status).toBe(200);
    expect(seen.headers.get("content-type")).toBe("image/png");
    expect(seen.headers.get("x-content-type-options")).toBe("nosniff");
    expect(seen.bytes).toEqual(picture);
    expect((await drive.rawAs("lin", "GET", `${board()}/images/${"0".repeat(32)}.png`)).status).toBe(404);

    await purgeOrphanBlobs(drive.database, drive.blobs, () => new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
    expect((await drive.rawAs("lin", "GET", `${board()}/images/${file}`)).status).toBe(200);
  });

  it("takes an upload by its digest and replaces a picture with set.image", async () => {
    const picture = pngOf(200, 400);
    await drive.upload("ada", sha(picture), picture);
    const added = (
      await write("ada", [
        { op: "add", ref: "tall", item: { type: "image", image: { sha256: sha(picture), size: picture.byteLength } } },
      ])
    ).json as ScreenBoardChange;
    const id = added.refs.tall ?? "";
    expect((await items())[id]).toMatchObject({ src: `${sha(picture).slice(0, 32)}.png`, w: 200, h: 400 });

    const other = pngOf(100, 100);
    await write("ada", [{ op: "update", id, set: { image: base64(other) } }]);
    expect((await items())[id]).toMatchObject({ src: `${sha(other).slice(0, 32)}.png` });

    const stranger = pngOf(300, 300);
    await drive.upload("ada", sha(stranger), stranger);
    expect(
      (
        await write("lin", [
          { op: "add", item: { type: "image", image: { sha256: sha(stranger), size: stranger.byteLength } } },
        ])
      ).status,
    ).toBe(400);
  });

  it("refuses web addresses, files that are not pictures and pictures over the limit", async () => {
    const image = (value: unknown) => write("ada", [{ op: "add", item: { type: "image", image: value } }]);
    expect((await image("https://northwind.example.com/cart.png")).status).toBe(400);
    expect(
      (await image(base64(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")))).status,
    ).toBe(400);
    const huge = new Uint8Array(8_000_001);
    huge.set(pngOf(10, 10));
    await drive.upload("ada", sha(huge), huge);
    expect((await image({ sha256: sha(huge), size: huge.byteLength })).status).toBe(400);
  });
});
