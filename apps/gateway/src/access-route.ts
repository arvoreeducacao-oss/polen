import type { IncomingMessage, ServerResponse } from "node:http";
import type { Person } from "@polen/identity";
import { GatewayAccessBody, gatewayAccessPath } from "@polen/shared";
import type { PersonStore } from "./push/store.ts";
import type { ServiceCallVerifier } from "./service-calls.ts";
import { changeAccess, withoutAnyAccess, type ForgetAccess } from "./sessions.ts";

const maxAccessBodyBytes = 4096;

class BodyTooLarge extends Error {}

async function readSmallBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > maxAccessBodyBytes) throw new BodyTooLarge();
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function createAccessRoute(options: {
  verify: ServiceCallVerifier | null;
  store: PersonStore;
  nameFor: (person: Person) => string;
  forgetAccess: ForgetAccess;
  json: (response: ServerResponse, status: number, body: unknown) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json, verify } = options;

  return async (request, response, url) => {
    if (url.pathname !== gatewayAccessPath) return false;
    if (!verify) {
      json(response, 404, { error: "not_found" });
      return true;
    }
    if (request.method !== "POST") {
      json(response, 405, { error: "method_not_allowed" });
      return true;
    }
    let text: string;
    try {
      text = await readSmallBody(request);
    } catch (error) {
      json(response, error instanceof BodyTooLarge ? 413 : 400, { error: "invalid" });
      return true;
    }
    if ((await verify(request, text)) !== "org") {
      json(response, 401, { error: "unsigned" });
      return true;
    }
    const body = GatewayAccessBody.safeParse(parsedJson(text));
    if (!body.success) {
      json(response, 400, { error: "invalid" });
      return true;
    }
    const computer = options.nameFor({ sub: body.data.sub, email: body.data.email, name: null });
    try {
      const { after } = await changeAccess(
        options.store,
        computer,
        (state) => (body.data.blocked ? { ...withoutAnyAccess(state), blocked: true } : { ...state, blocked: false }),
        options.forgetAccess,
      );
      json(response, 200, { blocked: after.blocked });
    } catch {
      json(response, 503, { error: "unavailable" });
    }
    return true;
  };
}
