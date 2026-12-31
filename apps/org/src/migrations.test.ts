import { afterEach, describe, expect, it } from "vitest";
import { migrate, type Database } from "@polen/service";
import { openMemoryDatabase } from "@polen/service/testing";
import { migrateOrg, orgMigrationLockKey, orgMigrations } from "./migrations.ts";
import { listManagedConnectors, myManagedConnector, setManagedConnectorTools } from "./managed-connectors.ts";
import { connectorsView } from "./policies.ts";

const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

describe("the custom connectors setting", () => {
  it("turns a saved admin approval into off, starts off, and accepts only on or off", async () => {
    const database = openMemoryDatabase();
    databases.push(database);
    const before = orgMigrations.filter((migration) => migration.id !== "org_0009_custom_connectors_on_off");
    await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
    await database.query("INSERT INTO org_settings (id, custom_connectors, own_skills) VALUES (1, 'approval', true)");

    await migrateOrg(database);

    expect((await connectorsView(database)).custom).toBe("blocked");
    await database.query("DELETE FROM org_settings");
    await database.query("INSERT INTO org_settings (id, own_skills) VALUES (1, true)");
    expect((await connectorsView(database)).custom).toBe("blocked");
    await expect(
      database.query("UPDATE org_settings SET custom_connectors = 'approval' WHERE id = 1"),
    ).rejects.toThrow();
    await database.query("UPDATE org_settings SET custom_connectors = 'allowed' WHERE id = 1");
    expect((await connectorsView(database)).custom).toBe("allowed");
  });
});

describe("the reviewed tools of company connectors", () => {
  it("pin each listed tool as the server last described it, so what ran before still runs", async () => {
    const database = openMemoryDatabase();
    databases.push(database);
    const before = orgMigrations.filter((migration) => migration.id !== "org_0019_managed_connector_tool_reviews");
    await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
    const insert = `INSERT INTO org_managed_connectors (id, name, url, identity, audience, tools, tools_listed_at)
      VALUES ($1, $2, $3, 'polen', '{"everyone":true}', $4, now())`;
    await database.query(insert, [
      "address-listed",
      "Northwind tools",
      "https://tools.northwind.example.com/mcp",
      JSON.stringify([
        { name: "find_order", title: null, readOnly: true, destructive: false },
        { name: "refund_order", title: "Refund", readOnly: false, destructive: true },
      ]),
    ]);
    await database.query(insert, [
      "address-unlisted",
      "Northwind desk",
      "https://desk.northwind.example.com/mcp",
      null,
    ]);

    await migrateOrg(database);

    const byId = async (id: string) => (await listManagedConnectors(database)).find((item) => item.id === id);
    const listed = await byId("address-listed");
    expect(listed).toMatchObject({ toolKinds: { find_order: "read", refund_order: "write" }, pendingTools: [] });
    expect(listed && myManagedConnector(listed).toolsKnown).toEqual([
      { name: "find_order", readOnly: true },
      { name: "refund_order", readOnly: false },
    ]);
    expect(await byId("address-unlisted")).toMatchObject({ tools: null, toolKinds: {}, pendingTools: [] });

    await setManagedConnectorTools(database, "address-unlisted", [
      { name: "open_ticket", title: null, readOnly: true, destructive: false },
    ]);
    await setManagedConnectorTools(database, "address-unlisted", [
      { name: "open_ticket", title: null, readOnly: true, destructive: false },
      { name: "close_ticket", title: null, readOnly: true, destructive: false },
    ]);
    const relisted = await byId("address-unlisted");
    expect(relisted?.toolKinds).toEqual({ open_ticket: "read" });
    expect(relisted?.pendingTools?.map((tool) => tool.name)).toEqual(["close_ticket"]);
  });
});

describe("the connector rules of company agents", () => {
  it("turn an agent that asked into one that does not ask, and accept only allowed or never", async () => {
    const database = openMemoryDatabase();
    databases.push(database);
    const before = orgMigrations.filter((migration) => migration.id !== "org_0029_autonomous_agents");
    await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
    const insert = async (id: string, reads: string, writes: string) => {
      await database.query("INSERT INTO org_people (id, email, name) VALUES ($1, $2, $3)", [
        id,
        `${id}@agents.northwind.example.com`,
        id,
      ]);
      await database.query(
        `INSERT INTO org_agents (id, slug, name, daily_cap_micros, connector_reads, connector_writes)
         VALUES ($1, $1, $1, 1000000, $2, $3)`,
        [id, reads, writes],
      );
    };
    await insert("agent-asks-all", "ask", "ask");
    await insert("agent-reads-writes-never", "allowed", "never");
    await insert("agent-reads-ask-writes-never", "ask", "never");

    await migrateOrg(database);

    const rules = await database.query<{ id: string; connector_reads: string; connector_writes: string }>(
      "SELECT id, connector_reads, connector_writes FROM org_agents ORDER BY id",
    );
    expect(rules.rows).toEqual([
      { id: "agent-asks-all", connector_reads: "allowed", connector_writes: "never" },
      { id: "agent-reads-ask-writes-never", connector_reads: "allowed", connector_writes: "never" },
      { id: "agent-reads-writes-never", connector_reads: "allowed", connector_writes: "never" },
    ]);
    await expect(database.query("UPDATE org_agents SET connector_reads = 'ask'")).rejects.toThrow();
    await expect(database.query("UPDATE org_agents SET connector_writes = 'ask'")).rejects.toThrow();
    await database.query("UPDATE org_agents SET connector_reads = 'never', connector_writes = 'allowed'");
  });
});

