import { Hono, type Context } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import {
  DecideApprovalBody,
  DriveId,
  DriveMe,
  LastChatModel,
  ModelSelection,
  isAuto,
  type Approval,
  type Connection,
  type MessagePart,
  type ModelOption,
  type StreamEvent,
} from "@polen/shared";
import { isMessageKey, resolveLocale, translate, type Locale } from "@polen/shared/i18n";
import type { ApprovalService } from "../../approvals/service.ts";
import { ChatError, type ChatService, type PromptContributor } from "../../chat/chat-service.ts";
import { lastChatModelKey } from "../../chat/new-chat-model.ts";
import type { ChatRepository } from "../../chat/repository.ts";
import type { StreamHub } from "../../chat/stream-hub.ts";
import type { TurnRunner } from "../../chat/turn-runner.ts";
import type { ConnectionService } from "../../connections/service.ts";
import { Preferences, type SettingsService } from "../../settings/service.ts";
import type { DriveClient } from "./client.ts";
import {
  CanvasContext,
  PanelStream,
  canvasInstructions,
  contextLines,
  panelHistory,
  type CitedComment,
  type PanelEvent,
  type PanelTexts,
} from "./screens-ai-panel.ts";
import {
  ScreensToolsClient,
  approvalTarget,
  canvasTools,
  loadCanvasFile,
  refreshProposals,
  type CanvasFile,
} from "./screens-ai-tools.ts";

export type ScreensAiDeps = {
  drive: () => DriveClient | null;
  chat: ChatService;
  repository: ChatRepository;
  runner: TurnRunner;
  hub: StreamHub;
  approvals: ApprovalService;
  connections: ConnectionService;
  settings: SettingsService;
};

const chatsKey = "drive_screens_chats";
const maxChats = 200;
const maxModels = 40;
const usableStatuses = new Set<Connection["status"]>(["ready", "checking"]);
const beatMs = 15_000;
export const connectModelsPath = "/settings/ai";

const ChatEntry = z.object({
  conversationId: z.string().nullable().default(null),
  model: ModelSelection.nullable().default(null),
});
const StoredChats = z.object({ chats: z.record(z.string(), ChatEntry).default({}) });
type ChatEntry = z.infer<typeof ChatEntry>;

const ChatBody = z.object({
  text: z.string().trim().min(1).max(8_000),
  context: z.unknown().optional(),
  model: z.string().max(400).optional(),
});
const ModelBody = z.object({ model: z.string().min(1).max(400) });

const Overview = z.object({
  screens: z.array(z.object({ id: z.string(), name: z.string() })),
  notes: z.array(z.object({ id: z.string(), screen: z.string() })).default([]),
});
export class ScreensCanvasChats {
  private readonly settings: SettingsService;
  private cache: Record<string, ChatEntry> | null = null;

  constructor(settings: SettingsService) {
    this.settings = settings;
  }

  private async all(): Promise<Record<string, ChatEntry>> {
    this.cache ??= (await this.settings.read(chatsKey, StoredChats)).chats;
    return this.cache;
  }

  async get(fileId: string): Promise<ChatEntry | null> {
    return (await this.all())[fileId] ?? null;
  }

  async set(fileId: string, entry: ChatEntry): Promise<void> {
    const chats = { ...(await this.all()) };
    delete chats[fileId];
    chats[fileId] = entry;
    const kept = Object.fromEntries(Object.entries(chats).slice(-maxChats));
    this.cache = kept;
    await this.settings.write(chatsKey, { chats: kept });
  }

  async remove(fileId: string): Promise<void> {
    const chats = { ...(await this.all()) };
    delete chats[fileId];
    this.cache = chats;
    await this.settings.write(chatsKey, { chats });
  }

  async fileOf(conversationId: string): Promise<string | null> {
    const found = Object.entries(await this.all()).find(([, entry]) => entry.conversationId === conversationId);
    return found?.[0] ?? null;
  }
}

export const modelIdOf = (selection: { connectionId: string; modelId: string }) =>
  `${selection.connectionId}|${selection.modelId}`;

