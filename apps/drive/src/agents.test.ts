import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ComputerOwner, ComputerOwners } from "@polen/service";
import type { DirectoryAgent, DriveItem, DrivePrincipalSummary } from "@polen/shared";
import { AgentSync } from "./agent-sync.ts";
import { verifyAuditChain } from "./audit.ts";
import { indexPendingItems } from "./search.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

const domain = "northwind.example.com";
const agentsDomain = "agents.northwind.example.com";
const agentOrgId = "agent-help-desk-01";
const adaOrgId = "person-ada-000001";
const graceOrgId = "person-grace-00001";
const supportGroup = "group_support";

class Owners implements ComputerOwners {
  async ownerOf(computer: string): Promise<ComputerOwner | null> {
    if (computer === "moss-helpdesk") {
      return { sub: `agent:${agentOrgId}`, email: `help-desk@${agentsDomain}`, name: "Help Desk" };
    }
    if (computer === "moss-impostor")
      return { sub: "agent:not-a-known-agent", email: `help-desk@${agentsDomain}`, name: null };
    if (computer === "moss-sneaky") return { sub: null, email: `help-desk@${agentsDomain}`, name: null };
    const who = computer.replace(/^moss-/, "");
    return ["ada", "grace", "lin"].includes(who) ? { sub: null, email: `${who}@${domain}`, name: who } : null;
  }
}

let drive: TestDrive;
let support: DriveItem;
let refund: DriveItem;
let macros: DriveItem;
let greeting: DriveItem;
let finance: DriveItem;
let salaries: DriveItem;
let handbook: DriveItem;

const message = (id: string, text: string) => ({
  id,
  role: "user" as const,
  text,
  attachments: [],
  model: null,
  createdAt: "2026-11-25T12:00:00.000Z",
});

async function syncAgents(agents: DirectoryAgent[]) {
  const sync = new AgentSync({
    sql: drive.database,
    orgUrl: "http://org.test",
    orgKey: Buffer.alloc(32, 7),
    agentsDomain,
    fetch: (async () => new Response(JSON.stringify({ agents }))) as typeof fetch,
  });
  return sync.syncOnce();
}

const helpDesk = (folder: { id: string; by: string } | null, active = true): DirectoryAgent => ({
  id: agentOrgId,
  email: `help-desk@${agentsDomain}`,
  name: "Help Desk",
  active,
  configuredBy: folder?.by ?? adaOrgId,
  driveFolderId: folder?.id ?? null,
});

async function agentPersonId(): Promise<string> {
  const found = await drive.database.query<{ id: string }>("SELECT id FROM people WHERE org_id = $1", [agentOrgId]);
  return found.rows[0]?.id ?? "";
}

async function conversation(who: string, title: string, parentId: string | null, text: string) {
  return (
    await drive.call(who, "POST", "/items", {
      title,
      parentId,
      manifest: { kind: "conversation", messages: [message("m1", text)] },
    })
  ).json as DriveItem;
}

async function searchIds(text: string): Promise<string[]> {
  const found = (await drive.call("helpdesk", "GET", `/search?q=${text}`)).json as { results: { item: DriveItem }[] };
  return found.results.map((result) => result.item.id).sort();
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"], { owners: new Owners(), agentsDomain });
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET org_id = $1, role = 'admin' WHERE email = $2", [
    adaOrgId,
    `ada@${domain}`,
  ]);
  await drive.database.query("UPDATE people SET org_id = $1 WHERE email = $2", [graceOrgId, `grace@${domain}`]);
  await drive.database.query("INSERT INTO groups (id, name) VALUES ($1, 'Support')", [supportGroup]);
  await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ($1, $2), ($1, $3)", [
    supportGroup,
    await drive.personId("ada"),
    await drive.personId("lin"),
  ]);
  support = (
    await drive.call("ada", "POST", "/folders", { title: "Support", parentId: null, teamGroupId: supportGroup })
  ).json as DriveItem;
  refund = await conversation("lin", "Refund policy", support.id, "Refunds within 30 days for every school.");
  macros = (await drive.call("lin", "POST", "/folders", { title: "Macros", parentId: support.id })).json as DriveItem;
  greeting = await conversation("lin", "Greeting", macros.id, "Refunds greeting for every answer.");
  finance = (await drive.call("ada", "POST", "/folders", { title: "Finance", parentId: null })).json as DriveItem;
  salaries = await conversation("ada", "Salaries", finance.id, "Refunds of salary advances are private.");
  handbook = await conversation("ada", "Handbook", null, "Refunds are explained in the handbook too.");
  await drive.call("ada", "PUT", `/items/${handbook.id}/grants`, {
    principal: { kind: "company", id: "everyone" },
    role: "viewer",
  });
  await indexPendingItems(drive.database, drive.blobs);
});

afterAll(async () => {
  await drive.close();
});

