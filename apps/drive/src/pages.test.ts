import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  DriveAnswerRead,
  DriveItem,
  DrivePageManifest,
  DrivePagePublished,
  DriveStatusHistory,
  DriveStatusSet,
} from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
});

afterAll(async () => {
  await drive.close();
});

function call(who: Who, method: string, path: string, payload?: unknown) {
  return drive.call(who, method, path, payload);
}

async function publish(who: Who, body: Record<string, unknown>) {
  const result = await call(who, "POST", "/pages/publish", { folderId: null, tab: "document", ...body });
  return { status: result.status, json: result.json as unknown as DrivePagePublished };
}

async function manifestOf(who: Who, item: DriveItem): Promise<DrivePageManifest> {
  const version = await call(who, "GET", `/items/${item.id}/versions/${item.currentVersion}`);
  return version.json.manifest as DrivePageManifest;
}

async function grant(itemId: string, who: Who, role: "viewer" | "commenter" | "editor") {
  await drive.database.query(
    `INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by)
     VALUES ($1, 'person', $2, $3, $4)
     ON CONFLICT (item_id, principal_kind, principal_id) DO UPDATE SET role = EXCLUDED.role`,
    [itemId, await drive.personId(who), role, await drive.personId("ada")],
  );
}

let page: DriveItem;

