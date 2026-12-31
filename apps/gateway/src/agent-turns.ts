import type { IncomingMessage, ServerResponse } from "node:http";
import type { Person } from "@polen/identity";
import { GatewayAgentTurnBody, gatewayAgentTurnsPath, type AgentPrincipal } from "@polen/shared";
import type { Computers } from "./computers.ts";
import { TurnBodyTooLarge, engineTurnRunner, parsedTurnJson, readTurnBody, type TurnJson } from "./engine-turns.ts";
import type { PersonStore } from "./push/store.ts";
import type { ServiceCallVerifier } from "./service-calls.ts";

export function createAgentTurnsRoute(options: {
  verify: ServiceCallVerifier | null;
  computers: Computers;
  store: PersonStore;
  keyFor: (computer: string) => Buffer;
  fetch?: typeof fetch;
  json: TurnJson;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json, verify } = options;
  const runTurn = engineTurnRunner(options);

  const agentComputer = async (agent: AgentPrincipal): Promise<Person | "taken" | "unavailable"> => {
    const person: Person = { sub: agent.sub, email: agent.email.toLowerCase(), name: agent.name };
    const name = options.computers.nameFor(person);
    try {
      const owner = await options.computers.ownerOf(name);
      if (owner && (owner.email.toLowerCase() !== person.email || (owner.sub !== null && owner.sub !== person.sub))) {
        return "taken";
      }
      if ((await options.store.read(name)).blocked) return "taken";
      return person;
    } catch {
      return "unavailable";
    }
  };

  return async (request, response, url) => {
    if (url.pathname !== gatewayAgentTurnsPath) return false;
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
    const body = GatewayAgentTurnBody.safeParse(parsedTurnJson(text));
    if (!body.success) {
      json(response, 400, { error: "invalid" });
      return true;
    }
    const person = await agentComputer(body.data.agent);
    if (person === "unavailable") {
      json(response, 503, { error: "unavailable" });
      return true;
    }
    if (person === "taken") {
      json(response, 403, { error: "forbidden" });
      return true;
    }
    const op = body.data;
    await runTurn(
      response,
      person,
      op.op === "start"
        ? { op: "start", turn: { ...op.turn, place: "channel" } }
        : { op: op.op, requestId: op.requestId },
      op.computer,
    );
    return true;
  };
}
