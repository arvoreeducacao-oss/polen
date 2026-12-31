import { z } from "zod";
import { DriveCommentAnchor, DriveScreenAnchor, ScreenPartPins, screenKeyOf, screenPersonHandle } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure } from "./items.ts";
import { StoredPicture } from "./readers.ts";
import { viewerPages, type ViewerPage } from "./screen-pages.ts";
import { outdatedScreens, partUsageOfFile } from "./screen-components.ts";
import { openFile } from "./screens.ts";

const ViewerScreenRow = z.object({
  id: z.string(),
  key: z.string(),
  number: z.coerce.number().int(),
  name: z.string(),
  section: z.string(),
  route: z.string().nullable(),
  variant_of: z.string().nullable(),
  replaces: z.string().nullable(),
  official_version: z.coerce.number().int().nullable(),
  latest_version: z.coerce.number().int(),
  born_in: z.string().nullable(),
  archived_at: z.coerce.date().nullable(),
  archived_by_name: z.string().nullable(),
  archived_reason: z.string().nullable(),
  replaced_by: z.string().nullable(),
});

const ViewerVersionRow = z.object({
  screen_id: z.string(),
  number: z.coerce.number().int(),
  proposal_key: z.string().nullable(),
  html_sha256: z.string(),
  width: z.coerce.number().int(),
  height: z.coerce.number().int(),
  parts: ScreenPartPins,
  author_id: z.string(),
  author_name: z.string().nullable(),
  created_at: z.coerce.date(),
});

const ViewerProposalRow = z.object({
  id: z.string(),
  proposal_key: z.string(),
  title: z.string(),
  status: z.string().nullable(),
  owner_name: z.string().nullable(),
  created_at: z.coerce.date(),
});

const ViewerApprovalRow = z.object({
  proposal_id: z.string(),
  key: z.string(),
  version: z.coerce.number().int(),
  replaced_version: z.coerce.number().int().nullable(),
  approver: z.string().nullable(),
  approved_at: z.coerce.date(),
  reason: z.string().nullable(),
});

const ViewerCommentRow = z.object({
  id: z.string(),
  item_id: z.string(),
  parent_id: z.string().nullable(),
  author_id: z.string(),
  legacy_author: z.string().nullable(),
  author_name: z.string().nullable(),
  author_email: z.string().nullable(),
  made_by: z.enum(["person", "ai"]),
  body: z.string().nullable(),
  anchor: z.unknown().nullable(),
  kind: z.enum(["comment", "note"]),
  category: z.string().nullable(),
  resolved_at: z.coerce.date().nullable(),
  resolver: z.string().nullable(),
  created_at: z.coerce.date(),
  edited_at: z.coerce.date().nullable(),
  images: z.array(z.object({ position: z.number().int(), mediaType: z.string() })).nullable(),
});

const ViewerPartRow = z.object({ name: z.string(), number: z.coerce.number().int(), html_sha256: z.string() });

type ViewerVersion = z.infer<typeof ViewerVersionRow>;

export type ViewerMeta = {
  id: string;
  name: string;
  section: string;
  route: string | null;
  official: number | null;
  number: number;
  variantOf?: string;
  replaces?: string;
  versions: {
    v: number;
    proposal: string | null;
    at: string;
    by: string;
    width: number;
    height: number;
    parts?: Record<string, number>;
  }[];
};

export type ViewerNote = {
  id: string;
  item: string;
  screen: string;
  el: string | null;
  els: string[] | null;
  point: { x: number; y: number } | null;
  version: number;
  author: string;
  login: string;
  kind: "human" | "agent" | "annotation";
  category?: string;
  text: string;
  replyTo: string | null;
  at: string;
  edited?: string;
  images?: { file: string }[];
  resolved?: { by: string; at: string };
};

