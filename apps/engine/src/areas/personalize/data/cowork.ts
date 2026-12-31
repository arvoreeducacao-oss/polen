import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { nowIso } from "../../../ids.ts";
import type { ImportedConversation, ImportedMessage } from "./history.ts";

export const coworkExternalPrefix = "cowork:";
const maxSessionFileBytes = 2 * 1024 * 1024;
const maxAuditBytes = 200 * 1024 * 1024;
const maxCoworkSessions = 5000;
const maxFolderDepth = 6;
const maxMessageChars = 400_000;

export const coworkSessionFile = /(^|[\\/])local_[A-Za-z0-9-]{8,80}\.json$/;
export const coworkAuditFile = /(^|[\\/])local_[A-Za-z0-9-]{8,80}[\\/]audit\.jsonl$/;

const CoworkSession = z
  .object({
    sessionId: z.string().min(1).max(200),
    title: z.string().max(2000).nullish(),
    createdAt: z.number().nullish(),
    lastActivityAt: z.number().nullish(),
    initialMessage: z.string().nullish(),
  })
  .loose();

const CoworkBlock = z.object({ type: z.string(), text: z.string().optional() }).loose();

const CoworkLine = z
  .object({
    type: z.string(),
    isReplay: z.boolean().nullish(),
    parent_tool_use_id: z.string().nullish(),
    timestamp: z.string().nullish(),
    _audit_timestamp: z.string().nullish(),
    message: z
      .object({
        role: z.string().nullish(),
        content: z.union([z.string(), z.array(z.unknown())]).nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();

function isoFrom(value: unknown, fallback: string): string {
  if (typeof value !== "number" && typeof value !== "string") return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

function lineText(content: string | unknown[] | null | undefined): string {
  if (typeof content === "string") return content;
  if (!content) return "";
  return content
    .flatMap((block) => {
      const parsed = CoworkBlock.safeParse(block);
      return parsed.success && parsed.data.type === "text" && parsed.data.text ? [parsed.data.text] : [];
    })
    .join("\n\n");
}

function readableUploads(text: string): string {
  return text.replace(/<uploaded_files>([\s\S]*?)<\/uploaded_files>/g, (_block, inner: string) =>
    Array.from(inner.matchAll(/<file_path>([\s\S]*?)<\/file_path>/g))
      .map((match) => basename((match[1] ?? "").trim().replaceAll("\\", "/")))
      .filter(Boolean)
      .map((name) => `**${name}**`)
      .join("\n"),
  );
}

export function coworkTurns(audit: string, fallback: string): ImportedMessage[] {
  const turns: ImportedMessage[] = [];
  for (const raw of audit.split("\n")) {
    if (!raw.trim()) continue;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      continue;
    }
    const line = CoworkLine.safeParse(value);
    if (!line.success) continue;
    const { type, message, isReplay, parent_tool_use_id: parent } = line.data;
    if ((type !== "user" && type !== "assistant") || isReplay || parent || !message) continue;
    const content = lineText(message.content);
    const text = (type === "user" ? readableUploads(content) : content).trim();
    if (!text) continue;
    const createdAt = isoFrom(line.data.timestamp ?? line.data._audit_timestamp, fallback);
    const last = turns.at(-1);
    if (last && last.role === type) {
      last.text = `${last.text}\n\n${text}`.slice(0, maxMessageChars);
      continue;
    }
    turns.push({ role: type, text: text.slice(0, maxMessageChars), createdAt });
  }
  return turns;
}

export function parseCoworkSession(session: unknown, audit: string | null): ImportedConversation | null {
  const parsed = CoworkSession.safeParse(session);
  if (!parsed.success) return null;
  const meta = parsed.data;
  const createdAt = isoFrom(meta.createdAt, nowIso());
  let turns = audit ? coworkTurns(audit, createdAt) : [];
  if (turns.length === 0 && meta.initialMessage?.trim()) {
    turns = [{ role: "user", text: meta.initialMessage.trim().slice(0, maxMessageChars), createdAt }];
  }
  if (turns.length === 0) return null;
  const updatedAt = isoFrom(meta.lastActivityAt, turns.at(-1)?.createdAt ?? createdAt);
  return {
    source: "claude",
    externalId: `${coworkExternalPrefix}${meta.sessionId}`,
    title: (meta.title ?? "").trim().slice(0, 120),
    createdAt,
    updatedAt,
    messages: turns,
  };
}

function sessionKey(path: string): string {
  return basename(path).replace(/\.json$/, "");
}

function zipPath(name: string): string {
  return name.replaceAll("\\", "/");
}

export function parseCoworkEntries(entries: Record<string, Uint8Array>): ImportedConversation[] {
  const decoder = new TextDecoder();
  const audits = new Map<string, string>();
  for (const [name, bytes] of Object.entries(entries)) {
    if (coworkAuditFile.test(name)) audits.set(basename(dirname(zipPath(name))), decoder.decode(bytes));
  }
  const result: ImportedConversation[] = [];
  for (const [name, bytes] of Object.entries(entries)) {
    if (!coworkSessionFile.test(name) || result.length >= maxCoworkSessions) continue;
    let session: unknown;
    try {
      session = JSON.parse(decoder.decode(bytes));
    } catch {
      continue;
    }
    const conversation = parseCoworkSession(session, audits.get(sessionKey(zipPath(name))) ?? null);
    if (conversation) result.push(conversation);
  }
  return result;
}

export function coworkRoot(platform: NodeJS.Platform = process.platform, env = process.env, home = homedir()): string {
  if (platform === "darwin") return join(home, "Library", "Application Support", "Claude", "local-agent-mode-sessions");
  if (platform === "win32") {
    return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Claude", "local-agent-mode-sessions");
  }
  return join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "Claude", "local-agent-mode-sessions");
}

export async function coworkRoots(
  platform: NodeJS.Platform = process.platform,
  env = process.env,
  home = homedir(),
): Promise<string[]> {
  const roots = [coworkRoot(platform, env, home)];
  if (platform !== "win32") return roots;
  const packages = join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "Packages");
  const entries = await readdir(packages, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("Claude_")) continue;
    roots.push(join(packages, entry.name, "LocalCache", "Roaming", "Claude", "local-agent-mode-sessions"));
  }
  return roots;
}

async function sessionFiles(folder: string, depth: number, found: string[]): Promise<void> {
  if (depth > maxFolderDepth || found.length >= maxCoworkSessions) return;
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isFile() && coworkSessionFile.test(entry.name)) found.push(path);
    else if (entry.isDirectory() && !entry.name.startsWith(".") && !coworkSessionFile.test(`${entry.name}.json`)) {
      await sessionFiles(path, depth + 1, found);
    }
  }
}

async function readSmall(path: string, limit: number): Promise<string | null> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile() || info.size > limit) return null;
  return readFile(path, "utf8").catch(() => null);
}

export async function coworkSessionPaths(roots?: string | string[]): Promise<string[]> {
  const folders = roots === undefined ? await coworkRoots() : [roots].flat();
  const found: string[] = [];
  for (const folder of folders) await sessionFiles(folder, 0, found);
  return found;
}

export async function readCoworkSession(path: string): Promise<ImportedConversation | null> {
  const text = await readSmall(path, maxSessionFileBytes);
  if (!text) return null;
  let session: unknown;
  try {
    session = JSON.parse(text);
  } catch {
    return null;
  }
  const audit = await readSmall(join(dirname(path), sessionKey(path), "audit.jsonl"), maxAuditBytes);
  return parseCoworkSession(session, audit);
}
