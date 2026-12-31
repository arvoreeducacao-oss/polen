import { and, desc, inArray, like, ne } from "drizzle-orm";
import { z } from "zod";
import type { FileKind, LibraryFile } from "@polen/shared";
import type { Database } from "../db/client.ts";
import { conversations, files, messages } from "../db/schema.ts";

const scanLimit = 1000;

const spreadsheetExtensions = /\.(csv|tsv|xls|xlsx|xlsm|ods|numbers)$/i;
const documentExtensions = /\.(pdf|doc|docx|odt|rtf|txt|md|markdown|ppt|pptx|odp|key|pages|epub)$/i;
const codeExtensions =
  /\.(json|jsonl|yaml|yml|xml|html|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|sql|sh|toml|ini|ipynb)$/i;

const AttachmentParts = z.array(z.object({ type: z.string(), fileId: z.string().optional() }));

export function fileKind(mime: string, name: string): FileKind {
  if (mime.startsWith("image/")) return "image";
  if (spreadsheetExtensions.test(name) || mime.includes("spreadsheet") || mime === "text/csv") return "spreadsheet";
  if (documentExtensions.test(name) || mime === "application/pdf" || mime.includes("wordprocessing")) return "document";
  if (codeExtensions.test(name)) return "code";
  return "other";
}

type Reference = { conversationId: string; role: string };

export function attachmentReferences(rows: { conversationId: string; role: string; partsJson: string }[]) {
  const references = new Map<string, Reference[]>();
  for (const row of rows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.partsJson);
    } catch {
      continue;
    }
    const parts = AttachmentParts.safeParse(parsed);
    if (!parts.success) continue;
    for (const part of parts.data) {
      if (part.type !== "attachment" || !part.fileId) continue;
      const list = references.get(part.fileId) ?? [];
      list.push({ conversationId: row.conversationId, role: row.role });
      references.set(part.fileId, list);
    }
  }
  return references;
}

export async function listLibrary(
  db: Database,
  options: { query?: string; kind?: FileKind; limit: number },
): Promise<LibraryFile[]> {
  const search = options.query?.trim();
  const pattern = search ? `%${search.replace(/[%_\\]/g, (character) => `\\${character}`)}%` : null;
  const rows = await db
    .select()
    .from(files)
    .where(and(ne(files.origin, "skill"), pattern ? like(files.name, pattern) : undefined))
    .orderBy(desc(files.createdAt))
    .limit(scanLimit);
  if (rows.length === 0) return [];

  const references = attachmentReferences(
    await db
      .select({ conversationId: messages.conversationId, role: messages.role, partsJson: messages.partsJson })
      .from(messages)
      .where(like(messages.partsJson, '%"attachment"%')),
  );
  const conversationIds = new Set<string>();
  for (const row of rows) {
    if (row.conversationId) conversationIds.add(row.conversationId);
    for (const reference of references.get(row.id) ?? []) conversationIds.add(reference.conversationId);
  }
  const chats = conversationIds.size
    ? await db
        .select({
          id: conversations.id,
          title: conversations.title,
          incognito: conversations.incognito,
          deletedAt: conversations.deletedAt,
        })
        .from(conversations)
        .where(inArray(conversations.id, [...conversationIds]))
    : [];
  const chatById = new Map(chats.map((chat) => [chat.id, chat]));

  const result: LibraryFile[] = [];
  for (const row of rows) {
    const found = references.get(row.id) ?? [];
    const linked = [row.conversationId, ...found.map((reference) => reference.conversationId)].filter(
      (id): id is string => Boolean(id),
    );
    const linkedChats = linked.map((id) => chatById.get(id)).filter((chat) => chat !== undefined);
    if (linked.length > 0 && linkedChats.length > 0 && linkedChats.every((chat) => chat.incognito)) continue;
    const visible = linkedChats.find((chat) => !chat.incognito && chat.deletedAt === null);
    const kind = fileKind(row.mime, row.name);
    if (options.kind && kind !== options.kind) continue;
    const generated =
      row.origin === "generated" || (found.length > 0 && found.every((item) => item.role === "assistant"));
    result.push({
      id: row.id,
      name: row.name,
      mime: row.mime,
      size: row.size,
      kind,
      origin: generated ? "generated" : "uploaded",
      conversation: visible ? { id: visible.id, title: visible.title } : null,
      createdAt: row.createdAt,
    });
    if (result.length >= options.limit) break;
  }
  return result;
}
