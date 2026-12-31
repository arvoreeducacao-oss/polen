import { z } from "zod";
import {
  DocumentContent,
  DriveManifest,
  DrivePageManifest,
  canDo,
  documentBlockText,
  type DriveBlobRef,
  maxSlackPreviewPathSegments,
  maxSlackPreviewSummaryChars,
  type DriveSlackAccessAnswer,
  type DriveSlackAccessRequest,
  type DriveSlackGrantAnswer,
  type DriveSlackGrantRequest,
  type DriveSlackMissingPerson,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { inAllowedDomain, type DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure, accessOf, loadItem, peopleWithoutAccess, type ItemRow } from "./items.ts";
import { silentNotifier } from "./notify.ts";
import { driveItemIdOfUrl } from "./page-document.ts";
import { bodyOf } from "./search.ts";
import { maxIndexedBlobBytes, visibleText } from "./search-text.ts";
import { mayShare, setGrant } from "./sharing.ts";
import { slackPreviewSourceOf, type SlackPreviewImages } from "./slack-preview-image.ts";

export const slackDeviceId = "service:slack";

const PersonRow = z.object({ id: z.string(), email: z.string(), name: z.string().nullable() });
type PersonRow = z.infer<typeof PersonRow>;

const AncestorRow = z.object({ id: z.string(), title: z.string() });
const ManifestRow = z.object({ manifest: z.unknown() });

async function activePeople(sql: Sql, emails: readonly string[]): Promise<PersonRow[]> {
  if (emails.length === 0) return [];
  const found = await sql.query(
    `SELECT id, email, name FROM people
     WHERE lower(email) = ANY($1::text[]) AND active AND NOT is_agent
     ORDER BY lower(COALESCE(name, email))`,
    [[...new Set(emails.map((email) => email.toLowerCase()))]],
  );
  return found.rows.map((raw) => PersonRow.parse(raw));
}

async function readable(sql: Sql, personId: string, itemId: string): Promise<ItemRow | null> {
  const row = await loadItem(sql, personId, itemId);
  if (!row || row.trashed_at || !canDo(accessOf(row), "read", row.kind)) return null;
  return row;
}

type MemberAccess = {
  people: PersonRow[];
  missing: PersonRow[];
  unknownEmails: string[];
  withoutByItem: Map<string, Set<string>>;
};

async function memberAccess(
  sql: Sql,
  sharer: PersonRow,
  input: DriveSlackAccessRequest,
  itemIds: readonly string[],
): Promise<MemberAccess> {
  const found = await activePeople(sql, input.memberEmails);
  const people = found.filter((person) => person.id !== sharer.id);
  const personIds = people.map((person) => person.id);
  const withoutByItem = new Map<string, Set<string>>();
  for (const itemId of itemIds) withoutByItem.set(itemId, await peopleWithoutAccess(sql, itemId, personIds));
  const without = new Set([...withoutByItem.values()].flatMap((ids) => [...ids]));
  const knownEmails = new Set(found.map((person) => person.email.toLowerCase()));
  return {
    people,
    missing: people.filter((person) => without.has(person.id)),
    unknownEmails: [...new Set(input.memberEmails)].filter((email) => !knownEmails.has(email)),
    withoutByItem,
  };
}

async function pageDocumentRow(
  sql: Sql,
  sharerId: string,
  row: ItemRow,
  publicUrl: string | null,
): Promise<ItemRow | "unreadable" | null> {
  if (row.kind !== "page" || !publicUrl) return null;
  const page = DrivePageManifest.safeParse(await manifestOf(sql, row.id, row.current_version));
  const latest = page.success ? page.data.tabs.document?.at(-1) : undefined;
  if (latest?.content.type !== "link") return null;
  const linkedId = driveItemIdOfUrl(latest.content.url, publicUrl);
  if (!linkedId) return null;
  const linked = await readable(sql, sharerId, linkedId);
  if (!linked) return "unreadable";
  const manifest = DriveManifest.safeParse(await manifestOf(sql, linked.id, linked.current_version));
  return manifest.success && manifest.data.kind === "artifact" && manifest.data.artifactKind === "document"
    ? linked
    : null;
}

async function folderPathEveryoneCanOpen(sql: Sql, itemId: string, personIds: readonly string[]): Promise<string[]> {
  const above = await sql.query(
    `SELECT p.id, p.title FROM item_ancestors a JOIN items p ON p.id = a.ancestor_id
     WHERE a.item_id = $1 AND a.depth > 0 ORDER BY a.depth LIMIT $2`,
    [itemId, maxSlackPreviewPathSegments],
  );
  const titles: string[] = [];
  for (const raw of above.rows) {
    const folder = AncestorRow.parse(raw);
    if ((await peopleWithoutAccess(sql, folder.id, personIds)).size > 0) break;
    titles.unshift(folder.title);
  }
  return titles;
}

function withoutLeadingTitle(text: string, title: string): string {
  const wanted = title.trim().toLowerCase();
  if (!wanted) return text;
  let rest = text;
  for (let pass = 0; pass < 2; pass += 1) {
    const after = rest.slice(wanted.length);
    if (rest.slice(0, wanted.length).toLowerCase() !== wanted || /^[\p{L}\p{N}]/u.test(after)) break;
    rest = after.replace(/^[\s\-–—:|·.]+/, "");
  }
  return rest;
}

export function previewSummary(text: string, title: string): string | undefined {
  const rest = withoutLeadingTitle(text.replace(/\s+/g, " ").trim(), title);
  const chars = Array.from(rest);
  if (chars.length === 0) return undefined;
  if (chars.length <= maxSlackPreviewSummaryChars) return rest;
  const head = chars.slice(0, maxSlackPreviewSummaryChars).join("");
  const endsOnWord = chars[maxSlackPreviewSummaryChars] === " ";
  const lastSpace = head.lastIndexOf(" ");
  const cut = endsOnWord || lastSpace <= 0 ? head : head.slice(0, lastSpace);
  return `${cut.replace(/[\s.,;:!?\-–—]+$/, "")}…`;
}

async function manifestOf(sql: Sql, itemId: string, version: number): Promise<unknown> {
  const result = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [itemId, version]);
  return result.rows[0] ? ManifestRow.parse(result.rows[0]).manifest : undefined;
}

