import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  maxSharedDataBytes,
  maxSharedDataKeys,
  maxSharedDataValueBytes,
  type DriveItem,
  type SharedDataKeyInfo,
  type SharedDataList,
  type SharedDataRead,
} from "@polen/shared";
import { migrate, type Database } from "@polen/service";
import { openMemoryDatabase } from "@polen/service/testing";
import { verifyAuditChain } from "./audit.ts";
import { migrationLockKey } from "./db.ts";
import { driveMigrations } from "./migrations.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";
import { purgeExpiredTrash } from "./trash.ts";

type Who = "ada" | "grace" | "lin" | "rita" | "rui";

let drive: TestDrive;
let queue: DriveItem;
let ids: Record<Who, string>;

const page = new TextEncoder().encode("<html>Northwind support queue</html>");
const artifact = {
  kind: "artifact",
  artifactKind: "html",
  language: null,
  content: blobRefOf(page, "index.html", "text/html"),
};
const ticket = { title: "Invoice PDF is blank", status: "open", assignee: null };
const later = (days: number) => () => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const data = (itemId: string, key = "") => `/items/${itemId}/shared-data${key ? `/${key}` : ""}`;

async function saveArtifact(who: Who, title: string): Promise<DriveItem> {
  await drive.upload(who, artifact.content.sha256, page);
  return (await call(who, "POST", "/items", { title, parentId: null, manifest: artifact })).json as DriveItem;
}

async function share(itemId: string, principal: { kind: "person" | "group"; id: string }, role: string | null) {
  const shared = await call("ada", "PUT", `/items/${itemId}/grants`, { principal, role });
  expect(shared.status).toBe(200);
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita", "rui"]);
  const people: Who[] = ["ada", "grace", "lin", "rita", "rui"];
  ids = Object.fromEntries(await Promise.all(people.map(async (who) => [who, await drive.personId(who)]))) as Record<
    Who,
    string
  >;
  await drive.database.query("INSERT INTO groups (id, name) VALUES ('group_support_01', 'Support team')");
  await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ('group_support_01', $1)", [
    ids.lin,
  ]);
  queue = await saveArtifact("ada", "Support queue");
  await share(queue.id, { kind: "person", id: ids.grace }, "viewer");
  await share(queue.id, { kind: "group", id: "group_support_01" }, "viewer");
  await share(queue.id, { kind: "person", id: ids.rui }, "viewer");
});

afterAll(async () => {
  await drive.close();
});

