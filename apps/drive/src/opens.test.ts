import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DriveOpenImported,
  DriveShortcutList,
  maxDriveFrequent,
  maxDriveKeptOpens,
  maxDriveRecent,
  type DriveItem,
} from "@polen/shared";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "mia";

const minuteMs = 60 * 1000;
const dayMs = 24 * 60 * minuteMs;

let drive: TestDrive;
let clock = new Date("2026-12-16T12:00:00.000Z");

const page = new TextEncoder().encode("<html><body>Quarterly pricing</body></html>");
const pageRef = blobRefOf(page, "index.html", "text/html");
const artifact = { kind: "artifact", artifactKind: "html", language: null, content: pageRef };

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "mia"], { now: () => clock });
  for (const who of ["ada", "grace", "lin", "mia"] as const) {
    await drive.personId(who);
    await drive.upload(who, pageRef.sha256, page);
  }
});

afterAll(async () => {
  await drive.close();
});

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

async function create(who: Who, title: string, parentId: string | null = null): Promise<DriveItem> {
  return (await call(who, "POST", "/items", { title, parentId, manifest: artifact })).json as DriveItem;
}

const open = (who: Who, id: string) => call(who, "POST", `/shortcuts/opens/${id}`);
const shortcuts = async (who: Who) => DriveShortcutList.parse((await call(who, "GET", "/shortcuts")).json);
const recent = async (who: Who) => (await shortcuts(who)).recent.map((entry) => entry.title);
const tick = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const ago = (ms: number) => new Date(clock.getTime() - ms).toISOString();
const eventCount = async (who: Who, itemId?: string) =>
  Number(
    (
      (
        await drive.database.query(
          "SELECT count(*)::int AS count FROM item_open_events WHERE person_id = $1 AND ($2::text IS NULL OR item_id = $2)",
          [await drive.personId(who), itemId ?? null],
        )
      ).rows[0] as { count: number }
    ).count,
  );
const insertEvent = async (who: Who, itemId: string, openedAt: string) =>
  drive.database.query("INSERT INTO item_open_events (person_id, item_id, opened_at) VALUES ($1, $2, $3)", [
    await drive.personId(who),
    itemId,
    openedAt,
  ]);

