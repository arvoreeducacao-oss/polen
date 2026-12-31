import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listProducts, planProduct, summarize } from "./plan.ts";
import { DirectoryScreenbookStore } from "./store.ts";

let root: string;
let store: DirectoryScreenbookStore;

async function put(path: string, content: string | object): Promise<void> {
  const target = join(root, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, typeof content === "string" ? content : JSON.stringify(content));
}

const version = (v: number, proposal: string | null, at: string, by = "claude") => ({
  v,
  proposal,
  at,
  by,
  width: 375,
  height: 812,
});

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "screenbook-import-"));
  store = new DirectoryScreenbookStore(root);
  await put("_keys/abc.json", { login: "ada" });
  await put("storefront/project.json", {
    name: "Northwind Storefront",
    head: "head.html",
    sections: [
      { id: "checkout", name: "Checkout", screens: ["cart", "pay"] },
      { id: "account", name: "Account", screens: ["profile"] },
    ],
    pages: [
      { id: "telas", name: "Screens", sections: ["checkout"] },
      { id: "Account Page", name: "Account", sections: ["account", "account"] },
      { id: "brainstorm", name: "Brainstorm", kind: "board", sections: [] },
    ],
  });
  await put("storefront/boards/brainstorm.json", {
    rev: 7,
    items: {
      n1: { id: "n1", type: "sticky", x: 10, y: 20, w: 200, h: 200, z: 1, text: "Pay faster", color: "pink" },
      c1: { id: "c1", type: "connector", z: 2, text: "", color: "ink", from: { id: "c1" }, to: { id: "n1" } },
      v1: { id: "v1", type: "video" },
    },
  });
  await put("storefront/boards/old.json", { rev: 1, items: {} });
  await put("storefront/head.html", "<style>:root{--ink:#222}</style>");
  await put("storefront/screens/cart/meta.json", {
    id: "cart",
    name: "Cart",
    section: "checkout",
    route: "/cart",
    official: 2,
    versions: [
      version(1, "first-pass", "2026-10-01T10:00:00.000Z", "Ada Lovelace"),
      version(2, "first-pass", "2026-10-02T10:00:00.000Z"),
    ],
  });
  await put("storefront/screens/cart/v1.html", "<main>Cart</main>");
  await put("storefront/screens/cart/v1.png", "png-bytes");
  await put("storefront/screens/cart/v2.html", "<main>Cart v2</main>");
  await put("storefront/screens/pay/meta.json", {
    id: "pay",
    name: "Pay",
    section: "checkout",
    official: null,
    replaces: "cart",
    versions: [version(1, "one-page", "2026-10-03T10:00:00.000Z")],
  });
  await put("storefront/screens/pay/v1.html", "<main>Pay</main>");
  await put("storefront/screens/profile/meta.json", {
    id: "profile",
    name: "Profile",
    section: "account",
    official: 1,
    versions: [version(1, null, "2026-09-30T10:00:00.000Z", "Grace Hopper")],
    archived: { by: "Grace Hopper", at: "2026-10-05T10:00:00.000Z", reason: "Moved to settings" },
  });
  await put("storefront/screens/empty/meta.json", { id: "empty", name: "Empty", section: "account", versions: [] });
  await put("storefront/proposals/first-pass/proposal.json", {
    id: "first-pass",
    title: "First pass of the checkout",
    status: "approved",
    createdBy: "claude",
    createdAt: "2026-10-01T09:00:00.000Z",
    screens: { cart: 2 },
    approved: {
      cart: { by: "Ada Lovelace", at: "2026-10-04T10:00:00.000Z", replaced: null, reason: "Live since release 12" },
    },
  });
  await put("storefront/proposals/one-page/proposal.json", {
    id: "one-page",
    title: "One-page checkout?",
    status: "open",
    createdBy: "claude",
    createdAt: "2026-10-03T09:00:00.000Z",
    screens: { pay: 1, ghost: 1 },
  });
  await put(
    "storefront/comments/pay.jsonl",
    [
      {
        id: "c1",
        screen: "pay",
        el: "total",
        els: ["total"],
        point: { x: 0.5, y: 0.2 },
        version: 1,
        author: "Ada Lovelace",
        login: "ada",
        kind: "human",
        text: "@claude bigger total",
        replyTo: null,
        at: "2026-10-03T11:00:00.000Z",
        images: [{ file: "a.png", type: "image/png" }],
      },
      {
        id: "c2",
        screen: "pay",
        el: "total",
        els: ["total"],
        point: null,
        version: 1,
        author: "claude",
        kind: "agent",
        text: "Done in v2",
        replyTo: "c1",
        at: "2026-10-03T11:05:00.000Z",
      },
      {
        id: "c3",
        screen: "pay",
        el: null,
        els: null,
        point: null,
        version: 1,
        author: "claude",
        kind: "annotation",
        category: "Decision",
        text: "One page",
        replyTo: null,
        at: "2026-10-03T11:06:00.000Z",
      },
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n"),
  );
  await put("storefront/parts/topbar/meta.json", {
    id: "topbar",
    name: "topbar",
    versions: [
      { v: 1, at: "2026-10-01T00:00:00.000Z" },
      { v: 2, at: "2026-10-02T00:00:00.000Z" },
    ],
  });
  await put("storefront/flows.json", [{ from: "cart", el: "pay", to: "pay", label: "Pay" }]);
  await put("storefront/stickies.json", [{ id: "s1", text: "Ask finance" }]);
  await put("storefront/guide.json", {
    text: "## Visual\n- cards use radius 12\n",
    updatedBy: "claude",
    updatedAt: "2026-10-06T10:00:00.000Z",
    changes: [
      { by: "claude", at: "2026-10-06T10:00:00.000Z", change: "learned the radius from Ada" },
      { by: "ada", at: "2026-10-05T10:00:00.000Z", change: "edited by hand" },
    ],
  });
  await put("kiosk/project.json", { name: "Kiosk", sections: [] });
  await put("kiosk/guide.json", "{not json");
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("the Screenbook import plan", () => {
  it("finds every product folder and skips store-wide folders", async () => {
    expect(await listProducts(store)).toEqual(["kiosk", "storefront"]);
  });

  it("keeps numbers, order, official versions, proposals and their status", async () => {
    const plan = await planProduct(store, "storefront");
    expect(plan.title).toBe("Northwind Storefront");
    expect(plan.headHtml).toContain("--ink");
    expect(plan.sections).toEqual([
      { key: "checkout", name: "Checkout" },
      { key: "account", name: "Account" },
    ]);
    expect(plan.screens.map((screen) => [screen.key, screen.number, screen.position])).toEqual([
      ["profile", 1, 1],
      ["cart", 2, 1],
      ["pay", 3, 2],
    ]);
    const cart = plan.screens.find((screen) => screen.key === "cart");
    expect(cart?.officialVersion).toBe(2);
    expect(cart?.versions.map((entry) => [entry.number, entry.proposal, entry.author, entry.width])).toEqual([
      [1, "first-pass", "Ada Lovelace", 375],
      [2, "first-pass", "claude", 375],
    ]);
    expect(cart?.versions[0]?.shot?.key).toBe("storefront/screens/cart/v1.png");
    const pay = plan.screens.find((screen) => screen.key === "pay");
    expect(pay).toMatchObject({ officialVersion: null, bornIn: "one-page", replaces: "cart" });
    expect(plan.screens.find((screen) => screen.key === "profile")?.archived).toMatchObject({
      reason: "Moved to settings",
    });

    expect(plan.proposals.map((proposal) => [proposal.key, proposal.status])).toEqual([
      ["first-pass", "delivered"],
      ["one-page", "in-review"],
    ]);
    expect(plan.proposals[0]?.approvals).toEqual([
      {
        screen: "cart",
        version: 2,
        at: "2026-10-04T10:00:00.000Z",
        author: "Ada Lovelace",
        reason: "Live since release 12",
      },
    ]);
  });

  it("counts comments, parts, flows and the bytes to copy, and names every author", async () => {
    const plan = await planProduct(store, "storefront");
    expect(plan.comments).toEqual({ total: 3, open: 1, annotations: 1, images: 1 });
    expect(plan.parts).toEqual([{ name: "topbar", versions: 2 }]);
    expect(plan.flows).toBe(1);
    expect(plan.stickies).toBe(1);
    expect(plan.blobs.count).toBe(4);
    expect(plan.authors["Ada Lovelace"]).toMatchObject({ kind: "person", login: "ada", versions: 1, comments: 1 });
    expect(plan.authors.claude).toMatchObject({ kind: "agent" });
    expect(plan.authors["Grace Hopper"]).toMatchObject({ kind: "person", versions: 1 });
  });

  it("carries the product guide with its changes, oldest first", async () => {
    const plan = await planProduct(store, "storefront");
    expect(plan.canvas.guide).toEqual({
      text: "## Visual\n- cards use radius 12",
      changes: [
        { by: "ada", at: "2026-10-05T10:00:00.000Z", change: "edited by hand" },
        { by: "claude", at: "2026-10-06T10:00:00.000Z", change: "learned the radius from Ada" },
      ],
    });
    const kiosk = await planProduct(store, "kiosk");
    expect(kiosk.canvas.guide).toBeNull();
    expect(kiosk.warnings).toContain("unreadable guide.json");
  });

  it("carries the pages of the canvas and the items of each board", async () => {
    const plan = await planProduct(store, "storefront");
    expect(plan.canvas.pages.map((page) => [page.key, page.name, page.kind, page.sections])).toEqual([
      ["telas", "Screens", "screens", ["checkout"]],
      ["account-page", "Account", "screens", ["account"]],
      ["brainstorm", "Brainstorm", "board", []],
    ]);
    expect(plan.canvas.boards).toHaveLength(1);
    expect(plan.canvas.boards[0]).toMatchObject({ page: "brainstorm", rev: 7 });
    expect(plan.canvas.boards[0]?.items.n1).toMatchObject({ type: "sticky", text: "Pay faster", color: "pink" });
    expect(plan.canvas.boards[0]?.items.c1?.from).toEqual({ x: 0, y: 0 });
    expect(plan.canvas.boards[0]?.items.v1).toBeUndefined();
    expect(plan.warnings).toEqual(
      expect.arrayContaining(["board item v1 has an unknown type or no link", "board old has no page and is left out"]),
    );
  });

  it("reports what it cannot carry instead of failing", async () => {
    const plan = await planProduct(store, "storefront");
    expect(plan.warnings).toEqual(
      expect.arrayContaining([
        "screen empty has no versions and is left out",
        "proposal one-page points to missing screen ghost",
      ]),
    );
    expect(plan.warnings.some((warning) => warning.startsWith("screen pay"))).toBe(false);
    const summary = summarize([plan, await planProduct(store, "kiosk")]);
    expect(summary).toMatchObject({ products: 2, screens: 3, versions: 4, comments: 3, agents: ["claude"] });
    expect(summary.proposals).toMatchObject({ delivered: 1, "in-review": 1 });
    expect(summary.people).toEqual(["Grace Hopper", "ada"]);
  });
});