export function selectionOf(id: string): { connectionId: string; modelId: string } | null {
  const cut = id.indexOf("|");
  if (cut <= 0 || cut === id.length - 1) return null;
  return { connectionId: id.slice(0, cut), modelId: id.slice(cut + 1) };
}

export function sessionOf(conversationId: string): string {
  const clean = conversationId.replace(/[^\w-]/g, "").slice(0, 40);
  return clean.length >= 4 ? clean : `chat-${clean}`;
}

type Pending = { file: CanvasFile; context: string };

export class ScreensAi {
  private readonly deps: ScreensAiDeps;
  readonly chats: ScreensCanvasChats;
  private readonly tools: ScreensToolsClient;
  private readonly pending = new Map<string, Pending>();
  private personName: string | null = null;

  constructor(deps: ScreensAiDeps) {
    this.deps = deps;
    this.chats = new ScreensCanvasChats(deps.settings);
    this.tools = new ScreensToolsClient(deps.drive);
  }

  async locale(header: string | undefined): Promise<Locale> {
    const chosen = (await this.deps.settings.read("preferences", Preferences)).locale;
    if (chosen !== "auto") return chosen;
    const tags = (header ?? "").split(",").map((tag) => tag.split(";")[0]?.trim() ?? "");
    return resolveLocale(tags);
  }

  texts(locale: Locale): PanelTexts {
    return {
      toolLabel: (part) => toolLabelOf(locale, part),
      approval: (approval) => approvalTextOf(locale, approval),
      failure: (code, status) => failureText(locale, code, status),
    };
  }

  private async usableModels(): Promise<{ models: ModelOption[]; labels: Map<string, string> }> {
    const connections = await this.deps.connections.list();
    const usable = new Set(connections.filter((one) => usableStatuses.has(one.status)).map((one) => one.id));
    const labels = new Map(connections.map((one) => [one.id, one.label]));
    const models = (await this.deps.connections.models()).filter((model) => usable.has(model.connectionId));
    return { models, labels };
  }

  async modelFor(fileId: string, models: ModelOption[]): Promise<ModelOption | null> {
    const has = (selection: { connectionId: string; modelId: string } | null | undefined) =>
      selection && !isAuto(selection)
        ? (models.find(
            (model) => model.connectionId === selection.connectionId && model.modelId === selection.modelId,
          ) ?? null)
        : null;
    const entry = await this.chats.get(fileId);
    const remembered = (await this.deps.settings.read(lastChatModelKey, LastChatModel)).model;
    return has(entry?.model) ?? has(remembered) ?? models.find((model) => model.recommended) ?? models[0] ?? null;
  }

  async status(fileId: string, runningFor: string | null, locale: Locale) {
    const { models, labels } = await this.usableModels();
    const current = await this.modelFor(fileId, models);
    const listed = [...models].sort((a, b) => Number(b.recommended) - Number(a.recommended)).slice(0, maxModels);
    if (current && !listed.includes(current)) listed.unshift(current);
    return {
      connected: models.length > 0,
      ready: true,
      running: runningFor ? this.deps.runner.isRunning(runningFor) : false,
      model: current ? modelIdOf(current) : null,
      models: listed.map((model) => ({
        id: modelIdOf(model),
        name: model.label,
        hint: labels.get(model.connectionId) ?? "",
      })),
      account: null,
      waitingCode: false,
      loginError: null,
      connectPath: connectModelsPath,
      texts: {
        connectTitle: translate(locale, "drive.screensAi.connect.title"),
        connectBody: translate(locale, "drive.screensAi.connect.body"),
        connectButton: translate(locale, "drive.screensAi.connect.button"),
        manageModels: translate(locale, "drive.screensAi.manageModels"),
        allowOnce: translate(locale, "approval.allowOnce"),
        allowSession: translate(locale, "approval.allowSession"),
        allowAlways: translate(locale, "approval.allowAlwaysThis"),
        deny: translate(locale, "approval.deny"),
        waiting: translate(locale, "drive.screensAi.approval.waiting"),
        allowed: translate(locale, "drive.screensAi.approval.allowed"),
        denied: translate(locale, "drive.screensAi.approval.denied"),
      },
    };
  }

  async openFile(fileParam: string): Promise<CanvasFile | null> {
    const client = this.deps.drive();
    return client ? loadCanvasFile(client, fileParam) : null;
  }

