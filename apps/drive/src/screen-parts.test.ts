import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ScreenDetail,
  ScreenLinkList,
  ScreenPartDetail,
  ScreenPartList,
  ScreenSticky,
  ScreenStickyList,
  ScreensFile,
} from "@polen/shared";
import { purgeOrphanBlobs } from "./orphan-blobs.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;
let file: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  file = (await call("ada", "POST", "/screens-files", { title: "Storefront", parentId: null })).json as ScreensFile;
  await call("ada", "PUT", `/items/${file.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "commenter",
  });
  await call("ada", "PUT", `/items/${file.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("parts, links and stickies of a Screens file", () => {
  it("version shared parts, skip unchanged writes and pin them on the screens that use them", async () => {
    const first = await call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, {
      html: "<nav>Shop</nav>",
      note: "First bar",
    });
    expect((first.json as ScreenPartDetail).version).toBe(1);
    const same = await call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: "<nav>Shop</nav>" });
    expect((same.json as ScreenPartDetail).versions).toHaveLength(1);
    await call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, {
      html: "<nav>Shop · Cart</nav>",
      note: "Cart entry",
    });

    const cart = (
      await call("ada", "POST", `/screens-files/${file.item.id}/screens`, {
        name: "Cart",
        section: "Checkout",
        html: '<sb-part name="topbar" active="cart"></sb-part><main data-el="items">Items</main>',
      })
    ).json as ScreenDetail;
    expect(cart.versions[0]?.parts).toEqual({ topbar: 2 });

    const old = (await call("lin", "GET", `/screens-files/${file.item.id}/parts/topbar?version=1`))
      .json as ScreenPartDetail;
    expect(old).toMatchObject({ version: 1, html: "<nav>Shop</nav>" });
    expect(old.versions.map((version) => [version.number, version.note])).toEqual([
      [2, "Cart entry"],
      [1, "First bar"],
    ]);
    expect(
      ((await call("lin", "GET", `/screens-files/${file.item.id}/parts`)).json as ScreenPartList).parts,
    ).toMatchObject([{ name: "topbar", latest: 2 }]);
    expect(
      (await call("lin", "PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: "<nav>x</nav>" })).status,
    ).toBe(403);

    await purgeOrphanBlobs(drive.database, drive.blobs, () => new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
    expect((await call("lin", "GET", `/screens-files/${file.item.id}/parts/topbar?version=1`)).status).toBe(200);
  });

  it("link a piece of one screen to another, and remove the link", async () => {
    await call("ada", "POST", `/screens-files/${file.item.id}/screens`, {
      name: "Pay",
      section: "Checkout",
      html: "<main>Pay</main>",
    });
    const linked = await call("ada", "POST", `/screens-files/${file.item.id}/links`, {
      from: "cart",
      el: "items",
      to: "pay",
      label: "Pay now",
    });
    expect((linked.json as ScreenLinkList).links).toEqual([{ from: "cart", el: "items", to: "pay", label: "Pay now" }]);
    expect(
      (await call("ada", "POST", `/screens-files/${file.item.id}/links`, { from: "cart", to: "ghost" })).status,
    ).toBe(400);
    expect(
      (await call("lin", "POST", `/screens-files/${file.item.id}/links`, { from: "cart", to: "pay" })).status,
    ).toBe(403);
    const removed = await call("ada", "POST", `/screens-files/${file.item.id}/links`, {
      from: "cart",
      to: "pay",
      remove: true,
    });
    expect((removed.json as ScreenLinkList).links).toEqual([]);
  });

  it("let commenters leave stickies on the canvas", async () => {
    const sticky = (
      await call("lin", "POST", `/screens-files/${file.item.id}/stickies`, {
        text: "Ask finance about fees",
        section: "checkout",
        x: 10,
        y: -40,
      })
    ).json as ScreenSticky;
    expect(sticky).toMatchObject({ color: "yellow", section: "checkout", x: 10, y: -40 });
    const moved = (
      await call("ada", "PATCH", `/screens-files/${file.item.id}/stickies/${sticky.id}`, { x: 200, color: "pink" })
    ).json as ScreenSticky;
    expect(moved).toMatchObject({ x: 200, y: -40, color: "pink" });
    expect((await call("rita", "GET", `/screens-files/${file.item.id}/stickies`)).status).toBe(404);
    expect((await call("lin", "DELETE", `/screens-files/${file.item.id}/stickies/${sticky.id}`)).status).toBe(200);
    expect(
      ((await call("ada", "GET", `/screens-files/${file.item.id}/stickies`)).json as ScreenStickyList).stickies,
    ).toEqual([]);
  });

  it("let a commenter change and remove only their own stickies, and an editor change anyone's", async () => {
    const stickies = `/screens-files/${file.item.id}/stickies`;
    const mine = (await call("lin", "POST", stickies, { text: "Mine", x: 0, y: 0 })).json as ScreenSticky;
    const theirs = (await call("grace", "POST", stickies, { text: "Theirs", x: 40, y: 0 })).json as ScreenSticky;

    expect((await call("lin", "PATCH", `${stickies}/${mine.id}`, { text: "Still mine" })).status).toBe(200);
    expect((await call("lin", "PATCH", `${stickies}/${theirs.id}`, { text: "Taken" })).status).toBe(403);
    expect((await call("lin", "DELETE", `${stickies}/${theirs.id}`)).status).toBe(403);
    expect((await call("lin", "PATCH", `${stickies}/missing-sticky`, { text: "Nothing" })).status).toBe(404);

    expect((await call("grace", "PATCH", `${stickies}/${mine.id}`, { x: 300 })).json).toMatchObject({
      text: "Still mine",
      x: 300,
    });
    expect((await call("grace", "DELETE", `${stickies}/${mine.id}`)).status).toBe(200);
    expect(((await call("ada", "GET", stickies)).json as ScreenStickyList).stickies.map((s) => s.text)).toEqual([
      "Theirs",
    ]);
    expect((await call("grace", "DELETE", `${stickies}/${theirs.id}`)).status).toBe(200);
  });

  it("start a commenter's own Screens file from the head, sections and latest parts of the file", async () => {
    await call("ada", "PUT", `/screens-files/${file.item.id}/head`, { headHtml: "<style>:root{--brand:#0a7}</style>" });
    const source = (await call("ada", "GET", `/screens-files/${file.item.id}`)).json as ScreensFile;
    const created = await call("lin", "POST", "/screens-files", {
      title: "Storefront",
      parentId: null,
      copyFrom: file.item.id,
    });
    expect(created.status).toBe(201);
    const copy = created.json as ScreensFile;
    expect(copy.item.id).not.toBe(file.item.id);
    expect(copy.canDraw).toBe(true);
    expect(copy.headHtml).toBe("<style>:root{--brand:#0a7}</style>");
    expect(copy.screens).toEqual([]);
    expect(copy.sections).toEqual(source.sections.map((section) => ({ ...section, screens: [] })));
    const part = (await call("lin", "GET", `/screens-files/${copy.item.id}/parts/topbar`)).json as ScreenPartDetail;
    expect(part).toMatchObject({ version: 1, html: "<nav>Shop · Cart</nav>" });
    expect(
      (await call("rita", "POST", "/screens-files", { title: "Mine", parentId: null, copyFrom: file.item.id })).status,
    ).toBe(404);
  });
});