describe("recently opened Drive items", () => {
  it("lists each item once, newest first, with what the sidebar needs to describe it", async () => {
    const first = await create("ada", "First file");
    const second = await create("ada", "Second file");
    const opened = await open("ada", first.id);
    expect(opened.status).toBe(200);
    expect(opened.json).toMatchObject({ itemId: first.id, title: "First file", artifactKind: "html", owner: true });
    tick(minuteMs * 20);
    await open("ada", second.id);
    tick(minuteMs * 20);
    await open("ada", first.id);

    const { recent: listed } = await shortcuts("ada");
    expect(listed.map((entry) => entry.title)).toEqual(["First file", "Second file"]);
    expect(listed[0]).toMatchObject({ openedAt: clock.toISOString(), opens: 2 });
    expect(listed[1]).toMatchObject({ opens: 1 });
  });

  it("counts a reopen within ten minutes as the same opening and keeps pushing it forward", async () => {
    const file = await create("grace", "Quick reopen");
    await open("grace", file.id);
    tick(6 * minuteMs);
    await open("grace", file.id);
    tick(6 * minuteMs);
    await open("grace", file.id);
    expect(await eventCount("grace", file.id)).toBe(1);

    tick(10 * minuteMs);
    await open("grace", file.id);
    expect(await eventCount("grace", file.id)).toBe(2);
    expect((await shortcuts("grace")).recent[0]).toMatchObject({ title: "Quick reopen", opens: 2 });
  });

  it("builds the most opened list from the last 30 days only, needing two openings", async () => {
    const busy = await create("lin", "Busy board");
    const twice = await create("lin", "Opened twice");
    const once = await create("lin", "Opened once");
    const stale = await create("lin", "Opened long ago");
    for (const [item, days] of [
      [twice, 1],
      [busy, 2],
      [busy, 3],
      [busy, 4],
      [twice, 5],
      [once, 6],
      [stale, 31],
      [stale, 40],
      [stale, 50],
    ] as const) {
      await insertEvent("lin", item.id, ago(days * dayMs));
    }

    const { frequent, recent: listed } = await shortcuts("lin");
    expect(frequent.map((entry) => [entry.title, entry.opens])).toEqual([
      ["Busy board", 3],
      ["Opened twice", 2],
    ]);
    expect(listed.map((entry) => entry.title)).toEqual([
      "Opened twice",
      "Busy board",
      "Opened once",
      "Opened long ago",
    ]);
    expect(listed.find((entry) => entry.title === "Opened long ago")).toMatchObject({ opens: 1 });
  });

  it("keeps 90 days only, and prunes older events when a new opening is recorded", async () => {
    const old = await create("mia", "Opened long ago");
    const edge = await create("mia", "Opened 89 days ago");
    const fresh = await create("mia", "Opened today");
    await insertEvent("mia", old.id, ago(91 * dayMs));
    await insertEvent("mia", edge.id, ago(89 * dayMs));

    const titles = await recent("mia");
    expect(titles).toContain("Opened 89 days ago");
    expect(titles).not.toContain("Opened long ago");
    expect(await eventCount("mia", old.id)).toBe(1);

    await open("mia", fresh.id);
    expect(await eventCount("mia", old.id)).toBe(0);
    expect(await eventCount("mia", edge.id)).toBe(1);
  });

  it("keeps a bounded number of events per person, dropping the oldest", async () => {
    const heavy = await create("ada", "Heavy user item");
    const adaId = await drive.personId("ada");
    await drive.database.query(
      `INSERT INTO item_open_events (person_id, item_id, opened_at)
       SELECT $1, $2, $3::timestamptz - (n * interval '1 second') FROM generate_series(1, $4::int) AS n`,
      [adaId, heavy.id, ago(2 * dayMs), maxDriveKeptOpens + 10],
    );
    const other = await create("ada", "Newest opening");
    await open("ada", other.id);
    expect(await eventCount("ada")).toBe(maxDriveKeptOpens);
    expect(await eventCount("ada", other.id)).toBe(1);
  });

  it("never lets unreadable or trashed items take the place of readable ones in the limit", async () => {
    const owner = await drive.personId("lin");
    const dead = Array.from({ length: 130 }, (_, index) => `item_dead_${String(index).padStart(3, "0")}`);
    await drive.database.query(
      "INSERT INTO items (id, kind, title, owner_id, trashed_at, trash_root) SELECT id, 'folder', id, $2, now(), id FROM unnest($1::text[]) AS id",
      [dead, owner],
    );
    const foreign = await create("ada", "Never shared with Lin");
    await drive.database.query(
      `INSERT INTO item_open_events (person_id, item_id, opened_at)
       SELECT $1, id, $3::timestamptz - (row_number() OVER () * interval '1 second') FROM unnest($2::text[]) AS id`,
      [owner, dead, ago(0)],
    );
    await insertEvent("lin", foreign.id, ago(1000));
    const keep = await create("lin", "Readable but older");
    await insertEvent("lin", keep.id, ago(minuteMs));

    const listed = (await shortcuts("lin")).recent;
    expect(listed.map((entry) => entry.title)).toContain("Readable but older");
    expect(listed.map((entry) => entry.title)).not.toContain("Never shared with Lin");
    expect(listed.length).toBeLessThanOrEqual(maxDriveRecent);
    expect(listed.every((entry) => !entry.title.startsWith("item_dead_"))).toBe(true);
  });

  it("limits the lists to what the contract allows", async () => {
    const owner = await drive.personId("grace");
    const ids = Array.from(
      { length: maxDriveRecent + 20 },
      (_, index) => `item_many_${String(index).padStart(3, "0")}`,
    );
    await drive.database.query(
      "INSERT INTO items (id, kind, title, owner_id) SELECT id, 'folder', id, $2 FROM unnest($1::text[]) AS id",
      [ids, owner],
    );
    await drive.database.query(
      `INSERT INTO item_open_events (person_id, item_id, opened_at)
       SELECT $1, id, $3::timestamptz - (row_number() OVER () * interval '1 hour')
       FROM unnest($2::text[]) AS id
       UNION ALL
       SELECT $1, id, $3::timestamptz - (row_number() OVER () * interval '1 hour') - interval '30 minutes'
       FROM unnest($2::text[]) AS id`,
      [owner, ids, ago(0)],
    );
    const list = await shortcuts("grace");
    expect(list.recent).toHaveLength(maxDriveRecent);
    expect(list.frequent).toHaveLength(maxDriveFrequent);
  });

  it("never lists what another person opened, and refuses an item the person cannot read", async () => {
    const mine = await create("ada", "Only Ada opened this");
    await open("ada", mine.id);
    expect(await recent("grace")).not.toContain("Only Ada opened this");
    expect(await open("grace", mine.id)).toEqual({ status: 404, json: { error: "not_found" } });
    expect(await recent("grace")).not.toContain("Only Ada opened this");
  });

  it("hides what the person can no longer open and forgets it when an opening fails", async () => {
    const shared = await create("ada", "Shared then revoked");
    const grant = { principal: { kind: "person", id: await drive.personId("lin") } };
    await call("ada", "PUT", `/items/${shared.id}/grants`, { ...grant, role: "viewer" });
    await call("lin", "PUT", `/shortcuts/pins/${shared.id}`);
    await open("lin", shared.id);
    expect(await recent("lin")).toContain("Shared then revoked");

    await call("ada", "PUT", `/items/${shared.id}/grants`, { ...grant, role: null });
    expect(await recent("lin")).not.toContain("Shared then revoked");
    expect((await shortcuts("lin")).pins.map((pin) => pin.title)).not.toContain("Shared then revoked");
    expect(await eventCount("lin", shared.id)).toBe(1);

    expect((await open("lin", shared.id)).status).toBe(404);
    expect(await eventCount("lin", shared.id)).toBe(0);
    const pins = await drive.database.query("SELECT 1 FROM item_pins WHERE item_id = $1", [shared.id]);
    expect(pins.rows).toEqual([]);

    const trashed = await create("lin", "Trashed after opening");
    await open("lin", trashed.id);
    await call("lin", "POST", "/trash", { itemIds: [trashed.id] });
    expect(await recent("lin")).not.toContain("Trashed after opening");
  });

  it("rejects a malformed item id", async () => {
    expect((await open("ada", "x")).status).toBe(404);
  });
});

