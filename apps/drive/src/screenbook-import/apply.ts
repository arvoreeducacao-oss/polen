import { createHash } from "node:crypto";
import { z } from "zod";
import {
  DriveScreenAnchor,
  maxDriveCommentImages,
  maxDriveTitleLength,
  screenKeyOf,
  type DriveCommentImageType,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { appendAudit } from "../audit.ts";
import { newDriveId, type DriveCaller } from "../auth.ts";
import type { BlobStore } from "../blob-store.ts";
import { lockBlob } from "../blobs.ts";
import { insertItem } from "../items.ts";
import { importCanvas, type CanvasImportResult } from "./canvas.ts";
import type { PlannedComment, ProductPlan } from "./plan.ts";
import type { ScreenbookStore, StoredObject } from "./store.ts";

export type ImportPeople = ReadonlyMap<string, string>;

export async function peopleFromEmails(sql: Sql, authors: Record<string, string>): Promise<ImportPeople> {
  const emails = [...new Set(Object.values(authors).map((email) => email.toLowerCase()))];
  if (emails.length === 0) return new Map();
  const found = await sql.query<{ id: string; email: string }>(
    "SELECT id, lower(email) AS email FROM people WHERE lower(email) = ANY($1::text[])",
    [emails],
  );
  const byEmail = new Map(found.rows.map((row) => [row.email, row.id]));
  const people = new Map<string, string>();
  for (const [label, email] of Object.entries(authors)) {
    const id = byEmail.get(email.toLowerCase());
    if (id) people.set(label.toLowerCase(), id);
  }
  return people;
}

export type ImportResult = {
  product: string;
  replaced: number;
  folderId: string;
  fileId: string;
  proposals: number;
  screens: number;
  versions: number;
  parts: number;
  links: number;
  stickies: number;
  comments: number;
  canvas: CanvasImportResult;
  skipped: string[];
};

type Context = {
  tx: Sql;
  source: ScreenbookStore;
  blobs: BlobStore;
  importer: DriveCaller;
  people: ImportPeople;
  copied: Map<string, string>;
};

const proposalStatusLabel = {
  draft: "draft",
  "in-review": "in-review",
  decided: "decided",
  delivered: "delivered",
  closed: "closed",
} as const;

function title(text: string): string {
  return text.trim().slice(0, maxDriveTitleLength) || "Untitled";
}

function at(value: string | null | undefined): string {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : new Date(0).toISOString();
}

function personFor(
  context: Context,
  label: string | null,
  login: string | null = null,
): { id: string; legacy: string | null } {
  const found =
    (login ? context.people.get(login.toLowerCase()) : undefined) ??
    (label ? context.people.get(label.toLowerCase()) : undefined);
  return found
    ? { id: found, legacy: null }
    : { id: context.importer.personId, legacy: (label ?? login ?? "unknown").slice(0, 200) };
}

function madeBy(label: string): [string, string | null] {
  return /^(claude|agent)\b/i.test(label) || / via /.test(label)
    ? ["ai", label.split(" ")[0]?.slice(0, 120) || "agent"]
    : ["person", null];
}

function agentAuthor(context: Context, label: string): { id: string; legacy: string | null } {
  const onBehalf = / via (\S+)$/.exec(label)?.[1];
  const person = onBehalf ? context.people.get(onBehalf.toLowerCase()) : undefined;
  return person ? { id: person, legacy: null } : { id: context.importer.personId, legacy: label.slice(0, 200) };
}

async function copyBlob(context: Context, object: StoredObject): Promise<string> {
  const known = context.copied.get(object.key);
  if (known) return known;
  const bytes = await context.source.read(object.key);
  if (!bytes) throw new Error(`${object.key} disappeared from the store`);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await lockBlob(context.tx, sha256);
  const exists = await context.tx.query("SELECT 1 FROM blobs WHERE sha256 = $1", [sha256]);
  if (exists.rows.length === 0) {
    await context.blobs.put(sha256, bytes);
    await context.tx.query("INSERT INTO blobs (sha256, size) VALUES ($1, $2)", [sha256, bytes.byteLength]);
  }
  await context.tx.query(
    `INSERT INTO blob_uploads (sha256, person_id) VALUES ($1, $2)
     ON CONFLICT (sha256, person_id) DO UPDATE SET created_at = now()`,
    [sha256, context.importer.personId],
  );
  context.copied.set(object.key, sha256);
  return sha256;
}

async function setStatus(context: Context, itemId: string, status: keyof typeof proposalStatusLabel): Promise<void> {
  await context.tx.query("UPDATE items SET status = $2, status_label = $2 WHERE id = $1", [
    itemId,
    proposalStatusLabel[status],
  ]);
  await context.tx.query(
    `INSERT INTO item_status_changes (item_id, seq, status, label, previous, reopened, changed_by)
     VALUES ($1, 1, $2, $2, NULL, false, $3)`,
    [itemId, proposalStatusLabel[status], context.importer.personId],
  );
}

const PreviousImport = z.object({ folder_id: z.string() });
const SubtreeRow = z.object({ id: z.string() });

async function removePreviousImport(tx: Sql, product: string): Promise<number> {
  const found = await tx.query("SELECT folder_id FROM screenbook_imports WHERE product = $1 FOR UPDATE", [product]);
  const row = found.rows[0];
  if (!row) return 0;
  const folderId = PreviousImport.parse(row).folder_id;
  const subtree = await tx.query("SELECT item_id AS id FROM item_ancestors WHERE ancestor_id = $1", [folderId]);
  const ids = [...new Set([folderId, ...subtree.rows.map((raw) => SubtreeRow.parse(raw).id)])];
  for (const table of ["access_requests", "grants", "version_blobs", "versions", "item_ancestors"]) {
    await tx.query(`DELETE FROM ${table} WHERE item_id = ANY($1::text[])`, [ids]);
  }
  await tx.query("DELETE FROM items WHERE id = ANY($1::text[])", [ids]);
  return ids.length;
}

export async function importProduct(
  sql: Sql,
  input: {
    source: ScreenbookStore;
    blobs: BlobStore;
    importer: DriveCaller;
    parentId: string | null;
    people: ImportPeople;
  },
  plan: ProductPlan,
): Promise<ImportResult> {
  return sql.transaction(async (tx) => {
    const replaced = await removePreviousImport(tx, plan.product);
    const context: Context = {
      tx,
      source: input.source,
      blobs: input.blobs,
      importer: input.importer,
      people: input.people,
      copied: new Map(),
    };
    const skipped: string[] = [];

    const folderId = await insertItem(tx, input.importer, {
      kind: "folder",
      title: title(plan.title),
      parentId: input.parentId,
    });
    const fileId = await insertItem(tx, input.importer, {
      kind: "screens",
      title: title(plan.title),
      parentId: folderId,
    });
    const sectionKeys = new Map(plan.sections.map((section) => [section.key, section]));
    for (const screen of plan.screens) {
      const key = screenKeyOf(screen.section);
      if (key && !sectionKeys.has(key)) sectionKeys.set(key, { key, name: screen.section });
    }
    await tx.query("INSERT INTO screens_files (item_id, head_html, sections, next_number) VALUES ($1, $2, $3, $4)", [
      fileId,
      plan.headHtml,
      JSON.stringify([...sectionKeys.values()]),
      Math.max(0, ...plan.screens.map((screen) => screen.number)) + 1,
    ]);

    const proposalIds = new Map<string, string>();
    for (const proposal of plan.proposals) {
      const key = screenKeyOf(proposal.key);
      if (!key) {
        skipped.push(`proposal ${proposal.key}: its id cannot become a key`);
        continue;
      }
      const id = await insertItem(tx, input.importer, {
        kind: "screens",
        title: title(proposal.title),
        parentId: fileId,
        parentKind: "screens",
      });
      const owner = personFor(context, proposal.createdBy);
      await tx.query("UPDATE items SET owner_id = $2, created_at = $3, updated_at = $3 WHERE id = $1", [
        id,
        owner.id,
        at(proposal.createdAt),
      ]);
      await tx.query("INSERT INTO screens_files (item_id, proposal_of, proposal_key) VALUES ($1, $2, $3)", [
        id,
        fileId,
        key,
      ]);
      await setStatus(context, id, proposal.status);
      proposalIds.set(proposal.key, id);
    }

    const screenIds = new Map<string, string>();
    let versions = 0;
    for (const screen of plan.screens) {
      const id = newDriveId();
      screenIds.set(screen.key, id);
      const archivedBy = screen.archived ? personFor(context, screen.archived.author) : null;
      const official =
        screen.officialVersion !== null && screen.versions.some((version) => version.number === screen.officialVersion)
          ? screen.officialVersion
          : null;
      await tx.query(
        `INSERT INTO screens (id, file_id, key, number, name, section, position, route, variant_of, replaces, official_version,
           latest_version, born_in, archived_at, archived_by, archived_reason, replaced_by, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $19)`,
        [
          id,
          fileId,
          screen.key,
          screen.number,
          title(screen.name),
          screenKeyOf(screen.section) || "screens",
          screen.position,
          screen.route,
          screen.variantOf,
          screen.replaces,
          official,
          Math.max(...screen.versions.map((version) => version.number)),
          screen.bornIn ? (proposalIds.get(screen.bornIn) ?? null) : null,
          screen.archived ? at(screen.archived.at) : null,
          archivedBy?.id ?? null,
          screen.archived?.reason ?? null,
          screen.archived?.replacedBy ?? null,
          input.importer.personId,
          at(screen.versions[0]?.at),
        ],
      );
      for (const version of screen.versions) {
        if (!version.html) {
          skipped.push(`screen ${screen.key} v${version.number}: no html`);
          continue;
        }
        const html = await copyBlob(context, version.html);
        const shot = version.shot ? await copyBlob(context, version.shot) : null;
        const [kind, model] = madeBy(version.author);
        const author = kind === "ai" ? agentAuthor(context, version.author) : personFor(context, version.author);
        await tx.query(
          `INSERT INTO screen_versions (screen_id, number, proposal_id, html_sha256, shot_sha256, width, height, parts, author_id,
             made_by, made_by_model, legacy_author, created_at, kept_parts)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            id,
            version.number,
            version.proposal ? (proposalIds.get(version.proposal) ?? null) : null,
            html,
            shot,
            Math.max(1, version.width),
            Math.max(1, version.height),
            JSON.stringify(version.parts),
            author.id,
            kind,
            model,
            author.legacy,
            at(version.at),
            JSON.stringify(version.kept),
          ],
        );
        versions += 1;
      }
    }

    for (const proposal of plan.proposals) {
      const proposalId = proposalIds.get(proposal.key);
      if (!proposalId) continue;
      for (const approval of proposal.approvals) {
        const screenId = screenIds.get(approval.screen);
        if (!screenId || approval.version < 1) continue;
        await tx.query(
          `INSERT INTO screen_approvals (proposal_id, screen_id, version, approved_by, approved_at, reason)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
          [
            proposalId,
            screenId,
            approval.version,
            personFor(context, approval.author).id,
            at(approval.at),
            approval.reason?.slice(0, 280) || null,
          ],
        );
      }
    }

    let parts = 0;
    for (const part of plan.entries.parts) {
      for (const version of part.versions) {
        if (!version.html) continue;
        const html = await copyBlob(context, version.html);
        await tx.query(
          `INSERT INTO screen_parts (file_id, name, number, html_sha256, note, author_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            fileId,
            part.name,
            version.number,
            html,
            version.note?.slice(0, 500) || null,
            input.importer.personId,
            at(version.at),
          ],
        );
        parts += 1;
      }
    }

    let links = 0;
    for (const flow of plan.entries.flows) {
      if (!screenIds.has(flow.from) || !screenIds.has(flow.to)) continue;
      await tx.query(
        `INSERT INTO screen_links (file_id, from_key, el, to_key, label, created_by) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT DO NOTHING`,
        [
          fileId,
          flow.from,
          flow.el?.slice(0, 120) ?? "",
          flow.to,
          flow.label?.slice(0, 200) || null,
          input.importer.personId,
        ],
      );
      links += 1;
    }

    let stickies = 0;
    for (const sticky of plan.entries.stickies) {
      if (!sticky.text.trim()) continue;
      await tx.query(
        `INSERT INTO screen_stickies (id, file_id, text, color, section, x, y, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          newDriveId(),
          fileId,
          sticky.text.slice(0, 2000),
          ["yellow", "pink", "green", "blue"].includes(sticky.color ?? "") ? sticky.color : "yellow",
          sticky.section ?? null,
          Math.round(sticky.x),
          Math.round(sticky.y),
          personFor(context, sticky.by ?? null).id,
          at(sticky.at),
        ],
      );
      stickies += 1;
    }

    const comments = await importComments(context, plan, { fileId, screenIds, proposalIds, skipped });
    const canvas = await importCanvas(
      tx,
      fileId,
      plan.canvas,
      { person: (label) => personFor(context, label), agent: (label) => agentAuthor(context, label), madeBy },
      { source: input.source, blobs: input.blobs, importer: input.importer },
      skipped,
    );

    const result: ImportResult = {
      product: plan.product,
      replaced,
      folderId,
      fileId,
      proposals: proposalIds.size,
      screens: screenIds.size,
      versions,
      parts,
      links,
      stickies,
      comments,
      canvas,
      skipped,
    };
    await tx.query(
      "INSERT INTO screenbook_imports (product, folder_id, file_id, imported_by, report) VALUES ($1, $2, $3, $4, $5)",
      [plan.product, folderId, fileId, input.importer.personId, JSON.stringify(result)],
    );
    await appendAudit(tx, {
      actorId: input.importer.personId,
      deviceId: input.importer.deviceId,
      action: "screens.imported",
      itemId: fileId,
      details: {
        product: plan.product,
        screens: result.screens,
        versions: result.versions,
        proposals: result.proposals,
      },
    });
    return result;
  });
}

async function importComments(
  context: Context,
  plan: ProductPlan,
  ids: { fileId: string; screenIds: Map<string, string>; proposalIds: Map<string, string>; skipped: string[] },
): Promise<number> {
  const versionProposal = new Map<string, string | null>();
  for (const screen of plan.screens) {
    for (const version of screen.versions) versionProposal.set(`${screen.key}/v${version.number}`, version.proposal);
  }
  const roots = new Map<string, { id: string; itemId: string }>();
  const ordered = [...plan.entries.comments].sort(
    (a, b) => (a.replyTo ? 1 : 0) - (b.replyTo ? 1 : 0) || a.at.localeCompare(b.at),
  );
  let count = 0;
  for (const entry of ordered) {
    if (!ids.screenIds.has(entry.screen)) {
      ids.skipped.push(`comment ${entry.id}: screen ${entry.screen} is not in the file`);
      continue;
    }
    const parent = entry.replyTo ? roots.get(entry.replyTo) : undefined;
    if (entry.replyTo && !parent) {
      ids.skipped.push(`comment ${entry.id}: its thread is missing`);
      continue;
    }
    const version = Math.max(1, Math.round(entry.version ?? 1));
    const proposalKey = versionProposal.get(`${entry.screen}/v${version}`) ?? null;
    const itemId = parent?.itemId ?? (proposalKey ? (ids.proposalIds.get(proposalKey) ?? ids.fileId) : ids.fileId);
    const anchor = parent ? null : screenAnchor(entry, version);
    const author =
      entry.kind === "agent" || entry.kind === "annotation"
        ? agentAuthor(context, entry.author)
        : personFor(context, entry.author, entry.login ?? null);
    const id = newDriveId();
    await context.tx.query(
      `INSERT INTO comments (id, item_id, parent_id, author_id, body, version, anchor, kind, category, resolved_at, resolved_by,
         legacy_author, created_at, made_by)
       VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        id,
        itemId,
        parent?.id ?? null,
        author.id,
        entry.text.slice(0, 4000) || ((entry.images?.length ?? 0) > 0 ? "" : "(empty)"),
        anchor ? JSON.stringify(anchor) : null,
        entry.kind === "annotation" && !parent ? "note" : "comment",
        entry.kind === "annotation" && !parent ? (entry.category?.slice(0, 40) ?? null) : null,
        entry.resolved && !parent ? at(entry.resolved.at) : null,
        entry.resolved && !parent ? personFor(context, entry.resolved.by ?? null).id : null,
        author.legacy,
        at(entry.at),
        entry.kind === "agent" || entry.kind === "annotation" ? "ai" : "person",
      ],
    );
    if (!entry.replyTo) roots.set(entry.id, { id, itemId });
    await importCommentImages(context, plan.product, entry, id, ids.skipped);
    count += 1;
  }
  return count;
}

const commentImageTypes: Record<string, DriveCommentImageType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

async function importCommentImages(
  context: Context,
  product: string,
  entry: PlannedComment,
  commentId: string,
  skipped: string[],
): Promise<void> {
  const images = entry.images ?? [];
  if (images.length > maxDriveCommentImages) {
    skipped.push(`comment ${entry.id}: ${images.length - maxDriveCommentImages} image(s) over the limit not carried`);
  }
  let position = 0;
  for (const image of images.slice(0, maxDriveCommentImages)) {
    const mediaType = commentImageTypes[image.file.split(".").pop()?.toLowerCase() ?? ""];
    if (!mediaType || !/^[\w-]+\.\w+$/.test(image.file)) {
      skipped.push(`comment ${entry.id}: image ${image.file} is not a picture the Drive keeps`);
      continue;
    }
    const sha256 = await copyBlob(context, {
      key: `${product}/attachments/${entry.screen}/${image.file}`,
      size: 0,
    }).catch(() => null);
    if (!sha256) {
      skipped.push(`comment ${entry.id}: image ${image.file} is missing from the store`);
      continue;
    }
    await context.tx.query(
      "INSERT INTO comment_images (comment_id, position, sha256, media_type) VALUES ($1, $2, $3, $4)",
      [commentId, position, sha256, mediaType],
    );
    position += 1;
  }
}

function screenAnchor(entry: PlannedComment, version: number) {
  const els = (entry.els ?? (entry.el ? [entry.el] : []))
    .map((el) => el.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 20);
  const candidate = {
    screen: entry.screen,
    version,
    ...(els.length > 0 ? { els } : {}),
    ...(entry.point
      ? { point: { x: Math.min(1, Math.max(0, entry.point.x)), y: Math.min(1, Math.max(0, entry.point.y)) } }
      : {}),
  };
  const parsed = DriveScreenAnchor.safeParse(candidate);
  return parsed.success ? parsed.data : { screen: entry.screen, version };
}
