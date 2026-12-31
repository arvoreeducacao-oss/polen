import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  drivePageTabs,
  drivePageTrail,
  DriveManifest,
  canDo,
  maxDriveAnswerChars,
  maxImageAttachmentBytes,
  modelImageType,
  type DriveAnswerImage,
  type DriveAnswerRead,
  type DriveAnswerReadQuery,
  type DriveAnswerSearchQuery,
  type ArtifactKind,
  type DriveAnswerStatus,
  type DriveBlobRef,
  type DriveSearchResult,
} from "@polen/shared";
import { readPolicy } from "./admin.ts";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore, StoredBlob } from "./blob-store.ts";
import { DriveFailure, ItemRow, accessOf, requireAccess, selectItemWithAccess, toDriveItem } from "./items.ts";
import { readablePaths, searchDrive } from "./search.ts";
import { blobReading, isIndexableBlob, maxIndexedBlobBytes } from "./search-text.ts";

const maxAnswerTextChars = 400_000;
const maxFindMatches = 30;
const findBefore = 300;
const findAfter = 700;

type Reading = { text: string; source: string | null; hidesCode: boolean };
const maxListedChildren = 200;

const VersionRow = z.object({ manifest: z.unknown() });

async function requireAiReading(sql: Sql): Promise<void> {
  if (!(await readPolicy(sql)).aiReadsDrive) throw new DriveFailure("ai_reading_off", 403);
}

export async function answerStatus(sql: Sql): Promise<DriveAnswerStatus> {
  return { enabled: (await readPolicy(sql)).aiReadsDrive };
}

export async function answerSearch(
  sql: Sql,
  caller: DriveCaller,
  query: DriveAnswerSearchQuery,
): Promise<DriveSearchResult[]> {
  await requireAiReading(sql);
  return searchDrive(sql, caller, { q: query.q, kinds: query.kinds, limit: query.limit });
}

async function blobAsReading(
  blobs: BlobStore,
  ref: DriveBlobRef,
  artifactKind: ArtifactKind | null = null,
): Promise<Reading> {
  if (!isIndexableBlob(ref))
    return { text: `[${ref.name} (${ref.mediaType}) cannot be read as text.]`, source: null, hidesCode: false };
  const stored = await blobs.get(ref.sha256);
  if (!stored || stored.size > maxIndexedBlobBytes) {
    await stored?.body.cancel();
    return { text: `[${ref.name} could not be read.]`, source: null, hidesCode: false };
  }
  return blobReading(ref, new Uint8Array(await new Response(stored.body).arrayBuffer()), artifactKind);
}

async function blobAsText(blobs: BlobStore, ref: DriveBlobRef): Promise<string> {
  return (await blobAsReading(blobs, ref)).text;
}

async function manifestAsText(blobs: BlobStore, manifest: DriveManifest): Promise<string> {
  switch (manifest.kind) {
    case "conversation":
      return manifest.messages.map((message) => `${message.role}: ${message.text}`).join("\n\n");
    case "project": {
      const files = manifest.files.map((file) => file.name).join(", ");
      return [
        manifest.description && `Description: ${manifest.description}`,
        manifest.instructions && `Instructions:\n${manifest.instructions}`,
        files && `Files: ${files}`,
      ]
        .filter(Boolean)
        .join("\n\n");
    }
    case "artifact":
    case "file":
      return (await manifestReading(blobs, manifest)).text;
    case "page": {
      const parts: string[] = [];
      for (const tab of drivePageTabs) {
        const latest = drivePageTrail(manifest, tab).at(-1);
        if (!latest) continue;
        const body =
          latest.content.type === "link"
            ? `${latest.content.title}: ${latest.content.url}`
            : await blobAsText(blobs, latest.content.blob);
        parts.push(`## ${tab} (v${latest.number}${latest.label ? `, ${latest.label}` : ""})\n${body}`);
      }
      return parts.join("\n\n");
    }
  }
}

async function manifestReading(blobs: BlobStore, manifest: DriveManifest): Promise<Reading> {
  if (manifest.kind === "artifact") return blobAsReading(blobs, manifest.content, manifest.artifactKind);
  if (manifest.kind === "file") return blobAsReading(blobs, manifest.blob);
  return { text: await manifestAsText(blobs, manifest), source: null, hidesCode: false };
}

