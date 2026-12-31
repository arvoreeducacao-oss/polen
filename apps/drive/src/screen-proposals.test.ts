import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, ScreenProposalList, ScreensFile } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;
let folder: DriveItem;
let file: ScreensFile;
let goals: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const open = async (who: Who, id: string) => (await call(who, "GET", `/screens-files/${id}`)).json as ScreensFile;

async function share(itemId: string, to: Who, role: "viewer" | "commenter" | "editor") {
  await call("ada", "PUT", `/items/${itemId}/grants`, {
    principal: { kind: "person", id: await drive.personId(to) },
    role,
  });
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  folder = (await call("ada", "POST", "/folders", { title: "Northwind Reader", parentId: null })).json as DriveItem;
  await share(folder.id, "grace", "editor");
  await share(folder.id, "lin", "commenter");
  file = (await call("ada", "POST", "/screens-files", { title: "Student app", parentId: folder.id }))
    .json as ScreensFile;
  for (const [name, html] of [
    ["Shelf", "<main>Shelf</main>"],
    ["Book page", "<main>Book</main>"],
  ] as const) {
    await call("ada", "POST", `/screens-files/${file.item.id}/screens`, { name, section: "Reading", html });
  }
  await call("ada", "POST", `/screens-files/${file.item.id}/screens/shelf/official`, { version: 1 });
  await call("ada", "POST", `/screens-files/${file.item.id}/screens/book-page/official`, { version: 1 });
});

afterAll(async () => {
  await drive.close();
});

