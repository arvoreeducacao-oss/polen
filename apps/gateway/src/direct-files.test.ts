import { randomBytes } from "node:crypto";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { deriveDriveKey, identityHeader, type Person } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader, type DeviceRef } from "@polen/identity/device";
import { answeredByHeader, documentRoomSocketPath, pagePassageMarksType, requestMarkerHeaders } from "@polen/shared";
import type { ComputerTarget, Computers, OpenResult } from "./computers.ts";
import type { GatewayConfig } from "./config.ts";
import { FrameSeals } from "./frame-seals.ts";
import { OidcClient } from "./oidc.ts";
import { MemoryPersonStore } from "./push/store.ts";
import { RoomTickets } from "./room-tickets.ts";
import { createGateway, signOutPath } from "./server.ts";
import { withoutSession } from "./sessions.ts";
import { signedInCookie } from "./testing/sessions.ts";

const publicOrigin = "https://polen.example.com";
const driveMaster = randomBytes(32);
const sessionKey = randomBytes(32);
const ada: Person = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const bruno: Person = { sub: "1002", email: "bruno@northwind.example.com", name: "Bruno" };
const computerOf = (person: Person) => (person.sub === ada.sub ? "moss-ada" : "moss-bruno");
const plan = "launch_plan_0001";
const identity = "a1b2c3d4e5f60718";
const sha = "a".repeat(64);
const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Seen = { method: string; target: string; device: DeviceRef | null; headers: IncomingHttpHeaders; body: string };
type Answer = { status: number; body: unknown; type?: string };

function signatures() {
  return new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "computer" ? deriveDriveKey(driveMaster, device.name) : null),
    firstUse: async () => true,
  });
}

const readers: Record<string, string[]> = { [plan]: ["moss-ada"] };

function sharedOnlyWithReaders(seen: Seen): Answer {
  const itemId = /^\/drive\/api\/items\/([^/?]+)/.exec(seen.target)?.[1];
  const computer = seen.device?.kind === "computer" ? seen.device.name : "";
  if (itemId && !readers[itemId]?.includes(computer)) return { status: 404, body: { error: "not_found" } };
  return { status: 200, body: { ok: true, target: seen.target } };
}

async function fakeDrive(answer: (seen: Seen) => Answer) {
  const seen: Seen[] = [];
  const verifier = signatures();
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const header = request.headers[deviceHeader];
      const call = { method: request.method ?? "", target: request.url ?? "" };
      void verifier.verify({ ...call, body, header: typeof header === "string" ? header : null }).then((checked) => {
        const entry = { ...call, body, headers: request.headers, device: checked.ok ? checked.claims.device : null };
        seen.push(entry);
        const reply = checked.ok ? answer(entry) : { status: 401, body: { error: "signed_out" } };
        response.writeHead(reply.status, {
          "content-type": reply.type ?? "application/json",
          "set-cookie": "drive=1",
          "x-internal": "yes",
        });
        response.end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body));
      });
    });
  });
  return { url: await listen(server), seen };
}

