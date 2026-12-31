import { z } from "zod";
import * as Y from "yjs";
import {
  Design,
  DocumentContent,
  DriveManifest,
  mergeDesignChange,
  editableKindSpec,
  parseEditableContent,
  type DocumentBlock,
} from "@polen/shared";
import {
  documentBlocksOfRoom,
  documentContentOfRoom,
  documentRoomWidth,
  patchDocumentRoom,
  writeDocumentBlocksToRoom,
} from "@polen/shared/document-room";
import type { PersonFinder } from "@polen/shared/document-edit";
import { applyAgentEdit, type AgentEdit } from "./agent-edit.ts";
import { notifyDocumentMentions } from "./document-mentions.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";
import { directoryPersonFinder } from "./person-finder.ts";
import {
  insertShownLines,
  isLiveRoomKind,
  liveRoomSnapshot,
  readLiveRoom,
  removeShownLines,
  writeLiveRoomChange,
  type LiveRoomSnapshot,
} from "@polen/shared/live-room";
import {
  type SpreadsheetOp,
  Workbook,
  applySpreadsheetOps,
  changesLines,
  spreadsheetLineChange,
} from "@polen/shared/spreadsheet";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { writeRoomVersion, type RoomContent, type RoomVersionResult } from "./document-room-store.ts";
import { DriveFailure, requireAccess } from "./items.ts";

const RoomRow = z.object({
  identity: z.string(),
  state: z.instanceof(Uint8Array),
  current_version: z.coerce.number().int(),
});

const ManifestRow = z.object({ manifest: z.unknown() });

export type AgentRoomSave = { saved: boolean };

function canonical(value: unknown): string {
  return JSON.stringify(JSON.parse(JSON.stringify(value)) as unknown, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
      : inner,
  );
}

export function asRoomReadsIt(blocks: readonly DocumentBlock[]): DocumentBlock[] {
  const scratch = new Y.Doc();
  writeDocumentBlocksToRoom(scratch, blocks);
  const read = documentBlocksOfRoom(scratch);
  scratch.destroy();
  return read;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function mergeAgentBlocks(
  inRoom: readonly DocumentBlock[],
  base: readonly DocumentBlock[],
  wanted: readonly DocumentBlock[],
): DocumentBlock[] | null {
  const baseById = new Map(base.map((block) => [block.id, block]));
  const wantedById = new Map(wanted.map((block) => [block.id, block]));
  const roomById = new Map(inRoom.map((block) => [block.id, block]));
  const touchedByPeople = (id: string) => {
    const before = baseById.get(id);
    const now = roomById.get(id);
    return before !== undefined && (now === undefined || canonical(before) !== canonical(now));
  };
  const baseOrder = base.map((block) => block.id).filter((id) => wantedById.has(id));
  const wantedOrder = wanted.map((block) => block.id).filter((id) => baseById.has(id));
  if (baseOrder.join("\n") !== wantedOrder.join("\n")) throw new DriveFailure("invalid", 400);
  let merged = [...inRoom];
  for (const [id, before] of baseById) {
    const after = wantedById.get(id);
    if (after && canonical(before) === canonical(after)) continue;
    if (!after && !roomById.has(id)) continue;
    if (touchedByPeople(id)) return null;
    if (!after) merged = merged.filter((block) => block.id !== id);
    else merged = merged.map((block) => (block.id === id ? after : block));
  }
  let previousId: string | null = null;
  for (const block of wanted) {
    if (!baseById.has(block.id) && !roomById.has(block.id)) {
      const anchor = previousId === null ? -1 : merged.findIndex((candidate) => candidate.id === previousId);
      merged.splice(anchor + 1, 0, block);
    }
    previousId = block.id;
  }
  return merged;
}

async function bytesOf(store: BlobStore, sha256: string): Promise<Uint8Array | null> {
  const blob = await store.get(sha256);
  return blob ? new Uint8Array(await new Response(blob.body).arrayBuffer()) : null;
}

export type VersionText = { text: string; artifactKind: string };

export async function versionTextOf(sql: Sql, store: BlobStore, itemId: string, number: number): Promise<VersionText> {
  const stored = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [itemId, number]);
  const manifest = DriveManifest.safeParse(stored.rows[0] ? ManifestRow.parse(stored.rows[0]).manifest : null);
  if (!manifest.success || manifest.data.kind !== "artifact") throw new DriveFailure("invalid", 400);
  const bytes = await bytesOf(store, manifest.data.content.sha256);
  if (!bytes) throw new DriveFailure("invalid", 400);
  return { text: new TextDecoder().decode(bytes), artifactKind: manifest.data.artifactKind };
}