describe("the shared data of an artifact", () => {
  it("is read and changed by everyone who can open the artifact, with who changed it last", async () => {
    const written = await call("ada", "PUT", data(queue.id, "ticket:1042"), { value: ticket });
    expect(written.status).toBe(200);
    expect(written.json as SharedDataKeyInfo).toMatchObject({
      key: "ticket:1042",
      size: JSON.stringify(ticket).length,
      updatedBy: { id: ids.ada, name: "ada" },
    });

    const seen = (await call("grace", "GET", data(queue.id, "ticket:1042"))).json as SharedDataRead;
    expect(seen.entry).toMatchObject({ key: "ticket:1042", value: ticket, updatedBy: { id: ids.ada } });

    const taken = { ...ticket, status: "in_progress", assignee: "lin" };
    expect((await call("lin", "PUT", data(queue.id, "ticket:1042"), { value: taken })).status).toBe(200);
    expect((await call("grace", "PUT", data(queue.id, "ticket:1043"), { value: [1, "two", null] })).status).toBe(200);

    const read = (await call("ada", "GET", data(queue.id, "ticket:1042"))).json as SharedDataRead;
    expect(read.entry).toMatchObject({ value: taken, updatedBy: { id: ids.lin, name: "lin" } });

    const listed = (await call("grace", "GET", `${data(queue.id)}?prefix=ticket:`)).json as SharedDataList;
    expect(listed.keys.map((entry) => entry.key)).toEqual(["ticket:1042", "ticket:1043"]);
    expect(listed.bytes).toBe(JSON.stringify(taken).length + JSON.stringify([1, "two", null]).length);
    expect(((await call("grace", "GET", `${data(queue.id)}?prefix=settings`)).json as SharedDataList).keys).toEqual([]);
  });

  it("answers an empty entry for a key nobody wrote, and removes keys for everyone", async () => {
    expect((await call("grace", "GET", data(queue.id, "ticket:9999"))).json).toEqual({ entry: null });
    expect((await call("grace", "DELETE", data(queue.id, "ticket:1043"))).json).toEqual({ removed: true });
    expect((await call("ada", "DELETE", data(queue.id, "ticket:1043"))).json).toEqual({ removed: false });
    expect((await call("ada", "GET", data(queue.id, "ticket:1043"))).json).toEqual({ entry: null });
  });

  it("hides the data from a stranger, and from someone whose access was taken away", async () => {
    const attempts: { method: string; payload?: unknown }[] = [
      { method: "GET" },
      { method: "PUT", payload: { value: ticket } },
      { method: "DELETE" },
    ];
    for (const { method, payload } of attempts) {
      expect(await call("rita", method, data(queue.id, "ticket:1042"), payload)).toEqual({
        status: 404,
        json: { error: "not_found" },
      });
    }
    expect((await call("rita", "GET", data(queue.id))).status).toBe(404);

    await share(queue.id, { kind: "group", id: "group_support_01" }, null);
    expect((await call("lin", "GET", data(queue.id, "ticket:1042"))).status).toBe(404);
    expect((await call("lin", "PUT", data(queue.id, "ticket:1042"), { value: ticket })).status).toBe(404);
    await share(queue.id, { kind: "group", id: "group_support_01" }, "viewer");
    expect((await call("lin", "GET", data(queue.id, "ticket:1042"))).status).toBe(200);
  });

  it("refuses a removed device and a person who left", async () => {
    expect((await call("rui", "GET", data(queue.id, "ticket:1042"))).status).toBe(200);
    await drive.database.query("UPDATE devices SET revoked_at = now() WHERE name = 'moss-rui'");
    expect(await call("rui", "PUT", data(queue.id, "ticket:1042"), { value: "gone" })).toEqual({
      status: 401,
      json: { error: "device_revoked" },
    });
    await drive.database.query("UPDATE people SET active = false WHERE id = $1", [ids.grace]);
    expect((await call("grace", "GET", data(queue.id, "ticket:1042"))).status).toBe(401);
    await drive.database.query("UPDATE people SET active = true WHERE id = $1", [ids.grace]);
    const kept = (await call("ada", "GET", data(queue.id, "ticket:1042"))).json as SharedDataRead;
    expect(kept.entry?.updatedBy?.id).toBe(ids.lin);
  });

  it("exists only for artifacts that are not in the trash", async () => {
    const folder = (await call("ada", "POST", "/folders", { title: "Support", parentId: null })).json as DriveItem;
    expect(await call("ada", "PUT", data(folder.id, "ticket:1"), { value: ticket })).toEqual({
      status: 400,
      json: { error: "invalid" },
    });

    const draft = await saveArtifact("ada", "Old support queue");
    await share(draft.id, { kind: "person", id: ids.grace }, "viewer");
    expect((await call("grace", "PUT", data(draft.id, "ticket:1"), { value: ticket })).status).toBe(200);
    await call("ada", "POST", "/trash", { itemIds: [draft.id] });
    expect((await call("grace", "GET", data(draft.id, "ticket:1"))).status).toBe(404);
    expect((await call("ada", "GET", data(draft.id, "ticket:1"))).status).toBe(404);

    expect(await purgeExpiredTrash(drive.database, later(60))).toMatchObject({ roots: 1 });
    const left = await drive.database.query("SELECT 1 FROM artifact_shared_data WHERE item_id = $1", [draft.id]);
    expect(left.rows).toEqual([]);
  });

  it("checks the key, the body and the size of each value", async () => {
    const tooLong = "k".repeat(129);
    for (const key of [tooLong, "a%20b"]) {
      expect(await call("ada", "PUT", data(queue.id, key), { value: 1 })).toEqual({
        status: 400,
        json: { error: "invalid" },
      });
    }
    expect((await call("ada", "GET", data(queue.id, tooLong))).status).toBe(400);
    expect((await call("ada", "GET", `${data(queue.id)}?prefix=${encodeURIComponent("a b")}`)).status).toBe(400);
    expect((await call("ada", "PUT", data(queue.id, "ticket:1"), {})).status).toBe(400);
    expect((await call("ada", "PUT", data(queue.id, "ticket:1"), { value: 1, extra: true })).status).toBe(400);

    const big = "x".repeat(maxSharedDataValueBytes);
    expect(await call("ada", "PUT", data(queue.id, "ticket:big"), { value: big })).toEqual({
      status: 413,
      json: { error: "value_too_large" },
    });
    const fits = "x".repeat(maxSharedDataValueBytes - 2);
    expect((await call("ada", "PUT", data(queue.id, "ticket:big"), { value: fits })).status).toBe(200);
    expect((await call("ada", "DELETE", data(queue.id, "ticket:big"))).json).toEqual({ removed: true });
  });

  it("caps the total size and the number of keys of each artifact, but still lets a key change", async () => {
    const full = await saveArtifact("ada", "Full queue");
    await drive.database.query(
      `INSERT INTO artifact_shared_data (item_id, key, value, size, updated_by) VALUES ($1, 'filler', '"x"', $2, $3)`,
      [full.id, maxSharedDataBytes - 100, ids.ada],
    );
    const fifty = "x".repeat(48);
    expect((await call("ada", "PUT", data(full.id, "ticket:1"), { value: fifty })).status).toBe(200);
    expect((await call("ada", "PUT", data(full.id, "ticket:1"), { value: fifty })).status).toBe(200);
    expect(await call("ada", "PUT", data(full.id, "ticket:2"), { value: `${fifty}x` })).toEqual({
      status: 413,
      json: { error: "storage_full" },
    });
    expect((await call("ada", "PUT", data(full.id, "ticket:1"), { value: "x".repeat(98) })).status).toBe(200);
    expect((await call("ada", "PUT", data(full.id, "ticket:1"), { value: "x".repeat(99) })).status).toBe(413);

    const crowded = await saveArtifact("ada", "Crowded queue");
    await drive.database.query(
      `INSERT INTO artifact_shared_data (item_id, key, value, size, updated_by)
       SELECT $1, 'ticket:' || n, '1', 1, $2 FROM generate_series(1, $3) AS n`,
      [crowded.id, ids.ada, maxSharedDataKeys],
    );
    expect(await call("ada", "PUT", data(crowded.id, "ticket:new"), { value: 1 })).toEqual({
      status: 413,
      json: { error: "storage_full" },
    });
    expect((await call("ada", "PUT", data(crowded.id, "ticket:7"), { value: 2 })).status).toBe(200);
    const listed = (await call("ada", "GET", data(crowded.id))).json as SharedDataList;
    expect(listed.keys).toHaveLength(maxSharedDataKeys);
  });

  it("records each change in the audit log with the key and the size, never the value", async () => {
    const events = await drive.database.query<{ actor_id: string; details: Record<string, unknown> }>(
      "SELECT actor_id, details FROM audit_events WHERE action = 'shared_data.set' AND item_id = $1 ORDER BY seq",
      [queue.id],
    );
    expect(events.rows[0]).toEqual({
      actor_id: ids.ada,
      details: { key: "ticket:1042", bytes: JSON.stringify(ticket).length },
    });
    const removed = await drive.database.query(
      "SELECT actor_id, details FROM audit_events WHERE action = 'shared_data.removed' AND item_id = $1 ORDER BY seq",
      [queue.id],
    );
    expect(removed.rows[0]).toEqual({ actor_id: ids.grace, details: { key: "ticket:1043" } });
    expect(JSON.stringify([events.rows, removed.rows])).not.toContain("Invoice PDF");
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});

describe("the shared data migration", () => {
  let database: Database;

  afterAll(async () => {
    await database.close();
  });

  it("adds the table to a Drive that already has items, and runs only once", async () => {
    database = openMemoryDatabase();
    const plan = { lockKey: migrationLockKey, table: "drive_schema_migrations" };
    const before = driveMigrations.filter((migration) => migration.id !== "drive_0014_artifact_shared_data");
    await migrate(database, { ...plan, migrations: before });
    await database.query("INSERT INTO people (id, email) VALUES ('person_ada_0001', 'ada@northwind.example.com')");
    await database.query(
      "INSERT INTO items (id, kind, title, owner_id) VALUES ('item_queue_0001', 'artifact', 'Support queue', 'person_ada_0001')",
    );

    await migrate(database, { ...plan, migrations: driveMigrations });
    await migrate(database, { ...plan, migrations: driveMigrations });

    await database.query(
      `INSERT INTO artifact_shared_data (item_id, key, value, size, updated_by)
       VALUES ('item_queue_0001', 'ticket:1', '{"status":"open"}', 17, 'person_ada_0001')`,
    );
    await expect(
      database.query(
        `INSERT INTO artifact_shared_data (item_id, key, value, size, updated_by)
         VALUES ('item_queue_0001', 'ticket:1', '1', 1, 'person_ada_0001')`,
      ),
    ).rejects.toThrow();
    await expect(
      database.query(
        `INSERT INTO artifact_shared_data (item_id, key, value, size, updated_by)
         VALUES ('item_missing_01', 'ticket:2', '1', 1, 'person_ada_0001')`,
      ),
    ).rejects.toThrow();
    const applied = await database.query(
      "SELECT id FROM drive_schema_migrations WHERE id = 'drive_0014_artifact_shared_data'",
    );
    expect(applied.rows).toHaveLength(1);
  });
});
