import type { IncomingMessage, ServerResponse } from "node:http";
import { deriveServiceKey, type Person } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  gatewayMeetingsPath,
  hasRequestMarker,
  MeetingAccessAnswer,
  type MeetingButtonAnswer,
  MeetingRequestBody,
  MeetingRoomAnswer,
  MeetingRoomCode,
  type OrgMeetingRequest,
  orgMeetingRequestPath,
} from "@polen/shared";
import { parsedTurnJson, readTurnBody, type TurnJson } from "./engine-turns.ts";

const orgTimeoutMs = 25_000;

type OrgPerson = OrgMeetingRequest["person"];

export type MeetingsOrg = {
  access: (person: OrgPerson) => Promise<MeetingAccessAnswer | null>;
  room: (person: OrgPerson, op: "join" | "state", code: string) => Promise<MeetingRoomAnswer | null>;
};

type ButtonReply = { status: number; body: MeetingButtonAnswer | { error: "not_allowed" | "busy" } };

const failures = { denied: "denied", nobody_let_in: "not_admitted", not_found: "invalid_code" } as const;

export function buttonReply(room: MeetingRoomAnswer): ButtonReply {
  switch (room.state) {
    case "no_access":
      return { status: 403, body: { error: "not_allowed" } };
    case "joining":
      return { status: 200, body: { state: "starting", reason: null } };
    case "waiting_room":
      return { status: 200, body: { state: "waiting", reason: null } };
    case "inside":
      return { status: 200, body: { state: "inside", reason: null } };
    case "none":
    case "left":
      return { status: 200, body: { state: "left", reason: "ended" } };
    case "refused": {
      if (room.reason === "busy") return { status: 409, body: { error: "busy" } };
      const reason = Object.entries(failures).find(([known]) => known === room.reason)?.[1] ?? "unavailable";
      return { status: 200, body: { state: "failed", reason } };
    }
  }
}

export function orgMeetingRequests(options: {
  orgUrl: string | null;
  orgMasterKey: Buffer | null;
  fetch?: typeof fetch;
}): MeetingsOrg | null {
  if (!options.orgUrl || !options.orgMasterKey) return null;
  const origin = new URL(options.orgUrl).origin;
  const key = deriveServiceKey(options.orgMasterKey, "gateway");
  const send = options.fetch ?? fetch;
  const ask = async (input: OrgMeetingRequest): Promise<unknown> => {
    const body = JSON.stringify(input);
    try {
      const response = await send(`${origin}${orgMeetingRequestPath}`, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          ...deviceHeaders(
            signDeviceCall({
              key,
              device: { kind: "service", name: "gateway" },
              method: "POST",
              target: orgMeetingRequestPath,
              body,
            }),
          ),
        },
        redirect: "error",
        signal: AbortSignal.timeout(orgTimeoutMs),
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };
  return {
    access: async (person) => MeetingAccessAnswer.safeParse(await ask({ person, op: "access" })).data ?? null,
    room: async (person, op, code) => MeetingRoomAnswer.safeParse(await ask({ person, op, code })).data ?? null,
  };
}

export function createMeetingsRoute(options: {
  extensions: readonly string[];
  org: MeetingsOrg | null;
  personOf: (request: IncomingMessage) => Promise<Person | null>;
  json: TurnJson;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { org, json } = options;
  const origins = new Set(options.extensions.map((id) => `chrome-extension://${id}`));

  const fromExtension = (request: IncomingMessage): boolean => {
    if (!hasRequestMarker((name) => request.headers[name])) return false;
    const { origin } = request.headers;
    if (origin !== undefined) return origins.has(origin);
    return request.method === "GET" && request.headers["sec-fetch-site"] === "none";
  };

  const codeOf = async (request: IncomingMessage, url: URL): Promise<string | null> => {
    if (request.method === "GET") {
      return MeetingRoomCode.safeParse(url.pathname.slice(gatewayMeetingsPath.length + 1)).data ?? null;
    }
    if (url.pathname !== gatewayMeetingsPath) return null;
    const text = await readTurnBody(request).catch(() => "");
    return MeetingRequestBody.safeParse(parsedTurnJson(text)).data?.code ?? null;
  };

  return async (request, response, url) => {
    if (url.pathname !== gatewayMeetingsPath && !url.pathname.startsWith(`${gatewayMeetingsPath}/`)) return false;
    const answer = (status: number, body: unknown) => {
      json(response, status, body);
      return true;
    };
    if (!org || origins.size === 0) return answer(404, { error: "not_found" });
    if (request.method !== "GET" && request.method !== "POST") return answer(405, { error: "method_not_allowed" });
    if (!fromExtension(request)) return answer(403, { error: "forbidden" });
    const person = await options.personOf(request).catch(() => null);
    if (!person) return answer(401, { error: "signed_out" });
    const asking = { sub: person.sub, email: person.email };
    if (request.method === "GET" && url.pathname === gatewayMeetingsPath) {
      const access = await org.access(asking);
      return access ? answer(200, access) : answer(503, { error: "unavailable" });
    }
    const code = await codeOf(request, url);
    if (!code) return answer(400, { error: "invalid_code" });
    const room = await org.room(asking, request.method === "POST" ? "join" : "state", code);
    if (!room) return answer(503, { error: "unavailable" });
    const reply = buttonReply(room);
    return answer(reply.status, reply.body);
  };
}
