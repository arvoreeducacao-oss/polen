import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  gatewayMeetingsPath,
  orgMeetingRequestPath,
  type MeetingRoomAnswer,
  type OrgMeetingRequest,
} from "@polen/shared";
import { buttonReply, createMeetingsRoute, orgMeetingRequests } from "./meetings.ts";

const extension = "abcdefghijklmnopabcdefghijklmnop";
const origin = `chrome-extension://${extension}`;
const ada = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
let server: Server;
let base = "";
let signedIn = true;
let asked: OrgMeetingRequest[] = [];

const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  fetch(`${base}${gatewayMeetingsPath}${path}`, {
    method,
    headers: { "x-polen": "1", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

beforeAll(async () => {
  const route = createMeetingsRoute({
    extensions: [extension],
    org: {
      access: async (person) => {
        asked.push({ person, op: "access" });
        return { allowed: true };
      },
      room: async (person, op, code) => {
        asked.push({ person, op, code });
        return { code, state: "joining", files: [] };
      },
    },
    personOf: async () => (signedIn ? ada : null),
    json: (response, status, body) =>
      void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)),
  });
  server = createServer((request, response) => {
    void route(request, response, new URL(request.url ?? "/", "http://gateway.test"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  asked = [];
  signedIn = true;
});

afterAll(() => void server.close());

describe("meetings asked by the browser extension", () => {
  it("asks for the meeting as the signed-in person and reads its state", async () => {
    const joined = await call("POST", "", { origin }, { code: "abc-defg-hij" });
    expect(joined.status).toBe(200);
    expect(await joined.json()).toEqual({ state: "starting", reason: null });
    expect((await call("GET", "/abc-defg-hij", { origin })).status).toBe(200);
    const person = { sub: ada.sub, email: ada.email };
    expect(asked).toEqual([
      { person, op: "join", code: "abc-defg-hij" },
      { person, op: "state", code: "abc-defg-hij" },
    ]);
  });

  it("says whether the person may ask, without learning the room", async () => {
    const access = await call("GET", "", { origin });
    expect(await access.json()).toEqual({ allowed: true });
    expect(asked).toEqual([{ person: { sub: ada.sub, email: ada.email }, op: "access" }]);
  });

  it("tells the button each ending in a code it can put in words", () => {
    const room = (state: MeetingRoomAnswer["state"], reason?: string) =>
      buttonReply({ code: "abc-defg-hij", state, reason, files: [] });
    expect(room("waiting_room").body).toEqual({ state: "waiting", reason: null });
    expect(room("none").body).toEqual({ state: "left", reason: "ended" });
    expect(room("refused", "nobody_let_in").body).toEqual({ state: "failed", reason: "not_admitted" });
    expect(room("refused", "odd").body).toEqual({ state: "failed", reason: "unavailable" });
    expect(room("refused", "busy")).toEqual({ status: 409, body: { error: "busy" } });
    expect(room("no_access")).toEqual({ status: 403, body: { error: "not_allowed" } });
  });

  it("refuses sites, other extensions and calls without the header", async () => {
    const body = { code: "abc-defg-hij" };
    const others = [
      "https://evil.example.com",
      "https://meet.google.com",
      `chrome-extension://${"p".repeat(32)}`,
      "null",
    ];
    for (const other of others) {
      expect((await call("POST", "", { origin: other }, body)).status).toBe(403);
      expect((await call("GET", "/abc-defg-hij", { origin: other })).status).toBe(403);
    }
    expect((await call("POST", "", {}, body)).status).toBe(403);
    expect((await call("GET", "/abc-defg-hij", {})).status).toBe(403);
    expect((await call("POST", "", { origin, "x-polen": "0" }, body)).status).toBe(403);
    expect(asked).toEqual([]);
  });

  it("needs a session and a room code, nothing else", async () => {
    for (const body of [
      { code: "https://meet.google.com/abc-defg-hij" },
      { code: "ABC-defg-hij" },
      {},
      { code: "abc-defg-hij", url: "x" },
    ]) {
      expect((await call("POST", "", { origin }, body)).status).toBe(400);
    }
    signedIn = false;
    expect((await call("POST", "", { origin }, { code: "abc-defg-hij" })).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it("takes only a valid answer from the company service", async () => {
    const seen: string[] = [];
    const answers = [{ code: "abc-defg-hij", state: "inside", files: [] }, { state: "odd" }];
    const asking = orgMeetingRequests({
      orgUrl: "http://org.test",
      orgMasterKey: randomBytes(32),
      fetch: async (input) => {
        seen.push(String(input));
        return Response.json(answers.shift());
      },
    });
    const person = { sub: "1001", email: ada.email };
    expect(await asking?.room(person, "state", "abc-defg-hij")).toMatchObject({ state: "inside" });
    expect(await asking?.room(person, "state", "abc-defg-hij")).toBeNull();
    expect(seen[0]).toBe(`http://org.test${orgMeetingRequestPath}`);
    expect(orgMeetingRequests({ orgUrl: null, orgMasterKey: null })).toBeNull();
  });
});
