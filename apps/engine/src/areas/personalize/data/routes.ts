import { and, count, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { HistorySource, type HistoryImportResult } from "@polen/shared";
import { locales, type Locale } from "@polen/shared/i18n";
import type { Database } from "../../../db/client.ts";
import { conversations } from "../../../db/schema.ts";
import type { FileService } from "../../../files/service.ts";
import type { SettingsService } from "../../../settings/service.ts";
import { mcpConnectors, type ConnectorStore } from "../connectors/store.ts";
import { memories, type MemoryStore } from "../memory/store.ts";
import { skills, type SkillStore } from "../skills/store.ts";
import { buildExport } from "./export.ts";
import { fileSecurityPolicy } from "../../../http/file-headers.ts";
import {
  HistoryError,
  importedConversations,
  maxHistoryBytes,
  parseHistory,
  readHistoryFiles,
  saveHistory,
  withCowork,
} from "./history.ts";
import { coworkSessionPaths, readCoworkSession } from "./cowork.ts";
import { parseClaudeProjects, saveProjects } from "./projects.ts";

export function dataRoutes(options: {
  db: Database;
  files: FileService;
  settings: SettingsService;
  memory: MemoryStore;
  skills: SkillStore;
  connectors: ConnectorStore;
  localCowork?: boolean;
}): Hono {
  const app = new Hono();

  app.get("/summary", async (c) => {
    const { db } = options;
    const total = async (query: Promise<{ value: number }[]>) => (await query)[0]?.value ?? 0;
    return c.json({
      summary: {
        chats: await total(
          db
            .select({ value: count() })
            .from(conversations)
            .where(and(isNull(conversations.deletedAt), eq(conversations.incognito, false))),
        ),
        importedChats: await total(db.select({ value: count() }).from(importedConversations)),
        memories: await total(db.select({ value: count() }).from(memories)),
        skills: await total(db.select({ value: count() }).from(skills)),
        connectors: await total(db.select({ value: count() }).from(mcpConnectors)),
      },
    });
  });

  app.get("/export", async (c) => {
    const requested = c.req.query("locale");
    const locale: Locale = locales.includes(requested as Locale) ? (requested as Locale) : "en";
    const zip = await buildExport({ ...options, locale });
    const day = new Date().toISOString().slice(0, 10);
    return new Response(zip, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="polen-export-${day}.zip"`,
        "content-security-policy": fileSecurityPolicy,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  });

  app.post("/import/history", async (c) => {
    const length = Number(c.req.header("content-length") ?? "0");
    if (length > maxHistoryBytes) return c.json({ error: "too_large" }, 413);
    const form = await c.req.formData().catch(() => null);
    const source = HistorySource.safeParse(form?.get("source"));
    if (!form || !source.success) return c.json({ error: "invalid_body" }, 400);
    const uploads = form.getAll("files").flatMap((entry) => (typeof entry === "string" ? [] : [entry]));
    if (uploads.length === 0 || uploads.length > 20) return c.json({ error: "missing_file" }, 400);
    try {
      const files = await Promise.all(
        uploads.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })),
      );
      const { items, manifests, exportParts, cowork } = readHistoryFiles(files);
      const parsed = parseHistory(source.data, items);
      const projects = parseClaudeProjects(items);
      const nothing = parsed.length === 0 && projects.length === 0 && cowork.length === 0;
      if (nothing && exportParts.length > 0) {
        const pending: HistoryImportResult = { imported: 0, skipped: 0, messages: 0, exportParts };
        return c.json(pending);
      }
      if (nothing) return c.json({ error: manifests > 0 ? "export_manifest" : "no_chats" }, 400);
      const saved = await saveProjects({ db: options.db, files: options.files, projects });
      const chats = await saveHistory(options.db, parsed);
      const result = cowork.length > 0 ? withCowork(chats, await saveHistory(options.db, cowork)) : chats;
      if (projects.length === 0) return c.json(result);
      const withProjects: HistoryImportResult = {
        ...result,
        projects: saved.imported,
        skippedProjects: saved.skipped,
      };
      return c.json(withProjects);
    } catch (error) {
      if (error instanceof HistoryError) return c.json({ error: error.code }, 400);
      throw error;
    }
  });

  if (options.localCowork) {
    let running = false;
    app.post("/import/cowork", async (c) => {
      if (running) return c.json({ error: "busy" }, 409);
      running = true;
      try {
        const sessions = [];
        for (const path of await coworkSessionPaths()) {
          const session = await readCoworkSession(path);
          if (session) sessions.push(session);
        }
        const saved = await saveHistory(options.db, sessions);
        const result: HistoryImportResult = { ...saved, cowork: saved.imported + (saved.updated ?? 0) };
        return c.json(result);
      } finally {
        running = false;
      }
    });
  }

  return app;
}
