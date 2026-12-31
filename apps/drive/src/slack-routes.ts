import { Hono, type Context } from "hono";
import type { z } from "zod";
import { bodyLimit } from "hono/body-limit";
import { requestTarget } from "@polen/identity";
import { deviceHeaderValue, type DeviceCallVerifier } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import {
  DriveSlackAccessRequest,
  DriveSlackGrantRequest,
  driveSlackAccessPath,
  driveSlackGrantPath,
  driveSlackPreviewImageUpstreamPath,
} from "@polen/shared";
import type { BlobStore } from "./blob-store.ts";
import { slackLinkAccess, slackLinkGrant } from "./slack-access.ts";
import type { SlackPreviewImages } from "./slack-preview-image.ts";

const maxSlackRequestBytes = 64 * 1024;

export function slackRoutes(deps: {
  sql: Sql;
  blobs: BlobStore;
  orgCalls: DeviceCallVerifier;
  publicUrl: string | null;
  allowedDomains: readonly string[];
  images?: SlackPreviewImages | null;
}): Hono {
  const app = new Hono();
  const tooLarge = (c: Context) => c.json({ error: "invalid" }, 413);
  app.use(driveSlackAccessPath, bodyLimit({ maxSize: maxSlackRequestBytes, onError: tooLarge }));
  app.use(driveSlackGrantPath, bodyLimit({ maxSize: maxSlackRequestBytes, onError: tooLarge }));

  const fromOrg = async <T>(c: Context, schema: z.ZodType<T>): Promise<T | "signed_out" | "invalid"> => {
    const text = await c.req.text();
    const signed = await deps.orgCalls.verify({
      method: "POST",
      target: requestTarget(c.req.url),
      body: text,
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    if (!signed.ok || signed.claims.device.kind !== "service" || signed.claims.device.name !== "org") {
      return "signed_out";
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return "invalid";
    }
    const parsed = schema.safeParse(json);
    return parsed.success ? parsed.data : "invalid";
  };

  app.post(driveSlackAccessPath, async (c) => {
    const input = await fromOrg(c, DriveSlackAccessRequest);
    if (input === "signed_out") return c.json({ error: "signed_out" }, 401);
    if (input === "invalid") return c.json({ error: "invalid" }, 400);
    return c.json(
      await slackLinkAccess(deps.sql, deps.blobs, input, deps.publicUrl, deps.allowedDomains, deps.images ?? null),
    );
  });

  app.post(driveSlackGrantPath, async (c) => {
    const input = await fromOrg(c, DriveSlackGrantRequest);
    if (input === "signed_out") return c.json({ error: "signed_out" }, 401);
    if (input === "invalid") return c.json({ error: "invalid" }, 400);
    return c.json(await slackLinkGrant(deps.sql, input, deps.publicUrl));
  });

  app.get(driveSlackPreviewImageUpstreamPath, async (c) => {
    const token = c.req.query("t");
    const images = deps.images;
    if (!images || !token || token.length > 1000) return c.json({ error: "not_found" }, 404);
    const png = await images.image(token).catch(() => null);
    if (!png) return c.json({ error: "not_found" }, 404);
    return c.body(Buffer.from(png), 200, {
      "content-type": "image/png",
      "cache-control": "public, max-age=86400",
    });
  });

  return app;
}