describe("publishing a page", () => {
  it("creates a draft page in My files with its first document version", async () => {
    const first = await publish("ada", { title: "Northwind pricing", html: "<h1>Pricing v1</h1>" });
    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({
      created: true,
      tab: "document",
      tabVersion: 1,
      unchanged: false,
      status: "draft",
      statusMoved: true,
      item: { kind: "page", title: "Northwind pricing", status: "draft", statusLabel: "draft", currentVersion: 1 },
    });
    page = first.json.item;
    const manifest = await manifestOf("ada", page);
    expect(manifest.tabs.document).toHaveLength(1);
    expect(manifest.tabs.document?.[0]).toMatchObject({ number: 1, itemVersion: 1, label: null });
    expect(manifest.tabs.document?.[0]?.content).toMatchObject({
      type: "html",
      blob: { mediaType: "text/html;charset=utf-8" },
    });
    const mine = (await call("ada", "GET", "/mine")).json.items as DriveItem[];
    expect(mine.map((item) => item.id)).toContain(page.id);
  });

  it("treats the title as the address, whatever its case or accents", async () => {
    const plan = await publish("ada", { title: "NORTHWIND  Pricing", tab: "plan", html: "<p>Plan</p>" });
    expect(plan.status).toBe(200);
    expect(plan.json).toMatchObject({ created: false, tab: "plan", tabVersion: 1, item: { id: page.id } });
    expect(plan.json.item.title).toBe("Northwind pricing");
    const again = await publish("ada", { title: "Northwînd pricing", html: "<h1>Pricing v2</h1>" });
    expect(again.json).toMatchObject({ created: false, tabVersion: 2, item: { id: page.id, currentVersion: 3 } });
    const manifest = await manifestOf("ada", again.json.item);
    expect(manifest.tabs.document?.map((version) => version.number)).toEqual([1, 2]);
    expect(manifest.tabs.plan?.map((version) => version.itemVersion)).toEqual([2]);
  });

  it("does not spend a version when the html did not change", async () => {
    const same = await publish("ada", { title: "Northwind pricing", html: "<h1>Pricing v2</h1>" });
    expect(same.json).toMatchObject({ unchanged: true, tabVersion: 2, item: { currentVersion: 3 } });
  });

  it("keeps the last 12 versions of each tab and keeps counting", async () => {
    for (let n = 3; n <= 14; n += 1) {
      await publish("ada", { title: "Northwind pricing", html: `<h1>Pricing v${n}</h1>` });
    }
    const latest = (await call("ada", "GET", `/items/${page.id}`)).json as unknown as DriveItem;
    const manifest = await manifestOf("ada", latest);
    expect(manifest.tabs.document?.map((version) => version.number)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(manifest.tabs.plan).toHaveLength(1);
    const oldest = await call("ada", "GET", `/items/${page.id}/versions/1`);
    expect(oldest.status).toBe(200);
  });

  it("takes a link on the screens and document tabs only", async () => {
    const link = { url: "https://screens.northwind.example.com/p/42", title: "Pricing screens" };
    const screens = await publish("ada", { title: "Northwind pricing", tab: "screens", link });
    expect(screens.json).toMatchObject({ tab: "screens", tabVersion: 1 });
    const manifest = await manifestOf("ada", screens.json.item);
    expect(manifest.tabs.screens?.[0]?.content).toEqual({ type: "link", ...link });
    expect((await publish("ada", { title: "Northwind pricing", tab: "plan", link })).status).toBe(400);
    const document = { url: "https://drive.northwind.example.com/drive/i/doc_pricing01", title: "Pricing" };
    const linked = await publish("ada", { title: "Northwind discounts", tab: "document", link: document });
    expect(linked.json).toMatchObject({ tab: "document", tabVersion: 1 });
    const withDocument = await manifestOf("ada", linked.json.item);
    expect(withDocument.tabs.document?.[0]?.content).toEqual({ type: "link", ...document });
    expect(
      (
        await publish("ada", {
          title: "Northwind pricing",
          tab: "screens",
          link: { ...link, url: "http://plain.example.com" },
        })
      ).status,
    ).toBe(400);
    expect((await publish("ada", { title: "Northwind pricing", html: "<p>a</p>", link })).status).toBe(400);
    expect((await publish("ada", { title: "Northwind pricing", tab: "slides", html: "<p>a</p>" })).status).toBe(400);
    const lens = await publish("ada", { title: "Northwind pricing", tab: "lens", html: "<p>Map of the change</p>" });
    expect(lens.json).toMatchObject({ tab: "lens", tabVersion: 1 });
  });

  it("accepts html uploaded first as a blob, and refuses a blob that is not html", async () => {
    const bytes = new TextEncoder().encode("<h1>Uploaded</h1>");
    const ref = blobRefOf(bytes, "documento.html", "text/html");
    await drive.upload("ada", ref.sha256, bytes);
    const uploaded = await publish("ada", { title: "Uploaded page", blob: ref });
    expect(uploaded.status).toBe(201);
    const notHtml = blobRefOf(bytes, "notes.txt", "text/plain");
    expect((await publish("ada", { title: "Uploaded page", blob: notHtml })).status).toBe(400);
    const strange = blobRefOf(new TextEncoder().encode("<p>never uploaded</p>"), "x.html", "text/html");
    expect((await publish("ada", { title: "Uploaded page", blob: strange })).json).toEqual({ error: "blob_missing" });
  });

  it("keeps the AI's markdown notes on the context tab only, and reads them back", async () => {
    const notes = "# Context: Northwind pricing\n\n## Where it stopped\n- Step 2 is next.";
    const context = await publish("ada", { title: "Northwind pricing", tab: "context", markdown: notes });
    expect(context.status).toBe(200);
    expect(context.json).toMatchObject({ tab: "context", tabVersion: 1, unchanged: false });
    const manifest = await manifestOf("ada", context.json.item);
    expect(manifest.tabs.context?.[0]?.content).toMatchObject({
      type: "markdown",
      blob: { mediaType: "text/markdown;charset=utf-8", name: "context.md" },
    });
    const again = await publish("ada", { title: "Northwind pricing", tab: "context", markdown: notes });
    expect(again.json).toMatchObject({ tabVersion: 1, unchanged: true });
    expect((await publish("ada", { title: "Northwind pricing", markdown: notes })).status).toBe(400);
    expect((await publish("ada", { title: "Northwind pricing", tab: "context", html: "<p>a</p>" })).status).toBe(400);
    const read = (await call("ada", "GET", `/answers/items/${context.json.item.id}`))
      .json as unknown as DriveAnswerRead;
    expect(read.text).toContain("## context (v1)");
    expect(read.text).toContain("Step 2 is next.");
  });

  it("keeps pages out of the generic item and version routes", async () => {
    const manifest = { kind: "page", tabs: {} };
    expect((await call("ada", "POST", "/items", { title: "Sneaky", parentId: null, manifest })).status).toBe(400);
    expect(
      (await call("ada", "POST", `/items/${page.id}/versions`, { baseVersion: page.currentVersion, manifest })).status,
    ).toBe(400);
    expect(
      (await call("ada", "POST", `/items/${page.id}/versions/1/restore`, { baseVersion: page.currentVersion })).status,
    ).toBe(403);
  });

  it("follows a rename, so the new title is the address", async () => {
    const renamed = await call("ada", "PATCH", `/items/${page.id}`, { title: "Northwind pricing 2027" });
    expect(renamed.status).toBe(200);
    const next = await publish("ada", { title: "Northwind pricing 2027", tab: "plan", html: "<p>Plan v2</p>" });
    expect(next.json).toMatchObject({ created: false, item: { id: page.id } });
    const fresh = await publish("ada", { title: "Northwind pricing", html: "<h1>New page</h1>" });
    expect(fresh.json.created).toBe(true);
  });
});

describe("pages in a shared folder", () => {
  let folder: DriveItem;
  let shared: DriveItem;

  it("gives everyone who can edit the folder the same page for the same title", async () => {
    folder = (await call("ada", "POST", "/folders", { title: "Team pages", parentId: null }))
      .json as unknown as DriveItem;
    shared = (await publish("ada", { title: "Q1 plan", folderId: folder.id, html: "<p>Ada</p>" })).json.item;
    await grant(folder.id, "grace", "editor");
    const graces = await publish("grace", { title: "Q1 Plan", folderId: folder.id, html: "<p>Grace</p>" });
    expect(graces.json).toMatchObject({ created: false, tabVersion: 2, item: { id: shared.id } });
    const own = await publish("grace", { title: "Q1 plan", html: "<p>Mine</p>" });
    expect(own.json.created).toBe(true);
    expect(own.json.item.id).not.toBe(shared.id);
  });

  it("refuses to publish for someone who can only view the folder, or cannot see it", async () => {
    await grant(folder.id, "lin", "viewer");
    expect((await publish("lin", { title: "Q1 plan", folderId: folder.id, html: "<p>Lin</p>" })).status).toBe(403);
    await drive.database.query("DELETE FROM grants WHERE item_id = $1 AND principal_id = $2", [
      folder.id,
      await drive.personId("lin"),
    ]);
    expect((await publish("lin", { title: "Q1 plan", folderId: folder.id, html: "<p>Lin</p>" })).status).toBe(404);
  });

  it("lets the AI read every tab's latest version", async () => {
    await publish("ada", { title: "Q1 plan", folderId: folder.id, tab: "plan", html: "<p>Ship the tracker</p>" });
    const read = (await call("grace", "GET", `/answers/items/${shared.id}`)).json as unknown as DriveAnswerRead;
    expect(read.text).toContain("## document (v2)");
    expect(read.text).toContain("Grace");
    expect(read.text).toContain("## plan (v1)");
    expect(read.text).toContain("Ship the tracker");
  });
});

describe("status", () => {
  let item: DriveItem;

  it("moves forward with each label, and keeps the suffix", async () => {
    item = (await publish("ada", { title: "Status page", html: "<p>1</p>" })).json.item;
    const review = await publish("ada", { title: "Status page", html: "<p>2</p>", label: "in-review" });
    expect(review.json).toMatchObject({ status: "in-review", statusMoved: true });
    const decided = await call("ada", "PUT", `/items/${item.id}/status`, { label: "decided-option-b" });
    expect(decided.json as unknown as DriveStatusSet).toMatchObject({
      moved: true,
      item: { status: "decided", statusLabel: "decided-option-b" },
    });
    const turn = await call("ada", "PUT", `/items/${item.id}/status`, { label: "decided-new-vendor" });
    expect(turn.json).toMatchObject({ moved: true, item: { status: "decided", statusLabel: "decided-new-vendor" } });
  });

  it("never goes back on its own, and goes back on purpose with reopen", async () => {
    const back = await publish("ada", { title: "Status page", html: "<p>3</p>", label: "in-review" });
    expect(back.json).toMatchObject({ unchanged: false, status: "decided", statusMoved: false });
    const same = await call("ada", "PUT", `/items/${item.id}/status`, { label: "decided-new-vendor" });
    expect(same.json).toMatchObject({ moved: false });
    const reopened = await call("ada", "PUT", `/items/${item.id}/status`, { label: "in-review", reopen: true });
    expect(reopened.json).toMatchObject({ moved: true, item: { status: "in-review" } });
    const history = (await call("ada", "GET", `/items/${item.id}/status`)).json as unknown as DriveStatusHistory;
    expect(history.status).toBe("in-review");
    expect(history.history.map((change) => change.label)).toEqual([
      "in-review",
      "decided-new-vendor",
      "decided-option-b",
      "in-review",
      "draft",
    ]);
    expect(history.history[0]).toMatchObject({
      previous: "decided",
      reopened: true,
      by: { email: "ada@northwind.example.com" },
    });
    expect(history.history.at(-1)).toMatchObject({ previous: null, reopened: false });
  });

  it("refuses a label outside the five states, a viewer, and an item without status", async () => {
    expect((await call("ada", "PUT", `/items/${item.id}/status`, { label: "approved" })).status).toBe(400);
    expect((await call("ada", "PUT", `/items/${item.id}/status`, { label: "em-revisao" })).status).toBe(400);
    expect((await call("grace", "PUT", `/items/${item.id}/status`, { label: "closed" })).status).toBe(404);
    await grant(item.id, "grace", "viewer");
    expect((await call("grace", "PUT", `/items/${item.id}/status`, { label: "closed" })).status).toBe(403);
    expect((await call("grace", "GET", `/items/${item.id}/status`)).status).toBe(200);
    const folder = (await call("ada", "POST", "/folders", { title: "No status", parentId: null }))
      .json as unknown as DriveItem;
    expect((await call("ada", "PUT", `/items/${folder.id}/status`, { label: "closed" })).status).toBe(400);
    expect((await call("ada", "GET", `/items/${folder.id}/status`)).status).toBe(400);
  });

  it("records every change in the audit log and keeps the chain whole", async () => {
    const events = await drive.database.query<{ details: Record<string, unknown> }>(
      "SELECT details FROM audit_events WHERE action = 'item.status_changed' AND item_id = $1 ORDER BY seq",
      [item.id],
    );
    expect(events.rows.map((row) => row.details.label)).toEqual([
      "draft",
      "in-review",
      "decided-option-b",
      "decided-new-vendor",
      "in-review",
    ]);
    expect(events.rows.at(-1)?.details).toMatchObject({ previous: "decided", reopened: true });
    expect((await verifyAuditChain(drive.database)).ok).toBe(true);
  });
});
