import { Hono } from "hono";
import { z } from "zod";
import { executorOps, type HistoryImportResult } from "@polen/shared";
import type { Database } from "../db/client.ts";
import { coworkExternalPrefix, coworkSessionPaths, readCoworkSession } from "../areas/personalize/data/cowork.ts";
import { saveHistory, type ImportedConversation } from "../areas/personalize/data/history.ts";
import { ExecutorRefused, type ExecutorHandler } from "./client.ts";
import type { ExecutorHub } from "./hub.ts";
import type { ExecutorPrompt } from "./mac-handlers.ts";

const maxMessageChars = 400_000;
const maxMessages = 5000;

const CoworkMessage = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string().max(maxMessageChars),
  createdAt: z.iso.datetime(),
});

const CoworkConversation = z.object({
  source: z.literal("claude"),
  externalId: z.string().startsWith(coworkExternalPrefix).max(240),
  title: z.string().max(120),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  messages: z.array(CoworkMessage).min(1).max(maxMessages),
});

const CoworkEvent = z.object({ session: CoworkConversation });

export function macCoworkHandler(options: {
  prompt: ExecutorPrompt | null;
  sessionPaths?: () => Promise<string[]>;
}): ExecutorHandler {
  const listSessions = options.sessionPaths ?? (() => coworkSessionPaths());
  return {
    summary: () => "send the Cowork tasks",
    run: async (_input, call) => {
      const paths = await listSessions();
      if (paths.length === 0) return { sessions: 0 };
      if (!options.prompt) throw new ExecutorRefused("denied_on_mac");
      call.emit({ type: "mac_asking" });
      const answer = await options
        .prompt({ kind: "cowork", sessions: paths.length }, call.signal)
        .catch(() => "deny" as const);
      call.emit({ type: "mac_answered" });
      if (call.signal.aborted) throw new ExecutorRefused("cancelled");
      if (answer === "deny") throw new ExecutorRefused("denied_on_mac");
      let sent = 0;
      for (const path of paths) {
        if (call.signal.aborted) throw new ExecutorRefused("cancelled");
        const session = await readCoworkSession(path);
        if (!session) continue;
        call.emit({ session: { ...session, messages: session.messages.slice(-maxMessages) } });
        sent += 1;
      }
      return { sessions: sent };
    },
  };
}

export async function importCowork(input: {
  hub: ExecutorHub;
  deviceId: string;
  db: Database;
}): Promise<{ ok: true; result: HistoryImportResult } | { ok: false; refusal: string }> {
  const received: ImportedConversation[] = [];
  const outcome = await input.hub.call(
    input.deviceId,
    executorOps.cowork,
    {},
    {
      timeoutMs: null,
      onEvent: (data) => {
        const event = CoworkEvent.safeParse(data);
        if (event.success) received.push(event.data.session);
      },
    },
  );
  if (!outcome.ok) return { ok: false, refusal: outcome.refusal };
  const saved = await saveHistory(input.db, received);
  return { ok: true, result: { ...saved, cowork: saved.imported + (saved.updated ?? 0) } };
}

export function coworkRoutes(options: { hub: ExecutorHub; db: Database }): Hono {
  const app = new Hono();
  const running = new Set<string>();
  app.post("/desktops/:id/cowork", async (c) => {
    const deviceId = c.req.param("id");
    if (!options.hub.connected(deviceId)) return c.json({ error: "mac_unavailable" }, 409);
    if (running.has(deviceId)) return c.json({ error: "busy" }, 409);
    running.add(deviceId);
    try {
      const outcome = await importCowork({ hub: options.hub, deviceId, db: options.db });
      if (outcome.ok) return c.json(outcome.result);
      if (outcome.refusal === "unsupported") return c.json({ error: "mac_outdated" }, 409);
      return c.json({ error: outcome.refusal }, outcome.refusal === "denied_on_mac" ? 403 : 502);
    } finally {
      running.delete(deviceId);
    }
  });
  return app;
}
