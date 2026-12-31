import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { identityHeaders, type Person, signIdentity } from "@polen/identity";
import {
  type AgentComputerSpec,
  engineSlackTurnsPath,
  requestMarkerHeaders,
  type SlackTurnStart,
  SlackTurnStatus,
} from "@polen/shared";
import type { Computers, ComputerTarget } from "./computers.ts";

const maxTurnBodyBytes = 256 * 1024;
const maxEngineAnswerBytes = 128 * 1024;
const engineTimeoutMs = 20_000;
const startingRetrySeconds = 10;

const EngineFailure = z.object({ error: z.string().max(64) });

export type TurnJson = (
  response: ServerResponse,
  status: number,
  body: unknown,
  headers?: Record<string, string>,
) => void;

export class TurnBodyTooLarge extends Error {}

export async function readTurnBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > maxTurnBodyBytes) throw new TurnBodyTooLarge();
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function parsedTurnJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export type EngineTurnOp =
  { op: "start"; turn: SlackTurnStart } | { op: "status"; requestId: string } | { op: "stop"; requestId: string };

function engineTurnCall(op: EngineTurnOp): { method: "GET" | "POST"; target: string; body: string | undefined } {
  if (op.op === "start") return { method: "POST", target: engineSlackTurnsPath, body: JSON.stringify(op.turn) };
  const turnPath = `${engineSlackTurnsPath}/${encodeURIComponent(op.requestId)}`;
  return op.op === "stop"
    ? { method: "POST", target: `${turnPath}/stop`, body: undefined }
    : { method: "GET", target: turnPath, body: undefined };
}

export function engineTurnRunner(options: {
  computers: Computers;
  keyFor: (computer: string) => Buffer;
  fetch?: typeof fetch;
  json: TurnJson;
}): (response: ServerResponse, person: Person, op: EngineTurnOp, spec?: AgentComputerSpec) => Promise<void> {
  const send = options.fetch ?? fetch;
  const { json } = options;

  const callEngine = async (
    computer: ComputerTarget,
    person: Person,
    method: "GET" | "POST",
    target: string,
    body: string | undefined,
  ): Promise<{ status: number; body: unknown }> => {
    const headers: Record<string, string> = {
      ...identityHeaders(
        signIdentity({
          key: options.keyFor(computer.name),
          method,
          target,
          person,
          computer: computer.name,
        }),
      ),
      ...requestMarkerHeaders(),
      accept: "application/json",
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    const answer = await send(new URL(target, computer.url), {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(engineTimeoutMs),
    });
    const text = await answer.text();
    if (Buffer.byteLength(text) > maxEngineAnswerBytes) return { status: 502, body: { error: "computer_unavailable" } };
    const parsed = parsedTurnJson(text);
    if (answer.status === 200 || answer.status === 201) {
      const status = SlackTurnStatus.safeParse(parsed);
      return status.success
        ? { status: answer.status, body: status.data }
        : { status: 502, body: { error: "computer_unavailable" } };
    }
    if (answer.status >= 400 && answer.status < 500) {
      const failure = EngineFailure.safeParse(parsed);
      return { status: answer.status, body: { error: failure.success ? failure.data.error : "refused" } };
    }
    return { status: 502, body: { error: "computer_unavailable" } };
  };

  return async (response, person, op, spec) => {
    const opened = await options.computers.open(person, spec);
    if (opened.state === "starting") {
      json(response, 503, { error: "computer_starting" }, { "retry-after": String(startingRetrySeconds) });
      return;
    }
    if (opened.state !== "ready") {
      json(response, 503, { error: "computer_unavailable" });
      return;
    }
    options.computers.touch(opened.target.name);
    try {
      const call = engineTurnCall(op);
      const answer = await callEngine(opened.target, person, call.method, call.target, call.body);
      json(response, answer.status, answer.body);
    } catch {
      json(response, 502, { error: "computer_unavailable" });
    }
  };
}
