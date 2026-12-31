import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader } from "@polen/identity/device";
import { gatewayAgentTurnsPath, type SlackTurnStatus } from "@polen/shared";
import { GatewayAgentTurns } from "./agent-turns.ts";

const agent = { sub: "agent:helpdesk_agent_01", email: "help-desk@agents.northwind.example.com", name: "Help Desk" };
const turn = {
  requestId: "req_helpdesk_0001",
  threadKey: "queue.request.0001",
  text: "Can you reset the access code of a student?",
  thread: [],
};
const running: SlackTurnStatus = {
  requestId: turn.requestId,
  state: "running",
  answer: null,
  usedData: false,
  conversationPath: "/c/chat_helpdesk",
  errorCode: null,
};

function fakeGateway(answer: () => Response) {
  const calls: { url: string; headers: Headers; body: string }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers), body: String(init?.body ?? "") });
    return answer();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("agent turns from the organization service", () => {
  it("posts the turn to the gateway as the organization service, signed over the body", async () => {
    const master = randomBytes(32);
    const gateway = fakeGateway(() => Response.json(running, { status: 201 }));
    const turns = new GatewayAgentTurns({
      gatewayUrl: "http://gateway.test",
      serviceKey: deriveServiceKey(master, "org"),
      fetch: gateway.fetchImpl,
    });
    expect(await turns.start(agent, turn)).toEqual({ kind: "status", status: running, created: true });
    const call = gateway.calls[0];
    expect(call?.url).toBe(`http://gateway.test${gatewayAgentTurnsPath}`);
    expect(JSON.parse(call?.body ?? "")).toEqual({ op: "start", agent, turn });
    const verified = await new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "service" && device.name === "org" ? deriveServiceKey(master, "org") : null),
      firstUse: async () => true,
    }).verify({
      method: "POST",
      target: gatewayAgentTurnsPath,
      body: new TextEncoder().encode(call?.body ?? ""),
      header: call?.headers.get(deviceHeader) ?? undefined,
    });
    expect(verified.ok).toBe(true);
  });

  it("reads a status and says when the computer is waking or the gateway is away", async () => {
    let answer = () => Response.json(running);
    const gateway = fakeGateway(() => answer());
    const turns = new GatewayAgentTurns({
      gatewayUrl: "http://gateway.test",
      serviceKey: randomBytes(32),
      fetch: gateway.fetchImpl,
    });
    expect(await turns.status(agent, turn.requestId)).toMatchObject({ kind: "status", created: false });
    expect(JSON.parse(gateway.calls[0]?.body ?? "")).toEqual({ op: "status", agent, requestId: turn.requestId });
    answer = () => Response.json({ error: "computer_starting" }, { status: 503 });
    expect(await turns.status(agent, turn.requestId)).toEqual({ kind: "starting" });
    answer = () => Response.json({ error: "busy" }, { status: 409 });
    expect(await turns.start(agent, turn)).toEqual({ kind: "busy" });
    answer = () => new Response("down", { status: 502 });
    expect(await turns.start(agent, turn)).toEqual({ kind: "unavailable" });
  });
});
