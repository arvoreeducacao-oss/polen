import { copyFile, cp, mkdir, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { AttachmentPart, PermissionMode, SavedSessionFile } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { ChatRepository } from "../../chat/repository.ts";
import { conversationFiles } from "../../files/conversation-files.ts";
import { maxUploadBytes, type FileService } from "../../files/service.ts";
import { nowIso } from "../../ids.ts";
import { CodeError } from "./errors.ts";
import type { CodePlace } from "./place.ts";
import type { CodeSessionRow } from "./schema.ts";
import type { CodeStore } from "./store.ts";
import { expandHome, isInside, relativeInside } from "./workspace.ts";

export const scratchInput = "input";
export const scratchOutput = "output";

const conversationIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const sweepEveryMs = 10 * 60_000;
export const downloadLimitBytes = 200 * 1024 * 1024;

export type OpenFile = { name: string; size: number; read: (start: number, length: number) => Promise<Buffer> };

const mimeByExtension: Record<string, string> = {
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export function mimeForFile(name: string): string {
  return mimeByExtension[extname(name).toLowerCase()] ?? "application/octet-stream";
}

export function projectFolderName(name: string): string {
  const printable = [...name]
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join("");
  const cleaned = printable
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/^[.\s]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return cleaned || "Project";
}

export function scratchFileName(name: string, taken: Set<string>): string {
  const printable = [...(name.split(/[\\/]/).pop() ?? "")]
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join("");
  const cleaned = printable.replace(/^\.+/, "").trim().slice(0, 200);
  const base = cleaned || "file";
  if (!taken.has(base)) return base;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const extension = dot > 0 ? base.slice(dot) : "";
  for (let attempt = 2; ; attempt += 1) {
    const candidate = `${stem} (${attempt})${extension}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export class ScratchFolders {
  private readonly repository: ChatRepository;
  private readonly files: FileService;
  private readonly store: CodeStore;
  private readonly place: CodePlace;
  private readonly allowed: () => Promise<boolean>;
  private readonly busy: (conversationId: string) => boolean;
  private readonly permissionMode: () => Promise<PermissionMode>;
  private readonly starting = new Map<string, Promise<CodeSessionRow>>();
  private timer: NodeJS.Timeout | null = null;

  constructor(options: {
    repository: ChatRepository;
    files: FileService;
    store: CodeStore;
    place: CodePlace;
    allowed: () => Promise<boolean>;
    busy?: (conversationId: string) => boolean;
    permissionMode?: () => Promise<PermissionMode>;
  }) {
    this.repository = options.repository;
    this.files = options.files;
    this.store = options.store;
    this.place = options.place;
    this.allowed = options.allowed;
    this.busy = options.busy ?? (() => false);
    this.permissionMode = options.permissionMode ?? (async () => "edits");
  }

  pathOf(conversationId: string): string {
    if (!conversationIdPattern.test(conversationId)) throw new CodeError("not_found", 404);
    return join(this.place.scratch, conversationId);
  }

  async start(conversationId: string): Promise<CodeSessionRow> {
    const running = this.starting.get(conversationId);
    if (running) return running;
    const job = this.open(conversationId).finally(() => this.starting.delete(conversationId));
    this.starting.set(conversationId, job);
    return job;
  }

  private async open(conversationId: string): Promise<CodeSessionRow> {
    const existing = await this.store.get(conversationId);
    if (existing?.scratch) return existing;
    const conversation = await this.repository.getConversation(conversationId);
    if (!conversation) throw new CodeError("not_found", 404);
    if (conversation.kind !== "chat" || existing) throw new CodeError("already_attached", 409);
    if (!(await this.allowed())) throw new CodeError("company_blocked", 403);
    const path = this.pathOf(conversationId);
    await this.makeFolder(join(path, scratchInput));
    await this.makeFolder(join(path, scratchOutput));
    await this.copyAttachments(conversationId, path);
    const now = nowIso();
    const row: CodeSessionRow = {
      conversationId,
      folderPath: path,
      workPath: path,
      isGit: false,
      worktree: false,
      baseBranch: null,
      baseCommit: null,
      branch: null,
      runsOn: this.place.runsOn,
      permissionMode: await this.permissionMode().catch((): PermissionMode => "edits"),
      planFirst: false,
      prNumber: null,
      prUrl: null,
      prDraft: null,
      turnStartedAt: null,
      turnFinishedAt: null,
      engine: null,
      scratch: true,
      deviceId: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.insert(row);
    await this.repository.updateConversation(conversationId, { kind: "code" });
    return row;
  }

  async copyAttachments(conversationId: string, path: string = this.pathOf(conversationId)): Promise<string[]> {
    const folder = join(path, scratchInput);
    const seen = new Set<string>();
    const added: string[] = [];
    for (const part of await conversationFiles(this.repository, conversationId)) {
      if (seen.has(part.fileId)) continue;
      seen.add(part.fileId);
      const target = await this.copyInto(folder, part);
      if (target) added.push(target);
    }
    return added;
  }

  async copyAttachment(conversationId: string, part: AttachmentPart): Promise<string | null> {
    const row = await this.store.get(conversationId);
    if (!row?.scratch) return null;
    return this.copyInto(join(this.pathOf(conversationId), scratchInput), part);
  }

  private async copyInto(folder: string, part: AttachmentPart): Promise<string | null> {
    const target = await this.targetFor(folder, part.name, part.size);
    if (!target) return null;
    const stored = await this.files.read(part.fileId);
    if (!stored) return null;
    await this.place.host.files.writeFile(join(folder, target), stored.bytes);
    return target;
  }

  async outputFilesSince(
    conversationId: string,
    since: number,
    limits: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number },
  ): Promise<{ name: string; mime: string; bytes: Uint8Array }[]> {
    const row = await this.store.get(conversationId);
    if (!row?.scratch) return [];
    const folder = join(row.workPath, scratchOutput);
    const entries = await this.place.host.files.readdir(folder).catch(() => []);
    const fresh: { name: string; size: number }[] = [];
    for (const entry of entries) {
      if (entry.type !== "file") continue;
      const info = await this.place.host.files.stat(join(folder, entry.name)).catch(() => null);
      if (info?.type === "file" && info.mtimeMs >= since && info.size > 0 && info.size <= limits.maxFileBytes) {
        fresh.push({ name: entry.name, size: info.size });
      }
    }
    const files: { name: string; mime: string; bytes: Uint8Array }[] = [];
    let total = 0;
    for (const file of fresh.sort((left, right) => left.name.localeCompare(right.name))) {
      if (files.length >= limits.maxFiles || total + file.size > limits.maxTotalBytes) break;
      const bytes = await this.place.host.files
        .readFile(join(folder, file.name), { maxBytes: limits.maxFileBytes })
        .catch((error: unknown) => {
          console.error(
            `The saved file ${file.name} (${file.size} bytes) was not sent in ${conversationId}: ${error instanceof Error ? error.message : String(error)}`,
          );
          return null;
        });
      if (!bytes) continue;
      total += bytes.byteLength;
      files.push({ name: file.name, mime: mimeForFile(file.name), bytes: new Uint8Array(bytes) });
    }
    return files;
  }

  async inputFiles(conversationId: string): Promise<string[]> {
    const entries = await this.place.host.files
      .readdir(join(this.pathOf(conversationId), scratchInput))
      .catch(() => []);
    return entries
      .filter((entry) => entry.type === "file")
      .map((entry) => entry.name)
      .sort();
  }

  private async targetFor(folder: string, name: string, size: number): Promise<string | null> {
    const taken = new Set<string>();
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const candidate = scratchFileName(name, taken);
      const info = await this.place.host.files.stat(join(folder, candidate)).catch(() => null);
      if (!info) return candidate;
      if (info.type === "file" && info.size === size) return null;
      taken.add(candidate);
    }
    return null;
  }

  private async makeFolder(path: string): Promise<void> {
    if (this.place.host.kind === "local") await mkdir(path, { recursive: true, mode: 0o700 });
    else await this.place.host.files.mkdir(path, { recursive: true });
  }

  private async fileOf(row: CodeSessionRow, path: string, limit: number) {
    const host = this.place.host.within(row.workPath);
    const { absolute } = await relativeInside(row.workPath, path, host.files);
    const info = await host.files.stat(absolute);
    if (!info || info.type !== "file") throw new CodeError("not_found", 404);
    if (info.size > limit) throw new CodeError("too_large", 413);
    return { files: host.files, absolute, name: basename(absolute), size: info.size };
  }

  async readFile(row: CodeSessionRow, path: string, limit: number): Promise<{ name: string; bytes: Buffer }> {
    const { files, absolute, name } = await this.fileOf(row, path, limit);
    return { name, bytes: await files.readFile(absolute, { maxBytes: limit }) };
  }

  async openFile(row: CodeSessionRow, path: string, limit: number): Promise<OpenFile> {
    const { files, absolute, name, size } = await this.fileOf(row, path, limit);
    const { readPart } = files;
    if (readPart) return { name, size, read: (start, length) => readPart(absolute, start, length) };
    const bytes = await files.readFile(absolute, { maxBytes: limit });
    return { name, size: bytes.byteLength, read: async (start, length) => bytes.subarray(start, start + length) };
  }

  async saveToFiles(row: CodeSessionRow, path: string): Promise<SavedSessionFile> {
    const conversation = await this.repository.getConversation(row.conversationId);
    if (!conversation) throw new CodeError("not_found", 404);
    if (conversation.incognito) throw new CodeError("incognito", 403);
    const { name, bytes } = await this.readFile(row, path, maxUploadBytes);
    const saved = await this.files.save({
      name,
      mime: mimeForFile(name),
      bytes,
      conversationId: row.conversationId,
      origin: "generated",
    });
    return { id: saved.id, name: saved.name, mime: saved.mime, size: saved.size };
  }

  async moveToProject(row: CodeSessionRow, body: { projectId: string; name: string; path?: string }): Promise<string> {
    if (!row.scratch) throw new CodeError("not_found", 404);
    const conversation = await this.repository.getConversation(row.conversationId);
    if (!conversation) throw new CodeError("not_found", 404);
    if (conversation.incognito) throw new CodeError("incognito", 403);
    if (this.busy(row.conversationId)) throw new CodeError("busy", 409);
    const target = await this.destination(body.name, body.path);
    await this.moveFolder(row.workPath, target);
    await this.store.update(row.conversationId, { folderPath: target, workPath: target, scratch: false });
    await this.store.touchFolder(target, basename(target));
    if (!(await this.store.projectFolder(body.projectId))) {
      await this.store.setProjectFolder(body.projectId, target, true);
    }
    await this.repository.updateConversation(row.conversationId, { projectId: body.projectId });
    return target;
  }

  private async destination(name: string, path?: string): Promise<string> {
    const folderName = projectFolderName(name);
    if (this.place.root) return this.freePath(join(this.place.root, folderName));
    if (path) {
      const target = resolve(expandHome(path, this.place.home));
      if (!isAbsolute(target) || isInside(this.place.scratch, target) || isInside(target, this.place.scratch)) {
        throw new CodeError("folder_missing", 400);
      }
      if (await this.place.host.files.stat(target).catch(() => null)) throw new CodeError("destination_taken", 409);
      await mkdir(dirname(target), { recursive: true });
      return target;
    }
    const parent = join(this.place.home, "Documents", brand.slug);
    await mkdir(parent, { recursive: true });
    return this.freePath(join(parent, folderName));
  }

  private async freePath(candidate: string): Promise<string> {
    for (let attempt = 1; attempt < 100; attempt += 1) {
      const path = attempt === 1 ? candidate : `${candidate} ${attempt}`;
      if (!(await this.place.host.files.stat(path).catch(() => null))) return path;
    }
    throw new CodeError("destination_taken", 409);
  }

  async keepDownload(conversationId: string, name: string, sourcePath: string): Promise<string> {
    const row = (await this.store.get(conversationId)) ?? (await this.start(conversationId));
    const folderName = row.scratch ? scratchOutput : "downloads";
    const folder = join(row.workPath, folderName);
    await this.makeFolder(folder);
    const taken = new Set<string>();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const candidate = scratchFileName(name, taken);
      const target = join(folder, candidate);
      if (!(await this.place.host.files.stat(target).catch(() => null))) {
        if (this.place.host.kind === "local") await copyFile(sourcePath, target);
        else await this.place.host.files.writeFile(target, await readFile(sourcePath));
        return `${folderName}/${candidate}`;
      }
      taken.add(candidate);
    }
    throw new CodeError("destination_taken", 409);
  }

  private async moveFolder(from: string, to: string): Promise<void> {
    if (this.place.host.kind === "local") {
      try {
        await rename(from, to);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
        await cp(from, to, { recursive: true, errorOnExist: true, force: false });
        await rm(from, { recursive: true, force: true });
      }
      return;
    }
    const result = await this.place.host.processes.execFile({
      file: "mv",
      args: ["--", from, to],
      cwd: this.place.root ?? dirname(from),
      env: {},
      timeoutMs: 120_000,
      maxBuffer: 64_000,
    });
    if (result.code !== 0) throw new CodeError("folder_missing", 400);
  }

  async remove(row: Pick<CodeSessionRow, "workPath" | "scratch">): Promise<void> {
    if (!row.scratch) return;
    if (!isInside(this.place.scratch, row.workPath) || row.workPath === this.place.scratch) return;
    await this.place.host.files.rm(row.workPath, { recursive: true, force: true });
  }

  async sweep(): Promise<number> {
    const entries = await this.place.host.files.readdir(this.place.scratch).catch(() => []);
    let removed = 0;
    for (const entry of entries) {
      if (entry.type !== "directory" || !conversationIdPattern.test(entry.name)) continue;
      if (await this.repository.getConversation(entry.name)) continue;
      await this.place.host.files.rm(join(this.place.scratch, entry.name), { recursive: true, force: true });
      const row = await this.store.get(entry.name);
      if (row?.scratch) await this.store.remove(entry.name);
      removed += 1;
    }
    return removed;
  }

  startSweeping(): void {
    void this.sweep().catch(() => 0);
    this.timer = setInterval(() => void this.sweep().catch(() => 0), sweepEveryMs);
    this.timer.unref();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