describe("importing opens kept on a computer", () => {
  const importOpens = (who: Who, opens: unknown) => call(who, "POST", "/shortcuts/opens", { opens });

  it("keeps the original times, skips what the person cannot read, and ignores repeats", async () => {
    const mine = await create("mia", "Imported file");
    const hidden = await create("ada", "Hidden from Mia");
    const opens = [
      { itemId: mine.id, openedAt: ago(3 * dayMs) },
      { itemId: mine.id, openedAt: ago(2 * dayMs) },
      { itemId: hidden.id, openedAt: ago(dayMs) },
      { itemId: "item_unknown_0001", openedAt: ago(dayMs) },
      { itemId: mine.id, openedAt: ago(100 * dayMs) },
    ];

    const first = await importOpens("mia", opens);
    expect(first.status).toBe(200);
    expect(DriveOpenImported.parse(first.json)).toEqual({ imported: 2 });
    expect(DriveOpenImported.parse((await importOpens("mia", opens)).json)).toEqual({ imported: 0 });

    const entry = (await shortcuts("mia")).recent.find((candidate) => candidate.title === "Imported file");
    expect(entry).toMatchObject({ openedAt: ago(2 * dayMs), opens: 2 });
    expect(await eventCount("mia", hidden.id)).toBe(0);
  });

  it("clamps a time in the near future and drops one far in the future", async () => {
    tick(minuteMs);
    const file = await create("mia", "Clock skew");
    const soon = new Date(clock.getTime() + 2 * minuteMs).toISOString();
    const far = new Date(clock.getTime() + 2 * dayMs).toISOString();
    expect(
      DriveOpenImported.parse(
        (
          await importOpens("mia", [
            { itemId: file.id, openedAt: soon },
            { itemId: file.id, openedAt: far },
          ])
        ).json,
      ),
    ).toEqual({ imported: 1 });
    expect((await shortcuts("mia")).recent[0]).toMatchObject({ title: "Clock skew", openedAt: clock.toISOString() });
  });

  it("refuses a malformed body", async () => {
    expect((await importOpens("mia", [])).status).toBe(400);
    expect((await importOpens("mia", [{ itemId: "x", openedAt: "yesterday" }])).status).toBe(400);
    expect((await call("mia", "POST", "/shortcuts/opens", { opens: [], extra: true })).status).toBe(400);
  });
});