describe("proposals of a Screens file", () => {
  it("open inside the file as drafts and read as a copy of it", async () => {
    const created = await call("grace", "POST", `/screens-files/${file.item.id}/proposals`, {
      title: "Reading queue with goals?",
    });
    expect(created.status).toBe(201);
    goals = created.json as ScreensFile;
    expect(goals.item).toMatchObject({ kind: "screens", parentId: file.item.id, status: "draft" });
    expect(goals.fileId).toBe(file.item.id);
    expect(goals.proposal).toMatchObject({ key: "reading-queue-with-goals", status: "draft", screens: 0 });
    expect(goals.screens.map((screen) => [screen.key, screen.officialVersion, screen.proposalVersion])).toEqual([
      ["shelf", 1, null],
      ["book-page", 1, null],
    ]);

    const children = (await call("ada", "GET", `/folders/${folder.id}/children`)).json as { items: DriveItem[] };
    expect(children.items.map((item) => item.title)).toEqual(["Student app"]);
    expect((await open("lin", goals.item.id)).canDraw).toBe(false);
    expect((await call("rita", "GET", `/screens-files/${goals.item.id}`)).status).toBe(404);
    expect((await call("lin", "POST", `/screens-files/${file.item.id}/proposals`, { title: "Mine" })).status).toBe(403);
  });

  it("take new versions and new screens without touching the official file", async () => {
    await call("grace", "POST", `/screens-files/${goals.item.id}/screens/book-page/versions`, {
      html: "<main>Book with goal</main>",
    });
    await call("grace", "POST", `/screens-files/${goals.item.id}/screens`, {
      name: "Shelf with goals",
      section: "Reading",
      replaces: "shelf",
      html: "<main>Goals shelf</main>",
    });
    await call("grace", "POST", `/screens-files/${goals.item.id}/screens`, {
      name: "Weekly goal",
      section: "Reading",
      html: "<main>Goal ring</main>",
    });

    const proposal = await open("ada", goals.item.id);
    expect(proposal.proposal).toMatchObject({ screens: 3, approved: 0 });
    expect(
      Object.fromEntries(
        proposal.screens.map((screen) => [screen.key, [screen.officialVersion, screen.proposalVersion]]),
      ),
    ).toEqual({
      shelf: [1, null],
      "shelf-with-goals": [null, 1],
      "book-page": [1, 2],
      "weekly-goal": [null, 1],
    });

    const official = await open("ada", file.item.id);
    expect(official.screens.map((screen) => screen.key)).toEqual(["shelf", "book-page"]);
    expect(official.screens.find((screen) => screen.key === "book-page")).toMatchObject({
      officialVersion: 1,
      latestVersion: 2,
    });
    expect(official.openProposals.map((entry) => entry.title)).toEqual(["Reading queue with goals?"]);
    expect(
      (await call("grace", "POST", `/screens-files/${goals.item.id}/screens/book-page/official`, { version: 2 }))
        .status,
    ).toBe(400);
  });

  it("move through draft, in review and decided by hand, never to delivered or closed", async () => {
    expect((await call("grace", "PUT", `/items/${goals.item.id}/status`, { label: "in-review" })).status).toBe(200);
    expect((await call("grace", "PUT", `/items/${goals.item.id}/status`, { label: "delivered" })).status).toBe(400);
    expect((await call("ada", "PUT", `/items/${file.item.id}/status`, { label: "draft" })).status).toBe(400);
    expect((await open("ada", goals.item.id)).proposal?.status).toBe("in-review");
  });

  it("approve one screen, then the rest, merging into the official file and moving to delivered", async () => {
    const one = await call("ada", "POST", `/screens-files/${goals.item.id}/approve`, {
      screen: "book-page",
      reason: "Live in release 14",
    });
    expect(one.status).toBe(200);
    expect((one.json as ScreensFile).proposal).toMatchObject({ status: "in-review", approved: 1 });
    expect(
      (await open("ada", file.item.id)).screens.find((screen) => screen.key === "book-page")?.officialVersion,
    ).toBe(2);

    const rest = (await call("ada", "POST", `/screens-files/${goals.item.id}/approve`, {})).json as ScreensFile;
    expect(rest.proposal).toMatchObject({ status: "delivered", approved: 3 });
    expect(rest.canDraw).toBe(false);

    const official = await open("ada", file.item.id);
    expect(
      Object.fromEntries(
        official.screens.map((screen) => [screen.key, [screen.officialVersion, screen.archived?.replacedBy ?? null]]),
      ),
    ).toEqual({
      shelf: [1, "shelf-with-goals"],
      "shelf-with-goals": [1, null],
      "book-page": [2, null],
      "weekly-goal": [1, null],
    });
    expect(official.openProposals).toEqual([]);
    expect(
      (
        await call("grace", "POST", `/screens-files/${goals.item.id}/screens/book-page/versions`, {
          html: "<p>late</p>",
        })
      ).status,
    ).toBe(409);
  });

  it("archive a proposal into the history, keeping its versions and leaving its new screens out of the file", async () => {
    const dark = (await call("grace", "POST", `/screens-files/${file.item.id}/proposals`, { title: "Dark reader" }))
      .json as ScreensFile;
    await call("grace", "POST", `/screens-files/${dark.item.id}/screens`, {
      name: "Dark reader",
      section: "Reading",
      html: "<main>Dark</main>",
    });
    await call("grace", "POST", `/screens-files/${dark.item.id}/screens/shelf/versions`, {
      html: "<main>Dark shelf</main>",
    });
    const archived = await call("grace", "POST", `/screens-files/${dark.item.id}/archive`, {
      reason: "Not this semester",
    });
    expect((archived.json as ScreensFile).proposal?.status).toBe("closed");
    expect((await call("grace", "POST", `/screens-files/${dark.item.id}/approve`, {})).status).toBe(409);

    const official = await open("ada", file.item.id);
    expect(official.screens.map((screen) => screen.key)).not.toContain("dark-reader");
    expect(official.screens.find((screen) => screen.key === "shelf")).toMatchObject({
      officialVersion: 1,
      latestVersion: 2,
    });
    const list = (await call("lin", "GET", `/screens-files/${file.item.id}/proposals`)).json as ScreenProposalList;
    expect(list.proposals.map((entry) => [entry.title, entry.status])).toEqual([
      ["Dark reader", "closed"],
      ["Reading queue with goals?", "delivered"],
    ]);

    const reopened = await call("grace", "PUT", `/items/${dark.item.id}/status`, { label: "in-review", reopen: true });
    expect(reopened.status).toBe(200);
    expect((await open("grace", dark.item.id)).canDraw).toBe(true);
  });

  it("go wherever the file goes and cannot be moved or trashed on their own", async () => {
    const other = (await call("ada", "POST", "/folders", { title: "Archive", parentId: null })).json as DriveItem;
    expect((await call("ada", "POST", "/move", { itemIds: [goals.item.id], parentId: other.id })).status).toBe(400);
    expect((await call("grace", "POST", "/trash", { itemIds: [goals.item.id] })).status).toBe(400);
    expect((await call("ada", "POST", "/trash", { itemIds: [file.item.id] })).status).toBe(200);
    expect((await call("grace", "GET", `/screens-files/${goals.item.id}`)).status).toBe(404);
    expect((await call("ada", "POST", `/trash/${file.item.id}/restore`, {})).status).toBe(200);
    expect((await open("grace", goals.item.id)).proposal?.status).toBe("delivered");
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