async function fakeRooms() {
  const joined: { target: string; device: DeviceRef | null }[] = [];
  const verifier = signatures();
  const sockets = new WebSocketServer({ noServer: true });
  const drive = await fakeDrive((seen) =>
    seen.method === "POST"
      ? { status: 200, body: { identity } }
      : { status: 200, body: { identity, currentVersion: 3 } },
  );
  const server = createServer((request, response) => {
    const upstream = httpRequest(
      `${drive.url}${request.url ?? ""}`,
      { method: request.method ?? "GET", headers: request.headers },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    request.pipe(upstream);
  });
  server.on("upgrade", (request, socket, head) => {
    const header = request.headers[deviceHeader];
    const target = request.url ?? "";
    void verifier
      .verify({ method: "GET", target, body: "", header: typeof header === "string" ? header : null })
      .then((checked) => {
        const device = checked.ok ? checked.claims.device : null;
        joined.push({ target, device });
        if (device?.kind !== "computer" || device.name !== "moss-ada") {
          socket.end("HTTP/1.1 403 Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
          return;
        }
        sockets.handleUpgrade(request, socket, head, (client) => {
          client.on("message", (data) => client.send(data, { binary: true }));
        });
      });
  });
  cleanups.push(() => sockets.close());
  return { url: await listen(server), joined, seen: drive.seen };
}

async function setup(
  options: {
    answer?: (seen: Seen) => Answer;
    awake?: boolean;
    driveDown?: boolean;
    rooms?: { url: string };
    directFiles?: boolean;
  } = {},
) {
  const drive = await fakeDrive(options.answer ?? sharedOnlyWithReaders);
  const asked: { method: string; target: string; identity: boolean }[] = [];
  const engine = createServer((request, response) => {
    asked.push({
      method: request.method ?? "",
      target: request.url ?? "",
      identity: typeof request.headers[identityHeader] === "string",
    });
    request.resume();
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ from: "computer" }));
  });
  const engineUrl = new URL(await listen(engine));
  let opens = 0;
  const targetFor = (name: string): ComputerTarget => ({ name, url: engineUrl });
  const computers: Computers = {
    nameFor: computerOf,
    open: async (person): Promise<OpenResult> => {
      opens += 1;
      return options.awake
        ? { state: "ready", target: targetFor(computerOf(person)) }
        : { state: "starting", name: computerOf(person) };
    },
    running: async (name) => (options.awake ? targetFor(name) : null),
    touch: () => undefined,
    report: () => undefined,
    ownerOf: async () => null,
    list: async () => [],
    close: () => undefined,
  };
  const oidc = { issuer: "https://accounts.google.com", clientId: "polen", requireHostedDomain: true };
  const domains = ["northwind.example.com"];
  const config: GatewayConfig = {
    host: "127.0.0.1",
    port: 0,
    publicOrigin,
    secure: true,
    allowedDomains: domains,
    oidc: { ...oidc, pictureHosts: [] },
    sessionSeconds: 3600,
    push: null,
    computers: { kind: "static", url: engineUrl.toString(), name: "moss-ada" },
    services: {
      drive: options.driveDown ? "http://127.0.0.1:1" : drive.url,
      org: null,
      rooms: options.rooms?.url ?? null,
    },
    ...(options.directFiles === undefined ? {} : { directFiles: options.directFiles }),
  };
  const people = new MemoryPersonStore();
  const gateway = createGateway(config, {
    computers,
    oidc: new OidcClient({ ...oidc, clientSecret: "unused", redirectUri: `${publicOrigin}/gateway/callback`, domains }),
    sessionKey,
    identityMasterKey: randomBytes(32),
    driveMasterKey: driveMaster,
    people,
    recheckSocketsEveryMs: 40,
  });
  cleanups.push(() => gateway.close());
  const base = await listen(gateway.server);

  const signIn = async (person: Person) => {
    const { cookie, sid } = await signedInCookie({ people, sessionKey, person, computer: computerOf(person) });
    const ask = (path: string, init: RequestInit = {}) =>
      fetch(`${base}${path}`, {
        ...init,
        headers: { cookie, origin: publicOrigin, ...requestMarkerHeaders(), ...(init.headers as object) },
      });
    const join = (ticket: string, origin = publicOrigin) => {
      const client = new WebSocket(
        `${base.replace("http", "ws")}${documentRoomSocketPath}?ticket=${encodeURIComponent(ticket)}`,
        { headers: { cookie, origin } },
      );
      cleanups.push(() => client.terminate());
      client.on("error", () => undefined);
      const answered = new Promise<number>((resolve) => {
        client.on("open", () => resolve(101));
        client.on("unexpected-response", (request, response) => {
          resolve(response.statusCode ?? 0);
          request.destroy();
        });
      });
      const closed = new Promise<number>((resolve) => client.on("close", (code) => resolve(code)));
      return { client, answered, closed };
    };
    return {
      cookie,
      sid,
      ask,
      join,
      signOut: () => people.update(computerOf(person), (state) => withoutSession(state, sid)),
      block: () => people.update(computerOf(person), (state) => ({ ...state, blocked: true })),
    };
  };
  return { base, drive, asked, signIn, opens: () => opens };
}

