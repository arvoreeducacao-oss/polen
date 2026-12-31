import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader } from "@polen/identity/device";
import { notificationsPath, type DriveComment, type DriveItem, type ServiceNotification } from "@polen/shared";
import { OrgNotifications, inBatches } from "./notify.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let plans: DriveItem;
let notes: DriveItem;
const events: ServiceNotification[] = [];
const email = (who: string) => `${who}@northwind.example.com`;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rui"], { notifier: { send: (event) => events.push(event) } });
  for (const who of ["ada", "grace", "lin", "rui"]) await drive.personId(who);
  await drive.database.query("INSERT INTO groups (id, name) VALUES ('group_sales_01', 'Sales team')");
  for (const who of ["lin", "rui", "ada"]) {
    await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ('group_sales_01', $1)", [
      await drive.personId(who),
    ]);
  }
  plans = (await drive.call("ada", "POST", "/folders", { title: "Q3 planning", parentId: null })).json as DriveItem;
  notes = (await drive.call("ada", "POST", "/folders", { title: "Board notes", parentId: null })).json as DriveItem;
});

beforeEach(() => {
  events.splice(0);
});

afterAll(async () => {
  await drive.close();
});

const share = async (itemId: string, principal: { kind: "person" | "group"; id: string }, role: string | null) =>
  drive.call("ada", "PUT", `/items/${itemId}/grants`, { principal, role });

