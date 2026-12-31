import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  CreatedPage,
  DeletedPage,
  ScreenBoard,
  ScreenBoardChange,
  ScreenPageList,
  ScreensFile,
} from "@polen/shared";
import type { ViewerOverview } from "./screens-viewer.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "lin" | "rita";

let drive: TestDrive;
let file: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const files = () => `/screens-files/${file.item.id}`;
const pagesOf = (list: { pages: { key: string; kind: string; sections: string[] }[] }) =>
  list.pages.map((page) => [page.key, page.kind, page.sections]);

beforeAll(async () => {
  drive = await openTestDrive(["ada", "lin", "rita"]);
  for (const who of ["ada", "lin", "rita"] as const) await drive.personId(who);
  file = (await call("ada", "POST", "/screens-files", { title: "Storefront", parentId: null })).json as ScreensFile;
  await call("ada", "PUT", `/items/${file.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "commenter",
  });
  for (const [name, section] of [
    ["Cart", "Checkout"],
    ["Profile", "Account"],
  ] as const) {
    await call("ada", "POST", `${files()}/screens`, { name, section, html: `<main>${name}</main>` });
  }
});

afterAll(async () => {
  await drive.close();
});

describe("pages of a Screens file", () => {
  it("start as one page of screens that holds every section, and the viewer keeps its own default", async () => {
    const list = (await call("lin", "GET", `${files()}/pages`)).json as ScreenPageList;
    expect(pagesOf(list)).toEqual([["telas", "screens", ["checkout", "account"]]]);
    const overview = (await call("lin", "GET", `${files()}/viewer/overview`)).json as unknown as ViewerOverview;
    expect(overview.project.pages).toBeUndefined();
  });

  it("are created, renamed, moved and hold the sections moved to them", async () => {
    const made = (await call("ada", "POST", `${files()}/pages`, { name: "Café orders" })).json as CreatedPage;
    expect(made.page).toEqual({ key: "cafe-orders", name: "Café orders", kind: "screens", sections: [] });
    const again = (await call("ada", "POST", `${files()}/pages`, { name: "Café orders" })).json as CreatedPage;
    expect(again.page.key).toBe("cafe-orders-2");
    await call("ada", "DELETE", `${files()}/pages/cafe-orders-2`);

    const moved = (await call("ada", "PUT", `${files()}/sections/account/page`, { page: "cafe-orders" }))
      .json as ScreenPageList;
    expect(pagesOf(moved)).toEqual([
      ["telas", "screens", ["checkout"]],
      ["cafe-orders", "screens", ["account"]],
    ]);
    const renamed = (await call("ada", "PATCH", `${files()}/pages/cafe-orders`, { name: "Account", index: 0 }))
      .json as ScreenPageList;
    expect(renamed.pages.map((page) => [page.key, page.name])).toEqual([
      ["cafe-orders", "Account"],
      ["telas", "Screens"],
    ]);

    await call("ada", "POST", `${files()}/screens`, { name: "Orders", section: "Orders", html: "<main>Orders</main>" });
    const overview = (await call("lin", "GET", `${files()}/viewer/overview`)).json as unknown as ViewerOverview;
    expect(overview.project.pages).toEqual([
      { id: "cafe-orders", name: "Account", sections: ["account", "orders"] },
      { id: "telas", name: "Screens", sections: ["checkout"] },
    ]);

    expect((await call("ada", "PUT", `${files()}/sections/nowhere/page`, { page: "telas" })).status).toBe(404);
    expect((await call("ada", "PUT", `${files()}/sections/account/page`, { page: "nowhere" })).status).toBe(404);
    expect((await call("lin", "POST", `${files()}/pages`, { name: "Mine" })).status).toBe(403);
    expect((await call("rita", "GET", `${files()}/pages`)).status).toBe(404);
  });

  it("put a new section on the page that already holds its subject", async () => {
    await call("ada", "POST", `${files()}/screens`, {
      name: "Card form",
      section: "Orders · Payment",
      html: "<main>Card</main>",
    });
    await call("ada", "POST", `${files()}/screens`, {
      name: "Help",
      section: "Café orders",
      html: "<main>Help</main>",
    });
    const list = (await call("ada", "GET", `${files()}/pages`)).json as ScreenPageList;
    expect(list.pages.find((page) => page.key === "cafe-orders")?.sections).toEqual(
      expect.arrayContaining(["orders", "orders-payment", "cafe-orders"]),
    );
  });

  it("hand their sections to the page before them when deleted, and keep the last page of screens", async () => {
    const deleted = (await call("ada", "DELETE", `${files()}/pages/telas`)).json as DeletedPage;
    expect(deleted.movedTo).toBe("cafe-orders");
    expect(pagesOf(deleted)).toEqual([
      ["cafe-orders", "screens", ["account", "orders", "orders-payment", "cafe-orders", "checkout"]],
    ]);
    expect((await call("ada", "DELETE", `${files()}/pages/cafe-orders`)).status).toBe(409);
    const recreated = (await call("ada", "POST", `${files()}/pages`, { name: "Telas" })).json as CreatedPage;
    expect(recreated.page.key).toBe("telas-2");
  });
});

describe("boards of a Screens file", () => {
  it("are pages that hold a whiteboard, drawn only by editors, one revision per change", async () => {
    const made = (await call("ada", "POST", `${files()}/pages`, { name: "Brainstorm", kind: "board" }))
      .json as CreatedPage;
    expect(made.page).toEqual({ key: "brainstorm", name: "Brainstorm", kind: "board", sections: [] });

    const empty = (await call("lin", "GET", `${files()}/boards/brainstorm`)).json as ScreenBoard;
    expect(empty).toEqual({ page: "brainstorm", name: "Brainstorm", rev: 0, items: {} });

    expect(
      (
        await call("lin", "POST", `${files()}/boards/brainstorm`, {
          ops: [{ op: "add", item: { type: "sticky", text: "From a commenter" } }],
        })
      ).status,
    ).toBe(403);
    expect(((await call("ada", "GET", `${files()}/boards/brainstorm`)).json as ScreenBoard).rev).toBe(0);

    const drawn = (
      await call("ada", "POST", `${files()}/boards/brainstorm`, {
        ops: [
          { op: "add", ref: "idea", item: { type: "sticky", text: "One-step pay", color: "pink" } },
          { op: "add", ref: "goal", item: { type: "shape", shape: "ellipse", text: "Paid", x: 400, y: 0 } },
          { op: "connect", from: "idea", to: "goal", text: "leads to" },
          { op: "group", name: "Checkout ideas", ids: ["idea"] },
        ],
      })
    ).json as ScreenBoardChange;
    expect(drawn.rev).toBe(1);
    expect(Object.keys(drawn.refs)).toEqual(["idea", "goal"]);

    const board = (await call("ada", "GET", `${files()}/boards/brainstorm`)).json as ScreenBoard;
    expect(board.rev).toBe(1);
    const items = Object.values(board.items);
    expect(items.map((item) => item.type).sort()).toEqual(["connector", "section", "shape", "sticky"]);
    expect(items.find((item) => item.type === "sticky")).toMatchObject({ text: "One-step pay", color: "pink" });
    expect(items.find((item) => item.type === "connector")).toMatchObject({
      from: { id: drawn.refs.idea },
      to: { id: drawn.refs.goal },
    });

    expect((await call("ada", "GET", `${files()}/boards/brainstorm?since=1`)).json).toEqual({
      page: "brainstorm",
      rev: 1,
      same: true,
    });

    const removed = (
      await call("ada", "POST", `${files()}/boards/brainstorm`, { ops: [{ op: "delete", id: drawn.refs.idea }] })
    ).json as ScreenBoardChange;
    expect(removed.ops.map((op) => op.op)).toEqual(["delete", "delete"]);
    expect(removed.rev).toBe(2);
    const unchanged = (
      await call("ada", "POST", `${files()}/boards/brainstorm`, { ops: [{ op: "delete", id: "gone" }] })
    ).json as ScreenBoardChange;
    expect(unchanged).toMatchObject({ rev: 2, ops: [] });
  });

  it("refuse unknown ops, pages of screens, connector loops and people without access", async () => {
    const board = `${files()}/boards/brainstorm`;
    expect((await call("ada", "POST", board, { ops: [{ op: "explode" }] })).status).toBe(400);
    expect((await call("ada", "POST", board, { ops: [{ op: "add", item: { type: "video" } }] })).status).toBe(400);
    expect(
      (await call("ada", "POST", board, { ops: [{ op: "connect", ref: "self", from: "self", to: "self" }] })).status,
    ).toBe(400);
    expect(
      (await call("ada", "POST", `${files()}/boards/cafe-orders`, { ops: [{ op: "delete", id: "x" }] })).status,
    ).toBe(400);
    expect((await call("rita", "GET", board)).status).toBe(404);
    expect((await call("ada", "DELETE", `${files()}/pages/brainstorm`)).status).toBe(200);
    expect((await call("ada", "GET", board)).status).toBe(400);
  });

  it("are read from a proposal of the file, and shown to the viewer as board pages", async () => {
    await call("ada", "POST", `${files()}/pages`, { name: "Flows", kind: "board" });
    const proposal = (await call("ada", "POST", `${files()}/proposals`, { title: "Pay in one step" }))
      .json as ScreensFile;
    await call("ada", "POST", `/screens-files/${proposal.item.id}/boards/flows`, {
      ops: [{ op: "add", item: { type: "text", text: "Start", x: 0, y: 0 } }],
    });
    const board = (await call("ada", "GET", `${files()}/boards/flows`)).json as ScreenBoard;
    expect(Object.values(board.items)).toMatchObject([{ type: "text", text: "Start" }]);
    const overview = (await call("ada", "GET", `/screens-files/${proposal.item.id}/viewer/overview`))
      .json as unknown as ViewerOverview;
    expect(overview.project.pages?.map((page) => [page.id, page.kind ?? "screens"])).toEqual([
      ["cafe-orders", "screens"],
      ["telas-2", "screens"],
      ["flows", "board"],
    ]);
  });
});
