import { Hono } from "hono";
import type { CompanyPoliciesSource } from "../approvals/service.ts";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  ConversationKind,
  CreateConversationBody,
  EditMessageBody,
  ModelSelection,
  SendMessageBody,
  SwitchVersionBody,
  TurnHintCode,
  UpdateConversationBody,
  type ListedConversation,
  type StreamEvent,
  type WaitingMac,
} from "@polen/shared";
import { parseJson } from "../http/validation.ts";
import { ChatError, type ChatService } from "./chat-service.ts";
import { publicMessage, type ChatRepository } from "./repository.ts";
import type { StreamHub } from "./stream-hub.ts";
import type { TurnRunner } from "./turn-runner.ts";

const streamRetryMs = 500;

export function chatRoutes(options: {
  repository: ChatRepository;
  service: ChatService;
  hub: StreamHub;
  runner: TurnRunner;
  companyPolicies?: CompanyPoliciesSource;
  waitingMac?: (conversationId: string) => WaitingMac | null;
  hiddenConversations?: () => Promise<ReadonlySet<string>>;
}): Hono {
  const { repository, service, hub, runner } = options;
  const hiddenConversations = options.hiddenConversations ?? (async () => new Set<string>());
  const waitingMac = options.waitingMac ?? (() => null);
  const companyPolicies = options.companyPolicies ?? (async () => null);
  const app = new Hono();

  app.get("/", async (c) => {
    const query = z
      .object({
        projectId: z.string().optional(),
        kind: ConversationKind.optional(),
        archived: z.enum(["true", "false"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        glance: z.enum(["true", "false"]).optional(),
      })
      .safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    const { archived, glance, ...filters } = query.data;
    const hidden = await hiddenConversations().catch(() => new Set<string>());
    const listed = await repository.listConversations({
      ...filters,
      limit: filters.limit + hidden.size,
      archived: archived === "true",
    });
    const shown = listed.filter((conversation) => !hidden.has(conversation.id)).slice(0, filters.limit);
    if (glance !== "true") return c.json({ conversations: shown });
    const lines = await repository.lastAnswerLines(shown.map((conversation) => conversation.id));
    const conversations: ListedConversation[] = shown.map((conversation) => ({
      ...conversation,
      glance: {
        line: lines.get(conversation.id) ?? null,
        running: service.isStarting(conversation.id) || runner.isRunning(conversation.id),
      },
    }));
    return c.json({ conversations });
  });

  app.get("/search", async (c) => {
    const query = (c.req.query("q") ?? "").trim().slice(0, 200);
    if (!query) return c.json({ results: [] });
    const hidden = await hiddenConversations().catch(() => new Set<string>());
    return c.json({ results: await repository.search(query, 30, hidden) });
  });

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateConversationBody);
    if (body.incognito && (await companyPolicies().catch(() => null))?.privacy.incognito === false) {
      return c.json({ error: "incognito_off" }, 403);
    }
    const conversation = await repository.createConversation({
      kind: body.kind,
      projectId: body.projectId ?? null,
      model: body.model ?? null,
      effort: body.effort ?? null,
      incognito: body.incognito,
    });
    return c.json({ conversation }, 201);
  });

  app.get("/:id", async (c) => {
    const conversation = await repository.getConversation(c.req.param("id"));
    if (!conversation) return c.json({ error: "not_found" }, 404);
    const versions = await repository.visibleVersions(conversation.id);
    const messages = (await repository.listMessages(conversation.id)).map(publicMessage);
    const beginning = service.isStarting(conversation.id) && messages.some((message) => message.status === "streaming");
    return c.json({
      conversation,
      messages,
      versions,
      running: beginning || runner.isRunning(conversation.id),
      macWaiting: waitingMac(conversation.id),
    });
  });

  app.patch("/:id", async (c) => {
    const body = await parseJson(c, UpdateConversationBody);
    const id = c.req.param("id");
    if (!(await repository.getConversation(id))) return c.json({ error: "not_found" }, 404);
    await repository.updateConversation(id, body.title !== undefined ? { ...body, titleByPerson: true } : body);
    return c.json({ conversation: await repository.getConversation(id) });
  });

  app.delete("/:id", async (c) => {
    runner.stop(c.req.param("id"));
    await repository.deleteConversation(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/:id/messages", async (c) => {
    const body = await parseJson(c, SendMessageBody);
    try {
      const result = await service.send(c.req.param("id"), body);
      return c.json({ user: publicMessage(result.user), assistants: result.assistants.map(publicMessage) }, 201);
    } catch (error) {
      if (error instanceof ChatError) return c.json({ error: error.code }, error.status);
      throw error;
    }
  });

  app.delete("/:id/queue/:messageId", async (c) => {
    try {
      await service.unqueue(c.req.param("id"), c.req.param("messageId"));
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof ChatError) return c.json({ error: error.code }, error.status);
      throw error;
    }
  });

  app.post("/:id/stop", async (c) => {
    runner.stop(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/:id/messages/:messageId/retry", async (c) => {
    const body = await parseJson(c, z.object({ model: ModelSelection.optional() }));
    try {
      await service.retry(c.req.param("id"), c.req.param("messageId"), body.model);
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof ChatError) return c.json({ error: error.code }, error.status);
      throw error;
    }
  });

  app.post("/:id/messages/:messageId/edit", async (c) => {
    const body = await parseJson(c, EditMessageBody);
    try {
      await service.edit(c.req.param("id"), c.req.param("messageId"), body.text);
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof ChatError) return c.json({ error: error.code }, error.status);
      throw error;
    }
  });

  app.post("/:id/versions/:groupId", async (c) => {
    const body = await parseJson(c, SwitchVersionBody);
    try {
      await service.switchVersion(c.req.param("id"), c.req.param("groupId"), body.index);
      return c.json({ ok: true });
    } catch (error) {
      if (error instanceof ChatError) return c.json({ error: error.code }, error.status);
      throw error;
    }
  });

  app.post("/:id/messages/:messageId/choose", async (c) => {
    const message = await repository.getMessage(c.req.param("messageId"));
    if (!message || message.conversationId !== c.req.param("id") || !message.compareGroup) {
      return c.json({ error: "not_found" }, 404);
    }
    await repository.chooseInGroup(message.conversationId, message.compareGroup, message.id);
    for (const updated of await repository.listMessages(message.conversationId)) {
      if (updated.compareGroup === message.compareGroup) {
        hub.publish(message.conversationId, { type: "message", message: publicMessage(updated) });
      }
    }
    return c.json({ ok: true });
  });

  app.post("/:id/messages/:messageId/feedback", async (c) => {
    const body = await parseJson(c, z.object({ feedback: z.enum(["up", "down"]).nullable() }));
    const message = await repository.getMessage(c.req.param("messageId"));
    if (!message || message.conversationId !== c.req.param("id")) return c.json({ error: "not_found" }, 404);
    await repository.setFeedback(message.id, body.feedback);
    const updated = await repository.getMessage(message.id);
    if (updated) hub.publish(message.conversationId, { type: "message", message: publicMessage(updated) });
    return c.json({ ok: true });
  });

  app.post("/:id/messages/:messageId/hints/dismiss", async (c) => {
    const body = await parseJson(c, z.object({ code: TurnHintCode }).strict());
    const message = await repository.getMessage(c.req.param("messageId"));
    if (!message || message.conversationId !== c.req.param("id")) return c.json({ error: "not_found" }, 404);
    if (await repository.dismissHint(message.id, body.code)) {
      const updated = await repository.getMessage(message.id);
      if (updated) hub.publish(message.conversationId, { type: "message", message: publicMessage(updated) });
    }
    return c.json({ ok: true });
  });

  app.post("/:id/messages/:messageId/branch", async (c) => {
    const body = await parseJson(c, z.object({ title: z.string().trim().min(1).max(120) }));
    const conversation = await repository.fork(c.req.param("id"), c.req.param("messageId"), body.title);
    if (!conversation) return c.json({ error: "not_found" }, 404);
    return c.json({ conversation }, 201);
  });

  app.get("/:id/stream", async (c) => {
    const id = c.req.param("id");
    return streamSSE(c, async (stream) => {
      const queue: StreamEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = hub.subscribe(id, (event) => {
        queue.push(event);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => {
        open = false;
        unsubscribe();
        wake?.();
      });
      await stream.writeSSE({ event: "ready", data: "{}", retry: streamRetryMs });
      while (open) {
        while (queue.length > 0) {
          const event = queue.shift();
          if (event) await stream.writeSSE({ data: JSON.stringify(event) });
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 15_000);
        });
        wake = null;
        if (open && queue.length === 0) await stream.writeSSE({ event: "ping", data: "{}" });
      }
    });
  });

  return app;
}
