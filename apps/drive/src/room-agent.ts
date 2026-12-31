import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { requestTarget } from "@polen/identity";
import { type DeviceCallVerifier, deviceHeaders, deviceHeaderValue, signDeviceCall } from "@polen/identity/device";
import { DriveError, DriveId, maxEditableArtifactBytes } from "@polen/shared";
import { AgentEdit } from "./agent-edit.ts";
import type { AgentRoomInput } from "./agent-room-save.ts";
import type { DriveCaller } from "./auth.ts";
import type { DocumentRooms } from "./document-rooms.ts";
import { DriveFailure } from "./items.ts";

export const roomInternalPrefix = "/drive/rooms/internal";

const maxAgentContentChars = maxEditableArtifactBytes;

const maxAgentSaveBytes = 24 * 1024 * 1024;

const AgentSaveBody = z
  .object({
    caller: z
      .object({
        personId: z.string().min(1).max(200),
        email: z.string().min(1).max(320),
        name: z.string().max(500).nullable(),
        deviceId: z.string().min(1).max(200),
        app: z
          .object({
            grantId: z.string().max(200),
            clientId: z.string().max(200),
            name: z.string().max(500),
            scopes: z.array(z.string().max(100)).max(50),
          })
          .strict()
          .optional(),
        agent: z
          .object({ configuredBy: z.string().max(200) })
          .strict()
          .optional(),
      })
      .strict(),
    baseVersion: z.number().int().min(1),
    content: z.string().min(1).max(maxAgentContentChars).optional(),
    edit: AgentEdit.optional(),
    model: z.string().min(1).max(120).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

const AgentSaveAnswer = z.union([
  z.object({ room: z.literal(true), saved: z.boolean() }).strict(),
  z.object({ room: z.literal(false) }).strict(),
]);

export type RoomAgentOutcome = { kind: "applied"; saved: boolean } | { kind: "no_room" } | { kind: "unreachable" };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function roomAgentPath(itemId: string): string {
  return `${roomInternalPrefix}/documents/${itemId}/agent-save`;
}

export class RoomAgentClient {
  private readonly origin: string;
  private readonly key: Buffer;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { url: string; key: Buffer; fetch?: typeof fetch }) {
    this.origin = new URL(options.url).origin;
    this.key = options.key;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async save(caller: DriveCaller, itemId: string, input: AgentRoomInput): Promise<RoomAgentOutcome> {
    const path = roomAgentPath(itemId);
    const body = JSON.stringify({ caller, ...input });
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.origin}${path}`, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          ...deviceHeaders(
            signDeviceCall({
              key: this.key,
              device: { kind: "service", name: "drive" },
              method: "POST",
              target: path,
              body,
            }),
          ),
        },
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      return { kind: "unreachable" };
    }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const failure = DriveError.safeParse(json);
      const status = response.status;
      if (
        !failure.success ||
        (status !== 400 && status !== 403 && status !== 404 && status !== 409 && status !== 413)
      ) {
        return { kind: "unreachable" };
      }
      throw new DriveFailure(failure.data.error, status);
    }
    const answer = AgentSaveAnswer.safeParse(json);
    if (!answer.success) return { kind: "unreachable" };
    return answer.data.room ? { kind: "applied", saved: answer.data.saved } : { kind: "no_room" };
  }
}

export function roomAgentRoutes(deps: { rooms: DocumentRooms; serviceCalls: DeviceCallVerifier }) {
  const app = new Hono();
  const path = `${roomInternalPrefix}/documents/:id/agent-save`;
  app.use(path, bodyLimit({ maxSize: maxAgentSaveBytes, onError: (c) => c.json({ error: "invalid" }, 413) }));
  app.post(path, async (c) => {
    const body = new Uint8Array(await c.req.arrayBuffer());
    const verified = await deps.serviceCalls.verify({
      method: c.req.method,
      target: requestTarget(c.req.url),
      body,
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    if (!verified.ok || verified.claims.device.kind !== "service" || verified.claims.device.name !== "drive") {
      return c.json({ error: "signed_out" }, 401);
    }
    const itemId = DriveId.safeParse(c.req.param("id"));
    const parsed = AgentSaveBody.safeParse(parseJson(new TextDecoder().decode(body)));
    if (!itemId.success || !parsed.success) throw new DriveFailure("invalid", 400);
    const { caller, content, edit, ...rest } = parsed.data;
    const input: AgentRoomInput | null =
      content !== undefined && edit === undefined
        ? { ...rest, content }
        : edit !== undefined && content === undefined
          ? { ...rest, edit }
          : null;
    if (!input) throw new DriveFailure("invalid", 400);
    const saved = await deps.rooms.saveFromAgent(itemId.data, caller, input);
    return c.json(saved ? { room: true, saved: saved.saved } : { room: false });
  });
  return app;
}
