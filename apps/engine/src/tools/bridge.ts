import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import type { McpAppRef, MessagePart } from "@polen/shared";
import type { ToolHandler } from "../chat/turn-runner.ts";
import { gatedOrDeferred, shownCall, withToolGateway } from "../chat/tool-gateway.ts";
import { newSecretToken } from "../ids.ts";
import { bridgeServerName } from "@polen/shared";

export type BridgeCallEvent = {
  id: string;
  name: string;
  label?: string;
  input: unknown;
  status: "running" | "done" | "error";
  output: string | null;
  app?: McpAppRef;
};

export type BridgeCallbacks = {
  onCall: (event: BridgeCallEvent) => void;
  onParts: (parts: MessagePart[]) => void | Promise<void>;
};

type BridgeSession = BridgeCallbacks & {
  tokenHash: Buffer;
  tools: ToolHandler[];
  conversationId: string;
  signal: AbortSignal;
};

const JsonRpc = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});

const CallParams = z.object({ name: z.string(), arguments: z.unknown().optional() });

function hash(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export type BridgeOutputFilter = (text: string) => string;

export class ToolBridge {
  private readonly sessions = new Map<string, BridgeSession>();
  private readonly filterOutput: BridgeOutputFilter;

  constructor(options: { filterOutput?: BridgeOutputFilter } = {}) {
    this.filterOutput = options.filterOutput ?? ((text) => text);
  }

  open(input: Omit<BridgeSession, "tokenHash">): { sessionId: string; token: string; close: () => void } {
    const sessionId = newSecretToken().slice(0, 16);
    const token = newSecretToken();
    this.sessions.set(sessionId, { ...input, tools: [...input.tools], tokenHash: hash(token) });
    return { sessionId, token, close: () => this.sessions.delete(sessionId) };
  }

  routes(): Hono {
    const app = new Hono();
    app.post("/:sessionId", async (c) => {
      const session = this.sessions.get(c.req.param("sessionId"));
      const header = c.req.header("authorization") ?? "";
      const presented = header.startsWith("Bearer ") ? hash(header.slice(7)) : null;
      if (!session || !presented || !timingSafeEqual(presented, session.tokenHash))
        return c.json({ error: "unauthorized" }, 401);
      const body = JsonRpc.safeParse(await c.req.json().catch(() => null));
      if (!body.success)
        return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
      const { id, method, params } = body.data;
      if (id === undefined) return c.body(null, 202);
      const reply = (result: unknown) => c.json({ jsonrpc: "2.0", id, result });
      switch (method) {
        case "initialize":
          return reply({
            protocolVersion: "2025-06-18",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: bridgeServerName, version: "0.1.0" },
          });
        case "ping":
          return reply({});
        case "tools/list":
          return reply({
            tools: withToolGateway(session.tools, () => session.tools, gatedOrDeferred).map((tool) => ({
              name: tool.definition.name,
              description: tool.definition.description,
              inputSchema: { type: "object", ...tool.definition.inputSchema },
            })),
          });
        case "tools/call": {
          const call = CallParams.safeParse(params);
          const handler = call.success
            ? withToolGateway(session.tools, () => session.tools, gatedOrDeferred).find(
                (tool) => tool.definition.name === call.data.name,
              )
            : undefined;
          if (!call.success || !handler) {
            return reply({ content: [{ type: "text", text: "Unknown tool" }], isError: true });
          }
          const callId = `mcp_${newSecretToken().slice(0, 10)}`;
          const shown = shownCall(session.tools, call.data.name, call.data.arguments ?? {});
          const shownLabel = shown.label ?? handler.label;
          const label = shownLabel ? { label: shownLabel } : {};
          const report = (event: BridgeCallEvent) => {
            if (!handler.quiet) session.onCall(event);
          };
          report({
            id: callId,
            name: shown.name,
            ...label,
            input: shown.input,
            status: "running",
            output: null,
          });
          const ran = await handler
            .run(call.data.arguments ?? {}, { conversationId: session.conversationId, signal: session.signal })
            .catch((error: unknown) => ({
              output: error instanceof Error ? error.message : "Tool failed",
              isError: true,
              parts: [],
            }));
          const result = { ...ran, output: this.filterOutput(ran.output) };
          report({
            id: callId,
            name: shown.name,
            ...label,
            input: shown.input,
            status: result.isError ? "error" : "done",
            output: result.output.slice(0, 2000),
            ...("app" in result && result.app ? { app: result.app } : {}),
          });
          if (result.parts?.length) await session.onParts(result.parts);
          for (const extra of "addTools" in result ? (result.addTools ?? []) : [])
            if (!session.tools.some((tool) => tool.definition.name === extra.definition.name))
              session.tools.push(extra);
          const images = "images" in result ? (result.images ?? []) : [];
          return reply({
            content: [
              { type: "text", text: result.output },
              ...images.map((image) => ({ type: "image", data: image.base64, mimeType: image.mime })),
            ],
            isError: result.isError,
          });
        }
        default:
          return c.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
      }
    });
    app.get("/:sessionId", (c) => c.body(null, 405));
    return app;
  }
}
