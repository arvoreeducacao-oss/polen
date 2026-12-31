import { z } from "zod";
import {
  maxScreenGuideChanges,
  maxScreenGuideChars,
  maxScreenGuideLessons,
  type ScreenGuide,
  type ScreenGuideEdit,
  type ScreenGuideLesson,
  type WriteGuideBody,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { openFile, touchFile } from "./screens.ts";

const GuideRow = z.object({
  number: z.coerce.number().int(),
  text: z.string().nullable(),
  change: z.string().nullable(),
  made_by: z.enum(["person", "ai"]),
  made_by_model: z.string().nullable(),
  legacy_author: z.string().nullable(),
  author_name: z.string().nullable(),
  created_at: z.coerce.date(),
});
type GuideRow = z.infer<typeof GuideRow>;

const LessonRow = z.object({
  kind: z.enum(["approved", "archived", "comment"]),
  at: z.coerce.date(),
  by: z.string().nullable(),
  proposal: z.string().nullable(),
  screen: z.string().nullable(),
  el: z.string().nullable(),
  reason: z.string().nullable(),
  text: z.string().nullable(),
});

const personName = (column: string) => `(SELECT COALESCE(p.name, p.email) FROM people p WHERE p.id = ${column})`;

function authorOf(row: GuideRow): string {
  if (row.legacy_author) return row.legacy_author;
  const person = row.author_name ?? "";
  return row.made_by === "ai" && row.made_by_model ? `${row.made_by_model} via ${person}` : person;
}

async function guideRows(sql: Sql, fileId: string): Promise<GuideRow[]> {
  const result = await sql.query(
    `SELECT g.number, g.text, g.change, g.made_by, g.made_by_model, g.legacy_author, g.created_at,
       ${personName("g.author_id")} AS author_name
     FROM screen_guide_versions g WHERE g.file_id = $1 ORDER BY g.number DESC LIMIT $2`,
    [fileId, maxScreenGuideChanges],
  );
  return result.rows.map((raw) => GuideRow.parse(raw));
}

export async function guideLessons(sql: Sql, fileId: string, since: Date | null): Promise<ScreenGuideLesson[]> {
  const result = await sql.query(
    `SELECT * FROM (
       SELECT 'approved' AS kind, a.approved_at AS at, ${personName("a.approved_by")} AS by, f.proposal_key AS proposal,
         s.key AS screen, NULL::text AS el, a.reason, NULL::text AS text
       FROM screen_approvals a
       JOIN screens s ON s.id = a.screen_id
       JOIN screens_files f ON f.item_id = a.proposal_id
       JOIN items i ON i.id = a.proposal_id
       WHERE s.file_id = $1 AND i.trashed_at IS NULL AND ($2::timestamptz IS NULL OR a.approved_at > $2)
       UNION ALL
       SELECT 'archived', c.changed_at, ${personName("c.changed_by")}, f.proposal_key, NULL, NULL,
         (SELECT e.details->>'reason' FROM audit_events e
          WHERE e.item_id = f.item_id AND e.action = 'proposal.archived' ORDER BY e.seq DESC LIMIT 1),
         NULL
       FROM screens_files f
       JOIN items i ON i.id = f.item_id
       JOIN item_status_changes c ON c.item_id = f.item_id
         AND c.seq = (SELECT max(l.seq) FROM item_status_changes l WHERE l.item_id = f.item_id)
       WHERE f.proposal_of = $1 AND i.trashed_at IS NULL AND i.status = 'closed' AND c.status = 'closed'
         AND ($2::timestamptz IS NULL OR c.changed_at > $2)
       UNION ALL
       SELECT 'archived', s.archived_at, ${personName("s.archived_by")}, NULL, s.key, NULL, s.archived_reason, NULL
       FROM screens s
       WHERE s.file_id = $1 AND s.archived_at IS NOT NULL AND ($2::timestamptz IS NULL OR s.archived_at > $2)
       UNION ALL
       SELECT 'comment', c.created_at, COALESCE(c.legacy_author, ${personName("c.author_id")}), NULL,
         COALESCE(r.anchor, c.anchor)->>'screen', COALESCE(r.anchor, c.anchor)->'els'->>0, NULL, left(c.body, 300)
       FROM comments c
       LEFT JOIN comments r ON r.id = c.parent_id
       JOIN screens s ON s.file_id = $1 AND s.key = COALESCE(r.anchor, c.anchor)->>'screen'
       JOIN screen_versions v ON v.screen_id = s.id
         AND v.number = (COALESCE(r.anchor, c.anchor)->>'version')::integer
       WHERE c.deleted_at IS NULL AND c.kind = 'comment' AND c.made_by = 'person' AND v.made_by = 'ai'
         AND c.item_id IN (SELECT item_id FROM screens_files WHERE item_id = $1 OR proposal_of = $1)
         AND ($2::timestamptz IS NULL OR c.created_at > $2)
     ) lessons
     ORDER BY at DESC
     LIMIT $3`,
    [fileId, since?.toISOString() ?? null, maxScreenGuideLessons],
  );
  return result.rows.map((raw) => {
    const row = LessonRow.parse(raw);
    return {
      kind: row.kind,
      at: row.at.toISOString(),
      by: row.by,
      ...(row.proposal ? { proposal: row.proposal } : {}),
      ...(row.screen ? { screen: row.screen } : {}),
      ...(row.kind === "comment" ? { el: row.el, text: row.text ?? "" } : { reason: row.reason }),
    };
  });
}

async function guideOf(sql: Sql, fileId: string): Promise<ScreenGuide> {
  const rows = await guideRows(sql, fileId);
  const latest = rows[0];
  return {
    text: latest?.text ?? "",
    version: latest?.number ?? 0,
    updatedBy: latest ? authorOf(latest) : null,
    updatedAt: latest ? latest.created_at.toISOString() : null,
    changes: rows.map((row) => ({ by: authorOf(row), at: row.created_at.toISOString(), change: row.change })),
    lessons: await guideLessons(sql, fileId, latest?.created_at ?? null),
  };
}

export async function readGuide(sql: Sql, caller: DriveCaller, itemId: string): Promise<ScreenGuide> {
  const { fileId } = await openFile(sql, caller, itemId, "read");
  return guideOf(sql, fileId);
}

export function applyGuideEdits(text: string, edits: readonly ScreenGuideEdit[]): string {
  let next = text;
  for (const edit of edits) {
    if (next.split(edit.old_string).length - 1 !== 1) throw new DriveFailure("invalid", 400);
    next = next.replace(edit.old_string, () => edit.new_string);
  }
  return next;
}

export async function writeGuide(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: WriteGuideBody,
): Promise<ScreenGuide> {
  const fileId = await sql.transaction(async (tx) => {
    const { fileId: official } = await openFile(tx, caller, itemId, "read");
    await openFile(tx, caller, official, "write");
    const current = (await guideRows(tx, official))[0];
    const next = (input.text ?? applyGuideEdits(current?.text ?? "", input.edits ?? [])).trim();
    if (next.length > maxScreenGuideChars) throw new DriveFailure("value_too_large", 413);
    const number = (current?.number ?? 0) + 1;
    const ai = input.madeBy?.type === "ai" ? input.madeBy.model : null;
    await tx.query(
      `INSERT INTO screen_guide_versions (file_id, number, text, change, author_id, made_by, made_by_model)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [official, number, next, input.change || null, caller.personId, ai ? "ai" : "person", ai],
    );
    await touchFile(tx, official);
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "screens.guide_changed",
      itemId: official,
      details: { version: number, length: next.length },
    });
    return official;
  });
  return guideOf(sql, fileId);
}
