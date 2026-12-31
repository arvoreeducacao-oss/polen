import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { ComputerName, Person, deriveServiceKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  AgentCallArrival,
  AgentCallPassBody,
  AgentCallRingBody,
  OrgAgentCallAnswer,
  agentCallEnginePath,
  agentCallPassPath,
  agentCallPath,
  agentCallRingPath,
  hasRequestMarker,
  orgAgentCallPath,
  type AgentCallPass,
  type AgentCallRinging,
  type OrgAgentCall,
} from "@polen/shared";
import type { ComputerOwner } from "./computers.ts";
import type { CookieSigner } from "./cookies.ts";
import { computerRequestReader, parseJson, readBody } from "./internal.ts";
import { SessionId } from "./sessions.ts";

const passSeconds = 40 * 60;

const orgTimeoutMs = 8_000;

const SealedCall = z.object({
  computer: ComputerName,
  person: Person,
  sid: SessionId.nullable(),
  arrival: AgentCallArrival,
});
type SealedCall = z.infer<typeof SealedCall>;

export type AgentCaller = { computer: string; person: Person; sid: string | null; call: string; target: string };

type SignedInCaller = { computer: string; person: Person; sid: string };

export type OrgRinger = (call: OrgAgentCall) => Promise<boolean>;

export function orgAgentCalls(options: { orgUrl: string; orgMasterKey: Buffer; fetch?: typeof fetch }): OrgRinger {
  const origin = new URL(options.orgUrl).origin;
  const key = deriveServiceKey(options.orgMasterKey, "gateway");
  const send = options.fetch ?? fetch;
  return async (call) => {
    const body = JSON.stringify(call);
    const signed = signDeviceCall({
      key,
      device: { kind: "service", name: "gateway" },
      method: "POST",
      target: orgAgentCallPath,
      body,
    });
    try {
      const response = await send(`${origin}${orgAgentCallPath}`, {
        method: "POST",
        body,
        headers: { "content-type": "application/json", ...deviceHeaders(signed) },
        redirect: "error",
        signal: AbortSignal.timeout(orgTimeoutMs),
      });
      return response.ok && OrgAgentCallAnswer.parse(await response.json()).ringing;
    } catch {
      return false;
    }
  };
}

export function createAgentCalls(options: {
  publicOrigin: string;
  signer: CookieSigner;
  identityMasterKey: Buffer;
  sessionOf: (request: IncomingMessage) => Promise<SignedInCaller | null>;
  isSignedIn: (computer: string, sid: string) => Promise<boolean>;
  isBlocked: (computer: string) => Promise<boolean>;
  ownerOf: (computer: string) => Promise<ComputerOwner | null>;
  org: OrgRinger | null;
  json: (response: ServerResponse, status: number, body: unknown) => void;
}) {
  const { json, publicOrigin, signer } = options;
  const readSigned = computerRequestReader(options.identityMasterKey);
  const line = new URL(agentCallPath, publicOrigin);
  line.protocol = line.protocol === "http:" ? "ws:" : "wss:";
  const fromBrowser = (request: IncomingMessage) =>
    request.headers.origin === publicOrigin && hasRequestMarker((name) => request.headers[name]);

  const passOf = (caller: Omit<SealedCall, "arrival">, wanted: AgentCallPassBody): AgentCallPass => {
    const id = randomBytes(16).toString("base64url");
    const sealed: SealedCall = { ...caller, arrival: { ...wanted, call: id, at: Date.now() } };
    return { id, url: line.toString(), token: signer.seal("call", sealed, passSeconds) };
  };

  const ownerToCall = async (computer: string): Promise<Person | null> => {
    const owner = await options.ownerOf(computer);
    if (!owner?.sub || (await options.isBlocked(computer))) return null;
    return { sub: owner.sub, email: owner.email, name: owner.name };
  };

  const ringRoute = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> => {
    if (request.method !== "POST") return json(response, 405, { error: "method_not_allowed" });
    const signed = await readSigned(request, url);
    if (!signed.ok) return json(response, signed.status, { error: signed.error });
    const body = parseJson(signed.body, AgentCallRingBody);
    if (!body) return json(response, 400, { error: "invalid_body" });
    if (!options.org) return json(response, 404, { error: "not_found" });
    const { computer } = signed;
    if (body.do === "stop") {
      await options.org({ ...body, computer });
      return json(response, 202, { ok: true });
    }
    const person = await ownerToCall(computer).catch(() => null);
    if (!person) return json(response, 403, { error: "forbidden" });
    const { locale, messageId, path, topic } = body;
    const { id, url: address, token } = passOf({ computer, person, sid: null }, { locale, messageId });
    const ringing = await options.org({ do: "ring", computer, id, topic, path, line: { url: address, token } });
    json(response, 200, { id, ringing } satisfies AgentCallRinging);
  };

  const route = async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname === agentCallRingPath) {
      await ringRoute(request, response, url);
      return true;
    }
    if (url.pathname !== agentCallPassPath) return false;
    const current = await options.sessionOf(request);
    if (!current) {
      json(response, 401, { error: "signed_out" });
      return true;
    }
    if (request.method !== "POST") {
      json(response, 405, { error: "method_not_allowed" });
      return true;
    }
    if (!fromBrowser(request)) {
      json(response, 403, { error: "forbidden" });
      return true;
    }
    const body = parseJson(await readBody(request), AgentCallPassBody);
    if (!body) {
      json(response, 400, { error: "invalid" });
      return true;
    }
    const { computer, person, sid } = current;
    json(response, 201, passOf({ computer, person, sid }, body));
    return true;
  };

  const mayTalk = async ({ computer, sid }: SealedCall): Promise<boolean> =>
    sid === null ? !(await options.isBlocked(computer)) : options.isSignedIn(computer, sid);

  const admit = async (request: IncomingMessage): Promise<AgentCaller | null> => {
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
    const sealed = signer.open("call", token, SealedCall);
    if (!sealed || !(await mayTalk(sealed))) return null;
    const { computer, person, sid, arrival } = sealed;
    const query = new URLSearchParams({ ...arrival, at: String(arrival.at) });
    return { computer, person, sid, call: arrival.call, target: `${agentCallEnginePath}?${query.toString()}` };
  };

  return { route, admit };
}
