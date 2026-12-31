import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  DriveCommentList,
  DriveItem,
  ScreenBoard,
  ScreenGuide,
  ScreenPageList,
  ScreenProposalList,
  ScreensFile,
} from "@polen/shared";
import type { DriveCaller } from "../auth.ts";
import type { ViewerOverview } from "../screens-viewer.ts";
import { openTestDrive, type TestDrive } from "../test-drive.ts";
import { importProduct } from "./apply.ts";
import { planProduct } from "./plan.ts";
import { screenbookAddressMap, teamFolderFor } from "./run.ts";
import { DirectoryScreenbookStore } from "./store.ts";

let root: string;
let store: DirectoryScreenbookStore;
let drive: TestDrive;
let importer: DriveCaller;
let team: DriveItem;

async function put(path: string, content: string | object): Promise<void> {
  const target = join(root, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content));
}

const boardPicture = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("northwind-receipt-picture"),
]);
const boardPictureFile = `${createHash("sha256").update(boardPicture).digest("hex").slice(0, 32)}.png`;

const version = (v: number, proposal: string | null, at: string, by = "claude") => ({
  v,
  proposal,
  at,
  by,
  width: 375,
  height: 812,
});

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "screenbook-apply-"));
  store = new DirectoryScreenbookStore(root);
  await put("storefront/project.json", {
    name: "Northwind Storefront",
    head: "head.html",
    sections: [{ id: "checkout", name: "Checkout", screens: ["cart", "pay"] }],
    pages: [
      { id: "telas", name: "Screens", sections: ["checkout"] },
      { id: "flows", name: "Flows", kind: "board", sections: [] },
    ],
  });
  await put("storefront/boards/flows.json", {
    rev: 4,
    items: {
      s1: { id: "s1", type: "screen", x: 0, y: 0, w: 280, h: 210, z: 1, screen: "cart", version: 2 },
      t1: { id: "t1", type: "text", x: 0, y: 260, w: 240, h: 40, z: 2, text: "Then pay", color: "ink", size: 18 },
      i1: { id: "i1", type: "image", x: 0, y: 320, w: 120, h: 80, z: 3, src: boardPictureFile, text: "Receipt" },
    },
  });
  await put(`storefront/boards/flows/images/${boardPictureFile}`, boardPicture);
  await put("storefront/head.html", "<style>:root{--ink:#222}</style>");
  await put("storefront/screens/cart/meta.json", {
    id: "cart",
    name: "Cart",
    section: "checkout",
    route: "/cart",
    official: 2,
    versions: [
      version(1, "first-pass", "2026-10-01T10:00:00.000Z"),
      { ...version(2, "first-pass", "2026-10-02T10:00:00.000Z"), parts: { topbar: 1 }, kept: { topbar: 1 } },
    ],
  });
  await put("storefront/screens/cart/v1.html", '<sb-part name="topbar"></sb-part><main data-el="items">Cart</main>');
  await put("storefront/screens/cart/v1.png", "png-one");
  await put("storefront/screens/cart/v2.html", '<sb-part name="topbar"></sb-part><main data-el="items">Cart v2</main>');
  await put("storefront/screens/pay/meta.json", {
    id: "pay",
    name: "Pay",
    section: "checkout",
    official: null,
    replaces: "cart",
    versions: [version(1, "one-page", "2026-10-03T10:00:00.000Z")],
  });
  await put("storefront/screens/pay/v1.html", '<main data-el="total">Pay</main>');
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
    createdAt: "2026-10-03T09:00:00.000Z",
    screens: { pay: 1 },
  });
  await put("storefront/attachments/pay/c1-1.png", "pixels");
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
        login: "ada-gh",
        kind: "human",
        text: "@claude bigger total",
        images: [{ file: "c1-1.png", type: "image/png" }],
        replyTo: null,
        at: "2026-10-03T11:00:00.000Z",
      },
      {
        id: "c2",
        screen: "pay",
        el: "total",
        els: ["total"],
        version: 1,
        author: "claude",
        kind: "agent",
        text: "Done",
        replyTo: "c1",
        at: "2026-10-03T11:05:00.000Z",
      },
      {
        id: "c3",
        screen: "pay",
        el: null,
        els: null,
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
    versions: [{ v: 1, at: "2026-10-01T00:00:00.000Z", by: "claude" }],
  });
  await put("storefront/parts/topbar/v1.html", "<nav>Shop</nav>");
  await put("storefront/flows.json", [{ from: "cart", el: "items", to: "pay", label: "Pay" }]);
  await put("storefront/stickies.json", [
    {
      id: "s1",
      text: "Ask finance",
      color: "pink",
      section: "checkout",
      x: 5,
      y: 6,
      by: "Ada Lovelace",
      at: "2026-10-05T00:00:00.000Z",
    },
  ]);

  await put("storefront/guide.json", {
    text: "## Refused\n- a colored stripe on one side of a card",
    updatedBy: "claude via ada-gh",
    updatedAt: "2026-10-06T10:00:00.000Z",
    changes: [
      { by: "claude via ada-gh", at: "2026-10-06T10:00:00.000Z", change: "learned from the refused stripe" },
      { by: "ada-gh", at: "2026-10-05T10:00:00.000Z", change: "edited by hand" },
    ],
  });

  drive = await openTestDrive(["ada", "grace"]);
  const ada = await drive.personId("ada");
  await drive.personId("grace");
  const device = await drive.database.query<{ id: string }>("SELECT id FROM devices WHERE person_id = $1 LIMIT 1", [
    ada,
  ]);
  importer = { personId: ada, email: "ada@northwind.example.com", name: "Ada", deviceId: device.rows[0]?.id ?? "" };
  team = (await drive.call("ada", "POST", "/folders", { title: "Screens from the canvas", parentId: null }))
    .json as DriveItem;
});