describe("company agents in the Drive", () => {
  it("lets in only an agent the company service lists, from its own computer, and never offers it to share", async () => {
    expect((await drive.call("helpdesk", "GET", "/me")).status).toBe(403);
    expect(await syncAgents([helpDesk(null)])).toEqual({ ok: true, agents: 1 });
    expect((await drive.call("helpdesk", "GET", "/me")).status).toBe(200);
    expect((await drive.call("impostor", "GET", "/me")).status).toBe(403);
    expect((await drive.call("sneaky", "GET", "/me")).status).toBe(403);
    const results = (await drive.call("ada", "GET", "/directory?q=help")).json as { results: DrivePrincipalSummary[] };
    expect(results.results).toEqual([]);
    const shared = await drive.call("ada", "PUT", `/items/${support.id}/grants`, {
      principal: { kind: "person", id: await agentPersonId() },
      role: "viewer",
    });
    expect(shared.json).toEqual({ error: "invalid" });
  });

  it("reads nothing until someone chooses its folder", async () => {
    expect((await drive.call("helpdesk", "GET", "/mine")).json).toEqual({ items: [] });
    expect(await searchIds("refunds")).toEqual([]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(404);
  });

  it("reads the chosen team folder and everything inside it, at once and nothing else", async () => {
    await syncAgents([helpDesk({ id: support.id, by: adaOrgId })]);
    expect(await searchIds("refunds")).toEqual([refund.id, greeting.id].sort());
    expect((await drive.call("helpdesk", "GET", `/items/${greeting.id}`)).status).toBe(200);
    const read = (await drive.call("helpdesk", "GET", `/answers/items/${support.id}`)).json as { text: string };
    expect(read.text).toContain("Refund policy");
    expect(read.text).toContain("Macros");
    expect((await drive.call("helpdesk", "GET", `/items/${salaries.id}`)).status).toBe(404);
    expect((await drive.call("helpdesk", "GET", `/items/${handbook.id}`)).status).toBe(404);

    const later = await conversation("lin", "Refund exceptions", support.id, "Refunds after 30 days need a manager.");
    await indexPendingItems(drive.database, drive.blobs);
    expect(await searchIds("refunds")).toContain(later.id);
  });

  it("only reads: it cannot write, comment, share, move or trash inside its folder", async () => {
    const item = (await drive.call("helpdesk", "GET", `/items/${refund.id}`)).json as DriveItem;
    expect(item.access).toEqual({ owner: false, role: "viewer" });
    expect(
      (
        await drive.call("helpdesk", "POST", "/items", {
          title: "Ticket summary",
          parentId: support.id,
          manifest: { kind: "conversation", messages: [message("m1", "Summary.")] },
        })
      ).status,
    ).toBe(403);
    expect((await drive.call("helpdesk", "POST", "/folders", { title: "Mine", parentId: null })).status).toBe(403);
    expect((await drive.call("helpdesk", "POST", "/trash", { itemIds: [refund.id] })).status).toBe(403);
    expect(
      (
        await drive.call("helpdesk", "PUT", `/items/${support.id}/grants`, {
          principal: { kind: "person", id: await drive.personId("grace") },
          role: "viewer",
        })
      ).status,
    ).toBe(403);
  });

  it("reads nothing from a folder outside the team folders, even one its person owns", async () => {
    await syncAgents([helpDesk({ id: finance.id, by: adaOrgId })]);
    expect((await drive.call("helpdesk", "GET", `/items/${salaries.id}`)).status).toBe(404);
    expect((await drive.call("helpdesk", "GET", `/items/${finance.id}`)).status).toBe(404);
    expect(await searchIds("refunds")).toEqual([]);
  });

  it("reads nothing when the chosen id is a file, even one inside a team folder", async () => {
    await syncAgents([helpDesk({ id: refund.id, by: adaOrgId })]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(404);
    expect(await searchIds("refunds")).toEqual([]);
  });

  it("never reads more than the person who chose the folder, now or later", async () => {
    await syncAgents([helpDesk({ id: support.id, by: graceOrgId })]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(404);
    await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ($1, $2)", [
      supportGroup,
      await drive.personId("grace"),
    ]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(200);
    await drive.database.query("DELETE FROM group_members WHERE group_id = $1 AND person_id = $2", [
      supportGroup,
      await drive.personId("grace"),
    ]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(404);
  });

  it("loses everything at once when the company pauses it or its person leaves", async () => {
    const folder = { id: support.id, by: adaOrgId };
    await syncAgents([helpDesk(folder, false)]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(403);
    await syncAgents([helpDesk(folder)]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(200);
    await drive.database.query("UPDATE people SET active = false WHERE email = $1", [`ada@${domain}`]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(403);
    await drive.database.query("UPDATE people SET active = true WHERE email = $1", [`ada@${domain}`]);
    await syncAgents([helpDesk(null)]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(404);
    await syncAgents([]);
    expect((await drive.call("helpdesk", "GET", `/items/${refund.id}`)).status).toBe(403);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
