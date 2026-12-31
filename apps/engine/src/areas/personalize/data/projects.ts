import { and, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import type { HistorySource } from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import { maxUploadBytes, type FileService } from "../../../files/service.ts";
import { nowIso } from "../../../ids.ts";
import { clipProjectText, estimateTokens, textExtensions } from "../../work/projects/extract.ts";
import { ProjectRepository } from "../../work/projects/repository.ts";

export const importedProjects = sqliteTable("imported_projects", {
  source: text("source").$type<HistorySource>().notNull(),
  externalId: text("external_id").notNull(),
  projectId: text("project_id").notNull(),
  importedAt: text("imported_at").notNull(),
});

const maxNameChars = 80;
const maxDescriptionChars = 300;
const maxInstructionsChars = 20_000;
const instructionsFileName = "instructions.md";

const mimeByExtension: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
};

export type ImportedProjectDoc = { name: string; content: string };

export type ImportedProject = {
  source: HistorySource;
  externalId: string;
  name: string;
  description: string;
  instructions: string;
  docs: ImportedProjectDoc[];
};

export type ProjectImportResult = { imported: number; skipped: number; files: number };

const ClaudeProjectDoc = z
  .object({
    filename: z.string().nullish(),
    content: z.string().nullish(),
  })
  .loose();

const ClaudeProject = z
  .object({
    uuid: z.string(),
    name: z.string().nullish(),
    description: z.string().nullish(),
    prompt_template: z.string().nullish(),
    is_starter_project: z.boolean().nullish(),
    docs: z.array(z.unknown()).nullish(),
    chat_messages: z.never().optional(),
  })
  .loose();

function docName(filename: string | null | undefined, index: number): string {
  const base = filename?.split(/[\\/]/).at(-1)?.trim() || `document-${index + 1}`;
  return textExtensions.test(base) ? base : `${base}.txt`;
}

export function parseClaudeProjects(items: unknown[]): ImportedProject[] {
  const result: ImportedProject[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const parsed = ClaudeProject.safeParse(item);
    if (!parsed.success) continue;
    const project = parsed.data;
    if (project.docs === undefined && project.prompt_template === undefined) continue;
    if (project.is_starter_project === true || seen.has(project.uuid)) continue;
    seen.add(project.uuid);
    const docs = (project.docs ?? []).flatMap((entry, index) => {
      const doc = ClaudeProjectDoc.safeParse(entry);
      if (!doc.success || !doc.data.content?.trim()) return [];
      return [{ name: docName(doc.data.filename, index), content: doc.data.content }];
    });
    result.push({
      source: "claude",
      externalId: project.uuid,
      name: project.name?.trim().slice(0, maxNameChars) || "Claude",
      description: project.description?.trim().slice(0, maxDescriptionChars) ?? "",
      instructions: project.prompt_template ?? "",
      docs,
    });
  }
  return result;
}

function mimeFor(name: string): string {
  const extension = name.split(".").at(-1)?.toLowerCase() ?? "";
  return mimeByExtension[extension] ?? "text/plain";
}

function projectDocs(project: ImportedProject): ImportedProjectDoc[] {
  if (project.instructions.length <= maxInstructionsChars) return project.docs;
  return [{ name: instructionsFileName, content: project.instructions }, ...project.docs];
}

export async function saveProjects(options: {
  db: Database;
  files: FileService;
  projects: ImportedProject[];
}): Promise<ProjectImportResult> {
  const { db, files } = options;
  const repository = new ProjectRepository(db);
  const encoder = new TextEncoder();
  const result: ProjectImportResult = { imported: 0, skipped: 0, files: 0 };
  for (const item of options.projects) {
    const existing = await db
      .select({ projectId: importedProjects.projectId })
      .from(importedProjects)
      .where(and(eq(importedProjects.source, item.source), eq(importedProjects.externalId, item.externalId)))
      .limit(1);
    if (existing[0]) {
      result.skipped += 1;
      continue;
    }
    const project = await repository.create({
      name: item.name,
      description: item.description,
      instructions: item.instructions.slice(0, maxInstructionsChars),
    });
    await db.insert(importedProjects).values({
      source: item.source,
      externalId: item.externalId,
      projectId: project.id,
      importedAt: nowIso(),
    });
    result.imported += 1;
    for (const doc of projectDocs(item)) {
      const bytes = encoder.encode(doc.content);
      if (bytes.byteLength > maxUploadBytes) continue;
      const stored = await files.save({ name: doc.name, mime: mimeFor(doc.name), bytes });
      const clipped = clipProjectText(doc.content);
      await repository.addFile({
        projectId: project.id,
        fileId: stored.id,
        text: clipped,
        tokens: estimateTokens(clipped),
        pages: null,
      });
      result.files += 1;
    }
  }
  return result;
}
