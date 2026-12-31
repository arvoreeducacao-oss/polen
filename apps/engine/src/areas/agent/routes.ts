import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  AgentBrowserInput,
  AgentCardReactionBody,
  AgentTypingBody,
  AnswerThemeProposalBody,
  CreateAgentSubjectBody,
  CreateAgentThemeBody,
  ReactToBubbleBody,
  UpdateAgentDoneBody,
  UpdateAgentSubjectBody,
  UpdateAgentThemeBody,
  UpdatePersonalAgentBody,
} from "@polen/shared";
import { parseJson } from "../../http/validation.ts";
import { BrowserError } from "../code/browser/driver.ts";
import type { MailFollowUp } from "./events/mail-follow-up.ts";
import type { AgentEventWatcher } from "./events/watcher.ts";
import type { AgentLiveBrowser } from "./live-browser.ts";
import type { ChatService } from "../../chat/chat-service.ts";
import { AgentError, type PersonalAgentService } from "./service.ts";

const RunBody = z.object({ kind: z.enum(["brief", "check", "memory"]).default("check") }).strict();
const StopBody = z.object({ conversationId: z.string().min(1).max(64) }).strict();
const EventsQuery = z.object({ hours: z.coerce.number().int().min(1).max(48).default(24) });

function failure(c: Context, error: unknown) {
  if (error instanceof AgentError) return c.json({ error: error.code }, error.status);
  throw error;
}

export function agentRoutes(
  service: PersonalAgentService,
  live: AgentLiveBrowser,
  watcher: Pick<AgentEventWatcher, "preview">,
  chat: Pick<ChatService, "keepHolding">,
  mail: Pick<MailFollowUp, "exchange">,
): Hono {
  const app = new Hono();

  app.post("/typing", async (c) => {
    const body = await parseJson(c, AgentTypingBody);
    if (!(await service.owns(body.conversationId))) return c.json({ error: "not_found" }, 404);
    return c.json({ holding: chat.keepHolding(body.conversationId, service.typingHoldMs()) });
  });

  app.get("/reactions/:conversationId", async (c) => {
    try {
      return c.json({ reactions: await service.bubbleReactions(c.req.param("conversationId")) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.put("/reactions", async (c) => {
    const body = await parseJson(c, ReactToBubbleBody);
    try {
      return c.json({ reactions: await service.reactToBubble(body) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/approvals/:id/react", async (c) => {
    const body = await parseJson(c, AgentCardReactionBody);
    try {
      return c.json({ approval: await service.reactToCard(c.req.param("id"), body.reaction) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/approvals/:id/post-alone", async (c) => {
    try {
      return c.json({ approval: await service.postAloneFrom(c.req.param("id")) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/", async (c) => c.json({ agent: await service.state() }));

  app.get("/events", async (c) => {
    const query = EventsQuery.safeParse({ hours: c.req.query("hours") });
    if (!query.success) return c.json({ error: "invalid_hours" }, 400);
    return c.json({ preview: await watcher.preview(query.data.hours) });
  });

  app.patch("/", async (c) => {
    const body = await parseJson(c, UpdatePersonalAgentBody);
    try {
      return c.json({ agent: await service.update(body) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/run", async (c) => {
    const body = await parseJson(c, RunBody);
    try {
      await service.runNow(body.kind);
      return c.json({ ok: true }, 202);
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/stop", async (c) => {
    const body = await parseJson(c, StopBody);
    try {
      await service.stop(body.conversationId);
      return c.json({ ok: true });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/subjects", async (c) => {
    const body = await parseJson(c, CreateAgentSubjectBody);
    try {
      return c.json({ subject: await service.createSubject(body.title, body.themeId, body.request) }, 201);
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/subjects/:id", async (c) => {
    try {
      return c.json(await service.subjectDetail(c.req.param("id")));
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/subjects/:id/mail", async (c) => {
    try {
      const { subject } = await service.subjectDetail(c.req.param("id"));
      return c.json({ exchange: await mail.exchange(subject) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.patch("/subjects/:id", async (c) => {
    const body = await parseJson(c, UpdateAgentSubjectBody);
    try {
      return c.json({ subject: await service.updateSubject(c.req.param("id"), body) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/themes", async (c) => {
    const body = await parseJson(c, CreateAgentThemeBody);
    try {
      return c.json({ theme: await service.createTheme(body) }, 201);
    } catch (error) {
      return failure(c, error);
    }
  });

  app.patch("/themes/:id", async (c) => {
    const body = await parseJson(c, UpdateAgentThemeBody);
    try {
      return c.json({ theme: await service.updateTheme(c.req.param("id"), body) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.delete("/themes/:id", async (c) => {
    try {
      await service.removeTheme(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/themes/:id/restore", async (c) => {
    try {
      return c.json({ theme: await service.restoreTheme(c.req.param("id")) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/theme-proposals/:id", async (c) => {
    const body = await parseJson(c, AnswerThemeProposalBody);
    try {
      return c.json({ agent: await service.answerThemeProposal(c.req.param("id"), body) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/suggestions/:id/start", async (c) => {
    try {
      return c.json({ subject: await service.startSuggestion(c.req.param("id")) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/suggestions/:id/dismiss", async (c) => {
    try {
      await service.dismissSuggestion(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/suggestions/:id/restore", async (c) => {
    try {
      await service.restoreSuggestion(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.patch("/done/:id", async (c) => {
    await parseJson(c, UpdateAgentDoneBody);
    try {
      return c.json({ done: await service.undo(c.req.param("id")) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.get("/browser", async (c) => c.json({ sessions: await live.sessions() }));

  app.get("/browser/:id/frame", async (c) => {
    try {
      c.header("cache-control", "no-store");
      return c.json({ frame: await live.frame(c.req.param("id")) });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/browser/:id/hold", async (c) => {
    try {
      await live.hold(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/browser/:id/release", async (c) => {
    try {
      await live.release(c.req.param("id"));
      return c.json({ ok: true });
    } catch (error) {
      return failure(c, error);
    }
  });

  app.post("/browser/:id/input", async (c) => {
    const body = await parseJson(c, AgentBrowserInput);
    try {
      await live.input(c.req.param("id"), body);
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof BrowserError) return c.json({ error: "no_browser" }, 404);
      return failure(c, error);
    }
  });

  return app;
}
