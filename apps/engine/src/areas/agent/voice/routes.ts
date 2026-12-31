import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import {
  AgentVoiceAskBody,
  AgentVoiceDecisionBody,
  AgentVoiceError,
  StartAgentVoiceBody,
  UpdateAgentVoiceBody,
  type AgentVoiceNews,
} from "@polen/shared";
import { parseJson } from "../../../http/validation.ts";
import { AgentError } from "../service.ts";
import type { AgentVoice } from "./service.ts";

const keepAliveMs = 15_000;

function failure(c: Context, error: unknown) {
  if (error instanceof AgentError) return c.json({ error: error.code }, error.status);
  if (error instanceof AgentVoiceError) {
    if (error.code === "not_found") return c.json({ error: error.code }, 404);
    return c.json({ error: error.code }, error.code === "unknown" ? 502 : 400);
  }
  throw error;
}

export function agentVoiceRoutes(voice: AgentVoice): Hono {
  const app = new Hono();

  app.get("/", async (c) => c.json({ voice: await voice.status() }));

  app.use("*", async (c, next) => {
    if (!(await voice.allowed())) return c.json({ error: "not_allowed" }, 403);
    return next();
  });

  app.patch("/", async (c) => {
    const body = await parseJson(c, UpdateAgentVoiceBody);
    return c.json({ voice: await voice.setEnabled(body.enabled) });
  });

  app.post("/sessions", async (c) => {
    const body = await parseJson(c, StartAgentVoiceBody);
    try {
      return c.json(await voice.start(body), 201);
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/ask", async (c) => {
    const body = await parseJson(c, AgentVoiceAskBody);
    try {
      return c.json(await voice.ask(body.text));
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/approvals/:id", async (c) => {
    const body = await parseJson(c, AgentVoiceDecisionBody);
    try {
      return c.json(await voice.decide(c.req.param("id"), body.reaction, body.always ?? false));
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/events", async (c) =>
    streamSSE(c, async (stream) => {
      const queue: AgentVoiceNews[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = voice.subscribe((news) => {
        queue.push(news);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => {
        open = false;
        unsubscribe();
        wake?.();
      });
      await stream.writeSSE({ event: "ready", data: "{}" });
      while (open) {
        while (queue.length > 0) {
          const news = queue.shift();
          if (news) await stream.writeSSE({ event: "news", data: JSON.stringify(news) });
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, keepAliveMs);
        });
        wake = null;
        if (open && queue.length === 0) await stream.writeSSE({ event: "ping", data: "{}" });
      }
    }),
  );

  return app;
}