  private async person(): Promise<string> {
    if (this.personName) return this.personName;
    const me = await this.deps.drive()?.request("GET", "/me", DriveMe);
    this.personName = me?.ok ? (me.data.name ?? me.data.email) : null;
    return this.personName ?? "the person";
  }

  private async cited(
    file: CanvasFile,
    context: CanvasContext,
  ): Promise<{ names: Map<string, string>; comment: CitedComment | null }> {
    const client = this.deps.drive();
    const names = new Map<string, string>();
    if (!client || (!context.screen && !context.mentions?.length && !context.comment)) return { names, comment: null };
    const overview = await client.request("GET", `/screens-files/${file.fileId}/viewer/overview`, Overview);
    if (!overview.ok) return { names, comment: null };
    for (const screen of overview.data.screens) names.set(screen.id, screen.name);
    const note = context.comment ? overview.data.notes.find((entry) => entry.id === context.comment) : undefined;
    return { names, comment: note ? { id: note.id, screen: note.screen } : null };
  }

  contributor(): PromptContributor {
    return async (conversationId) => {
      const empty = { instructions: [], tools: [] };
      const fileId = await this.chats.fileOf(conversationId);
      const client = this.deps.drive();
      if (!fileId || !client) return empty;
      const pending = this.pending.get(conversationId);
      this.pending.delete(conversationId);
      const file = pending?.file ?? (await loadCanvasFile(client, fileId));
      if (!file) return empty;
      const history = await this.deps.repository.listMessages(conversationId);
      const model = [...history].reverse().find((message) => message.role === "assistant")?.modelLabel ?? "AI";
      const query = { session: sessionOf(conversationId), model: model.slice(0, 120) };
      const remote = await this.tools.tools(query);
      const tools = canvasTools({
        client: this.tools,
        approvals: this.deps.approvals,
        files: [file],
        remote,
        session: query.session,
        model: query.model,
        refreshProposals: () => refreshProposals(client, file),
        approvalText: screensApprovalText,
      });
      const instructions = [
        ...canvasInstructions(file, await this.person(), new Set(remote.map((tool) => tool.name))),
        ...(pending?.context ? [pending.context] : []),
      ];
      return { instructions, tools };
    };
  }

  async conversationFor(file: CanvasFile, model: ModelOption): Promise<string> {
    const selection = { connectionId: model.connectionId, modelId: model.modelId };
    const entry = await this.chats.get(file.fileId);
    const existing = entry?.conversationId ? await this.deps.repository.getConversation(entry.conversationId) : null;
    if (existing) {
      await this.chats.set(file.fileId, { conversationId: existing.id, model: selection });
      return existing.id;
    }
    const created = await this.deps.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: selection,
      effort: null,
    });
    await this.chats.set(file.fileId, { conversationId: created.id, model: selection });
    return created.id;
  }

  async prepare(conversationId: string, file: CanvasFile, raw: unknown): Promise<void> {
    const context = CanvasContext.safeParse(raw ?? {});
    const parsed = context.success ? context.data : {};
    const { names, comment } = await this.cited(file, parsed);
    this.pending.set(conversationId, { file, context: contextLines(parsed, file, names, comment) });
  }

  forget(conversationId: string): void {
    this.pending.delete(conversationId);
  }

  usable(): Promise<{ models: ModelOption[]; labels: Map<string, string> }> {
    return this.usableModels();
  }
}

const panelToolKeys: Record<string, string> = {
  screens_create_proposal: "drive.screensAi.tool.createProposal",
};

function toolLabelOf(locale: Locale, part: Extract<MessagePart, { type: "tool" }>): string {
  const key = panelToolKeys[part.name];
  if (key && isMessageKey(key)) return translate(locale, key);
  return part.label ?? part.title ?? part.name;
}

const approvalKeys = new Set([
  "screens_write_screen",
  "screens_write_part",
  "screens_link",
  "screens_comment",
  "screens_resolve",
  "screens_approve",
  "screens_archive",
  "screens_archive_screen",
  "screens_arrange",
  "screens_create_proposal",
  "screens_write_guide",
  "screens_create_board",
  "screens_write_board",
]);