async function blobSource(blobs: BlobStore, ref: DriveBlobRef): Promise<string | null> {
  if (ref.size > maxIndexedBlobBytes) return null;
  try {
    const stored = await blobs.get(ref.sha256);
    if (!stored) return null;
    if (stored.size > maxIndexedBlobBytes) {
      await stored.body.cancel();
      return null;
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(await new Response(stored.body).arrayBuffer());
  } catch {
    return null;
  }
}

function firstDocumentParagraph(source: string): string | null {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return null;
  }
  const parsed = DocumentContent.safeParse(json);
  if (!parsed.success) return null;
  for (const block of parsed.data.blocks) {
    if (block.type !== "paragraph") continue;
    const text = documentBlockText(block).trim();
    if (text) return text;
  }
  return null;
}

function firstHtmlParagraph(source: string): string | null {
  const shown = source
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  for (const match of shown.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)) {
    const text = visibleText(match[1] ?? "").trim();
    if (text) return text;
  }
  return null;
}

async function leadParagraph(blobs: BlobStore, manifest: unknown): Promise<string | null> {
  const parsed = DriveManifest.safeParse(manifest);
  if (!parsed.success) return null;
  if (parsed.data.kind === "artifact") {
    const source = await blobSource(blobs, parsed.data.content);
    if (source === null) return null;
    if (parsed.data.artifactKind === "document") return firstDocumentParagraph(source);
    if (parsed.data.artifactKind === "html") return firstHtmlParagraph(source);
    return null;
  }
  if (parsed.data.kind !== "page") return null;
  const latest = parsed.data.tabs.document?.at(-1);
  if (!latest || latest.content.type !== "html") return null;
  const source = await blobSource(blobs, latest.content.blob);
  return source === null ? null : firstHtmlParagraph(source);
}

async function summaryOf(blobs: BlobStore, manifest: unknown, title: string): Promise<string | undefined> {
  const lead = await leadParagraph(blobs, manifest);
  const leadSummary = lead ? previewSummary(lead, title) : undefined;
  if (leadSummary) return leadSummary;
  const page = DrivePageManifest.safeParse(manifest);
  if (!page.success) return previewSummary(await bodyOf(blobs, manifest), title);
  const latest = page.data.tabs.document?.at(-1);
  if (!latest) return undefined;
  return previewSummary(await bodyOf(blobs, { kind: "page", tabs: { document: [latest] } }), title);
}

