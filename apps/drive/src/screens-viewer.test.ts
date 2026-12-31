import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScreensFile } from "@polen/shared";
import type { ViewerOverview } from "./screens-viewer.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "lin" | "rita";

let drive: TestDrive;
let file: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

beforeAll(async () => {
  drive = await openTestDrive(["ada", "lin", "rita"]);
  for (const who of ["ada", "lin", "rita"] as const) await drive.personId(who);
  file = (
    await call("ada", "POST", "/screens-files", {
      title: "Storefront",
      parentId: null,
      headHtml: "<style>:root{--ink:#222}</style>",
    })
  ).json as ScreensFile;
  await call("ada", "PUT", `/items/${file.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "commenter",
  });
  await call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: "<nav>Shop</nav>" });
  await call("ada", "POST", `/screens-files/${file.item.id}/screens`, {
    name: "Cart",
    section: "Checkout",
    route: "/cart",
    html: '<sb-part name="topbar" active="cart"></sb-part><main data-el="items">Items</main>',
  });
  await call("ada", "POST", `/screens-files/${file.item.id}/screens/cart/official`, { version: 1 });
  await call("ada", "PUT", `/screens-files/${file.item.id}/parts/topbar`, { html: "<nav>Shop · Cart</nav>" });
  const proposal = (
    await call("ada", "POST", `/screens-files/${file.item.id}/proposals`, { title: "One-page checkout" })
  ).json as ScreensFile;
  await call("ada", "POST", `/screens-files/${proposal.item.id}/screens/cart/versions`, {
    html: '<sb-part name="topbar"></sb-part><main data-el="items">Items and pay</main>',
  });
  await call("lin", "POST", `/items/${proposal.item.id}/comments`, {
    body: "Bigger total",
    screen: { screen: "cart", version: 2, els: ["items"], point: { x: 0.4, y: 0.2 } },
  });
  await call("ada", "POST", `/screens-files/${file.item.id}/links`, {
    from: "cart",
    el: "items",
    to: "cart",
    label: "Again",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("the canvas viewer's view of a Screens file", () => {
  it("speaks the canvas overview: project, screens with versions, proposals, notes and parts", async () => {
    const overview = (await call("lin", "GET", `/screens-files/${file.item.id}/viewer/overview`))
      .json as unknown as ViewerOverview;
    expect(overview.project).toEqual({
      name: "Storefront",
      sections: [{ id: "checkout", name: "Checkout", screens: ["cart"] }],
      head: "head.html",
    });
    expect(overview.screens).toHaveLength(1);
    expect(overview.screens[0]).toMatchObject({ id: "cart", number: 1, official: 1, route: "/cart" });
    expect(overview.screens[0]?.versions.map((version) => [version.v, version.proposal, version.parts])).toEqual([
      [1, null, { topbar: 1 }],
      [2, "one-page-checkout", { topbar: 2 }],
    ]);
    expect(overview.proposals).toEqual([
      expect.objectContaining({
        id: "one-page-checkout",
        title: "One-page checkout",
        status: "open",
        screens: { cart: 2 },
        approved: {},
      }),
    ]);
    expect(overview.notes).toEqual([
      expect.objectContaining({
        screen: "cart",
        version: 2,
        el: "items",
        els: ["items"],
        kind: "human",
        text: "Bigger total",
        replyTo: null,
        item: expect.any(String),
      }),
    ]);
    expect(overview.comments).toEqual({ cart: 1 });
    expect(overview.flows).toEqual([{ from: "cart", el: "items", to: "cart", label: "Again" }]);
    expect(overview.components).toEqual([{ id: "topbar", latest: 2 }]);
    expect((await call("rita", "GET", `/screens-files/${file.item.id}/viewer/overview`)).status).toBe(404);
  });

  it("composes a version with the file's head and the part version it should show", async () => {
    const official = (
      await call("lin", "GET", `/screens-files/${file.item.id}/viewer/screens/cart/versions/1/composed`)
    ).json as {
      html: string;
    };
    expect(official.html).toContain("--ink:#222");
    expect(official.html).toContain(
      '<!--sb-part topbar v1--><div data-sb-part="topbar" data-active="cart" style="display:contents"><nav>Shop</nav></div>',
    );
    const latest = (await call("lin", "GET", `/screens-files/${file.item.id}/viewer/screens/cart/versions/2/composed`))
      .json as {
      html: string;
    };
    expect(latest.html).toContain("<!--sb-part topbar v2--><nav>Shop · Cart</nav>");
    expect(
      (await call("lin", "GET", `/screens-files/${file.item.id}/viewer/screens/cart/versions/7/composed`)).status,
    ).toBe(404);
  });

  it("lists the people of the file and the comments of one screen", async () => {
    const people = (await call("ada", "GET", `/screens-files/${file.item.id}/viewer/people`)).json as {
      people: { id: string; login: string }[];
    };
    expect(people.people.map((person) => [person.login, person.id]).sort()).toEqual([
      ["ada", await drive.personId("ada")],
      ["lin", await drive.personId("lin")],
    ]);
    const comments = (await call("ada", "GET", `/screens-files/${file.item.id}/viewer/comments/cart`)).json as {
      comments: unknown[];
    };
    expect(comments.comments).toHaveLength(1);
  });

  it("tells the viewer who added each sticky, by the same login as the people of the file", async () => {
    await call("lin", "POST", `/screens-files/${file.item.id}/stickies`, { text: "Fees?", x: 0, y: 0 });
    const overview = (await call("ada", "GET", `/screens-files/${file.item.id}/viewer/overview`))
      .json as unknown as ViewerOverview;
    expect(overview.stickies.map((sticky) => [sticky.text, sticky.login])).toEqual([["Fees?", "lin"]]);
  });
});
