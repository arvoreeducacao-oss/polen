import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  ArtifactPreviewTheme,
  McpAppDetailQuery,
  McpAppResourceReadBody,
  McpAppToolCallBody,
  type McpAppDetail,
} from "@polen/shared";
import { parseJson } from "../../../../http/validation.ts";
import type { PreviewSigner } from "../../../work/artifacts/preview-token.ts";
import type { McpAppCalls } from "./calls.ts";
import type { McpAppStore } from "./store.ts";
import { appSecurityPolicy } from "./ui-meta.ts";

export const mcpAppPreviewPath = "/api/mcp-app-preview";

const maxBodyBytes = 1 << 20;
const signedVersion = 1;

const PreviewParams = z.object({ id: z.string().min(1).max(100) });
const PreviewQuery = z.object({
  exp: z.coerce.number().int(),
  sig: z.string().min(1).max(100),
  theme: ArtifactPreviewTheme,
});

function colorSchemeTag(theme: z.infer<typeof ArtifactPreviewTheme>): string {
  return `<meta name="color-scheme" content="${theme}">`;
}

function withColorScheme(html: string, theme: z.infer<typeof ArtifactPreviewTheme>): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype
    ? `${doctype[0]}${colorSchemeTag(theme)}${html.slice(doctype[0].length)}`
    : `<!doctype html>${colorSchemeTag(theme)}${html}`;
}

export function mcpAppRoutes(options: { store: McpAppStore; calls: McpAppCalls; signer: PreviewSigner }): Hono {
  const { store, calls, signer } = options;
  const app = new Hono();
  app.use("*", bodyLimit({ maxSize: maxBodyBytes, onError: (c) => c.json({ error: "too_large" }, 413) }));

  app.get("/:id", async (c) => {
    const found = await store.get(c.req.param("id"));
    if (!found) return c.json({ error: "not_found" }, 404);
    const query = McpAppDetailQuery.safeParse(c.req.query());
    const { expires, signature } = signer.sign(found.id, signedVersion);
    const params = new URLSearchParams({
      exp: String(expires),
      sig: signature,
      theme: query.success ? query.data.theme : "light",
    });
    const detail: McpAppDetail = {
      id: found.id,
      conversationId: found.conversationId,
      connectorId: found.connectorId,
      connectorName: found.connectorName,
      tool: found.tool,
      title: found.title,
      description: found.description,
      prefersBorder: found.prefersBorder,
      permissions: found.permissions,
      input: found.input,
      result: found.result,
      previewUrl: `${mcpAppPreviewPath}/${encodeURIComponent(found.id)}?${params.toString()}`,
    };
    return c.json(detail);
  });

  app.post("/:id/tools/call", async (c) => {
    const found = await store.get(c.req.param("id"));
    if (!found) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, McpAppToolCallBody);
    return c.json(await calls.callTool(found, body));
  });

  app.post("/:id/approvals/:approvalId/withdraw", async (c) => {
    const found = await store.get(c.req.param("id"));
    if (!found) return c.json({ error: "not_found" }, 404);
    return c.json({ withdrawn: calls.withdraw(found, c.req.param("approvalId")) });
  });

  app.post("/:id/resources/read", async (c) => {
    const found = await store.get(c.req.param("id"));
    if (!found) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, McpAppResourceReadBody);
    return c.json(await calls.readResource(found, body.uri));
  });

  return app;
}

export function mcpAppPreviewRoutes(options: { store: McpAppStore; signer: PreviewSigner }): Hono {
  const { store, signer } = options;
  const app = new Hono();

  app.get("/:id", async (c) => {
    const params = PreviewParams.safeParse(c.req.param());
    const query = PreviewQuery.safeParse(c.req.query());
    if (!params.success || !query.success) return c.text("Not found", 404);
    if (!signer.verify(params.data.id, signedVersion, query.data.exp, query.data.sig)) {
      return c.text("This app link expired. Open the conversation again.", 403);
    }
    const loaded = await store.document(params.data.id);
    if (!loaded) return c.text("Not found", 404);
    return new Response(withColorScheme(loaded.html, query.data.theme), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": appSecurityPolicy(loaded.app.csp),
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "private, no-store",
      },
    });
  });

  return app;
}