function approvalKeyOf(name: string): string {
  return approvalKeys.has(name) ? `drive.screensAi.approval.${name}` : "drive.screensAi.approval.other";
}

export function screensApprovalText(
  name: string,
  input: Record<string, unknown>,
  file: CanvasFile,
): { key: string; params: Record<string, string> } {
  return { key: approvalKeyOf(name), params: { file: file.title, target: approvalTarget(name, input) || file.title } };
}

function approvalTextOf(locale: Locale, approval: Approval): string {
  const message = approval.message;
  if (!message || !isMessageKey(message.key)) return approval.title;
  return translate(locale, message.key, message.params);
}

function failureText(locale: Locale, code: string | null, status: "done" | "error" | "stopped"): string | null {
  if (status === "done") return null;
  if (status === "stopped") return translate(locale, "drive.screensAi.error.stopped");
  if (code === "limit_reached") return translate(locale, "drive.screensAi.error.limit");
  return translate(locale, "drive.screensAi.error.failed");
}

function chatErrorText(locale: Locale, code: string): string {
  if (code === "busy") return translate(locale, "drive.screensAi.error.busy");
  if (code === "no_connection") return translate(locale, "drive.screensAi.error.noModel");
  if (code === "spend_limit") return translate(locale, "drive.screensAi.error.spendLimit");
  return translate(locale, "drive.screensAi.error.failed");
}

