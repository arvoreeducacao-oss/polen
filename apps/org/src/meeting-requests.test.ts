import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, type ServiceName, signDeviceCall } from "@polen/identity/device";
import {
  ManagedCompanyConnector,
  orgMeetingLookupPath,
  orgMeetingRequestPath,
  type SlackPerson,
  type SlackTurnStart,
} from "@polen/shared";
import type { GatewayTurnAnswer } from "./slack/gateway-turns.ts";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";

let org: TestOrg;
let server: Server;
const asked: unknown[] = [];
const turnCalls: { op: string; person: SlackPerson; turn?: SlackTurnStart; requestId?: string }[] = [];
let nextAnswer: GatewayTurnAnswer | null = null;

const turnStatus = (requestId: string, created = false): GatewayTurnAnswer => ({
  kind: "status",
  created,
  status: {
    requestId,
    state: "running",
    answer: null,
    usedData: false,
    conversationPath: "/c/conversation-1",
    errorCode: null,
  },
});

const meetingTurns = {
  start: async (person: SlackPerson, turn: SlackTurnStart) => {
    turnCalls.push({ op: "start", person, turn });
    return nextAnswer ?? turnStatus(turn.requestId, true);
  },
  status: async (person: SlackPerson, requestId: string) => {
    turnCalls.push({ op: "status", person, requestId });
    return turnStatus(requestId);
  },
  stop: async (person: SlackPerson, requestId: string) => {
    turnCalls.push({ op: "stop", person, requestId });
    return turnStatus(requestId);
  },
};

const lookUp = async (input: Record<string, unknown>, service: ServiceName = "meetings") => {
  const body = JSON.stringify(input);
  const response = await org.request(orgMeetingLookupPath, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      ...deviceHeaders(
        signDeviceCall({
          key: deriveServiceKey(org.master, service),
          device: { kind: "service", name: service },
          method: "POST",
          target: orgMeetingLookupPath,
          body,
        }),
      ),
    },
  });
  return { status: response.status, json: (await response.json()) as unknown };
};

const personIds = new Map<string, string>();
const idOf = (who: string) => personIds.get(who) ?? `missing-${who}`;

const question = (who: string, sub = idOf(who)) => ({
  op: "start",
  person: { sub, email: `${who}@${domain}` },
  meeting: "meeting-one",
  code: "abc-defg-hij",
  requestId: "lookup-0001",
  title: "Questions from the meeting",
  text: "How many active schools are there?",
});

const ask = async (who: string, op: string, code = "abc-defg-hij", service: ServiceName = "gateway") => {
  const body = JSON.stringify({
    person: { sub: `sub-${who}`, email: `${who}@${domain}` },
    op,
    ...(op === "access" ? {} : { code }),
  });
  const response = await org.request(orgMeetingRequestPath, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      ...deviceHeaders(
        signDeviceCall({
          key: deriveServiceKey(org.master, service),
          device: { kind: "service", name: service },
          method: "POST",
          target: orgMeetingRequestPath,
          body,
        }),
      ),
    },
  });
  return { status: response.status, json: (await response.json()) as unknown };
};

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const mcp = new McpServer({ name: "northwind-meetings", version: "1.0.0" });
    mcp.registerTool("join_meeting", { description: "Join.", inputSchema: { url: z.string() } }, async ({ url }) => {
      asked.push(url);
      return {
        content: [{ type: "text", text: "On its way." }],
        structuredContent: { meeting: "meeting-one", state: "joining", files: [] },
      };
    });
    mcp.registerTool(
      "meeting_progress",
      { description: "State.", inputSchema: { code: z.string() }, annotations: { readOnlyHint: true } },
      async ({ code }) => {
        asked.push(code);
        const files = [{ title: "Launch plan", kind: "document", link: "https://moss.test/drive/i/x", version: 2 }];
        return {
          content: [{ type: "text", text: JSON.stringify({ meeting: "meeting-one", state: "inside", files }) }],
        };
      },
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on("close", () => void transport.close());
    await mcp.connect(transport);
    let body = "";
    for await (const chunk of request) body += chunk;
    await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  org = await openTestOrg({ people: ["ada", "grace", "lin"], fixedAdmins: ["ada"], meetingTurns });
  for (const who of ["ada", "grace", "lin"]) await org.call(who, "GET", "/me");
  for (const who of ["ada", "grace", "lin"]) {
    await org.database.query("UPDATE org_people SET sub = $1 WHERE email = $2", [`sub-${who}`, `${who}@${domain}`]);
    const found = await org.database.query("SELECT id FROM org_people WHERE email = $1", [`${who}@${domain}`]);
    personIds.set(who, String(found.rows[0]?.id));
  }
});

