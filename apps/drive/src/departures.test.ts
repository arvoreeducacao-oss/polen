import { afterEach, describe, expect, it } from "vitest";
import type { Database } from "@polen/service";
import { verifyAuditChain } from "./audit.ts";
import { transferDepartedItems } from "./departures.ts";
import { openTestDatabase } from "./test-database.ts";

const databases: Database[] = [];
const today = new Date("2026-12-20T12:00:00.000Z");
const daysAgo = (days: number) => new Date(today.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

async function setup() {
  const database = await openTestDatabase();
  databases.push(database);
  const person = (id: string, extra: { role?: string; manager?: string; inactiveFor?: number } = {}) =>
    database.query(
      `INSERT INTO people (id, email, role, manager_id, active, inactive_since, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        `${id}@northwind.example.com`,
        extra.role ?? "member",
        extra.manager ?? null,
        extra.inactiveFor === undefined,
        extra.inactiveFor === undefined ? null : daysAgo(extra.inactiveFor),
        daysAgo(400),
      ],
    );
  const item = (id: string, owner: string, parent: string | null = null) =>
    database.query("INSERT INTO items (id, kind, title, owner_id, parent_id) VALUES ($1, 'folder', $1, $2, $3)", [
      id,
      owner,
      parent,
    ]);
  const ownerOf = async (id: string) =>
    (await database.query("SELECT owner_id FROM items WHERE id = $1", [id])).rows[0]?.owner_id;
  return { database, person, item, ownerOf };
}

describe("items of people who left the company", () => {
  it("pass to the manager after 14 days, with their folders inside, and keep their sharing", async () => {
    const { database, person, item, ownerOf } = await setup();
    await person("person_ada_01");
    await person("person_grace1", { manager: "person_ada_01", inactiveFor: 15 });
    await item("item_pricing", "person_grace1");
    await item("item_proposal", "person_grace1", "item_pricing");
    await database.query(
      "INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ('item_pricing', 'person', 'person_ada_01', 'viewer', 'person_grace1')",
    );
    expect(await transferDepartedItems(database, () => today)).toEqual({ people: 1, items: 2, waiting: 0 });
    expect(await ownerOf("item_pricing")).toBe("person_ada_01");
    expect(await ownerOf("item_proposal")).toBe("person_ada_01");
    expect((await database.query("SELECT count(*)::int AS n FROM grants")).rows[0]).toEqual({ n: 1 });
    const audit = (await database.query("SELECT details FROM audit_events WHERE action = 'item.transferred'")).rows;
    expect(audit).toEqual([{ details: { from: "person_grace1", to: "person_ada_01", items: 2, reason: "manager" } }]);
    expect(await verifyAuditChain(database)).toMatchObject({ ok: true });
    expect(await transferDepartedItems(database, () => today)).toEqual({ people: 0, items: 0, waiting: 0 });
  });

  it("wait the 14 days before anything moves", async () => {
    const { person, item, ownerOf, database } = await setup();
    await person("person_ada_01");
    await person("person_grace1", { manager: "person_ada_01", inactiveFor: 13 });
    await item("item_pricing", "person_grace1");
    expect(await transferDepartedItems(database, () => today)).toEqual({ people: 0, items: 0, waiting: 0 });
    expect(await ownerOf("item_pricing")).toBe("person_grace1");
  });

  it("go to an admin when there is no manager, or the manager left too", async () => {
    const { person, item, ownerOf, database } = await setup();
    await person("person_root01", { role: "admin" });
    await person("person_ada_01", { inactiveFor: 30 });
    await person("person_grace1", { manager: "person_ada_01", inactiveFor: 20 });
    await person("person_lin_01", { inactiveFor: 20 });
    await item("item_board", "person_grace1");
    await item("item_weekly", "person_lin_01");
    expect(await transferDepartedItems(database, () => today)).toEqual({ people: 2, items: 2, waiting: 0 });
    expect(await ownerOf("item_board")).toBe("person_root01");
    expect(await ownerOf("item_weekly")).toBe("person_root01");
    const reasons = (
      await database.query("SELECT details->>'reason' AS reason FROM audit_events WHERE action = 'item.transferred'")
    ).rows.map((row) => row.reason);
    expect(reasons).toEqual(["admin", "admin"]);
  });

  it("stay put, and are counted as waiting, when nobody can receive them", async () => {
    const { person, item, ownerOf, database } = await setup();
    await person("person_grace1", { inactiveFor: 20 });
    await item("item_board", "person_grace1");
    expect(await transferDepartedItems(database, () => today)).toEqual({ people: 0, items: 0, waiting: 1 });
    expect(await ownerOf("item_board")).toBe("person_grace1");
  });
});
