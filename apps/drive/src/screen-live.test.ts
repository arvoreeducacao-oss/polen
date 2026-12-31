import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, ScreensFile, ScreensLiveRead } from "@polen/shared";
import type { DriveCaller } from "./auth.ts";
import { ScreensLive } from "./screen-live.ts";
import { screensActivityOf, withScreensPresence } from "./screens-presence.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;
let studentApp: ScreensFile;
let proposal: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const live = (id: string, query = "") => `/screens-files/${id}/live${query}`;
const read = async (who: Who, id: string, query = "") =>
  (await call(who, "GET", live(id, query))).json as ScreensLiveRead;

async function callerOf(who: Who, extra: Partial<DriveCaller> = {}): Promise<DriveCaller> {
  return {
    personId: await drive.personId(who),
    email: `${who}@northwind.example.com`,
    name: `${who[0]?.toUpperCase()}${who.slice(1)} Lovelace`,
    deviceId: `computer:moss-${who}`,
    ...extra,
  };
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  const folder = (await call("ada", "POST", "/folders", { title: "Northwind Reader", parentId: null }))
    .json as DriveItem;
  for (const [who, role] of [
    ["grace", "editor"],
    ["lin", "viewer"],
  ] as const) {
    await call("ada", "PUT", `/items/${folder.id}/grants`, {
      principal: { kind: "person", id: await drive.personId(who) },
      role,
    });
  }
  studentApp = (await call("ada", "POST", "/screens-files", { title: "Student app", parentId: folder.id }))
    .json as ScreensFile;
  proposal = (
    await call("grace", "POST", `/screens-files/${studentApp.item.id}/proposals`, {
      title: "Shorter sign-in",
      key: "shorter-sign-in",
    })
  ).json as ScreensFile;
});

afterAll(async () => {
  await drive.close();
});

