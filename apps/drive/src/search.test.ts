import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, DriveSearchResults } from "@polen/shared";
import { indexPendingItems } from "./search.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let board: DriveItem;
let policy: DriveItem;
let calculator: DriveItem;
let notes: DriveItem;

const page = new TextEncoder().encode(
  "<html><head><script>const secretToken = 1</script></head><body><h1>Pricing calculator</h1><p>Volume tier first, then the nonprofit rate on top.</p></body></html>",
);
const pageRef = blobRefOf(page, "index.html", "text/html");

const message = (id: string, text: string) => ({
  id,
  role: "user",
  text,
  attachments: [],
  model: null,
  createdAt: "2026-11-25T12:00:00.000Z",
});

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

async function search(who: Who, query: string): Promise<{ titles: string[]; results: DriveSearchResults["results"] }> {
  const found = await call(who, "GET", `/search?${query}`);
  const results = (found.json as DriveSearchResults).results;
  return { titles: results.map((result) => result.item.title), results };
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.upload("ada", pageRef.sha256, page);
  board = (await call("ada", "POST", "/folders", { title: "Board", parentId: null })).json as DriveItem;
  policy = (
    await call("ada", "POST", "/items", {
      title: "Discount policy for nonprofits",
      parentId: board.id,
      manifest: {
        kind: "conversation",
        messages: [message("m1", "Café résumé review: nonprofits get 30% off, yearly billing only.")],
      },
    })
  ).json as DriveItem;
  calculator = (
    await call("ada", "POST", "/items", {
      title: "Quote builder",
      parentId: board.id,
      manifest: { kind: "artifact", artifactKind: "html", language: null, content: pageRef },
    })
  ).json as DriveItem;
  notes = (
    await call("lin", "POST", "/items", {
      title: "Lin's notes",
      parentId: null,
      manifest: { kind: "conversation", messages: [message("m1", "Nonprofit discount needs proof of status.")] },
    })
  ).json as DriveItem;
  await call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "viewer",
  });
  await call("ada", "PUT", `/items/${policy.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "viewer",
  });
  expect(await indexPendingItems(drive.database, drive.blobs)).toBe(4);
  expect(await indexPendingItems(drive.database, drive.blobs)).toBe(0);
});

afterAll(async () => {
  await drive.close();
});

describe("Drive search", () => {
  it("finds words in titles, messages and the visible text of artifacts, by prefix and without accents", async () => {
    expect((await search("ada", "q=cafe%20resume")).titles).toEqual(["Discount policy for nonprofits"]);
    expect((await search("ada", "q=nonprof")).titles).toEqual(["Discount policy for nonprofits", "Quote builder"]);
    expect((await search("ada", "q=volume%20tier")).titles).toEqual(["Quote builder"]);
    expect((await search("ada", "q=secretToken")).titles).toEqual([]);
    expect((await search("ada", "q=%27%3A*%20%26")).titles).toEqual([]);
  });

  it("returns only what the person can open, with a snippet and only the folders they can see", async () => {
    const forGrace = await search("grace", "q=nonprofit");
    expect(forGrace.titles).toEqual(["Discount policy for nonprofits", "Quote builder"]);
    expect(forGrace.results[0]?.path).toEqual(["Board"]);
    expect(forGrace.results[0]?.snippet).toBe("Café résumé review: nonprofits get 30% off, yearly billing only.");

    const forLin = await search("lin", "q=nonprofit");
    expect(forLin.titles.sort()).toEqual(["Discount policy for nonprofits", "Lin's notes"]);
    expect(forLin.results.find((result) => result.item.id === policy.id)?.path).toEqual([]);
    expect((await search("ada", "q=proof%20status")).titles).toEqual([]);
  });

  it("filters by kind and folder, and leaves out the trash", async () => {
    expect((await search("ada", "q=nonprofit&kind=artifact")).titles).toEqual(["Quote builder"]);
    expect((await search("ada", `q=nonprofit&folderId=${board.id}&limit=1`)).results).toHaveLength(1);
    expect((await search("lin", `q=nonprofit&folderId=${board.id}`)).titles).toEqual([
      "Discount policy for nonprofits",
    ]);
    await drive.database.query("UPDATE items SET trashed_at = now(), trash_root = id WHERE id = $1", [notes.id]);
    expect((await search("lin", "q=proof")).titles).toEqual([]);
    expect((await call("ada", "GET", "/search?q=")).status).toBe(400);
    expect((await call("ada", "GET", "/search?q=x&kind=spreadsheet")).status).toBe(400);
  });

  it("reindexes an item after a new version or a rename", async () => {
    await call("ada", "PATCH", `/items/${calculator.id}`, { title: "Seat calculator" });
    await call("ada", "POST", `/items/${policy.id}/versions`, {
      baseVersion: 1,
      manifest: { kind: "conversation", messages: [message("m1", "Charities pay the full price now.")] },
    });
    expect(await indexPendingItems(drive.database, drive.blobs)).toBe(2);
    expect((await search("ada", "q=seat")).titles).toEqual(["Seat calculator"]);
    expect((await search("ada", "q=charities")).titles).toEqual(["Discount policy for nonprofits"]);
    expect((await search("ada", "q=resume")).titles).toEqual([]);
  });
});