export type ViewerOverview = {
  project: {
    name: string;
    sections: { id: string; name: string; screens: string[] }[];
    pages?: ViewerPage[];
    head?: string;
  };
  screens: ViewerMeta[];
  archived: {
    id: string;
    name: string;
    number: number;
    version: number;
    by: string | null;
    at: string;
    reason: string | null;
    replacedBy: string | null;
  }[];
  proposals: {
    id: string;
    title: string;
    status: "open" | "approved" | "archived";
    createdBy: string | null;
    createdAt: string;
    screens: Record<string, number>;
    approved: Record<string, { by: string | null; at: string; replaced: number | null; reason?: string }>;
  }[];
  flows: { from: string; el: string | null; to: string; label: string | null }[];
  pending: never[];
  waiting: never[];
  comments: Record<string, number>;
  annotations: Record<string, number>;
  notes: ViewerNote[];
  parts: string[];
  components: { id: string; latest: number }[];
  outdated: Record<string, { part: string; shown: number; latest: number }[]>;
  shares: never[];
  stickies: {
    id: string;
    text: string;
    color: string;
    page: null;
    section: string | null;
    x: number;
    y: number;
    by: string;
    login: string;
    at: string;
  }[];
};

const viewerStatus: Record<string, "open" | "approved" | "archived"> = { delivered: "approved", closed: "archived" };

function viewerFile(sql: Sql, caller: DriveCaller, itemId: string) {
  return openFile(sql, caller, itemId, "read");
}

export async function viewerNotesOf(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  screen: string,
): Promise<ViewerNote[]> {
  const { fileId } = await viewerFile(sql, caller, itemId);
  return (await viewerNotes(sql, fileId)).filter((note) => note.screen === screen);
}

async function screenRows(sql: Sql, fileId: string) {
  const result = await sql.query(
    `SELECT s.*, (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = s.archived_by) AS archived_by_name
     FROM screens s WHERE s.file_id = $1 ORDER BY s.position, s.number`,
    [fileId],
  );
  return result.rows.map((raw) => ViewerScreenRow.parse(raw));
}

async function versionRows(sql: Sql, fileId: string): Promise<ViewerVersion[]> {
  const result = await sql.query(
    `SELECT v.screen_id, v.number, f.proposal_key, v.html_sha256, v.width, v.height, v.parts, v.author_id, v.created_at,
       COALESCE(v.legacy_author, (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = v.author_id)) AS author_name
     FROM screen_versions v JOIN screens s ON s.id = v.screen_id
     LEFT JOIN screens_files f ON f.item_id = v.proposal_id
     WHERE s.file_id = $1 ORDER BY v.screen_id, v.number`,
    [fileId],
  );
  return result.rows.map((raw) => ViewerVersionRow.parse(raw));
}