function rawStatus(
  base: string,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const sent = httpRequest({ hostname: url.hostname, port: url.port, path, headers }, (answer) => {
      let body = "";
      answer.setEncoding("utf8");
      answer.on("data", (chunk: string) => (body += chunk));
      answer.on("end", () => resolve({ status: answer.statusCode ?? 0, body }));
    });
    sent.on("error", reject);
    sent.end();
  });
}

describe("files that do not wait for the person's computer", () => {
  it("opens, lists, comments and saves while the computer is asleep, without waking it", async () => {
    const context = await setup();
    const { ask } = await context.signIn(ada);
    const calls: [string, string, string][] = [
      ["GET", "/mine", "/mine"],
      ["GET", "/shared?order=recent", "/shared?order=recent"],
      ["GET", `/items/${plan}`, `/items/${plan}`],
      ["GET", `/items/${plan}/versions/3`, `/items/${plan}/versions/3`],
      ["GET", `/items/${plan}/comments`, `/items/${plan}/comments`],
      ["GET", `/items/${plan}/mentionable?q=bru`, `/items/${plan}/mentionable?q=bru`],
      ["GET", "/search?q=launch&kind=artifact", "/search?q=launch&kind=artifact"],
      ["GET", "/aliases/page%3Alaunch", "/aliases/page%3Alaunch"],
      ["POST", `/items/${plan}/comments`, `/items/${plan}/comments`],
      ["PATCH", `/items/${plan}`, `/items/${plan}`],
      ["PUT", `/items/${plan}/status`, `/items/${plan}/status`],
      ["POST", `/items/${plan}/versions/2/restore`, `/items/${plan}/versions/2/restore`],
      ["DELETE", `/items/${plan}/comments/comment_0001`, `/items/${plan}/comments/comment_0001`],
    ];
    for (const [method, path, target] of calls) {
      const body = method === "GET" || method === "DELETE" ? null : JSON.stringify({ text: "Ready to launch" });
      const answer = await ask(`/api/drive${path}`, { method, body });
      expect([method, path, answer.status]).toEqual([method, path, 200]);
      expect(answer.headers.get(answeredByHeader)).toBe("gateway");
      expect(answer.headers.get("cache-control")).toBe("no-store");
      expect(answer.headers.get("set-cookie")).toBeNull();
      expect(answer.headers.get("x-internal")).toBeNull();
      expect(context.drive.seen.at(-1)).toMatchObject({ method, target: `/drive/api${target}`, body: body ?? "" });
    }
    expect(context.opens()).toBe(0);
    expect(context.asked).toEqual([]);
  });

  it("speaks as the computer of the person in the session, whatever the browser says", async () => {
    const context = await setup();
    const { ask } = await context.signIn(ada);
    await ask(`/api/drive/items/${plan}`, {
      headers: {
        [deviceHeader]: "v1.forged.signature",
        "x-moss-device": "v1.forged.signature",
        [identityHeader]: "v1.forged.signature",
        authorization: "Bearer forged",
        "x-forwarded-for": "10.0.0.1",
      },
    });
    const [seen] = context.drive.seen;
    expect(seen?.device).toEqual({ kind: "computer", name: "moss-ada" });
    for (const name of ["cookie", "authorization", identityHeader, "x-forwarded-for", "origin"]) {
      expect(seen?.headers[name]).toBeUndefined();
    }
  });

  it("lets each person open only what the Drive lets them open", async () => {
    const context = await setup();
    const fromAda = await (await context.signIn(ada)).ask(`/api/drive/items/${plan}`);
    const fromBruno = await (await context.signIn(bruno)).ask(`/api/drive/items/${plan}`);
    expect(fromAda.status).toBe(200);
    expect(fromBruno.status).toBe(404);
    expect(await fromBruno.json()).toEqual({ error: "not_found" });
    expect(context.drive.seen.map((seen) => seen.device)).toEqual([
      { kind: "computer", name: "moss-ada" },
      { kind: "computer", name: "moss-bruno" },
    ]);
  });

  it("asks nothing of the Drive without a live session", async () => {
    const context = await setup();
    const path = `/api/drive/items/${plan}`;
    expect((await fetch(`${context.base}${path}`)).status).toBe(401);
    expect(
      (await fetch(`${context.base}${path}`, { headers: { cookie: "__Host-polen_session=forged.x" } })).status,
    ).toBe(401);
    const left = await context.signIn(ada);
    await left.signOut();
    expect((await left.ask(path)).status).toBe(401);
    const blocked = await context.signIn(bruno);
    await blocked.block();
    expect((await blocked.ask(path)).status).toBe(401);
    expect(context.drive.seen).toEqual([]);
  });

  it("refuses another site, and a write that did not come from the app", async () => {
    const context = await setup();
    const { ask, cookie } = await context.signIn(ada);
    const path = `/api/drive/items/${plan}`;
    const elsewhere = { origin: "https://elsewhere.example.com" };
    for (const method of ["GET", "PATCH", "DELETE"]) {
      const target = method === "DELETE" ? `${path}/comments/comment_0001` : path;
      const answer = await ask(target, { method, headers: elsewhere });
      expect(answer.status).toBe(403);
      expect(await answer.json()).toEqual({ error: "forbidden_origin" });
    }
    const unmarked = await fetch(`${context.base}${path}`, { method: "PATCH", headers: { cookie }, body: "{}" });
    expect(unmarked.status).toBe(403);
    expect(await unmarked.json()).toEqual({ error: "missing_header" });
    expect(context.drive.seen).toEqual([]);
  });

  it("leaves everything outside its list to the person's computer", async () => {
    const context = await setup({ awake: true });
    const { ask, cookie } = await context.signIn(ada);
    const others: [string, string][] = [
      ["POST", "/api/drive/save"],
      ["POST", `/api/drive/items/${plan}/edit`],
      ["POST", `/api/drive/items/${plan}/continue`],
      ["POST", `/api/drive/items/${plan}/room-files`],
      ["POST", "/api/drive/comment-images"],
      ["GET", "/api/drive/admin/policy"],
      ["GET", "/api/drive/links/all"],
      ["GET", "/api/drive/offline"],
      ["GET", `/api/drive/items/${plan}/room`],
      ["PUT", "/api/drive/mine"],
      ["GET", "/api/conversations"],
    ];
    for (const [method, path] of others) {
      const answer = await ask(path, { method, body: method === "GET" ? null : "{}" });
      expect([path, await answer.json()]).toEqual([path, { from: "computer" }]);
      expect(answer.headers.get(answeredByHeader)).toBeNull();
    }
    for (const path of [
      `/api/drive/items/${plan}/../../admin/policy`,
      "/api/drive/items/..%2f..%2fadmin%2fpolicy",
      `/api/drive//items/${plan}`,
      `/api/drive/items/${plan}%2fgrants`,
      `/api/drive/items/${plan}/`,
      "/api/drive/items/short",
      "/API/drive/mine",
    ]) {
      expect([path, (await rawStatus(context.base, path, { cookie })).body]).toEqual([path, '{"from":"computer"}']);
    }
    expect(context.drive.seen).toEqual([]);
  });

  it("passes the Drive's refusals on, and nothing it does not know", async () => {
    let answered: Answer = { status: 200, body: {} };
    const context = await setup({ answer: () => answered });
    const { ask } = await context.signIn(ada);
    const cases: [Answer, number, string][] = [
      [{ status: 403, body: { error: "forbidden" } }, 403, "forbidden"],
      [{ status: 409, body: { error: "version_conflict" } }, 409, "version_conflict"],
      [{ status: 401, body: { error: "device_revoked" } }, 403, "device_revoked"],
      [{ status: 500, body: { error: "stack trace" } }, 502, "invalid"],
      [{ status: 200, body: "<script>alert(1)</script>", type: "text/html" }, 502, "invalid"],
    ];
    for (const [answer, status, error] of cases) {
      answered = answer;
      const response = await ask(`/api/drive/items/${plan}`);
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error });
    }
    answered = { status: 409, body: { error: "storage_full" } };
    const pinned = await ask(`/api/drive/shortcuts/pins/${plan}`, { method: "PUT" });
    expect(await pinned.json()).toEqual({ error: "too_many" });
  });

  it("turns to the computer for reading when the Drive does not answer, and never repeats a write", async () => {
    const down = await setup({ driveDown: true, awake: true });
    const reader = await down.signIn(ada);
    expect(await (await reader.ask(`/api/drive/items/${plan}`)).json()).toEqual({ from: "computer" });
    down.asked.length = 0;
    const written = await reader.ask(`/api/drive/items/${plan}/comments`, { method: "POST", body: "{}" });
    expect(written.status).toBe(503);
    expect(await written.json()).toEqual({ error: "unreachable" });
    expect(down.asked).toEqual([]);

    const unknown = await setup({ answer: () => ({ status: 401, body: { error: "signed_out" } }), awake: true });
    const newcomer = await unknown.signIn(ada);
    expect(await (await newcomer.ask("/api/drive/mine")).json()).toEqual({ from: "computer" });
    const refused = await newcomer.ask(`/api/drive/items/${plan}`, { method: "PATCH", body: "{}" });
    expect(refused.status).toBe(403);
    expect(unknown.asked).toHaveLength(1);
  });

  it("hands files over as downloads, and pictures only when they are pictures", async () => {
    let type = "text/html";
    const context = await setup({ answer: () => ({ status: 200, body: "<script>alert(1)</script>", type }) });
    const { ask } = await context.signIn(ada);
    const blob = await ask(`/api/drive/items/${plan}/blobs/${sha}`);
    expect(blob.status).toBe(200);
    expect(blob.headers.get("content-type")).toBe("application/octet-stream");
    expect(blob.headers.get("content-disposition")).toBe("attachment");
    expect(blob.headers.get("content-security-policy")).toContain("sandbox");
    expect(blob.headers.get("x-content-type-options")).toBe("nosniff");

    const picture = `/api/drive/items/${plan}/comments/comment_0001/images/0`;
    expect((await ask(picture)).status).toBe(502);
    type = "image/png";
    const shown = await ask(picture);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/png");
    expect(shown.headers.get("cache-control")).toContain("immutable");
  });

  it("stops a body larger than the Drive takes", async () => {
    const context = await setup();
    const { ask } = await context.signIn(ada);
    const answer = await ask(`/api/drive/items/${plan}/comments`, { method: "POST", body: "x".repeat(1_000_001) });
    expect(answer.status).toBe(413);
    expect(context.drive.seen).toEqual([]);
  });

  it("says whether the Drive knows the person", async () => {
    let answered: Answer = { status: 200, body: { id: "person_ada_0001", email: ada.email, name: "Ada" } };
    const context = await setup({ answer: () => answered });
    const { ask } = await context.signIn(ada);
    expect(await (await ask("/api/drive/status")).json()).toEqual({ state: "ready", person: answered.body });
    expect(context.drive.seen[0]?.target).toBe("/drive/api/me");
    answered = { status: 401, body: { error: "device_revoked" } };
    expect(await (await ask("/api/drive/status")).json()).toEqual({ state: "device_revoked" });
  });

  it("lets a computer that is awake keep its own copy of what was opened or lost", async () => {
    const context = await setup({ awake: true });
    const { ask } = await context.signIn(ada);
    const paths = [`/api/drive/items/${plan}`, "/api/drive/items/someone_elses_01"];
    for (const path of paths) expect((await ask(path)).headers.get(answeredByHeader)).toBe("gateway");
    await ask("/api/drive/mine");
    await expect.poll(() => context.asked).toHaveLength(2);
    expect(context.asked).toEqual(
      expect.arrayContaining(paths.map((target) => ({ method: "GET", target, identity: true }))),
    );
    expect(context.opens()).toBe(0);
  });

  it("can be turned off, and then everything goes through the computer", async () => {
    const context = await setup({ awake: true, directFiles: false });
    const { ask } = await context.signIn(ada);
    expect(await (await ask(`/api/drive/items/${plan}`)).json()).toEqual({ from: "computer" });
    expect(context.drive.seen).toEqual([]);
  });
});