describe("live cursors", () => {
  it("shares each person's cursor with everyone who can open the file, from any copy of the service", async () => {
    const id = studentApp.item.id;
    const joined = await call("ada", "POST", live(id), {
      client: "ada-tab-1",
      cursor: { screen: "home", version: 2, rx: 0.123456, ry: 0.5, page: "../etc" },
      view: { cx: 10, cy: 20, w: 1200, h: 800 },
      following: null,
    });
    expect(joined.status).toBe(200);

    const snapshot = await read("lin", id);
    expect(snapshot.present).toEqual(["ada-tab-1"]);
    expect(snapshot.people).toEqual([
      {
        client: "ada-tab-1",
        personId: await drive.personId("ada"),
        name: "ada@northwind.example.com",
        login: "ada",
        cursor: { screen: "home", version: 2, rx: 0.123, ry: 0.5 },
        view: { cx: 10, cy: 20, w: 1200, h: 800 },
        following: null,
        gone: false,
      },
    ]);
    expect(snapshot.agents).toEqual([]);

    await call("grace", "POST", live(proposal.item.id), { client: "grace-tab-1", cursor: { x: 40, y: 50 } });
    const next = await read("lin", id, `?after=${snapshot.seq}`);
    expect(next.people.map((person) => [person.client, person.cursor])).toEqual([["grace-tab-1", { x: 40, y: 50 }]]);
    expect(next.present.sort()).toEqual(["ada-tab-1", "grace-tab-1"]);
    expect(next.agents).toBeNull();
    expect(next.seq).toBeGreaterThan(snapshot.seq);

    const quiet = await read("lin", id, `?after=${next.seq}`);
    expect(quiet.people).toEqual([]);
    expect(quiet.seq).toBe(next.seq);

    expect((await call("grace", "POST", `${live(id)}/leave`, { client: "grace-tab-1" })).status).toBe(200);
    const left = await read("lin", id, `?after=${next.seq}`);
    expect(left.people.map((person) => [person.client, person.gone])).toEqual([["grace-tab-1", true]]);
    expect(left.present).toEqual(["ada-tab-1"]);
  });

  it("wakes a waiting reader as soon as someone moves", async () => {
    const id = studentApp.item.id;
    const start = await read("lin", id);
    const startedAt = Date.now();
    const waiting = read("lin", id, `?after=${start.seq}&wait=1`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await call("ada", "POST", live(id), { client: "ada-tab-1", cursor: { x: 1, y: 2 } });
    const woke = await waiting;
    expect(Date.now() - startedAt).toBeLessThan(4_000);
    expect(woke.people.map((person) => person.cursor)).toEqual([{ x: 1, y: 2 }]);
  });

  it("forgets a cursor whose computer stopped sending", async () => {
    const id = studentApp.item.id;
    await drive.database.query(
      "UPDATE screen_live SET seen_at = now() - interval '2 minutes' WHERE client_id = 'ada-tab-1'",
    );
    const read1 = await read("lin", id);
    expect(read1.present).toEqual([]);
    expect(read1.people).toEqual([]);
  });

  it("keeps a client id to the person who took it and refuses people who cannot open the file", async () => {
    const id = studentApp.item.id;
    await call("ada", "POST", live(id), { client: "shared-tab", cursor: null });
    expect((await call("grace", "POST", live(id), { client: "shared-tab", cursor: { x: 9, y: 9 } })).status).toBe(403);
    expect((await call("rita", "GET", live(id))).status).toBe(404);
    expect((await call("rita", "POST", live(id), { client: "rita-tab-1" })).status).toBe(404);
    expect((await call("ada", "POST", live(id), { client: "no" })).status).toBe(400);
    expect((await call("ada", "GET", live(id, "?after=-1"))).status).toBe(400);
  });
});

describe("agents on the canvas", () => {
  it("shows what an agent does with the Screens tools, under its name and on behalf of the person", async () => {
    const presence = new ScreensLive(drive.database);
    const caller = await callerOf("grace", {
      deviceId: "app:grant_northwind_01",
      app: { grantId: "grant_northwind_01", clientId: "client_01", name: "Claude Code", scopes: ["drive:write"] },
    });
    const sink = ({ itemId, report }: { itemId: string; report: Parameters<ScreensLive["agent"]>[2] }) =>
      presence.agent(caller, itemId, report);
    const request = (body: unknown) =>
      new Request("https://polen.northwind.example.com/drive/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const handled: unknown[] = [];
    const answer = await withScreensPresence(
      request({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "screens_write_screen",
          arguments: { fileId: proposal.item.id, name: "Sign in", section: "Onboarding flow", html: "<main></main>" },
        },
      }),
      sink,
      async (forwarded) => {
        handled.push(await forwarded.json());
        const seen = await read("lin", studentApp.item.id);
        expect(seen.agents?.map((agent) => [agent.action, agent.section, agent.proposal])).toEqual([
          ["drawing", "onboarding-flow", "shorter-sign-in"],
        ]);
        return Response.json({
          jsonrpc: "2.0",
          id: 7,
          result: { content: [{ type: "text", text: JSON.stringify({ screen: "sign-in", number: 1, version: 1 }) }] },
        });
      },
    );
    expect(answer.status).toBe(200);
    expect(handled).toHaveLength(1);

    const agents = (await read("lin", studentApp.item.id)).agents ?? [];
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({
      handle: "claude-code",
      via: "grace",
      action: "drew",
      screen: "sign-in",
      version: 1,
      proposal: "shorter-sign-in",
    });

    const outsider = await callerOf("rita");
    await expect(presence.agent(outsider, studentApp.item.id, { action: "looking" })).rejects.toThrow();
    expect((await read("lin", studentApp.item.id)).agents).toHaveLength(1);
  });

  it("names the person's own assistant and leaves other calls alone", async () => {
    expect(screensActivityOf("screens_comment", { itemId: studentApp.item.id, kind: "note", els: ["cta"] })).toEqual({
      itemId: studentApp.item.id,
      report: { action: "annotating", el: "cta" },
    });
    expect(
      screensActivityOf("screens_write_board", {
        fileId: studentApp.item.id,
        page: "flows",
        ops: [
          { op: "delete", id: "a" },
          { op: "add", item: { type: "sticky", x: 120.4, y: -40 } },
        ],
      }),
    ).toEqual({ itemId: studentApp.item.id, report: { action: "drawing", page: "flows", boardX: 120, boardY: -40 } });
    expect(screensActivityOf("screens_write_guide", { fileId: studentApp.item.id })).toEqual({
      itemId: studentApp.item.id,
      report: { action: "learning" },
    });
    expect(screensActivityOf("screens_create_file", { title: "New" })).toBeNull();
    expect(screensActivityOf("drive_search", { fileId: studentApp.item.id })).toBeNull();

    const presence = new ScreensLive(drive.database);
    await presence.agent(await callerOf("ada"), studentApp.item.id, {
      action: "reading",
      screen: "home",
      session: "conv_01",
    });
    const mine = (await read("grace", studentApp.item.id)).agents?.find((agent) => agent.session === "conv_01");
    expect(mine).toMatchObject({ handle: "polen", via: "ada", action: "reading", screen: "home" });

    let reached = false;
    const passed = await withScreensPresence(
      new Request("https://polen.northwind.example.com/drive/mcp", { method: "POST", body: "{not json" }),
      async () => {
        throw new Error("no report for a body that is not a Screens call");
      },
      async (forwarded) => {
        reached = (await forwarded.text()) === "{not json";
        return new Response(null, { status: 400 });
      },
    );
    expect(passed.status).toBe(400);
    expect(reached).toBe(true);
  });
});
