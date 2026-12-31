import { and, asc, eq, isNull } from "drizzle-orm";
import { strToU8, zipSync, type Zippable } from "fflate";
import { z } from "zod";
import type { MessagePart } from "@polen/shared";
import { translate, type Locale } from "@polen/shared/i18n";
import type { Database } from "../../../db/client.ts";
import { conversations, messages } from "../../../db/schema.ts";
import type { SettingsService } from "../../../settings/service.ts";
import { parseList, parseTools, type ConnectorStore } from "../connectors/store.ts";
import type { MemoryStore } from "../memory/store.ts";
import { skillFileName } from "@polen/shared/skill-package";
import type { SkillStore } from "../skills/store.ts";
import { brand } from "@polen/shared/brand";

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "chat"
  );
}

function textParts(partsJson: string): string {
  try {
    return (JSON.parse(partsJson) as MessagePart[])
      .filter((part) => part.type === "text")
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("\n\n");
  } catch {
    return "";
  }
}

export async function buildExport(options: {
  db: Database;
  settings: SettingsService;
  memory: MemoryStore;
  skills: SkillStore;
  connectors: ConnectorStore;
  locale: Locale;
}): Promise<Uint8Array> {
  const { db, locale } = options;
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  const files: Zippable = {};
  const put = (path: string, content: string) => {
    files[`polen-export/${path}`] = strToU8(content);
  };

  const memories = await options.memory.list();
  put("memory.json", JSON.stringify(memories, null, 2));
  put(
    "memory.md",
    `# ${t("export.memoryTitle")}\n\n${memories.map((memory) => `- ${memory.text}`).join("\n") || t("export.empty")}\n`,
  );

  const chatRows = await db
    .select()
    .from(conversations)
    .where(and(isNull(conversations.deletedAt), eq(conversations.incognito, false)));
  const messageRows = await db
    .select()
    .from(messages)
    .where(isNull(messages.stashKey))
    .orderBy(asc(messages.conversationId), asc(messages.seq));
  const byConversation = new Map<string, typeof messageRows>();
  for (const row of messageRows) {
    const list = byConversation.get(row.conversationId) ?? [];
    list.push(row);
    byConversation.set(row.conversationId, list);
  }
  const chats = chatRows.map((chat) => ({
    id: chat.id,
    title: chat.title,
    kind: chat.kind,
    projectId: chat.projectId,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
    messages: (byConversation.get(chat.id) ?? [])
      .filter((message) => message.compareGroup === null || message.chosen !== false)
      .map((message) => ({
        role: message.role,
        text: textParts(message.partsJson),
        model: message.modelLabel,
        createdAt: message.createdAt,
      })),
  }));
  put("chats.json", JSON.stringify(chats, null, 2));
  for (const chat of chats) {
    const title = chat.title || t("export.untitled");
    const body = chat.messages
      .filter((message) => message.text.trim())
      .map((message) => {
        const who =
          message.role === "user" ? t("export.you") : message.model ? `${brand.name} · ${message.model}` : brand.name;
        return `**${who}**\n\n${message.text}`;
      })
      .join("\n\n---\n\n");
    put(`chats/${chat.createdAt.slice(0, 10)}-${slug(title)}-${chat.id.slice(-6)}.md`, `# ${title}\n\n${body}\n`);
  }

  for (const row of await options.skills.list()) {
    put(`skills/${row.name}/${skillFileName}`, await options.skills.content(row));
    for (const path of await options.skills.files(row)) {
      const bytes = await options.skills.readFile(row, path);
      if (bytes) files[`polen-export/skills/${row.name}/${path}`] = bytes;
    }
  }

  const connectorRows = await options.connectors.list();
  put(
    "connectors.json",
    JSON.stringify(
      await Promise.all(
        connectorRows.map(async (row) => ({
          name: row.name,
          transport: row.transport,
          url: row.url,
          command: row.command ? [row.command, ...parseList(row.argsJson)].join(" ") : null,
          enabled: row.enabled,
          tools: Object.fromEntries((await options.connectors.rules(row.id)).entries()),
          toolCount: parseTools(row).length,
        })),
      ),
      null,
      2,
    ),
  );

  const settingKeys = ["preferences", "spend_limits", "ai_jobs", "memory_preferences", "personal_instructions"];
  const settings: Record<string, unknown> = {};
  for (const key of settingKeys) settings[key] = await options.settings.read(key, z.unknown());
  put("settings.json", JSON.stringify(settings, null, 2));

  return zipSync(files, { level: 6 });
}