export async function viewerOverview(sql: Sql, caller: DriveCaller, itemId: string): Promise<ViewerOverview> {
  const { item, file, fileId } = await viewerFile(sql, caller, itemId);
  const [screens, versions, pages] = await Promise.all([
    screenRows(sql, fileId),
    versionRows(sql, fileId),
    viewerPages(sql, fileId),
  ]);
  const keyOf = new Map(screens.map((row) => [row.id, row.key]));
  const versionsOf = new Map<string, ViewerVersion[]>();
  for (const version of versions)
    versionsOf.set(version.screen_id, [...(versionsOf.get(version.screen_id) ?? []), version]);

  const metas: ViewerMeta[] = screens.map((row) => ({
    id: row.key,
    name: row.name,
    section: row.section,
    route: row.route,
    official: row.official_version,
    number: row.number,
    ...(row.variant_of ? { variantOf: row.variant_of } : {}),
    ...(row.replaces ? { replaces: row.replaces } : {}),
    versions: (versionsOf.get(row.id) ?? []).map((version) => ({
      v: version.number,
      proposal: version.proposal_key,
      at: version.created_at.toISOString(),
      by: version.author_name ?? "",
      width: version.width,
      height: version.height,
      ...(Object.keys(version.parts).length > 0 ? { parts: version.parts } : {}),
    })),
  }));

  const proposalRows = (
    await sql.query(
      `SELECT i.id, f.proposal_key, i.title, i.status, i.created_at,
         (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = i.owner_id) AS owner_name
       FROM screens_files f JOIN items i ON i.id = f.item_id
       WHERE f.proposal_of = $1 AND i.trashed_at IS NULL ORDER BY i.created_at`,
      [fileId],
    )
  ).rows.map((raw) => ViewerProposalRow.parse(raw));
  const approvals = (
    await sql.query(
      `SELECT a.proposal_id, s.key, a.version, a.replaced_version, a.approved_at, a.reason,
         (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = a.approved_by) AS approver
       FROM screen_approvals a JOIN screens s ON s.id = a.screen_id WHERE s.file_id = $1`,
      [fileId],
    )
  ).rows.map((raw) => ViewerApprovalRow.parse(raw));
  const proposals = proposalRows.map((row) => {
    const drawn: Record<string, number> = {};
    for (const version of versions) {
      const key = keyOf.get(version.screen_id);
      if (key && version.proposal_key === row.proposal_key) drawn[key] = Math.max(drawn[key] ?? 0, version.number);
    }
    const approved: ViewerOverview["proposals"][number]["approved"] = {};
    for (const approval of approvals.filter((entry) => entry.proposal_id === row.id)) {
      approved[approval.key] = {
        by: approval.approver,
        at: approval.approved_at.toISOString(),
        replaced: approval.replaced_version,
        ...(approval.reason ? { reason: approval.reason } : {}),
      };
    }
    return {
      id: row.proposal_key,
      title: row.title,
      status: viewerStatus[row.status ?? ""] ?? "open",
      createdBy: row.owner_name,
      createdAt: row.created_at.toISOString(),
      screens: drawn,
      approved,
    };
  });

  const notes = await viewerNotes(sql, fileId);
  const comments: Record<string, number> = {};
  const annotations: Record<string, number> = {};
  for (const note of notes) {
    if (note.kind === "annotation") annotations[note.screen] = (annotations[note.screen] ?? 0) + 1;
    else if (note.replyTo === null && !note.resolved) comments[note.screen] = (comments[note.screen] ?? 0) + 1;
  }

  const links = (
    await sql.query("SELECT from_key, el, to_key, label FROM screen_links WHERE file_id = $1 ORDER BY created_at", [
      fileId,
    ])
  ).rows as { from_key: string; el: string; to_key: string; label: string | null }[];
  const parts = (
    await sql.query(
      "SELECT name, max(number) AS latest FROM screen_parts WHERE file_id = $1 GROUP BY name ORDER BY name",
      [fileId],
    )
  ).rows as { name: string; latest: number }[];
  const stickies = (
    await sql.query(
      `SELECT s.id, s.text, s.color, s.section, s.x, s.y, s.created_at,
         (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = s.created_by) AS by_name,
         (SELECT p.email FROM people p WHERE p.id = s.created_by) AS by_email
       FROM screen_stickies s WHERE s.file_id = $1 ORDER BY s.created_at`,
      [fileId],
    )
  ).rows as {
    id: string;
    text: string;
    color: string;
    section: string | null;
    x: number;
    y: number;
    created_at: Date;
    by_name: string | null;
    by_email: string | null;
  }[];

  return {
    project: {
      name: item.title,
      sections: [
        ...file.sections,
        ...[...new Set(screens.map((row) => row.section))]
          .filter((key) => !file.sections.some((entry) => entry.key === key))
          .map((key) => ({ key, name: key })),
      ].map((section) => ({
        id: section.key,
        name: section.name,
        screens: screens.filter((row) => row.section === section.key).map((row) => row.key),
      })),
      ...(pages ? { pages } : {}),
      ...(file.head_html ? { head: "head.html" } : {}),
    },
    screens: metas.filter((meta) => !screens.find((row) => row.key === meta.id)?.archived_at),
    archived: screens
      .filter((row) => row.archived_at)
      .map((row) => ({
        id: row.key,
        name: row.name,
        number: row.number,
        version: row.latest_version,
        by: row.archived_by_name,
        at: (row.archived_at ?? new Date(0)).toISOString(),
        reason: row.archived_reason,
        replacedBy: row.replaced_by,
      })),
    proposals,
    flows: links.map((link) => ({ from: link.from_key, el: link.el || null, to: link.to_key, label: link.label })),
    pending: [],
    waiting: [],
    comments,
    annotations,
    notes,
    parts: parts.map((part) => part.name),
    components: parts.map((part) => ({ id: part.name, latest: Number(part.latest) })),
    outdated: outdatedScreens(await partUsageOfFile(sql, fileId)),
    shares: [],
    stickies: stickies.map((sticky) => ({
      id: sticky.id,
      text: sticky.text,
      color: sticky.color,
      page: null,
      section: sticky.section,
      x: Number(sticky.x),
      y: Number(sticky.y),
      by: sticky.by_name ?? "",
      login: sticky.by_email ? screenPersonHandle(sticky.by_email) : "",
      at: new Date(sticky.created_at).toISOString(),
    })),
  };
}

