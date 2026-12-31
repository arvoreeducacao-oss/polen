import type { IncomingMessage, ServerResponse } from "node:http";
import type { Person } from "@polen/identity";
import { GatewaySlackTurnBody, gatewaySlackTurnsPath, isAgentSubject } from "@polen/shared";
import type { Computers } from "./computers.ts";
import { TurnBodyTooLarge, engineTurnRunner, parsedTurnJson, readTurnBody, type TurnJson } from "./engine-turns.ts";
import type { PersonStore } from "./push/store.ts";
import type { ServiceCallVerifier } from "./service-calls.ts";

export function createSlackTurnsRoute(options: {
  verify: ServiceCallVerifier | null;
  computers: Computers;
  store: PersonStore;
  keyFor: (computer: string) => Buffer;
  fetch?: typeof fetch;
  json: TurnJson;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json, verify } = options;
  const runTurn = engineTurnRunner(options);

  const ownedComputer = async (person: { sub: string; email: string }): Promise<Person | null | "unavailable"> => {
    if (isAgentSubject(person.sub)) return null;
    const name = options.computers.nameFor({ sub: person.sub, email: person.email, name: null });
    try {
      const owner = await options.computers.ownerOf(name);
      if (!owner || owner.email.toLowerCase() !== person.email.toLowerCase()) return null;
      if (owner.sub !== null && owner.sub !== person.sub) return null;
      if ((await options.store.read(name)).blocked) return null;
      return { sub: person.sub, email: owner.email, name: owner.name };
    } catch {
      return "unavailable";
    }
  };

  return async (request, response, url) => {
    if (url.pathname !== gatewaySlackTurnsPath) return false;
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
      text = await readTurnBody(request);
    } catch (error) {
      json(response, error instanceof TurnBodyTooLarge ? 413 : 400, { error: "invalid" });
      return true;
    }
    if ((await verify(request, text)) !== "org") {
      json(response, 401, { error: "unsigned" });
      return true;
    }
    const body = GatewaySlackTurnBody.safeParse(parsedTurnJson(text));
    if (!body.success) {
      json(response, 400, { error: "invalid" });
      return true;
    }
    const person = await ownedComputer(body.data.person);
    if (person === "unavailable") {
      json(response, 503, { error: "unavailable" });
      return true;
    }
    if (!person) {
      json(response, 404, { error: "no_computer" });
      return true;
    }
    await runTurn(
      response,
      person,
      body.data.op === "start"
        ? { op: "start", turn: body.data.turn }
        : { op: body.data.op, requestId: body.data.requestId },
    );
    return true;
  };
}