export function screensAiRoutes(ai: ScreensAi, deps: ScreensAiDeps): Hono {
  const app = new Hono();

  const fileOf = (c: Context): string | null => {
    const parsed = DriveId.safeParse(c.req.param("file"));
    return parsed.success ? parsed.data : null;
  };

  const opened = async (c: Context): Promise<{ file: CanvasFile; locale: Locale } | Response> => {
    const locale = await ai.locale(c.req.header("accept-language"));
    const param = fileOf(c);
    if (!deps.drive()) return c.json({ error: translate(locale, "drive.screensAi.error.noDrive") }, 503);
    const file = param ? await ai.openFile(param) : null;
    if (!file) return c.json({ error: translate(locale, "drive.screensAi.error.cannotOpen") }, 404);
    return { file, locale };
  };

  app.get("/:file/api/ai/status", async (c) => {
    const found = await opened(c);
    if (found instanceof Response) return found;
    const entry = await ai.chats.get(found.file.fileId);
    return c.json(await ai.status(found.file.fileId, entry?.conversationId ?? null, found.locale), 200, {
      "cache-control": "no-store",
    });
  });

  app.post("/:file/api/ai/model", async (c) => {
    const found = await opened(c);
    if (found instanceof Response) return found;
    const body = ModelBody.safeParse(await c.req.json().catch(() => null));
    const selection = body.success ? selectionOf(body.data.model) : null;
    const { models } = await ai.usable();
    const model = selection
      ? models.find((one) => one.connectionId === selection.connectionId && one.modelId === selection.modelId)
      : undefined;
    if (!model) return c.json({ error: translate(found.locale, "drive.screensAi.error.noModel") }, 400);
    const entry = await ai.chats.get(found.file.fileId);
    const chosen = { connectionId: model.connectionId, modelId: model.modelId };
    await ai.chats.set(found.file.fileId, { conversationId: entry?.conversationId ?? null, model: chosen });
    if (entry?.conversationId) await deps.repository.updateConversation(entry.conversationId, { model: chosen });
    return c.json({ model: modelIdOf(model) });
  });

  app.get("/:file/api/ai/chat", async (c) => {
    const found = await opened(c);
    if (found instanceof Response) return found;
    const entry = await ai.chats.get(found.file.fileId);
    const conversation = entry?.conversationId ? await deps.repository.getConversation(entry.conversationId) : null;
    if (!conversation) return c.json({ messages: [], running: false });
    const messages = await deps.repository.listMessages(conversation.id);
    return c.json({
      messages: panelHistory(messages, found.file, ai.texts(found.locale)),
      running: deps.runner.isRunning(conversation.id),
    });
  });

  app.post("/:file/api/ai/chat", async (c) => {
    const found = await opened(c);
    if (found instanceof Response) return found;
    const { file, locale } = found;
    const body = ChatBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: translate(locale, "drive.screensAi.error.empty") }, 400);
    const { models } = await ai.usable();
    const asked = body.data.model ? selectionOf(body.data.model) : null;
    const model =
      (asked && models.find((one) => one.connectionId === asked.connectionId && one.modelId === asked.modelId)) ??
      (await ai.modelFor(file.fileId, models));
    if (!model) return c.json({ error: translate(locale, "drive.screensAi.error.noModel") }, 412);
    const conversationId = await ai.conversationFor(file, model);
    if (deps.runner.isRunning(conversationId)) {
      return c.json({ error: translate(locale, "drive.screensAi.error.busy") }, 409);
    }
    await ai.prepare(conversationId, file, body.data.context);
    const queue: StreamEvent[] = [];
    let wake: (() => void) | null = null;
    const unsubscribe = deps.hub.subscribe(conversationId, (event) => {
      queue.push(event);
      wake?.();
    });
    let assistantId: string;
    try {
      const sent = await deps.chat.send(conversationId, {
        text: body.data.text,
        attachmentIds: [],
        model: { connectionId: model.connectionId, modelId: model.modelId },
        tools: { webSearch: false, research: false },
      });
      const first = sent.assistants[0];
      if (!first) throw new ChatError("busy", 409);
      assistantId = first.id;
    } catch (error) {
      unsubscribe();
      ai.forget(conversationId);
      if (error instanceof ChatError) return c.json({ error: chatErrorText(locale, error.code) }, error.status);
      throw error;
    }
    const panel = new PanelStream({ conversationId, messageId: assistantId, file, texts: ai.texts(locale) });
    c.header("content-type", "application/x-ndjson; charset=utf-8");
    c.header("cache-control", "no-store");
    c.header("x-accel-buffering", "no");
    return stream(c, async (out) => {
      let open = true;
      out.onAbort(() => {
        open = false;
        wake?.();
      });
      const write = async (event: PanelEvent) => {
        if (open) await out.write(`${JSON.stringify(event)}\n`);
      };
      await write({ type: "start", model: model.label });
      let done = false;
      try {
        while (open && !done) {
          while (queue.length > 0 && !done) {
            const event = queue.shift();
            if (!event) continue;
            const next = panel.next(event);
            for (const one of next.events) await write(one);
            done = next.done;
          }
          if (done || !open) break;
          await new Promise<void>((resolve) => {
            wake = resolve;
            setTimeout(resolve, beatMs);
          });
          wake = null;
          if (queue.length === 0) await write({ type: "ping" });
        }
      } finally {
        unsubscribe();
      }
    });
  });

  app.post("/:file/api/ai/stop", async (c) => {
    const found = await opened(c);
    if (found instanceof Response) return found;
    const entry = await ai.chats.get(found.file.fileId);
    if (entry?.conversationId) deps.runner.stop(entry.conversationId);
    return c.json({ stopped: true });
  });

  app.post("/:file/api/ai/reset", async (c) => {
    const found = await opened(c);
    if (found instanceof Response) return found;
    const entry = await ai.chats.get(found.file.fileId);
    if (entry?.conversationId) deps.runner.stop(entry.conversationId);
    if (entry?.model) await ai.chats.set(found.file.fileId, { conversationId: null, model: entry.model });
    else await ai.chats.remove(found.file.fileId);
    return c.json({ messages: [] });
  });

  app.post("/:file/api/ai/approvals/:approval", async (c) => {
    const found = await opened(c);
    if (found instanceof Response) return found;
    const body = DecideApprovalBody.safeParse(await c.req.json().catch(() => null));
    const entry = await ai.chats.get(found.file.fileId);
    const pending = deps.approvals.pendingById(c.req.param("approval"));
    if (!body.success || !entry?.conversationId || !pending || pending.conversationId !== entry.conversationId) {
      return c.json({ error: translate(found.locale, "drive.screensAi.error.approvalGone") }, 404);
    }
    const decided = await deps.approvals.decide(pending.id, body.data.decision);
    return decided ? c.json({ status: decided.status }) : c.json({ error: "gone" }, 404);
  });

  return app;
}
