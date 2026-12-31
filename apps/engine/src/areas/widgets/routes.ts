import { Hono } from "hono";
import {
  companyHasFeature,
  PutWidgetOnPhoneBody,
  type KeepPhoneWidgetBody,
  type MessagePart,
  type PhoneWidget,
  type WidgetPart,
} from "@polen/shared";
import type { ChatRepository } from "../../chat/repository.ts";
import { CompanyUnavailable, type CompanyClient } from "../../company/client.ts";
import type { ConnectorReads } from "../personalize/connectors/connector-reads.ts";

export function readyWidget(parts: readonly MessagePart[], id: string): WidgetPart | null {
  const part = parts.find((entry) => entry.type === "widget" && entry.id === id && entry.status === "ready");
  return part?.type === "widget" ? part : null;
}

export type WidgetRoutesOptions = {
  repository: Pick<ChatRepository, "getMessage">;
  company: Pick<CompanyClient, "me"> & { keepPhoneWidget: (body: KeepPhoneWidgetBody) => Promise<PhoneWidget> };
  reads: Pick<ConnectorReads, "find">;
  person: () => Promise<{ timeZone: string; locale: string }>;
};

export function widgetRoutes(options: WidgetRoutesOptions): Hono {
  const app = new Hono();

  app.post("/", async (c) => {
    const body = PutWidgetOnPhoneBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "bad_request" }, 400);
    const { conversationId, messageId, widgetId } = body.data;
    const company = await options.company.me().catch(() => null);
    if (!company || !companyHasFeature(company, "phone-widgets")) return c.json({ error: "forbidden" }, 403);
    const message = await options.repository.getMessage(messageId);
    const part =
      message?.conversationId === conversationId && message.role === "assistant"
        ? readyWidget(message.parts, widgetId)
        : null;
    if (!part?.recipe) return c.json({ error: "not_found" }, 404);
    const found = await options.reads.find(conversationId, part.recipe.reading.tool);
    if ("refused" in found || !found.tool.feedsWidgets) return c.json({ error: "tool_not_allowed" }, 403);
    const { timeZone, locale } = await options.person();
    try {
      const widget = await options.company.keepPhoneWidget({
        family: part.family ?? part.id,
        revision: part.id,
        connectorId: found.tool.feedsWidgets,
        tool: found.tool.tool,
        recipe: part.recipe,
        timeZone,
        locale,
      });
      return c.json(widget);
    } catch (error) {
      if (!(error instanceof CompanyUnavailable)) throw error;
      const refused = error.status === 403 || error.status === 409;
      return c.json({ error: error.code ?? "unavailable" }, refused ? (error.status as 403 | 409) : 503);
    }
  });

  return app;
}