async function itemSummary(
  sql: Sql,
  blobs: BlobStore,
  row: ItemRow,
  pageDocument: ItemRow | null,
): Promise<string | undefined> {
  const manifest = await manifestOf(sql, row.id, row.current_version);
  if (manifest === undefined) return undefined;
  const page = DrivePageManifest.safeParse(manifest);
  if (!page.success) return summaryOf(blobs, manifest, row.title);
  const latest = page.data.tabs.document?.at(-1);
  if (!latest) return undefined;
  if (latest.content.type !== "link") return summaryOf(blobs, manifest, row.title);
  if (!pageDocument) return undefined;
  return summaryOf(blobs, await manifestOf(sql, pageDocument.id, pageDocument.current_version), row.title);
}

async function previewImageUrl(sql: Sql, images: SlackPreviewImages, row: ItemRow): Promise<string | undefined> {
  const source = slackPreviewSourceOf(await manifestOf(sql, row.id, row.current_version), row.id, row.current_version);
  return source ? images.urlFor(source) : undefined;
}

function callerOf(person: PersonRow): DriveCaller {
  return { personId: person.id, email: person.email.toLowerCase(), name: person.name, deviceId: slackDeviceId };
}

export async function slackLinkAccess(
  sql: Sql,
  blobs: BlobStore,
  input: DriveSlackAccessRequest,
  publicUrl: string | null = null,
  allowedDomains: readonly string[] = [],
  images: SlackPreviewImages | null = null,
): Promise<DriveSlackAccessAnswer> {
  const [sharer] = await activePeople(sql, [input.sharerEmail]);
  if (!sharer) return { found: false };
  const row = await readable(sql, sharer.id, input.itemId);
  if (!row) return { found: false };
  const linkedDocument = await pageDocumentRow(sql, sharer.id, row, publicUrl);
  const pageDocument = linkedDocument === "unreadable" ? null : linkedDocument;
  const access = await memberAccess(sql, sharer, input, [row.id, ...(pageDocument ? [pageDocument.id] : [])]);
  const everyoneCanOpen =
    access.missing.length === 0 && access.unknownEmails.every((email) => inAllowedDomain(email, allowedDomains));
  const personIds = [sharer.id, ...access.people.map((person) => person.id)];
  const path = everyoneCanOpen ? await folderPathEveryoneCanOpen(sql, input.itemId, personIds) : [];
  const summary = everyoneCanOpen ? await itemSummary(sql, blobs, row, pageDocument) : undefined;
  const image = everyoneCanOpen && images ? await previewImageUrl(sql, images, pageDocument ?? row) : undefined;
  return {
    found: true,
    title: row.title,
    kind: row.kind,
    mayShare:
      linkedDocument !== "unreadable" &&
      (await mayShare(sql, row)) &&
      (!pageDocument || (await mayShare(sql, pageDocument))),
    missing: access.missing.map((person): DriveSlackMissingPerson => ({ email: person.email, name: person.name })),
    everyoneCanOpen,
    ...(row.status ? { status: row.status } : {}),
    ...(path.length > 0 ? { path } : {}),
    ...(summary ? { summary } : {}),
    ...(image ? { image } : {}),
  };
}

export async function slackLinkGrant(
  sql: Sql,
  input: DriveSlackGrantRequest,
  publicUrl: string | null = null,
): Promise<DriveSlackGrantAnswer> {
  const [sharer] = await activePeople(sql, [input.sharerEmail]);
  if (!sharer) return { ok: false, error: "not_found" };
  const row = await readable(sql, sharer.id, input.itemId);
  if (!row) return { ok: false, error: "not_found" };
  const pageDocument = await pageDocumentRow(sql, sharer.id, row, publicUrl);
  if (pageDocument === "unreadable") return { ok: false, error: "forbidden" };
  const items = [row, ...(pageDocument ? [pageDocument] : [])];
  for (const item of items) if (!(await mayShare(sql, item))) return { ok: false, error: "forbidden" };
  const caller = callerOf(sharer);
  const access = await memberAccess(
    sql,
    sharer,
    input,
    items.map((item) => item.id),
  );
  let granted = 0;
  for (const person of access.missing) {
    try {
      await sql.transaction(async (tx) => {
        for (const item of items) {
          if (!access.withoutByItem.get(item.id)?.has(person.id)) continue;
          await setGrant(
            tx,
            caller,
            item.id,
            { principal: { kind: "person", id: person.id }, role: input.role },
            silentNotifier,
          );
        }
      });
      granted += 1;
    } catch (error) {
      if (!(error instanceof DriveFailure)) throw error;
      if (error.code === "forbidden" || error.code === "not_found") return { ok: false, error: error.code };
    }
  }
  return { ok: true, title: row.title, granted };
}