const imageExtensions: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export function commentImageFile(commentId: string, position: number, mediaType: string): string {
  return `${commentId}-${position}.${imageExtensions[mediaType] ?? "png"}`;
}

async function viewerNotes(sql: Sql, fileId: string): Promise<ViewerNote[]> {
  const result = await sql.query(
    `SELECT c.id, c.item_id, c.parent_id, c.author_id, c.legacy_author, c.body, c.anchor, c.kind, c.category, c.made_by, c.resolved_at,
       c.created_at, COALESCE(c.legacy_author, (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = c.author_id)) AS author_name,
       (SELECT p.email FROM people p WHERE p.id = c.author_id) AS author_email,
       (SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = c.resolved_by) AS resolver,
       c.edited_at,
       (SELECT json_agg(json_build_object('position', i.position, 'mediaType', i.media_type) ORDER BY i.position)
          FROM comment_images i WHERE i.comment_id = c.id) AS images
     FROM comments c
     WHERE c.deleted_at IS NULL AND c.item_id IN (
       SELECT item_id FROM screens_files WHERE item_id = $1 OR proposal_of = $1)
     ORDER BY c.created_at, c.id`,
    [fileId],
  );
  const rows = result.rows.map((raw) => ViewerCommentRow.parse(raw));
  const anchors = new Map<string, z.infer<typeof DriveScreenAnchor>>();
  for (const row of rows) {
    const anchor = DriveScreenAnchor.safeParse(row.anchor);
    if (anchor.success && !DriveCommentAnchor.safeParse(row.anchor).success) anchors.set(row.id, anchor.data);
  }
  return rows.flatMap((row) => {
    const anchor = anchors.get(row.parent_id ?? row.id);
    if (!anchor || row.body === null) return [];
    return [
      {
        id: row.id,
        item: row.item_id,
        screen: anchor.screen,
        el: anchor.els?.[0] ?? null,
        els: anchor.els ?? null,
        point: anchor.point ?? null,
        version: anchor.version,
        author: row.author_name ?? "",
        login: row.legacy_author === null && row.author_email ? screenPersonHandle(row.author_email) : "",
        kind:
          row.kind === "note"
            ? ("annotation" as const)
            : row.made_by === "ai"
              ? ("agent" as const)
              : ("human" as const),
        ...(row.category ? { category: row.category } : {}),
        text: row.body,
        replyTo: row.parent_id,
        at: row.created_at.toISOString(),
        ...(row.edited_at ? { edited: row.edited_at.toISOString() } : {}),
        ...(row.images?.length
          ? { images: row.images.map((image) => ({ file: commentImageFile(row.id, image.position, image.mediaType) })) }
          : {}),
        ...(row.resolved_at && row.resolver
          ? { resolved: { by: row.resolver, at: row.resolved_at.toISOString() } }
          : {}),
      },
    ];
  });
}