export function isRoomArtifactKind(kind: string): boolean {
  return kind === "document" || isLiveRoomKind(kind);
}

export function roomContentOf(doc: Y.Doc): RoomContent {
  const live = readLiveRoom(doc);
  if (live) return { live };
  return { blocks: documentBlocksOfRoom(doc), width: documentRoomWidth(doc) };
}

function mergedDesign(base: unknown, wanted: unknown, inRoom: unknown): Design {
  const before = Design.safeParse(base);
  const after = Design.safeParse(wanted);
  const now = Design.safeParse(inRoom);
  if (!before.success || !after.success || !now.success) throw new DriveFailure("invalid", 400);
  const merged = mergeDesignChange(before.data, after.data, now.data);
  if (!merged) throw new DriveFailure("version_conflict", 409);
  return merged;
}

export function applyAgentChange(doc: Y.Doc, base: VersionText, content: string): void {
  const { artifactKind } = base;
  if (artifactKind === "document" && readLiveRoom(doc) === null) {
    const before = DocumentContent.safeParse(parseJson(base.text));
    const wanted = DocumentContent.safeParse(parseJson(content));
    if (!before.success || !wanted.success) throw new DriveFailure("invalid", 400);
    const merged = mergeAgentBlocks(
      documentBlocksOfRoom(doc),
      asRoomReadsIt(before.data.blocks),
      asRoomReadsIt(wanted.data.blocks),
    );
    if (!merged) throw new DriveFailure("version_conflict", 409);
    patchDocumentRoom(doc, merged);
    const after = DocumentContent.safeParse({ ...before.data, blocks: documentBlocksOfRoom(doc) });
    if (!after.success) throw new DriveFailure("invalid", 400);
    return;
  }
  if (!isLiveRoomKind(artifactKind)) throw new DriveFailure("invalid", 400);
  const spec = editableKindSpec(artifactKind);
  const snapshot = liveRoomSnapshot(doc);
  const before = spec ? parseEditableContent(spec, base.text) : null;
  const wanted = spec ? parseEditableContent(spec, content) : null;
  if (!spec || !snapshot || snapshot.kind !== artifactKind || !before?.ok || !wanted?.ok) {
    throw new DriveFailure("invalid", 400);
  }
  const next =
    artifactKind === "design" ? mergedDesign(before.content, wanted.content, snapshot.content) : wanted.content;
  if (artifactKind !== "design" && canonical(snapshot.content) !== canonical(before.content)) {
    throw new DriveFailure("version_conflict", 409);
  }
  if (!writeLiveRoomChange(doc, snapshot, next as object)) throw new DriveFailure("invalid", 400);
  if (!spec.content.safeParse(readLiveRoom(doc)?.content).success) throw new DriveFailure("invalid", 400);
}

export function failureOf(result: RoomVersionResult | null): DriveFailure | null {
  if (result === null) return new DriveFailure("unavailable", 409);
  if (result.kind === "outdated") return new DriveFailure("version_conflict", 409);
  if (result.kind === "no_access") return new DriveFailure("forbidden", 403);
  if (result.kind === "invalid") return new DriveFailure("invalid", 400);
  return null;
}

export type AgentRoomInput = { baseVersion: number; model?: string; dryRun?: boolean } & (
  { content: string; edit?: never } | { edit: AgentEdit; content?: never }
);

export class AgentEditFailure extends DriveFailure {
  constructor(message: string) {
    super("invalid", 400);
    this.message = message;
  }
}

function writeSpreadsheetSteps(doc: Y.Doc, snapshot: LiveRoomSnapshot, operations: readonly SpreadsheetOp[]): void {
  let shown = snapshot;
  let current = Workbook.parse(snapshot.content);
  let pending: SpreadsheetOp[] = [];
  const flush = () => {
    if (pending.length === 0) return;
    const applied = applySpreadsheetOps(current, pending);
    if (!applied.ok) throw new AgentEditFailure(applied.message);
    const written = writeLiveRoomChange(doc, shown, applied.workbook);
    if (!written) throw new DriveFailure("invalid", 400);
    shown = written;
    current = applied.workbook;
    pending = [];
  };
  for (const operation of operations) {
    if (!changesLines(operation)) {
      pending.push(operation);
      continue;
    }
    flush();
    const line = spreadsheetLineChange(current, operation);
    if (!line) throw new DriveFailure("invalid", 400);
    const { sheetId, axis, type, start, count } = line;
    shown =
      type === "insert"
        ? insertShownLines(doc, shown, sheetId, axis, start, count)
        : removeShownLines(doc, shown, sheetId, axis, start, count);
    pending.push(operation);
    flush();
  }
  flush();
}