describe("live documents that do not wait for the person's computer", () => {
  const enter = `/api/drive/items/${plan}/room?enter=1`;

  it("enters the document and edits it while the computer is asleep", async () => {
    const rooms = await fakeRooms();
    const context = await setup({ rooms });
    const { ask, join } = await context.signIn(ada);
    const status = await ask(`/api/drive/items/${plan}/room`);
    expect(await status.json()).toEqual({ identity, currentVersion: 3 });
    const entry = (await (await ask(enter)).json()) as { ticket: string };
    expect(entry).toMatchObject({ identity, currentVersion: 3 });
    expect(rooms.seen.at(-1)).toMatchObject({
      target: `/drive/rooms/api/documents/${plan}`,
      device: { kind: "computer", name: "moss-ada" },
    });

    const { client, answered } = join(entry.ticket);
    expect(await answered).toBe(101);
    const echoed = new Promise<string>((resolve) =>
      client.on("message", (data: Buffer) => resolve(data.toString("utf8"))),
    );
    client.send(Buffer.from("a new paragraph"));
    expect(await echoed).toBe("a new paragraph");
    expect(rooms.joined).toEqual([
      {
        target: `/drive/rooms/api/documents/${plan}/connect?identity=${identity}`,
        device: { kind: "computer", name: "moss-ada" },
      },
    ]);
    expect(context.opens()).toBe(0);
  });

  it("starts a document's room and gives a ticket for it", async () => {
    const rooms = await fakeRooms();
    const context = await setup({ rooms });
    const { ask, join } = await context.signIn(ada);
    const body = JSON.stringify({ baseVersion: 3, state: "AAAA" });
    const seeded = await ask(`/api/drive/items/${plan}/room/seed`, { method: "POST", body });
    expect(await seeded.json()).toEqual({ identity });
    expect(rooms.seen.at(-1)).toMatchObject({ target: `/drive/rooms/api/documents/${plan}/seed`, body });
    const given = await ask(`/api/drive/items/${plan}/room/ticket`, {
      method: "POST",
      body: JSON.stringify({ identity }),
    });
    const { ticket } = (await given.json()) as { ticket: string };
    expect(await join(ticket).answered).toBe(101);
    const wrong = await ask(`/api/drive/items/${plan}/room/ticket`, { method: "POST", body: "{}" });
    expect(wrong.status).toBe(400);
  });

  it("does not open someone else's ticket, an old one, or one from another site", async () => {
    const rooms = await fakeRooms();
    const context = await setup({ rooms });
    const fromAda = await context.signIn(ada);
    const { ticket } = (await (await fromAda.ask(enter)).json()) as { ticket: string };
    const fromBruno = await context.signIn(bruno);
    expect(await fromBruno.join(ticket).answered).toBe(503);
    expect(await (await context.signIn(ada)).join(ticket).answered).toBe(503);
    const old = new RoomTickets({ key: sessionKey, nowSeconds: () => 1_000 });
    expect(await fromAda.join(old.issue({ itemId: plan, identity }, { computer: "moss-ada", sid: "x" })).answered).toBe(
      503,
    );
    expect(await fromAda.join(ticket, "https://elsewhere.example.com").answered).toBe(403);
    expect(rooms.joined).toEqual([]);
  });

  it("closes with no access when the document refuses the person", async () => {
    const rooms = await fakeRooms();
    const context = await setup({ rooms });
    const fromBruno = await context.signIn(bruno);
    const given = await fromBruno.ask(`/api/drive/items/${plan}/room/ticket`, {
      method: "POST",
      body: JSON.stringify({ identity }),
    });
    const { ticket } = (await given.json()) as { ticket: string };
    expect(await fromBruno.join(ticket).closed).toBe(4403);
    expect(rooms.joined).toMatchObject([{ device: { kind: "computer", name: "moss-bruno" } }]);
  });

  it("drops the live connection when the session ends or the person is blocked", async () => {
    const rooms = await fakeRooms();
    const context = await setup({ rooms });
    for (const end of ["signOut", "block"] as const) {
      const session = await context.signIn(ada);
      const { ticket } = (await (await session.ask(enter)).json()) as { ticket: string };
      const live = session.join(ticket);
      expect(await live.answered).toBe(101);
      await session[end]();
      expect(await live.closed).toBe(1006);
    }
  });

  it("says the live document is out, without waking the computer", async () => {
    const context = await setup({ rooms: { url: "http://127.0.0.1:1" } });
    const { ask } = await context.signIn(ada);
    const answer = await ask(enter);
    expect(answer.status).toBe(503);
    expect(await answer.json()).toEqual({ error: "unavailable" });
    expect(context.opens()).toBe(0);
  });
});

