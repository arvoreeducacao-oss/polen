import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Hono } from "hono";
import { z } from "zod";
import { DriveVersionMadeBy, screensToolsSessionPattern } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { Sql } from "@polen/service";
import { readPolicy } from "./admin.ts";
import type { DriveCaller, DriveEnv } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure } from "./items.ts";
import type { DriveNotifier } from "./notify.ts";
import type { ScreensLive } from "./screen-live.ts";
import type { ScreenShots } from "./screen-shots.ts";
import { registerScreensReadTools, registerScreensWriteTools, screensReadOnlyText } from "./screens-mcp.ts";
import { withScreensPresence } from "./screens-presence.ts";

export type ScreensToolsDeps = {
  sql: Sql;
  blobs: BlobStore;
  publicUrl: string;
  live: ScreensLive;
  notifier?: DriveNotifier;
  shots?: ScreenShots;
};

export const screensToolsPath = "/screens-tools/mcp";

const Query = z.object({
  session: z.string().regex(screensToolsSessionPattern),
  model: z.string().trim().min(1).max(120),
});

const failureText: Partial<Record<string, string>> = {
  not_found: "Not found, or you cannot open it.",
  forbidden: "You cannot do this on that item.",
  proposal_closed: "That proposal is closed, so nothing more can be drawn in it.",
  read_only: screensReadOnlyText,
  version_conflict: "Someone saved a newer version first. Read it again and save on top of its current version.",
};

function answer(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }], structuredContent: { result: value } };
}

function failure(error: unknown): CallToolResult {
  const code = error instanceof DriveFailure ? error.code : "unavailable";
  return { content: [{ type: "text", text: failureText[code] ?? `The Drive refused: ${code}.` }], isError: true };
}

async function run(work: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return answer(await work());
  } catch (error) {
    return failure(error);
  }
}

function screensToolsServer(deps: ScreensToolsDeps, caller: DriveCaller, model: string, readOnly: boolean): McpServer {
  const server = new McpServer({ name: `${brand.slug}-screens`, version: "1.0.0" });
  const madeBy = DriveVersionMadeBy.parse({ type: "ai", model });
  registerScreensReadTools(server, deps, caller, { run });
  if (!readOnly) registerScreensWriteTools(server, deps, caller, { gated: run, gate: async () => undefined, madeBy });
  return server;
}

export function screensToolsRoutes(deps: ScreensToolsDeps): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();
  routes.post(screensToolsPath, async (c) => {
    const caller = c.get("caller");
    if (caller.app) throw new DriveFailure("forbidden", 403);
    const policy = await readPolicy(deps.sql);
    if (!policy.aiReadsDrive) throw new DriveFailure("ai_reading_off", 403);
    const query = Query.safeParse({ session: c.req.query("session"), model: c.req.query("model") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    const { session, model } = query.data;
    const server = screensToolsServer(deps, caller, model, policy.screensReadOnly);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    const request = new Request(c.req.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: await c.req.text(),
    });
    try {
      return await withScreensPresence(
        request,
        ({ itemId, report }) => deps.live.agent(caller, itemId, { ...report, session }),
        (forwarded) => transport.handleRequest(forwarded),
      );
    } finally {
      void server.close();
    }
  });
  return routes;
}