afterAll(async () => {
  server.close();
  await org.close();
});

describe("a meeting asked from the browser extension", () => {
  it("says the person has no access until the company connects the meetings service", async () => {
    expect((await lookUp(question("ada"))).status).toBe(403);
    expect(turnCalls).toEqual([]);
    expect(await ask("ada", "join")).toEqual({
      status: 200,
      json: { code: "abc-defg-hij", state: "no_access", files: [] },
    });
    expect((await ask("ada", "access")).json).toEqual({ allowed: false });
  });

  it("joins and reads the state as the person, sending only the code of the room", async () => {
    const added = await org.call("ada", "POST", "/admin/managed-connectors", {
      source: "url",
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
      name: "Meetings",
      identity: "polen",
      audienceClaim: "meetings",
      audience: { everyone: true },
    });
    expect(added.status).toBe(201);
    const connector = ManagedCompanyConnector.parse(added.json);
    await org.call("ada", "POST", `/admin/managed-connectors/${connector.id}/tools/refresh`);
    const rule = (writes: string) =>
      org.call("ada", "PUT", `/admin/managed-connectors/${connector.id}/tools/join_meeting`, { writes });
    expect((await rule("ask")).status).toBe(200);
    expect((await ask("grace", "access")).json).toEqual({ allowed: true });
    expect((await ask("grace", "join")).json).toEqual({ code: "abc-defg-hij", state: "joining", files: [] });
    expect((await ask("grace", "state")).json).toEqual({
      code: "abc-defg-hij",
      state: "inside",
      files: [{ title: "Launch plan", kind: "document", link: "https://moss.test/drive/i/x" }],
    });
    expect(asked).toEqual(["https://meet.google.com/abc-defg-hij", "abc-defg-hij"]);
    await rule("never");
    expect((await ask("grace", "join")).json).toMatchObject({ state: "no_access" });
  });

  it("refuses a wrong code, unknown people and calls the gateway did not sign", async () => {
    expect((await ask("ada", "join", "https://meet.google.com/abc-defg-hij")).status).toBe(400);
    expect((await ask("nobody", "join")).json).toMatchObject({ state: "no_access" });
    expect((await ask("ada", "join", "abc-defg-hij", "drive")).status).toBe(401);
  });
});

describe("a question asked in a meeting", () => {
  it("opens a read-only turn in the meeting's conversation of the person who called the assistant", async () => {
    turnCalls.length = 0;
    const started = await lookUp(question("ada"));
    expect(started.status).toBe(201);
    expect(started.json).toMatchObject({ requestId: "lookup-0001", state: "running" });
    expect(turnCalls).toEqual([
      {
        op: "start",
        person: { sub: "sub-ada", email: `ada@${domain}` },
        turn: {
          requestId: "lookup-0001",
          threadKey: "meeting:meeting-one",
          place: "meeting",
          text: "How many active schools are there?",
          title: "Questions from the meeting",
          thread: [],
        },
      },
    ]);
    const person = { sub: idOf("ada"), email: `ada@${domain}` };
    expect((await lookUp({ op: "status", person, requestId: "lookup-0001" })).status).toBe(200);
    expect((await lookUp({ op: "stop", person, requestId: "lookup-0001" })).status).toBe(200);
    expect(turnCalls.map((call) => call.op)).toEqual(["start", "status", "stop"]);
  });

  it("says when the computer is busy or still starting", async () => {
    nextAnswer = { kind: "busy" };
    expect(await lookUp(question("ada"))).toEqual({ status: 409, json: { error: "busy" } });
    nextAnswer = { kind: "starting" };
    expect(await lookUp(question("ada"))).toEqual({ status: 503, json: { error: "computer_starting" } });
    nextAnswer = null;
  });

  it("refuses people who cannot call the assistant into a meeting, another person's id, the sign-in subject and other services", async () => {
    turnCalls.length = 0;
    expect((await lookUp(question("nobody"))).status).toBe(403);
    expect((await lookUp(question("ada", idOf("grace")))).status).toBe(403);
    expect((await lookUp(question("ada", "sub-ada"))).status).toBe(403);
    expect((await lookUp(question("ada"), "gateway")).status).toBe(401);
    expect((await lookUp(question("ada"), "drive")).status).toBe(401);
    expect((await lookUp({ ...question("ada"), text: "" })).status).toBe(400);
    expect(turnCalls).toEqual([]);
  });

  it("is not accepted on the route that joins meetings", async () => {
    expect((await ask("ada", "join", "abc-defg-hij", "meetings")).status).toBe(401);
  });
});
