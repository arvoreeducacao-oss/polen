import { z } from "zod";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  SlackTurnStatus,
  gatewaySlackTurnsPath,
  type GatewaySlackTurnBody,
  type SlackPerson,
  type SlackTurnStart,
} from "@polen/shared";

const callTimeoutMs = 25_000;

const Failure = z.object({ error: z.string().max(64) });

export type GatewayTurnAnswer =
  | { kind: "status"; status: SlackTurnStatus; created?: boolean }
  | { kind: "starting" }
  | { kind: "busy" }
  | { kind: "no_computer" }
  | { kind: "unavailable" }
  | { kind: "refused"; code: string };

export interface SlackTurns {
  start(person: SlackPerson, turn: SlackTurnStart): Promise<GatewayTurnAnswer>;
  status(person: SlackPerson, requestId: string): Promise<GatewayTurnAnswer>;
}

export type GatewayTurnClient = { gatewayUrl: string; serviceKey: Buffer; fetch?: typeof fetch };

export async function postGatewayTurn(
  client: GatewayTurnClient,
  path: string,
  request: unknown,
): Promise<GatewayTurnAnswer> {
  const body = JSON.stringify(request);
  let response: Response;
  try {
    response = await (client.fetch ?? fetch)(`${client.gatewayUrl}${path}`, {
      method: "POST",
      headers: {
        ...deviceHeaders(
          signDeviceCall({
            key: client.serviceKey,
            device: { kind: "service", name: "org" },
            method: "POST",
            target: path,
            body,
          }),
        ),
        "content-type": "application/json",
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(callTimeoutMs),
    });
  } catch {
    return { kind: "unavailable" };
  }
  const parsed: unknown = await response.json().catch(() => null);
  if (response.status === 200 || response.status === 201) {
    const status = SlackTurnStatus.safeParse(parsed);
    return status.success
      ? { kind: "status", status: status.data, created: response.status === 201 }
      : { kind: "unavailable" };
  }
  const code = Failure.safeParse(parsed).data?.error ?? "unknown";
  if (response.status === 503 && code === "computer_starting") return { kind: "starting" };
  if (response.status === 409 && code === "busy") return { kind: "busy" };
  if (response.status === 404 && code === "no_computer") return { kind: "no_computer" };
  if (response.status >= 500) return { kind: "unavailable" };
  return { kind: "refused", code };
}

export class GatewaySlackTurns implements SlackTurns {
  private readonly client: GatewayTurnClient;

  constructor(options: GatewayTurnClient) {
    this.client = options;
  }

  start(person: SlackPerson, turn: SlackTurnStart): Promise<GatewayTurnAnswer> {
    return this.call({ op: "start", person, turn });
  }

  status(person: SlackPerson, requestId: string): Promise<GatewayTurnAnswer> {
    return this.call({ op: "status", person, requestId });
  }

  stop(person: SlackPerson, requestId: string): Promise<GatewayTurnAnswer> {
    return this.call({ op: "stop", person, requestId });
  }

  private call(request: GatewaySlackTurnBody): Promise<GatewayTurnAnswer> {
    return postGatewayTurn(this.client, gatewaySlackTurnsPath, request);
  }
}
