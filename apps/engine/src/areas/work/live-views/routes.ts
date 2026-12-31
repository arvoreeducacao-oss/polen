import { Hono } from "hono";
import { z } from "zod";
import {
  LiveViewArtifactBody,
  serializeEditableContent,
  type LiveViewArtifactShape,
  type LiveViewPart,
  type LiveViewTable,
  type MessagePart,
} from "@polen/shared";
import { columnLetters, spreadsheetSpec, workbookFromModelInput } from "@polen/shared/spreadsheet";
import { publicMessage, type ChatRepository } from "../../../chat/repository.ts";
import type { StreamHub } from "../../../chat/stream-hub.ts";
import type { ArtifactRepository } from "../artifacts/repository.ts";
import { evaluateWorkbook } from "../editable/spreadsheet/evaluate.ts";
import { liveViewPageHtml } from "./frame-page.ts";

const Params = z.object({
  conversationId: z.string().min(1).max(100),
  messageId: z.string().min(1).max(100),
  viewId: z.string().min(1).max(100),
});

const maxSheetName = 31;

export function sheetNameFor(title: string): string {
  const cleaned = title
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/^'+|'+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxSheetName)
    .trim();
  return cleaned || "Data";
}

function cellFor(value: LiveViewTable["rows"][number][number]): string | number | boolean | null {
  if (typeof value === "string" && value.startsWith("=")) return ` ${value}`;
  return value;
}

export async function spreadsheetContentFor(title: string, table: LiveViewTable): Promise<string | null> {
  const width = Math.max(table.columns.length, ...table.rows.map((row) => row.length));
  const created = workbookFromModelInput({
    sheets: [
      {
        name: sheetNameFor(title),
        rows: [table.columns, ...table.rows.map((row) => row.map(cellFor))],
        formats: [{ range: `A1:${columnLetters(Math.max(0, width - 1))}1`, style: { bold: true } }],
      },
    ],
  });
  if (!created.ok) return null;
  const evaluated = (await evaluateWorkbook(created.workbook)).workbook;
  const checked = spreadsheetSpec.content.safeParse(evaluated);
  return checked.success ? serializeEditableContent(checked.data) : null;
}

const artifactField: Record<LiveViewArtifactShape, "sheetArtifactId" | "pageArtifactId"> = {
  sheet: "sheetArtifactId",
  page: "pageArtifactId",
};

export function liveViewRoutes(options: {
  chats: ChatRepository;
  artifacts: ArtifactRepository;
  hub: StreamHub;
  locale: () => Promise<string>;
}): Hono {
  const { chats, artifacts, hub } = options;
  const app = new Hono();

  app.post("/:conversationId/:messageId/:viewId/artifact", async (c) => {
    const params = Params.safeParse(c.req.param());
    const body = LiveViewArtifactBody.safeParse(await c.req.json().catch(() => null));
    if (!params.success || !body.success) return c.json({ error: "bad_request" }, 400);
    const { conversationId, messageId, viewId } = params.data;
    const shape = body.data.shape;
    const message = await chats.getMessage(messageId);
    if (!message || message.conversationId !== conversationId || message.role !== "assistant")
      return c.json({ error: "not_found" }, 404);
    const index = message.parts.findIndex(
      (part) => part.type === "live_view" && part.id === viewId && part.status === "ready",
    );
    const part = message.parts[index];
    if (!part || part.type !== "live_view") return c.json({ error: "not_found" }, 404);

    const field = artifactField[shape];
    const linked = part[field];
    const existing = linked ? await artifacts.get(linked) : null;
    if (existing) return c.json({ artifactId: existing.id, version: existing.latestVersion });

    const conversation = await chats.getConversation(conversationId);
    let content: string | null;
    if (shape === "sheet") {
      if (!part.table) return c.json({ error: "no_table" }, 400);
      content = await spreadsheetContentFor(part.title, part.table);
    } else {
      content = liveViewPageHtml({
        title: part.title,
        html: part.html,
        table: part.table,
        locale: await options.locale(),
      });
    }
    if (!content) return c.json({ error: "bad_table" }, 400);
    const artifact = await artifacts.create({
      conversationId,
      projectId: conversation?.projectId ?? null,
      title: part.title,
      kind: shape === "sheet" ? "spreadsheet" : "html",
      language: null,
      content,
      author: { type: "person" },
    });

    const fresh = await chats.getMessage(messageId);
    const linkedPart = (candidate: LiveViewPart): LiveViewPart =>
      shape === "sheet"
        ? { ...candidate, sheetArtifactId: artifact.id }
        : { ...candidate, pageArtifactId: artifact.id };
    const parts: MessagePart[] = (fresh ?? message).parts.map((candidate) =>
      candidate.type === "live_view" && candidate.id === viewId ? linkedPart(candidate) : candidate,
    );
    await chats.saveParts(messageId, parts);
    const updated = await chats.getMessage(messageId);
    if (updated) hub.publish(conversationId, { type: "message", message: publicMessage(updated) });
    return c.json({ artifactId: artifact.id, version: artifact.latestVersion });
  });

  return app;
}