async function applySpreadsheetEditToRoom(doc: Y.Doc, operations: readonly SpreadsheetOp[]): Promise<void> {
  const snapshot = liveRoomSnapshot(doc);
  if (!snapshot || snapshot.kind !== "spreadsheet") throw new DriveFailure("invalid", 400);
  const result = await applyAgentEdit({ kind: "spreadsheet", operations: [...operations] }, snapshot.content);
  if (!result.ok) throw new AgentEditFailure(result.message);
  doc.transact(() => writeSpreadsheetSteps(doc, snapshot, operations));
  if (!Workbook.safeParse(readLiveRoom(doc)?.content).success) throw new DriveFailure("invalid", 400);
}

export async function applyAgentEditToRoom(doc: Y.Doc, edit: AgentEdit, findPerson?: PersonFinder): Promise<void> {
  if (edit.kind === "spreadsheet") return applySpreadsheetEditToRoom(doc, edit.operations);
  if (edit.kind === "document") {
    if (readLiveRoom(doc) !== null) throw new DriveFailure("invalid", 400);
    const result = await applyAgentEdit(edit, documentContentOfRoom(doc), findPerson);
    if (!result.ok) throw new AgentEditFailure(result.message);
    const next = DocumentContent.safeParse(result.content);
    if (!next.success) throw new DriveFailure("invalid", 400);
    patchDocumentRoom(doc, next.data.blocks);
    return;
  }
  const snapshot = liveRoomSnapshot(doc);
  if (!snapshot || snapshot.kind !== edit.kind) throw new DriveFailure("invalid", 400);
  const result = await applyAgentEdit(edit, snapshot.content);
  if (!result.ok) throw new AgentEditFailure(result.message);
  if (!writeLiveRoomChange(doc, snapshot, result.content)) throw new DriveFailure("invalid", 400);
  const spec = editableKindSpec(edit.kind);
  if (!spec?.content.safeParse(readLiveRoom(doc)?.content).success) throw new DriveFailure("invalid", 400);
}

export async function applyAgentInput(
  doc: Y.Doc,
  base: VersionText,
  input: AgentRoomInput,
  findPerson?: PersonFinder,
): Promise<void> {
  if (input.edit) {
    if (input.edit.kind !== base.artifactKind) throw new DriveFailure("invalid", 400);
    await applyAgentEditToRoom(doc, input.edit, findPerson);
    return;
  }
  if (input.content === undefined) throw new DriveFailure("invalid", 400);
  applyAgentChange(doc, base, input.content);
}

export async function saveThroughLiveRoom(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  input: AgentRoomInput,
  notifier: DriveNotifier = silentNotifier,
): Promise<AgentRoomSave | null> {
  await requireAccess(sql, caller, itemId, "write");
  const found = await sql.query(
    `SELECT r.identity, r.state, i.current_version FROM document_rooms r
     JOIN items i ON i.id = r.item_id
     WHERE r.item_id = $1 AND r.base_version = i.current_version AND i.trashed_at IS NULL`,
    [itemId],
  );
  if (!found.rows[0]) return null;
  const room = RoomRow.parse(found.rows[0]);
  if (!input.edit && room.current_version !== input.baseVersion) throw new DriveFailure("version_conflict", 409);
  const base = await versionTextOf(sql, store, itemId, room.current_version);
  if (!isRoomArtifactKind(base.artifactKind)) return null;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, room.state);
    await applyAgentInput(doc, base, input, directoryPersonFinder(sql));
    if (input.dryRun) return { saved: false };
    const result = await writeRoomVersion(sql, store, {
      itemId,
      identity: room.identity,
      baseVersion: room.current_version,
      author: caller,
      ...(input.model ? { madeByModel: input.model } : {}),
      ...roomContentOf(doc),
      state: Y.encodeStateAsUpdate(doc),
    });
    const failure = failureOf(result);
    if (failure) throw failure;
    if (result?.kind !== "saved") return { saved: false };
    await notifyDocumentMentions(sql, notifier, caller, {
      itemId,
      version: result.version,
      manifest: result.manifest,
      mentions: result.mentions,
    });
    return { saved: true };
  } finally {
    doc.destroy();
  }
}
