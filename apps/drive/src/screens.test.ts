import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, ScreenDetail, ScreensFile } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { purgeOrphanBlobs } from "./orphan-blobs.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;
let folder: DriveItem;
let studentApp: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const file = async (who: Who, id: string) => (await call(who, "GET", `/screens-files/${id}`)).json as ScreensFile;

async function share(itemId: string, to: Who, role: "viewer" | "commenter" | "editor") {
  await call("ada", "PUT", `/items/${itemId}/grants`, {
    principal: { kind: "person", id: await drive.personId(to) },
    role,
  });
}

async function draw(who: Who, id: string, payload: Record<string, unknown>) {
  return call(who, "POST", `/screens-files/${id}/screens`, payload);
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  folder = (await call("ada", "POST", "/folders", { title: "Northwind Reader", parentId: null })).json as DriveItem;
  await share(folder.id, "grace", "editor");
  await share(folder.id, "lin", "viewer");
  studentApp = (
    await call("ada", "POST", "/screens-files", {
      title: "Student app",
      parentId: folder.id,
      headHtml: "<style>:root{--ink:#1f2a24}</style>",
    })
  ).json as ScreensFile;
});

afterAll(async () => {
  await drive.close();
});

describe("Screens files", () => {
  it("live in any folder, several per folder, with the folder's access", async () => {
    expect(studentApp.item.kind).toBe("screens");
    expect(studentApp.item.parentId).toBe(folder.id);
    expect(studentApp.headHtml).toContain("--ink");
    expect(studentApp.screens).toEqual([]);
    expect(studentApp.canDraw).toBe(true);

    const teacherApp = await call("grace", "POST", "/screens-files", { title: "Teacher app", parentId: folder.id });
    expect(teacherApp.status).toBe(201);
    const children = (await call("lin", "GET", `/folders/${folder.id}/children`)).json as { items: DriveItem[] };
    expect(
      children.items
        .filter((item) => item.kind === "screens")
        .map((item) => item.title)
        .sort(),
    ).toEqual(["Student app", "Teacher app"]);

    expect((await file("lin", studentApp.item.id)).canDraw).toBe(false);
    expect((await call("rita", "GET", `/screens-files/${studentApp.item.id}`)).status).toBe(404);
  });

  it("keep versions per screen, numbered on their own, with sections and order", async () => {
    const home = await draw("ada", studentApp.item.id, {
      name: "Home",
      section: "Reading",
      route: "/home",
      html: '<main data-el="shelf">Your shelf</main>',
    });
    expect(home.status).toBe(201);
    const detail = home.json as ScreenDetail;
    expect(detail).toMatchObject({
      key: "home",
      number: 1,
      section: "reading",
      latestVersion: 1,
      officialVersion: null,
    });
    expect(detail.versions[0]).toMatchObject({ number: 1, width: 1280, height: 800, proposalId: null, hasShot: false });

    await draw("grace", studentApp.item.id, { name: "Book page", section: "Reading", html: "<main>Book</main>" });
    await draw("grace", studentApp.item.id, {
      name: "Search",
      section: "Reading",
      after: "home",
      width: 375,
      height: 812,
      html: "<main>Search</main>",
    });
    await draw("ada", studentApp.item.id, {
      name: "Home · empty",
      section: "Ignored",
      variantOf: "home",
      html: "<main>Nothing yet</main>",
    });

    const opened = await file("lin", studentApp.item.id);
    expect(opened.sections).toEqual([
      { key: "reading", name: "Reading", screens: ["home", "home-empty", "search", "book-page"] },
    ]);
    expect(opened.screens.find((screen) => screen.key === "home-empty")).toMatchObject({
      variantOf: "home",
      number: 4,
    });

    const second = await call("grace", "POST", `/screens-files/${studentApp.item.id}/screens/home/versions`, {
      html: '<main data-el="shelf">Your shelf, with goals</main>',
      madeBy: { type: "ai", model: "claude-opus-5-5" },
    });
    expect(second.status).toBe(201);
    const homeNow = second.json as ScreenDetail;
    expect(homeNow.latestVersion).toBe(2);
    expect(homeNow.versions.map((version) => version.number)).toEqual([2, 1]);
    expect(homeNow.versions[0]?.madeBy).toEqual({ type: "ai", model: "claude-opus-5-5" });
    expect(homeNow.versions[0]?.author?.id).toBe(await drive.personId("grace"));

    const html = await drive.rawAs("lin", "GET", `/screens-files/${studentApp.item.id}/screens/home/versions/1/html`);
    expect(html.status).toBe(200);
    expect(new TextDecoder().decode(html.bytes)).toBe('<main data-el="shelf">Your shelf</main>');
    expect(html.headers.get("content-security-policy")).toContain("sandbox");
    expect(
      (await drive.rawAs("rita", "GET", `/screens-files/${studentApp.item.id}/screens/home/versions/1/html`)).status,
    ).toBe(404);
  });

  it("refuse drawing to people who cannot edit and keys that are taken", async () => {
    expect((await draw("lin", studentApp.item.id, { name: "Profile", section: "You", html: "<p>Me</p>" })).status).toBe(
      403,
    );
    expect(
      (await draw("ada", studentApp.item.id, { name: "Home", section: "Reading", html: "<p>Again</p>" })).status,
    ).toBe(400);
    expect(
      (await call("lin", "POST", `/screens-files/${studentApp.item.id}/screens/home/versions`, { html: "<p>x</p>" }))
        .status,
    ).toBe(403);
    expect((await call("ada", "POST", "/screens-files", { title: "Loose", parentId: studentApp.item.id })).status).toBe(
      400,
    );
  });

  it("mark one version official, and the screen it replaces leaves", async () => {
    const official = await call("ada", "POST", `/screens-files/${studentApp.item.id}/screens/home/official`, {
      version: 1,
      reason: "Live since the November release",
    });
    expect((official.json as ScreenDetail).officialVersion).toBe(1);
    expect(
      (await call("ada", "POST", `/screens-files/${studentApp.item.id}/screens/home/official`, { version: 9 })).status,
    ).toBe(400);
    expect(
      (await call("lin", "POST", `/screens-files/${studentApp.item.id}/screens/home/official`, { version: 2 })).status,
    ).toBe(403);

    await draw("grace", studentApp.item.id, {
      name: "Home with goals",
      section: "Reading",
      replaces: "home",
      html: "<main>Goals</main>",
    });
    await call("grace", "POST", `/screens-files/${studentApp.item.id}/screens/home-with-goals/official`, {
      version: 1,
    });
    const opened = await file("ada", studentApp.item.id);
    expect(opened.screens.find((screen) => screen.key === "home")?.archived).toMatchObject({
      replacedBy: "home-with-goals",
    });
    expect(opened.sections[0]?.screens.slice(0, 2)).toEqual(["home", "home-with-goals"]);

    const restored = await call("ada", "POST", `/screens-files/${studentApp.item.id}/screens/home/restore`, {});
    expect((restored.json as ScreenDetail).archived).toBeNull();
    const archived = await call("ada", "POST", `/screens-files/${studentApp.item.id}/screens/book-page/archive`, {
      reason: "Merged into the shelf",
    });
    expect((archived.json as ScreenDetail).archived).toMatchObject({
      reason: "Merged into the shelf",
      replacedBy: null,
    });
  });

  it("take a screen or a part bigger than a request through an uploaded blob", async () => {
    const big = `<main data-el="page">${"<p>Row</p>".repeat(110_000)}</main>`;
    const bytes = new TextEncoder().encode(big);
    const ref = blobRefOf(bytes, "screen.html", "text/html");
    expect((await drive.upload("grace", ref.sha256, bytes)).status).toBe(201);
    const htmlBlob = { sha256: ref.sha256, size: bytes.byteLength };
    const bigFile = (await call("ada", "POST", "/screens-files", { title: "Back office", parentId: folder.id }))
      .json as ScreensFile;

    expect((await draw("ada", bigFile.item.id, { name: "Big list", section: "Library", htmlBlob })).json).toEqual({
      error: "blob_missing",
    });
    const drawn = await draw("grace", bigFile.item.id, { name: "Big list", section: "Library", htmlBlob });
    expect(drawn.status).toBe(201);
    const key = (drawn.json as unknown as ScreenDetail).key;
    const source = await drive.rawAs("ada", "GET", `/screens-files/${bigFile.item.id}/screens/${key}/versions/1/html`);
    expect(source.bytes.byteLength).toBe(bytes.byteLength);

    const both = await call("grace", "POST", `/screens-files/${bigFile.item.id}/screens/${key}/versions`, {
      html: "<main>Small</main>",
      htmlBlob,
    });
    expect(both.status).toBe(400);
    const part = await call("grace", "PUT", `/screens-files/${bigFile.item.id}/parts/big-footer`, { htmlBlob });
    expect(part.status).toBe(200);
  });

  it("rearrange sections and screens, keeping variations with their screen", async () => {
    await draw("ada", studentApp.item.id, { name: "Profile", section: "You", html: "<p>Me</p>" });
    const arranged = await call("ada", "PUT", `/screens-files/${studentApp.item.id}/sections`, {
      sections: [
        { name: "You", screens: ["profile", "home"] },
        { name: "Reading", screens: ["search", "home-with-goals"] },
      ],
    });
    expect(arranged.status).toBe(200);
    const opened = arranged.json as ScreensFile;
    expect(opened.sections.map((section) => section.key)).toEqual(["you", "reading"]);
    expect(opened.sections[0]?.screens).toEqual(["profile", "home", "home-empty"]);
    expect(opened.sections[1]?.screens).toEqual(["search", "home-with-goals", "book-page"]);
    expect(
      (
        await call("ada", "PUT", `/screens-files/${studentApp.item.id}/sections`, {
          sections: [{ name: "X", screens: ["nope"] }],
        })
      ).status,
    ).toBe(400);
  });

  it("keep screen files alive through the orphan cleanup and attach screenshots the author uploaded", async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const shot = blobRefOf(png, "home.png", "image/png");
    expect((await drive.upload("grace", shot.sha256, png)).status).toBe(201);
    const withShot = await call("grace", "POST", `/screens-files/${studentApp.item.id}/screens/search/versions`, {
      html: "<main>Search v2</main>",
      shot,
    });
    expect((withShot.json as ScreenDetail).versions[0]?.hasShot).toBe(true);
    const missing = blobRefOf(new Uint8Array([9, 9, 9]), "x.png", "image/png");
    expect(
      (
        await call("grace", "POST", `/screens-files/${studentApp.item.id}/screens/search/versions`, {
          html: "<p>x</p>",
          shot: missing,
        })
      ).status,
    ).toBe(400);

    const later = () => new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await purgeOrphanBlobs(drive.database, drive.blobs, later);
    const picture = await drive.rawAs(
      "lin",
      "GET",
      `/screens-files/${studentApp.item.id}/screens/search/versions/2/shot`,
    );
    expect(picture.status).toBe(200);
    expect([...picture.bytes]).toEqual([...png]);
    const html = await drive.rawAs("lin", "GET", `/screens-files/${studentApp.item.id}/screens/home/versions/1/html`);
    expect(html.status).toBe(200);
  });

  it("record every change in the audit chain", async () => {
    const actions = await drive.database.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE item_id = $1 ORDER BY seq",
      [studentApp.item.id],
    );
    const seen = new Set(actions.rows.map((row) => row.action));
    for (const action of [
      "item.created",
      "screen.created",
      "screen.version_added",
      "screen.official_set",
      "screen.archived",
      "screen.restored",
      "screens.arranged",
    ]) {
      expect(seen.has(action)).toBe(true);
    }
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
