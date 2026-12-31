import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Sql } from "@polen/service";
import { agentWhatsappSignatureHeader } from "@polen/shared";
import {
  WhatsappPayload,
  enqueueWhatsappMessage,
  inboundMessagesOf,
  phoneNumberIdsOf,
  senderAllowed,
  touchWhatsappInbound,
  verifyWhatsappSignature,
  whatsappPlaceOfNumber,
  whatsappVerifyTokenKnown,
  type WhatsappPlace,
} from "./agent-whatsapp.ts";
import { OrgFailure, newOrgId } from "./directory.ts";

export type WhatsappRoutesDeps = {
  sql: Sql;
  secretKey: Buffer;
  onMessage?: () => void;
  now?: () => number;
};

const maxWebhookBodyBytes = 128 * 1024;
const maxNumbersPerPayload = 10;
const failuresPerMinute = 600;
const windowMs = 60_000;

const Challenge = z.object({
  "hub.mode": z.literal("subscribe"),
  "hub.verify_token": z.string().min(1).max(200),
  "hub.challenge": z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});

export function whatsappRoutes(deps: WhatsappRoutesDeps): Hono {
  const { sql } = deps;
  const now = deps.now ?? Date.now;
  const app = new Hono();
  let window = { start: 0, failures: 0 };

  const failed = () => {
    const at = now();
    if (at - window.start >= windowMs) window = { start: at, failures: 0 };
    window.failures += 1;
  };

  const blocked = () => now() - window.start < windowMs && window.failures >= failuresPerMinute;

  app.use("*", bodyLimit({ maxSize: maxWebhookBodyBytes, onError: (c) => c.json({ error: "invalid" }, 413) }));

  app.get("/webhook", async (c) => {
    if (blocked()) throw new OrgFailure("rate_limited", 429);
    const parsed = Challenge.safeParse(c.req.query());
    if (!parsed.success || !(await whatsappVerifyTokenKnown(sql, parsed.data["hub.verify_token"]))) {
      failed();
      throw new OrgFailure("forbidden", 403);
    }
    return c.body(parsed.data["hub.challenge"], 200, { "content-type": "text/plain; charset=utf-8" });
  });

  app.post("/webhook", async (c) => {
    if (blocked()) throw new OrgFailure("rate_limited", 429);
    const signature = c.req.header(agentWhatsappSignatureHeader) ?? null;
    const raw = Buffer.from(await c.req.arrayBuffer());
    if (signature === null) {
      failed();
      throw new OrgFailure("signed_out", 401);
    }
    let json: unknown;
    try {
      json = JSON.parse(raw.toString("utf8"));
    } catch {
      failed();
      throw new OrgFailure("signed_out", 401);
    }
    const payload = WhatsappPayload.safeParse(json);
    if (!payload.success) {
      failed();
      throw new OrgFailure("signed_out", 401);
    }
    const verified = new Map<string, WhatsappPlace>();
    for (const phoneNumberId of phoneNumberIdsOf(payload.data).slice(0, maxNumbersPerPayload)) {
      const place = await whatsappPlaceOfNumber(sql, deps.secretKey, phoneNumberId);
      if (place && verifyWhatsappSignature(place.appSecret, raw, signature)) verified.set(phoneNumberId, place);
    }
    if (verified.size === 0) {
      failed();
      throw new OrgFailure("signed_out", 401);
    }
    const at = new Date(now());
    let queued = 0;
    for (const place of verified.values()) await touchWhatsappInbound(sql, place.agentId, at);
    for (const message of inboundMessagesOf(payload.data, new Set(verified.keys()))) {
      const place = verified.get(message.phoneNumberId);
      if (!place?.enabled || !senderAllowed(place, message.sender)) continue;
      const outcome = await enqueueWhatsappMessage(sql, { agentId: place.agentId, message, id: newOrgId(), at });
      if (outcome === "queued") queued += 1;
    }
    if (queued > 0) deps.onMessage?.();
    return c.json({ ok: true });
  });

  return app;
}