afterAll(async () => {
  await drive.close();
  await rm(root, { recursive: true, force: true });
});

describe("importing a canvas product into the Drive", () => {
  it("makes a folder with one Screens file that keeps numbers, versions, proposals and approvals", async () => {
    const plan = await planProduct(store, "storefront");
    const people = new Map([
      ["ada-gh", importer.personId],
      ["ada lovelace", importer.personId],
    ]);
    const result = await importProduct(
      drive.database,
      { source: store, blobs: drive.blobs, importer, parentId: team.id, people },
      plan,
    );
    expect(result).toMatchObject({
      proposals: 2,
      screens: 2,
      versions: 3,
      parts: 1,
      links: 1,
      stickies: 1,
      comments: 3,
      canvas: { guide: 2, pages: 2, boards: 1, images: 1 },
    });

    const pages = (await drive.call("ada", "GET", `/screens-files/${result.fileId}/pages`)).json as ScreenPageList;
    expect(pages.pages.map((page) => [page.key, page.kind, page.sections])).toEqual([
      ["telas", "screens", ["checkout"]],
      ["flows", "board", []],
    ]);
    const board = (await drive.call("ada", "GET", `/screens-files/${result.fileId}/boards/flows`)).json as ScreenBoard;
    expect(board.rev).toBe(4);
    expect(board.items.s1).toMatchObject({ type: "screen", screen: "cart", version: 2 });
    expect(board.items.t1).toMatchObject({ type: "text", text: "Then pay" });
    expect(board.items.i1).toMatchObject({ type: "image", src: boardPictureFile, text: "Receipt" });
    const boardImage = await drive.rawAs(
      "ada",
      "GET",
      `/screens-files/${result.fileId}/boards/flows/images/${boardPictureFile}`,
    );
    expect(boardImage.status).toBe(200);
    expect(Buffer.from(boardImage.bytes).equals(boardPicture)).toBe(true);

    const guide = (await drive.call("ada", "GET", `/screens-files/${result.fileId}/guide`)).json as ScreenGuide;
    expect(guide).toMatchObject({
      text: "## Refused\n- a colored stripe on one side of a card",
      version: 2,
      updatedBy: expect.stringMatching(/^claude via /),
      updatedAt: "2026-10-06T10:00:00.000Z",
    });
    expect(guide.changes.map((change) => [change.change, change.at])).toEqual([
      ["learned from the refused stripe", "2026-10-06T10:00:00.000Z"],
      ["edited by hand", "2026-10-05T10:00:00.000Z"],
    ]);
    const guideRows = await drive.database.query<{ made_by: string; legacy_author: string | null }>(
      "SELECT made_by, legacy_author FROM screen_guide_versions WHERE file_id = $1 ORDER BY number",
      [result.fileId],
    );
    expect(guideRows.rows).toEqual([
      { made_by: "person", legacy_author: null },
      { made_by: "ai", legacy_author: null },
    ]);

    const file = (await drive.call("ada", "GET", `/screens-files/${result.fileId}`)).json as ScreensFile;
    expect(file.item).toMatchObject({ title: "Northwind Storefront", parentId: result.folderId });
    expect(file.headHtml).toContain("--ink");
    expect(
      file.screens.map((screen) => [screen.key, screen.number, screen.officialVersion, screen.latestVersion]),
    ).toEqual([["cart", 1, 2, 2]]);

    const list = (await drive.call("ada", "GET", `/screens-files/${result.fileId}/proposals`))
      .json as ScreenProposalList;
    expect(
      list.proposals.map((proposal) => [proposal.key, proposal.status, proposal.screens, proposal.approved]).sort(),
    ).toEqual([
      ["first-pass", "delivered", 1, 1],
      ["one-page", "in-review", 1, 0],
    ]);

    const proposalId = (key: string) => list.proposals.find((entry) => entry.key === key)?.id;
    expect((await drive.call("ada", "GET", "/screenbook-address/storefront")).json).toEqual({
      itemId: result.fileId,
      fileId: result.fileId,
      proposal: null,
    });
    expect((await drive.call("ada", "GET", "/screenbook-address/storefront?proposal=one-page")).json).toEqual({
      itemId: proposalId("one-page"),
      fileId: result.fileId,
      proposal: "one-page",
    });
    expect((await drive.call("ada", "GET", "/screenbook-address/storefront?proposal=gone")).json).toMatchObject({
      itemId: result.fileId,
      proposal: null,
    });
    expect((await drive.call("ada", "GET", "/screenbook-address/nowhere")).status).toBe(404);
    expect((await drive.call("grace", "GET", "/screenbook-address/storefront")).status).toBe(404);

    const addresses = await screenbookAddressMap(drive.database);
    expect(addresses.products.storefront).toEqual({
      fileId: result.fileId,
      proposals: Object.fromEntries(list.proposals.map((proposal) => [proposal.key, proposal.id])),
    });

    const overview = (await drive.call("ada", "GET", `/screens-files/${result.fileId}/viewer/overview`))
      .json as unknown as ViewerOverview;
    expect(overview.proposals.find((proposal) => proposal.id === "first-pass")?.approved.cart).toMatchObject({
      reason: "Live since release 12",
    });
    expect(
      overview.screens
        .find((screen) => screen.id === "cart")
        ?.versions.map((entry) => [entry.v, entry.proposal, entry.at]),
    ).toEqual([
      [1, "first-pass", "2026-10-01T10:00:00.000Z"],
      [2, "first-pass", "2026-10-02T10:00:00.000Z"],
    ]);
    expect(overview.notes.map((note) => [note.kind, note.text, note.replyTo === null])).toEqual([
      ["human", "@claude bigger total", true],
      ["agent", "Done", false],
      ["annotation", "One page", true],
    ]);
    expect(overview.notes.map((note) => [note.text, note.login !== "", note.author])).toEqual([
      ["@claude bigger total", true, expect.any(String)],
      ["Done", false, "claude"],
      ["One page", false, "claude"],
    ]);
    expect(overview.screens.find((screen) => screen.id === "cart")?.versions.map((entry) => entry.by)).toEqual([
      "claude",
      "claude",
    ]);
    expect(overview.flows).toEqual([{ from: "cart", el: "items", to: "pay", label: "Pay" }]);
    expect(overview.stickies).toMatchObject([{ text: "Ask finance", color: "pink", section: "checkout" }]);

    const proposal = list.proposals.find((entry) => entry.key === "one-page");
    const opened = (await drive.call("ada", "GET", `/screens-files/${proposal?.id}`)).json as ScreensFile;
    expect(opened.screens.find((screen) => screen.key === "pay")).toMatchObject({
      bornIn: proposal?.id,
      replaces: "cart",
      proposalVersion: 1,
    });
    const comments = (await drive.call("ada", "GET", `/items/${proposal?.id}/comments`)).json as DriveCommentList;
    expect(comments.comments.find((comment) => comment.body === "Done")?.legacyAuthor).toBe("claude");
    expect(comments.comments.find((comment) => comment.body === "@claude bigger total")?.legacyAuthor).toBeUndefined();
    const pictured = comments.comments.find((comment) => comment.body === "@claude bigger total");
    expect(pictured?.images).toEqual([{ position: 0, mediaType: "image/png", size: 6 }]);
    const picture = await drive.rawAs("ada", "GET", `/items/${proposal?.id}/comments/${pictured?.id}/images/0`);
    expect(new TextDecoder().decode(picture.bytes)).toBe("pixels");
    expect(comments.comments.find((comment) => comment.body === "@claude bigger total")?.screen).toEqual({
      screen: "pay",
      version: 1,
      els: ["total"],
      point: { x: 0.5, y: 0.2 },
    });

    const kept = await drive.database.query(
      "SELECT v.kept_parts FROM screen_versions v JOIN screens s ON s.id = v.screen_id WHERE s.file_id = $1 AND s.key = 'cart' AND v.number = 2",
      [result.fileId],
    );
    expect(kept.rows[0]).toEqual({ kept_parts: { topbar: 1 } });

    const shot = await drive.rawAs("ada", "GET", `/screens-files/${result.fileId}/screens/cart/versions/1/shot`);
    expect(new TextDecoder().decode(shot.bytes)).toBe("png-one");
    const composed = (
      await drive.call("ada", "GET", `/screens-files/${result.fileId}/viewer/screens/cart/versions/1/composed`)
    ).json as { html: string };
    expect(composed.html).toContain("<nav>Shop</nav>");
  });

  it("puts the products in one team folder that the whole company edits, made once", async () => {
    await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [importer.personId]);
    await drive.database.query("INSERT INTO groups (id, name) VALUES ('group_design_01', 'Design')");
    const first = await teamFolderFor(drive.database, importer, "Screens", "group_design_01");
    const again = await teamFolderFor(drive.database, importer, "Screens", "group_design_01");
    expect(again).toBe(first);
    const grants = await drive.database.query<{ principal_kind: string; role: string }>(
      "SELECT principal_kind, role FROM grants WHERE item_id = $1 ORDER BY principal_kind",
      [first],
    );
    expect(grants.rows).toEqual(
      expect.arrayContaining([
        { principal_kind: "company", role: "editor" },
        { principal_kind: "group", role: "editor" },
      ]),
    );
    const opened = await drive.call("grace", "GET", `/items/${first}`);
    expect(opened.status).toBe(200);
    expect((opened.json as unknown as DriveItem).access).toMatchObject({ role: "editor" });
  });

  it("replaces a product imported before and keeps the agent as the author it was", async () => {
    const before = await drive.database.query<{ file_id: string }>(
      "SELECT file_id FROM screenbook_imports WHERE product = 'storefront'",
    );
    const oldFile = before.rows[0]?.file_id ?? "";
    const plan = await planProduct(store, "storefront");
    const again = await importProduct(
      drive.database,
      { source: store, blobs: drive.blobs, importer, parentId: team.id, people: new Map() },
      plan,
    );
    expect(again.replaced).toBeGreaterThan(1);
    expect(again.fileId).not.toBe(oldFile);
    expect((await drive.call("ada", "GET", `/items/${oldFile}`)).status).toBe(404);
    const rows = await drive.database.query<{ file_id: string }>(
      "SELECT file_id FROM screenbook_imports WHERE product = 'storefront'",
    );
    expect(rows.rows).toEqual([{ file_id: again.fileId }]);
    const versions = await drive.database.query<{
      made_by: string;
      made_by_model: string | null;
      legacy_author: string | null;
    }>("SELECT made_by, made_by_model, legacy_author FROM screen_versions ORDER BY created_at");
    expect(versions.rows[0]).toMatchObject({ made_by: "ai", made_by_model: "claude", legacy_author: "claude" });
  });
});