describe("the agent skills and http api connector migrations", () => {
  it("add the skill links, cascade on both sides, and keep old connectors as mcp", async () => {
    const database = openMemoryDatabase();
    databases.push(database);
    const before = orgMigrations.filter(
      (migration) => migration.id !== "org_0031_agent_skills" && migration.id !== "org_0032_http_api_connectors",
    );
    await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
    await database.query(
      `INSERT INTO org_managed_connectors (id, name, url, identity, audience)
       VALUES ('address-old', 'Northwind tools', 'https://tools.northwind.example.com/mcp', 'polen', '{"everyone":true}')`,
    );

    await migrateOrg(database);
    await migrateOrg(database);

    expect(orgMigrations.map((migration) => migration.id)).toContain("org_0031_agent_skills");
    expect((await listManagedConnectors(database))[0]).toMatchObject({ id: "address-old", kind: "mcp" });
    await expect(
      database.query("UPDATE org_managed_connectors SET kind = 'http_api' WHERE id = 'address-old'"),
    ).rejects.toThrow();
    await expect(
      database.query("UPDATE org_managed_connectors SET kind = 'soap', http_api = '{}' WHERE id = 'address-old'"),
    ).rejects.toThrow();

    await database.query(
      `INSERT INTO org_people (id, email, sub, name, role, active)
       VALUES ('agent-one-id', 'one@agents.northwind.example.com', 'agent:agent-one-id', 'One', 'member', true),
              ('person-one-id', 'iara@northwind.example.com', 'sub-iara', 'Iara', 'admin', true)`,
    );
    await database.query(
      "INSERT INTO org_agents (id, slug, name, daily_cap_micros) VALUES ('agent-one-id', 'one', 'One', 1000000)",
    );
    await database.query(
      `INSERT INTO org_skills (id, name, description, body, mode, audience, published_by)
       VALUES ('skill-one-id', 'Tone', '', 'Be kind.', 'optional', '{"everyone":false,"groupIds":[]}', 'person-one-id')`,
    );
    await database.query("INSERT INTO org_agent_skills (agent_id, skill_id) VALUES ('agent-one-id', 'skill-one-id')");
    await expect(
      database.query("INSERT INTO org_agent_skills (agent_id, skill_id) VALUES ('agent-one-id', 'skill-one-id')"),
    ).rejects.toThrow();
    await expect(
      database.query("INSERT INTO org_agent_skills (agent_id, skill_id) VALUES ('agent-one-id', 'missing')"),
    ).rejects.toThrow();
    await database.query("DELETE FROM org_skills WHERE id = 'skill-one-id'");
    expect((await database.query("SELECT 1 FROM org_agent_skills")).rows).toEqual([]);
  });
});

describe("the request queue removal", () => {
  it("drops every request queue table and keeps the agents", async () => {
    const database = openMemoryDatabase();
    databases.push(database);
    const before = orgMigrations.filter((migration) => migration.id !== "org_0033_drop_request_queue");
    await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
    const tables = [
      "org_request_queues",
      "org_request_queue_members",
      "org_requests",
      "org_request_events",
      "org_request_inbox",
      "org_request_approvals",
      "org_request_approval_clicks",
    ];
    const present = async () =>
      (
        await database.query<{ name: string; found: string | null }>(
          "SELECT name, to_regclass(name) AS found FROM unnest($1::text[]) AS name",
          [tables],
        )
      ).rows.filter((row) => row.found !== null);
    expect(await present()).toHaveLength(tables.length);

    await migrateOrg(database);
    expect(await present()).toEqual([]);
    expect((await database.query("SELECT to_regclass('org_agents') AS found")).rows).toEqual([{ found: "org_agents" }]);
  });
});

describe("the webhook format", () => {
  it("keeps the first format for a webhook set before and makes Standard Webhooks the default after", async () => {
    const database = openMemoryDatabase();
    databases.push(database);
    const before = orgMigrations.filter((migration) => migration.id !== "org_0035_agent_responses");
    await migrate(database, { lockKey: orgMigrationLockKey, table: "org_schema_migrations", migrations: before });
    for (const [id, slug] of [
      ["agent-old-hook", "old-hook"],
      ["agent-new-hook", "new-hook"],
    ]) {
      await database.query("INSERT INTO org_people (id, email, name) VALUES ($1, $2, $3)", [
        id,
        `${slug}@agents.northwind.example.com`,
        slug,
      ]);
      await database.query("INSERT INTO org_agents (id, slug, name, daily_cap_micros) VALUES ($1, $2, $3, 1)", [
        id,
        slug,
        slug,
      ]);
    }
    const hook = (agentId: string) =>
      database.query(
        `INSERT INTO org_agent_webhooks (agent_id, url, secret_ciphertext, secret_nonce, events)
         VALUES ($1, 'https://hooks.northwind.example.com/a', '\\x00', '\\x00', '{answer.done}')`,
        [agentId],
      );
    await hook("agent-old-hook");

    await migrateOrg(database);
    await hook("agent-new-hook");

    const formats = await database.query<{ agent_id: string; format: string }>(
      "SELECT agent_id, format FROM org_agent_webhooks ORDER BY agent_id",
    );
    expect(formats.rows).toEqual([
      { agent_id: "agent-new-hook", format: "standard" },
      { agent_id: "agent-old-hook", format: "polen" },
    ]);
    await expect(database.query("UPDATE org_agent_webhooks SET format = 'other'")).rejects.toThrow();
  });
});