describe("pages that do not wait for the person's computer", () => {
  const brief = "launch_brief_001";
  const author = "person_bruno_001";
  const markup = "<!doctype html><html><head><title>Brief</title></head><body><h1>Launch brief</h1></body></html>";
  const blob = { sha256: sha, size: markup.length, mediaType: "text/html", name: "brief.html" };
  const html = { kind: "artifact", artifactKind: "html", language: null, content: blob };
  const page = {
    kind: "page",
    tabs: {
      document: [
        {
          number: 2,
          itemVersion: 3,
          content: { type: "html", blob },
          label: null,
          authorId: author,
          createdAt: "2026-11-25T12:00:00.000Z",
        },
      ],
    },
  };
  const versionOf = (manifest: unknown, admins: string[] = []) => ({
    itemId: brief,
    number: 3,
    authorId: author,
    manifest,
    createdAt: "2026-11-25T12:00:00.000Z",
    adminAuthorIds: admins,
  });
  const driveWith =
    (version: unknown, allowed: () => boolean = () => true) =>
    (seen: Seen): Answer => {
      const computer = seen.device?.kind === "computer" ? seen.device.name : "";
      if (computer !== "moss-ada" || !allowed()) return { status: 404, body: { error: "not_found" } };
      if (seen.target.includes("/blobs/")) return { status: 200, body: markup, type: "application/octet-stream" };
      return { status: 200, body: version };
    };
  const pageAddress = `/api/drive/items/${brief}/versions/3/preview-url?theme=light&tab=document&entry=2`;
  const artifactAddress = `/api/drive/items/${brief}/versions/3/preview-url?theme=light`;
  type Session = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["signIn"]>>;
  const linkTo = async (session: Session, address: string) =>
    (await (await session.ask(address)).json()) as { url: string; links: boolean };

  it("opens a page while the computer is asleep, in a sandbox with no network", async () => {
    const context = await setup({ answer: driveWith(versionOf(page)) });
    const session = await context.signIn(ada);
    const link = await linkTo(session, pageAddress);
    expect(link.links).toBe(false);
    expect(link.url).toMatch(new RegExp(`^/api/drive-preview/${brief}/3\\?seal=`));
    const frame = await session.ask(link.url);
    expect(frame.status).toBe(200);
    expect(frame.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(frame.headers.get("cache-control")).toBe("private, no-store");
    expect(frame.headers.get("set-cookie")).toBeNull();
    const policy = frame.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toMatch(/sandbox allow-scripts allow-forms allow-modals allow-downloads$/);
    const body = await frame.text();
    expect(body).toContain("<h1>Launch brief</h1>");
    expect(body).toContain(pagePassageMarksType);
    expect(body).not.toContain('window, "polen"');
    expect(context.drive.seen.map((seen) => seen.target)).toEqual([
      `/drive/api/items/${brief}/versions/3`,
      `/drive/api/items/${brief}/blobs/${sha}`,
    ]);
    expect(context.opens()).toBe(0);
  });

  it("gives an app its storage, and lets links open only when an admin wrote it", async () => {
    for (const admins of [[], [author]]) {
      const context = await setup({ answer: driveWith(versionOf(html, admins)) });
      const session = await context.signIn(ada);
      const link = await linkTo(session, `${artifactAddress}&links=1&admin=1`);
      expect(link.links).toBe(admins.length > 0);
      const frame = await session.ask(`${link.url}&links=1&admin=1`);
      const policy = frame.headers.get("content-security-policy") ?? "";
      expect(policy.includes("allow-popups")).toBe(admins.length > 0);
      expect(policy).not.toContain("allow-same-origin");
      const body = await frame.text();
      expect(body).toContain('window, "polen"');
      expect(body.includes("noopener,noreferrer")).toBe(admins.length > 0);
    }
  });

  it("opens a page only through the link of that person, that session and that version", async () => {
    const context = await setup({ answer: driveWith(versionOf(page)) });
    const session = await context.signIn(ada);
    const { url } = await linkTo(session, pageAddress);
    const other = await context.signIn(bruno);
    expect((await other.ask(pageAddress)).status).toBe(404);
    const asked = context.drive.seen.length;
    expect((await other.ask(url)).status).toBe(403);
    expect((await (await context.signIn(ada)).ask(url)).status).toBe(403);
    expect((await session.ask(url.replace("/3?", "/2?"))).status).toBe(403);
    expect((await session.ask(url.replace(brief, "another_brief_01"))).status).toBe(403);
    expect((await session.ask(url.replace(/seal=([^.]+)\.[^.]+/, "seal=$1.e30"))).status).toBe(403);
    expect((await session.ask(`/api/drive-preview/${brief}/3?seal=forged`)).status).toBe(403);
    const late = new FrameSeals({ key: sessionKey, nowSeconds: () => 1_000 });
    const old = late.issue(
      { itemId: brief, version: 3 },
      { sha256: sha, links: true, app: true },
      { computer: "moss-ada", sid: session.sid },
    );
    expect((await session.ask(`/api/drive-preview/${brief}/3?seal=${old}`)).status).toBe(403);
    expect(context.drive.seen).toHaveLength(asked);
    expect((await session.ask(signOutPath, { method: "POST", redirect: "manual" })).status).toBe(303);
    expect((await session.ask(url)).status).toBe(401);
  });

  it("asks the Drive again when the page opens, so access taken away in between closes it", async () => {
    let allowed = true;
    const context = await setup({ answer: driveWith(versionOf(page), () => allowed) });
    const session = await context.signIn(ada);
    const { url } = await linkTo(session, pageAddress);
    allowed = false;
    const frame = await session.ask(url);
    expect(frame.status).toBe(404);
    expect(await frame.text()).toBe("Not found");
  });

  it("leaves what needs the computer's tools, and what is too large, to the computer", async () => {
    const large = { ...html, content: { ...blob, size: 9 * 1024 * 1024 } };
    for (const manifest of [{ ...html, artifactKind: "react" }, { ...html, artifactKind: "mermaid" }, large]) {
      const context = await setup({ awake: true, answer: driveWith(versionOf(manifest)) });
      const session = await context.signIn(ada);
      expect(await (await session.ask(artifactAddress)).json()).toEqual({ from: "computer" });
      const signedByComputer = `/api/drive-preview/${brief}/3?exp=1&sig=signature&theme=light`;
      expect(await (await session.ask(signedByComputer)).json()).toEqual({ from: "computer" });
    }
  });

  it("lets a computer that is awake keep its own copy of the page", async () => {
    const context = await setup({ awake: true, answer: driveWith(versionOf(page)) });
    const session = await context.signIn(ada);
    await session.ask((await linkTo(session, pageAddress)).url);
    await expect
      .poll(() => context.asked)
      .toEqual([{ method: "GET", target: `/api/drive/items/${brief}/blobs/${sha}`, identity: true }]);
  });

  it("reads and writes what people share inside a page while the computer is asleep", async () => {
    const context = await setup();
    const { ask } = await context.signIn(ada);
    const calls: [string, string][] = [
      ["GET", `/items/${plan}/shared-data?prefix=vote`],
      ["GET", `/items/${plan}/shared-data/vote%3Aada`],
      ["PUT", `/items/${plan}/shared-data/vote%3Aada`],
      ["DELETE", `/items/${plan}/shared-data/vote%3Aada`],
    ];
    for (const [method, path] of calls) {
      const body = method === "PUT" ? JSON.stringify({ value: "yes" }) : null;
      const answer = await ask(`/api/drive${path}`, { method, body });
      expect([method, path, answer.status]).toEqual([method, path, 200]);
      expect(context.drive.seen.at(-1)).toMatchObject({ method, target: `/drive/api${path}`, body: body ?? "" });
    }
    expect(context.opens()).toBe(0);
  });
});