const partTagPattern = /<sb-part\b([^>]*?)\s*(?:\/>|>\s*<\/sb-part>)/g;
const attributePattern = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function placePart(name: string, version: number, content: string, attributes: Record<string, string>): string {
  const extra = Object.entries(attributes).filter(([key]) => key !== "name");
  const body = extra.length
    ? `<div data-sb-part="${name}" ${extra.map(([key, value]) => `${key.startsWith("data-") ? key : `data-${key}`}="${escapeAttribute(value)}"`).join(" ")} style="display:contents">${content}</div>`
    : content;
  return `<!--sb-part ${name} v${version}-->${body}<!--/sb-part ${name}-->`;
}

async function readText(store: BlobStore, sha256: string): Promise<string> {
  const blob = await store.get(sha256);
  if (!blob) throw new DriveFailure("not_found", 404);
  return new Response(blob.body).text();
}

export async function composedScreen(
  sql: Sql,
  store: BlobStore,
  caller: DriveCaller,
  itemId: string,
  key: string,
  number: number,
): Promise<string> {
  const { file, fileId } = await viewerFile(sql, caller, itemId);
  const screen = (await screenRows(sql, fileId)).find((row) => row.key === key);
  if (!screen) throw new DriveFailure("not_found", 404);
  const version = (await versionRows(sql, fileId)).find((row) => row.screen_id === screen.id && row.number === number);
  if (!version) throw new DriveFailure("not_found", 404);
  const source = await readText(store, version.html_sha256);
  const follows = number === screen.latest_version && screen.official_version !== number && screen.archived_at === null;
  const refs = [...source.matchAll(partTagPattern)].map((match) => {
    const attributes: Record<string, string> = {};
    for (const [, name, double, single] of (match[1] ?? "").matchAll(attributePattern)) {
      if (name) attributes[name.toLowerCase()] = double ?? single ?? "";
    }
    return { whole: match[0], name: screenKeyOf(attributes.name ?? ""), attributes };
  });
  let body = source;
  if (refs.length > 0) {
    const partRows = (
      await sql.query(
        "SELECT name, number, html_sha256 FROM screen_parts WHERE file_id = $1 AND name = ANY($2::text[])",
        [fileId, [...new Set(refs.map((ref) => ref.name))]],
      )
    ).rows.map((raw) => ViewerPartRow.parse(raw));
    const contents = new Map<string, { version: number; html: string }>();
    for (const name of new Set(refs.map((ref) => ref.name))) {
      const available = partRows.filter((row) => row.name === name);
      if (available.length === 0) continue;
      const pinned = follows ? undefined : version.parts[name];
      const chosen =
        available.find((row) => row.number === pinned) ?? available.reduce((a, b) => (b.number > a.number ? b : a));
      contents.set(name, { version: chosen.number, html: await readText(store, chosen.html_sha256) });
    }
    body = source.replace(partTagPattern, (whole) => {
      const ref = refs.find((entry) => entry.whole === whole);
      const content = ref ? contents.get(ref.name) : undefined;
      return ref && content ? placePart(ref.name, content.version, content.html, ref.attributes) : whole;
    });
  }
  const head = file.head_html;
  if (/<html[\s>]/i.test(body)) {
    return head && /<head[^>]*>/i.test(body) ? body.replace(/<head[^>]*>/i, (tag) => `${tag}\n${head}`) : body;
  }
  return `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">\n${head}\n</head><body>\n${body}\n</body></html>\n`;
}

export async function viewerPeople(sql: Sql, caller: DriveCaller, itemId: string) {
  const { fileId } = await viewerFile(sql, caller, itemId);
  const result = await sql.query<{ id: string; name: string | null; email: string; picture: unknown }>(
    `SELECT DISTINCT p.id, p.name, p.email, p.picture FROM people p
     WHERE p.id = $2 OR p.id IN (
       SELECT v.author_id FROM screen_versions v JOIN screens s ON s.id = v.screen_id WHERE s.file_id = $1
       UNION SELECT c.author_id FROM comments c WHERE c.item_id IN (
         SELECT item_id FROM screens_files WHERE item_id = $1 OR proposal_of = $1))`,
    [fileId, caller.personId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    login: screenPersonHandle(row.email),
    name: row.name ?? row.email,
    avatar: StoredPicture.parse(row.picture),
  }));
}