export function findPassages(body: string, find: string): { text: string; matches: number } {
  const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const windows: { start: number; end: number }[] = [];
  let matches = 0;
  for (const match of body.matchAll(pattern)) {
    matches += 1;
    if (windows.length >= maxFindMatches) continue;
    const start = Math.max(0, match.index - findBefore);
    const end = Math.min(body.length, match.index + match[0].length + findAfter);
    const last = windows.at(-1);
    if (last && start <= last.end) last.end = end;
    else windows.push({ start, end });
  }
  const parts: string[] = [];
  let length = 0;
  for (const { start, end } of windows) {
    const part = `[at ${start}]\n${body.slice(start, end)}`;
    if (length + part.length + 2 > maxDriveAnswerChars) break;
    parts.push(part);
    length += part.length + 2;
  }
  return { text: parts.join("\n\n"), matches };
}

async function folderAsText(sql: Sql, caller: DriveCaller, folderId: string): Promise<string> {
  const children = await sql.query(
    `${selectItemWithAccess} WHERE i.parent_id = $2 AND i.trashed_at IS NULL ORDER BY i.kind = 'folder' DESC, i.title LIMIT $3`,
    [caller.personId, folderId, maxListedChildren],
  );
  const lines = children.rows
    .map((raw) => ItemRow.parse(raw))
    .filter((row) => canDo(accessOf(row), "read", row.kind))
    .map((row) => `- ${row.title} (${row.kind}, drive:${row.id})`);
  return lines.length > 0
    ? `This folder holds:\n${lines.join("\n")}`
    : "This folder is empty, or holds nothing you can open.";
}

async function currentManifest(sql: Sql, row: { id: string; current_version: number }): Promise<DriveManifest | null> {
  const version = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
    row.id,
    row.current_version,
  ]);
  const parsed = version.rows[0] ? DriveManifest.safeParse(VersionRow.parse(version.rows[0]).manifest) : null;
  return parsed?.success ? parsed.data : null;
}

function imageOf(manifest: DriveManifest | null): { ref: DriveBlobRef; mediaType: string } | null {
  if (manifest?.kind !== "file") return null;
  const mediaType = modelImageType(manifest.blob.mediaType);
  return mediaType ? { ref: manifest.blob, mediaType } : null;
}

export async function answerRead(
  sql: Sql,
  blobs: BlobStore,
  caller: DriveCaller,
  itemId: string,
  query: DriveAnswerReadQuery,
): Promise<DriveAnswerRead> {
  await requireAiReading(sql);
  const row = await requireAccess(sql, caller, itemId, "read");
  let reading: Reading;
  let image: DriveAnswerImage | null = null;
  if (row.kind === "folder") {
    reading = { text: await folderAsText(sql, caller, row.id), source: null, hidesCode: false };
  } else {
    const manifest = await currentManifest(sql, row);
    reading = manifest ? await manifestReading(blobs, manifest) : { text: "", source: null, hidesCode: false };
    const found = imageOf(manifest);
    image = found ? { mediaType: found.mediaType, size: found.ref.size } : null;
  }
  const view = query.view === "source" && reading.source !== null ? "source" : "text";
  const body =
    view === "source" && reading.source !== null ? reading.source : reading.text.slice(0, maxAnswerTextChars);
  const found = query.find ? findPassages(body, query.find) : null;
  const start = found ? 0 : Math.min(query.offset, body.length);
  const paths = await readablePaths(sql, caller, [row.id]);
  await appendAudit(sql, {
    actorId: caller.personId,
    deviceId: caller.deviceId,
    action: "item.read_by_ai",
    itemId: row.id,
    details: {
      version: row.current_version,
      offset: start,
      ...(view === "source" ? { view } : {}),
      ...(query.find ? { find: true } : {}),
    },
  });
  return {
    item: toDriveItem(row),
    path: paths.get(row.id) ?? [],
    text: found ? found.text : body.slice(start, start + maxDriveAnswerChars),
    offset: start,
    total: body.length,
    image,
    view,
    sourceTotal: view === "text" && reading.hidesCode && reading.source !== null ? reading.source.length : null,
    matches: found ? found.matches : null,
  };
}

export async function answerImage(
  sql: Sql,
  blobs: BlobStore,
  caller: DriveCaller,
  itemId: string,
): Promise<{ mediaType: string; blob: StoredBlob }> {
  await requireAiReading(sql);
  const row = await requireAccess(sql, caller, itemId, "read");
  const found = row.kind === "folder" ? null : imageOf(await currentManifest(sql, row));
  if (!found) throw new DriveFailure("not_found", 404);
  if (found.ref.size > maxImageAttachmentBytes) throw new DriveFailure("value_too_large", 413);
  const blob = await blobs.get(found.ref.sha256);
  if (!blob) throw new DriveFailure("not_found", 404);
  await appendAudit(sql, {
    actorId: caller.personId,
    deviceId: caller.deviceId,
    action: "item.read_by_ai",
    itemId: row.id,
    details: { version: row.current_version, image: true },
  });
  return { mediaType: found.mediaType, blob };
}
