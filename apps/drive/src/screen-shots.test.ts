import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScreensFile } from "@polen/shared";
import type { RenderRequest, ScreenRenderer } from "./screen-render.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytesOf = (value: string) => new TextEncoder().encode(value);

class FakeRenderer implements ScreenRenderer {
  readonly renders: RenderRequest[] = [];
  readonly thumbnails: string[] = [];
  failing = false;

  async render(request: RenderRequest) {
    if (this.failing) throw new Error("chromium is down");
    this.renders.push(request);
    const count = this.renders.length;
    return { png: bytesOf(`png:${count}`), thumb: bytesOf(`thumb:${count}`), fontsMissing: [] };
  }

  async thumbnail(png: Uint8Array) {
    this.thumbnails.push(text(png));
    return bytesOf(`thumb-of:${text(png)}`);
  }

  async inspect() {
    return { pieces: [] };
  }

  async close() {}
}

let drive: TestDrive;
let renderer: FakeRenderer;
let file: ScreensFile;

const asset = async (key: string, version: number, kind: "shot" | "thumb") => {
  const answer = await drive.rawAs(
    "ada",
    "GET",
    `/screens-files/${file.item.id}/screens/${key}/versions/${version}/${kind}`,
  );
  return { status: answer.status, body: text(answer.bytes) };
};

beforeAll(async () => {
  renderer = new FakeRenderer();
  drive = await openTestDrive(["ada"], { renderer });
  await drive.personId("ada");
  file = (
    await drive.call("ada", "POST", "/screens-files", {
      title: "Storefront",
      parentId: null,
      headHtml: "<style>:root{--ink:#222}</style>",
    })
  ).json as ScreensFile;
  await drive.call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: "<nav>Shop</nav>" });
  await drive.call("ada", "POST", `/screens-files/${file.item.id}/screens`, {
    name: "Cart",
    section: "Checkout",
    width: 1024,
    height: 700,
    html: '<sb-part name="topbar"></sb-part><main data-el="items">Items</main>',
  });
});

afterAll(async () => {
  await drive.close();
});

describe("screen pictures drawn by the Drive", () => {
  it("draws a version's picture the first time someone asks, keeps it, and serves its thumbnail", async () => {
    expect(await asset("cart", 1, "shot")).toEqual({ status: 200, body: "png:1" });
    expect(renderer.renders).toHaveLength(1);
    expect(renderer.renders[0]).toMatchObject({ width: 1024, height: 700 });
    expect(renderer.renders[0]?.html).toContain("<nav>Shop</nav>");
    expect(renderer.renders[0]?.html).toContain("--ink:#222");

    expect(await asset("cart", 1, "shot")).toEqual({ status: 200, body: "png:1" });
    expect(await asset("cart", 1, "thumb")).toEqual({ status: 200, body: "thumb:1" });
    expect(renderer.renders).toHaveLength(1);
  });

  it("draws it again when a part it follows or the head changes, and stops once the version pins its parts", async () => {
    await drive.call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: "<nav>Shop · Cart</nav>" });
    expect(await asset("cart", 1, "thumb")).toEqual({ status: 200, body: "thumb:2" });
    expect(renderer.renders.at(-1)?.html).toContain("<nav>Shop · Cart</nav>");

    await drive.call("ada", "PUT", `/screens-files/${file.item.id}/head`, {
      headHtml: "<style>:root{--ink:#000}</style>",
    });
    expect(await asset("cart", 1, "shot")).toEqual({ status: 200, body: "png:3" });

    await drive.call("ada", "POST", `/screens-files/${file.item.id}/screens/cart/official`, { version: 1 });
    expect(await asset("cart", 1, "shot")).toEqual({ status: 200, body: "png:4" });
    expect(renderer.renders.at(-1)?.html).toContain("<nav>Shop</nav>");

    await drive.call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: "<nav>Shop · Pay</nav>" });
    expect(await asset("cart", 1, "shot")).toEqual({ status: 200, body: "png:4" });
    expect(renderer.renders).toHaveLength(4);
  });

  it("keeps a picture that came with the version and makes its thumbnail from it", async () => {
    const png = bytesOf("imported-png");
    const sha256 = createHash("sha256").update(png).digest("hex");
    expect((await drive.upload("ada", sha256, png)).status).toBe(201);
    await drive.call("ada", "POST", `/screens-files/${file.item.id}/screens/cart/versions`, {
      html: '<sb-part name="topbar"></sb-part><main data-el="items">Items v2</main>',
      shot: { sha256, size: png.byteLength, mediaType: "image/png", name: "cart-v2.png" },
    });
    const before = renderer.renders.length;
    expect(await asset("cart", 2, "shot")).toEqual({ status: 200, body: "imported-png" });
    expect(await asset("cart", 2, "thumb")).toEqual({ status: 200, body: "thumb-of:imported-png" });
    expect(await asset("cart", 2, "thumb")).toEqual({ status: 200, body: "thumb-of:imported-png" });
    expect(renderer.renders).toHaveLength(before);
    expect(renderer.thumbnails).toEqual(["imported-png"]);
  });

  it("does not ask a failing renderer again right away, and answers not found while there is no picture", async () => {
    await drive.call("ada", "POST", `/screens-files/${file.item.id}/screens`, {
      name: "Receipt",
      section: "Checkout",
      html: '<main data-el="total">Total</main>',
    });
    renderer.failing = true;
    expect((await asset("receipt", 1, "shot")).status).toBe(404);
    renderer.failing = false;
    const before = renderer.renders.length;
    expect((await asset("receipt", 1, "shot")).status).toBe(404);
    expect(renderer.renders).toHaveLength(before);
  });

  it("serves only what is stored when the Drive cannot draw", async () => {
    const plain = await openTestDrive(["ada"]);
    try {
      await plain.personId("ada");
      const bare = (await plain.call("ada", "POST", "/screens-files", { title: "Bare", parentId: null }))
        .json as ScreensFile;
      await plain.call("ada", "POST", `/screens-files/${bare.item.id}/screens`, {
        name: "Home",
        section: "Main",
        html: "<main>Home</main>",
      });
      const answer = await plain.rawAs("ada", "GET", `/screens-files/${bare.item.id}/screens/home/versions/1/thumb`);
      expect(answer.status).toBe(404);
    } finally {
      await plain.close();
    }
  });
});