describe("share notifications", () => {
  it("tell a person when they get access or a stronger role, never when it drops or goes", async () => {
    const grace = { kind: "person" as const, id: await drive.personId("grace") };
    await share(plans.id, grace, "viewer");
    expect(events).toEqual([
      {
        kind: "drive_shared",
        actor: { email: email("ada"), name: null },
        item: { id: plans.id, title: "Q3 planning", kind: "folder" },
        role: "viewer",
        recipients: [email("grace")],
      },
    ]);
    await share(plans.id, grace, "viewer");
    await share(plans.id, grace, "editor");
    await share(plans.id, grace, "commenter");
    await share(plans.id, grace, null);
    expect(events.map((event) => (event.kind === "drive_shared" ? event.role : null))).toEqual(["viewer", "editor"]);
  });

  it("tell every member of a group except the person who shared", async () => {
    await share(notes.id, { kind: "group", id: "group_sales_01" }, "commenter");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ role: "commenter", recipients: [email("lin"), email("rui")] });
  });

  it("send nothing when the share is refused", async () => {
    const refused = await drive.call("grace", "PUT", `/items/${notes.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("rui") },
      role: "editor",
    });
    expect(refused.status).toBe(404);
    expect(events).toEqual([]);
  });
});

describe("comment notifications", () => {
  it("tell the author of a comment about a reply, and the people mentioned who can open the item", async () => {
    const grace = await drive.personId("grace");
    const lin = await drive.personId("lin");
    const rui = await drive.personId("rui");
    await share(plans.id, { kind: "person", id: grace }, "commenter");
    await share(plans.id, { kind: "person", id: lin }, "viewer");
    events.splice(0);

    const first = (await drive.call("grace", "POST", `/items/${plans.id}/comments`, { body: "Who owns this?" }))
      .json as DriveComment;
    expect(events).toEqual([]);

    const reply = await drive.call("ada", "POST", `/items/${plans.id}/comments`, {
      body: "@Lin and @Rui, can you take it?",
      parentId: first.id,
      mentions: [lin, rui, await drive.personId("ada")],
    });
    expect(reply.status).toBe(201);
    expect((reply.json as DriveComment).mentions).toHaveLength(2);
    expect((reply.json as DriveComment).mentions).toEqual(
      expect.arrayContaining([
        { id: lin, name: email("lin") },
        { id: rui, name: email("rui") },
      ]),
    );
    const listed = (await drive.call("ada", "GET", `/items/${plans.id}/comments`)).json as { comments: DriveComment[] };
    expect(listed.comments.find((comment) => comment.id === first.id)?.mentions).toBeUndefined();
    expect(events).toEqual([
      {
        kind: "drive_comment",
        actor: { email: email("ada"), name: null },
        item: { id: plans.id, title: "Q3 planning", kind: "folder" },
        commentId: (reply.json as DriveComment).id,
        recipients: [
          { email: email("grace"), reason: "reply" },
          { email: email("lin"), reason: "mention" },
        ],
      },
    ]);
  });

  it("send nothing for a reply to your own comment, and refuse too many mentions", async () => {
    const own = (await drive.call("ada", "POST", `/items/${notes.id}/comments`, { body: "Draft" }))
      .json as DriveComment;
    await drive.call("ada", "POST", `/items/${notes.id}/comments`, { body: "Done", parentId: own.id });
    expect(events).toEqual([]);
    const many = await drive.call("ada", "POST", `/items/${notes.id}/comments`, {
      body: "Everyone",
      mentions: Array.from({ length: 21 }, (_, index) => `person_${String(index).padStart(4, "0")}`),
    });
    expect(many.status).toBe(400);
  });
});

describe("access request notifications", () => {
  it("tell the people who can share the item, never the person asking", async () => {
    const budget = (await drive.call("ada", "POST", "/folders", { title: "Budget", parentId: null })).json as DriveItem;
    await share(budget.id, { kind: "person", id: await drive.personId("lin") }, "editor");
    await share(budget.id, { kind: "person", id: await drive.personId("rui") }, "viewer");
    events.splice(0);
    const asked = await drive.call("grace", "POST", `/items/${budget.id}/access-requests`, { role: "commenter" });
    expect(asked.status).toBe(201);
    expect(events).toEqual([
      {
        kind: "drive_access_requested",
        actor: { email: email("grace"), name: null },
        item: { id: budget.id, title: "Budget", kind: "folder" },
        role: "commenter",
        recipients: [email("ada"), email("lin")],
      },
    ]);
  });

  it("send nothing when the request is refused", async () => {
    const refused = await drive.call("ada", "POST", `/items/${plans.id}/access-requests`, { role: "viewer" });
    expect(refused.status).toBe(409);
    expect(events).toEqual([]);
  });
});

describe("people who can be mentioned", () => {
  it("are the people who can open the item, found by name or e-mail, never the person typing", async () => {
    const lin = await drive.personId("lin");
    const found = await drive.call("lin", "GET", `/items/${notes.id}/mentionable?q=`);
    expect(found.status).toBe(200);
    expect((found.json as { people: { id: string; email: string }[] }).people.map((person) => person.email)).toEqual([
      email("ada"),
      email("rui"),
    ]);
    expect(
      (await drive.call("ada", "GET", `/items/${notes.id}/mentionable?q=RU`)).json as { people: { id: string }[] },
    ).toMatchObject({ people: [{ id: await drive.personId("rui") }] });
    expect(
      ((await drive.call("ada", "GET", `/items/${notes.id}/mentionable?q=grace`)).json as { people: [] }).people,
    ).toEqual([]);
    expect((await drive.call("grace", "GET", `/items/${notes.id}/mentionable?q=`)).status).toBe(404);
    expect(lin).not.toBe("");
  });
});

describe("the organization service client", () => {
  it("posts each event signed as the Drive and never throws when the service is away", async () => {
    const master = randomBytes(32);
    const orgKey = deriveServiceKey(master, "drive");
    const seen: { url: string; header: string | null; body: string }[] = [];
    const lines: string[] = [];
    const client = new OrgNotifications({
      orgUrl: "http://moss-org.northwind.test:8091/ignored",
      orgKey,
      fetch: async (input, init) => {
        seen.push({
          url: String(input),
          header: new Headers(init?.headers).get(deviceHeader),
          body: String(init?.body),
        });
        return new Response(null, { status: 202 });
      },
      log: (line) => lines.push(line),
    });
    const event: ServiceNotification = {
      kind: "drive_shared",
      actor: { email: email("ada"), name: "Ada" },
      item: { id: "folder1234", title: "Q3 planning", kind: "folder" },
      role: "viewer",
      recipients: [email("grace")],
    };
    client.send(event);
    await client.settled();
    expect(seen[0]?.url).toBe(`http://moss-org.northwind.test:8091${notificationsPath}`);
    const verifier = new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "service" && device.name === "drive" ? orgKey : null),
      firstUse: async () => true,
    });
    const verified = await verifier.verify({
      method: "POST",
      target: notificationsPath,
      body: seen[0]?.body ?? "",
      header: seen[0]?.header ?? null,
    });
    expect(verified.ok).toBe(true);

    const away = new OrgNotifications({
      orgUrl: "http://moss-org.northwind.test:8091",
      orgKey,
      fetch: async () => {
        throw new Error("connection refused");
      },
      log: (line) => lines.push(line),
    });
    away.send(event);
    await away.settled();
    expect(lines).toEqual(["polen-drive: the organization service did not take a notification"]);
  });

  it("splits long recipient lists into batches the service accepts", () => {
    expect(inBatches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(inBatches([])).toEqual([]);
  });
});
