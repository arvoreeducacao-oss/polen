import { z } from "zod";
import {
  DriveRole,
  canDo,
  maxAccessRequestNotices,
  type DriveAccessEntry,
  type DriveAccessList,
  type DriveCompanyAccess,
  type DriveItem,
  type DrivePrincipal,
  type DrivePersonFace,
  type DrivePrincipalSummary,
  type DriveSharedQuery,
  type ServiceNotification,
} from "@polen/shared";
import { readPolicy } from "./admin.ts";
import { appendAudit } from "./audit.ts";
import type { DriveCaller } from "./auth.ts";
import type { Sql } from "@polen/service";
import {
  DriveFailure,
  ItemRow,
  accessOf,
  forbidAgent,
  requireAccess,
  selectItemWithAccess,
  toDriveItem,
} from "./items.ts";
import { inBatches, principalEmails, silentNotifier, type DriveNotifier } from "./notify.ts";
import { StoredPicture, displayName, pictureField, withReaders } from "./readers.ts";

const maxListedRequests = 200;

export async function mayShare(sql: Sql, row: z.infer<typeof ItemRow>): Promise<boolean> {
  if (!canDo(accessOf(row), "share", row.kind)) return false;
  if (row.is_owner || row.team_folder) return true;
  return (await readPolicy(sql)).sharing === "editors";
}

const RequestRow = z.object({
  person_id: z.string(),
  name: z.string().nullable(),
  email: z.string(),
  picture: StoredPicture,
  role: DriveRole,
  created_at: z.coerce.date(),
});

const roleRank: Record<DriveRole, number> = { viewer: 1, commenter: 2, editor: 3 };

const GrantRow = z.object({
  item_id: z.string(),
  item_title: z.string(),
  depth: z.coerce.number().int(),
  principal_kind: z.enum(["person", "group", "company"]),
  principal_id: z.string(),
  role: DriveRole,
  name: z.string().nullable(),
  email: z.string().nullable(),
  picture: StoredPicture,
  members: z.coerce.number().int().nullable(),
});

type GrantRow = z.infer<typeof GrantRow>;
type MemberGrant = Omit<GrantRow, "principal_kind"> & { principal_kind: "person" | "group" };

const OwnerRow = z.object({ id: z.string(), name: z.string().nullable(), email: z.string(), picture: StoredPicture });

const DirectoryRow = z.object({
  kind: z.enum(["person", "group"]),
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  picture: StoredPicture,
  members: z.coerce.number().int().nullable(),
  is_agent: z.boolean(),
});

const FaceRow = z.object({ org_id: z.string().nullable(), id: z.string(), picture: StoredPicture });

async function agentIds(sql: Sql, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const found = await sql.query<{ id: string }>("SELECT id FROM people WHERE id = ANY($1::text[]) AND is_agent", [
    [...ids],
  ]);
  return new Set(found.rows.map((row) => row.id));
}

export async function accessList(sql: Sql, caller: DriveCaller, itemId: string): Promise<DriveAccessList> {
  const row = await requireAccess(sql, caller, itemId, "read");
  const owner = row.owner_id
    ? OwnerRow.parse(
        (await sql.query("SELECT id, name, email, picture FROM people WHERE id = $1", [row.owner_id])).rows[0],
      )
    : null;
  const grants = await sql.query(
    `SELECT g.item_id, source.title AS item_title, a.depth, g.principal_kind, g.principal_id, g.role,
       COALESCE(p.name, gr.name) AS name, p.email, p.picture,
       CASE WHEN g.principal_kind = 'group'
         THEN (SELECT count(*) FROM group_members m WHERE m.group_id = g.principal_id) END AS members
     FROM item_ancestors a
     JOIN grants g ON g.item_id = a.ancestor_id
     JOIN items source ON source.id = g.item_id
     LEFT JOIN people p ON g.principal_kind = 'person' AND p.id = g.principal_id
     LEFT JOIN groups gr ON g.principal_kind = 'group' AND gr.id = g.principal_id
     WHERE a.item_id = $1
     UNION ALL
     SELECT folder.id, folder.title, a.depth, 'person', folder.owner_id, 'editor', o.name, o.email, o.picture, NULL
     FROM item_ancestors a
     JOIN items folder ON folder.id = a.ancestor_id
     JOIN people o ON o.id = folder.owner_id
     WHERE a.item_id = $1 AND a.depth > 0
     ORDER BY depth ASC`,
    [itemId],
  );
  const strongest = new Map<string, MemberGrant>();
  let company: GrantRow | null = null;
  for (const raw of grants.rows) {
    const grant = GrantRow.parse(raw);
    if (grant.principal_kind === "company") {
      if (!company || roleRank[grant.role] > roleRank[company.role]) company = grant;
      continue;
    }
    const key = `${grant.principal_kind}:${grant.principal_id}`;
    const current = strongest.get(key);
    if (!current || roleRank[grant.role] > roleRank[current.role]) {
      strongest.set(key, { ...grant, principal_kind: grant.principal_kind });
    }
  }
  const listed = [...strongest.values()].filter(
    (grant) => !(grant.principal_kind === "person" && grant.principal_id === row.owner_id),
  );
  const agents = await agentIds(
    sql,
    listed.filter((grant) => grant.principal_kind === "person").map((grant) => grant.principal_id),
  );
  const entries: DriveAccessEntry[] = listed.map((grant) => ({
    principal: { kind: grant.principal_kind, id: grant.principal_id },
    name: displayName(grant.name, grant.email),
    email: grant.email,
    members: grant.members,
    ...pictureField(grant.picture),
    ...(agents.has(grant.principal_id) ? { agent: true } : {}),
    role: grant.role,
    inheritedFrom: grant.depth > 0 ? { id: grant.item_id, title: grant.item_title } : null,
  }));
  const canShare = await mayShare(sql, row);
  const requests = canShare
    ? (
        await sql.query(
          `SELECT r.person_id, p.name, p.email, p.picture, r.role, r.created_at
           FROM access_requests r JOIN people p ON p.id = r.person_id AND p.active
           WHERE r.item_id = $1 ORDER BY r.created_at ASC LIMIT $2`,
          [itemId, maxListedRequests],
        )
      ).rows.map((raw) => {
        const request = RequestRow.parse(raw);
        return {
          person: {
            id: request.person_id,
            name: displayName(request.name, request.email),
            email: request.email,
            ...pictureField(request.picture),
          },
          role: request.role,
          createdAt: request.created_at.toISOString(),
        };
      })
    : [];
  return {
    owner: owner ? { id: owner.id, name: owner.name, email: owner.email, ...pictureField(owner.picture) } : null,
    entries,
    company: company ? await companyAccess(sql, company) : null,
    canShare,
    requests,
  };
}

const CountRow = z.object({ total: z.coerce.number().int() });

async function companyAccess(sql: Sql, grant: GrantRow): Promise<DriveCompanyAccess> {
  const people = CountRow.parse((await sql.query("SELECT count(*) AS total FROM people WHERE active")).rows[0]).total;
  return {
    role: grant.role,
    people,
    inheritedFrom: grant.depth > 0 ? { id: grant.item_id, title: grant.item_title } : null,
  };
}

const ExistingItem = z.object({ trashed_at: z.coerce.date().nullable() });

const ShareEmailRow = z.object({ email: z.string() });

async function sharerEmails(sql: Sql, row: z.infer<typeof ItemRow>): Promise<string[]> {
  const editorsShare = row.team_folder || (await readPolicy(sql)).sharing === "editors";
  const found = editorsShare
    ? await sql.query(
        `SELECT p.email FROM item_ancestors a
         JOIN grants g ON g.item_id = a.ancestor_id AND g.role = 'editor' AND g.principal_kind IN ('person', 'group')
         LEFT JOIN group_members m ON g.principal_kind = 'group' AND m.group_id = g.principal_id
         JOIN people p ON p.id = CASE WHEN g.principal_kind = 'person' THEN g.principal_id ELSE m.person_id END
         WHERE a.item_id = $1 AND p.active AND NOT p.is_agent
         UNION
         SELECT o.email FROM item_ancestors a
         JOIN items folder ON folder.id = a.ancestor_id
         JOIN people o ON o.id = folder.owner_id
         WHERE a.item_id = $1 AND o.active AND NOT o.is_agent
         ORDER BY email`,
        [row.id],
      )
    : await sql.query("SELECT email FROM people WHERE id = $1 AND active AND NOT is_agent", [row.owner_id]);
  return found.rows.map((raw) => ShareEmailRow.parse(raw).email);
}

export async function requestAccess(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  role: DriveRole,
  notifier: DriveNotifier = silentNotifier,
): Promise<void> {
  forbidAgent(caller);
  const notice = await sql.transaction(async (tx): Promise<ServiceNotification | null> => {
    const found = await tx.query(`${selectItemWithAccess} WHERE i.id = $2`, [caller.personId, itemId]);
    const raw = found.rows[0];
    if (!raw || ExistingItem.parse(raw).trashed_at) throw new DriveFailure("not_found", 404);
    const row = ItemRow.parse(raw);
    if (canDo(accessOf(row), "read", row.kind)) throw new DriveFailure("already_has_access", 409);
    await tx.query(
      `INSERT INTO access_requests (item_id, person_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (item_id, person_id) DO UPDATE SET role = EXCLUDED.role, created_at = now()`,
      [itemId, caller.personId, role],
    );
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "access.requested",
      itemId,
      details: { role },
    });
    const recipients = (await sharerEmails(tx, row))
      .filter((email) => email !== caller.email)
      .slice(0, maxAccessRequestNotices);
    if (recipients.length === 0) return null;
    return {
      kind: "drive_access_requested",
      actor: { email: caller.email, name: caller.name?.trim() || null },
      item: { id: row.id, title: row.title, kind: row.kind },
      role,
      recipients,
    };
  });
  if (notice) notifier.send(notice);
}

export async function dismissRequest(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  personId: string,
): Promise<DriveAccessList> {
  forbidAgent(caller);
  await sql.transaction(async (tx) => {
    const row = await requireAccess(tx, caller, itemId, "share");
    if (!(await mayShare(tx, row))) throw new DriveFailure("forbidden", 403);
    const removed = await tx.query(
      "DELETE FROM access_requests WHERE item_id = $1 AND person_id = $2 RETURNING person_id",
      [itemId, personId],
    );
    if (removed.rows.length === 0) return;
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: "access.request_dismissed",
      itemId,
      details: { personId },
    });
  });
  return accessList(sql, caller, itemId);
}

async function requirePrincipal(sql: Sql, principal: DrivePrincipal): Promise<void> {
  if (principal.kind === "company") return;
  const found =
    principal.kind === "person"
      ? await sql.query("SELECT 1 FROM people WHERE id = $1 AND active", [principal.id])
      : await sql.query("SELECT 1 FROM groups WHERE id = $1", [principal.id]);
  if (found.rows.length === 0) throw new DriveFailure("unknown_principal", 400);
}

async function refuseAgent(sql: Sql, principal: DrivePrincipal): Promise<void> {
  if (principal.kind !== "person") return;
  const found = await sql.query("SELECT 1 FROM people WHERE id = $1 AND is_agent", [principal.id]);
  if (found.rows.length > 0) throw new DriveFailure("invalid", 400);
}

const PreviousRole = z.object({ role: DriveRole });

async function previousRole(sql: Sql, itemId: string, principal: DrivePrincipal): Promise<DriveRole | null> {
  const found = await sql.query(
    "SELECT role FROM grants WHERE item_id = $1 AND principal_kind = $2 AND principal_id = $3",
    [itemId, principal.kind, principal.id],
  );
  return found.rows[0] ? PreviousRole.parse(found.rows[0]).role : null;
}

export async function setGrant(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  input: { principal: DrivePrincipal; role: DriveRole | null },
  notifier: DriveNotifier = silentNotifier,
): Promise<DriveAccessList> {
  forbidAgent(caller);
  const notices = await sql.transaction(async (tx): Promise<ServiceNotification[]> => {
    const row = await requireAccess(tx, caller, itemId, "share");
    if (!(await mayShare(tx, row))) throw new DriveFailure("forbidden", 403);
    await requirePrincipal(tx, input.principal);
    await refuseAgent(tx, input.principal);
    if (input.principal.kind === "person" && input.principal.id === row.owner_id) {
      throw new DriveFailure("invalid", 400);
    }
    const before = await previousRole(tx, itemId, input.principal);
    if (input.role === null) {
      await tx.query("DELETE FROM grants WHERE item_id = $1 AND principal_kind = $2 AND principal_id = $3", [
        itemId,
        input.principal.kind,
        input.principal.id,
      ]);
    } else {
      await tx.query(
        `INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (item_id, principal_kind, principal_id) DO UPDATE SET role = EXCLUDED.role`,
        [itemId, input.principal.kind, input.principal.id, input.role, caller.personId],
      );
      if (input.principal.kind === "person") {
        await tx.query("DELETE FROM access_requests WHERE item_id = $1 AND person_id = $2", [
          itemId,
          input.principal.id,
        ]);
      }
    }
    if (row.team_folder) {
      const editors = await tx.query("SELECT 1 FROM grants WHERE item_id = $1 AND role = 'editor' LIMIT 1", [itemId]);
      if (editors.rows.length === 0) throw new DriveFailure("last_editor", 409);
    }
    await appendAudit(tx, {
      actorId: caller.personId,
      deviceId: caller.deviceId,
      action: input.role === null ? "item.unshared" : "item.shared",
      itemId,
      details: { principalKind: input.principal.kind, principalId: input.principal.id, role: input.role },
    });
    const role = input.role;
    if (role === null || (before !== null && roleRank[before] >= roleRank[role])) return [];
    const recipients = (await principalEmails(tx, input.principal)).filter((email) => email !== caller.email);
    return inBatches(recipients).map((batch) => ({
      kind: "drive_shared",
      actor: { email: caller.email, name: caller.name?.trim() || null },
      item: { id: row.id, title: row.title, kind: row.kind },
      role,
      recipients: batch,
    }));
  });
  for (const notice of notices) notifier.send(notice);
  return accessList(sql, caller, itemId);
}

export async function sharedWithMe(
  sql: Sql,
  caller: DriveCaller,
  query: DriveSharedQuery = { q: "", order: "newest" },
): Promise<DriveItem[]> {
  const direction = query.order === "oldest" ? "ASC" : "DESC";
  const result = await sql.query(
    `${selectItemWithAccess}
     WHERE i.trashed_at IS NULL
       AND COALESCE(i.owner_id <> $1, true)
       AND ($2 = '' OR i.title ILIKE $3)
       AND EXISTS (
         SELECT 1 FROM grants g WHERE g.item_id = i.id AND (
           (g.principal_kind = 'person' AND g.principal_id = $1)
           OR (g.principal_kind = 'group' AND g.principal_id IN (SELECT group_id FROM group_members WHERE person_id = $1))))
     ORDER BY i.updated_at ${direction}, i.id
     LIMIT 200`,
    [caller.personId, query.q, likePattern(query.q)],
  );
  return withReaders(
    sql,
    result.rows
      .map((raw) => ItemRow.parse(raw))
      .filter((row) => canDo(accessOf(row), "read", row.kind))
      .map(toDriveItem),
  );
}

function likeEscaped(text: string): string {
  return text.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function likePattern(text: string): string {
  return `%${likeEscaped(text)}%`;
}

export async function searchDirectory(sql: Sql, query: string): Promise<DrivePrincipalSummary[]> {
  const result = await sql.query(
    `(SELECT 'person' AS kind, id, COALESCE(name, email) AS name, email, picture, NULL::bigint AS members, is_agent
       FROM people WHERE active AND NOT is_agent AND (email ILIKE $1 OR name ILIKE $1)
       ORDER BY CASE
         WHEN COALESCE(name, '') ILIKE $2 THEN 0
         WHEN COALESCE(name, '') ILIKE $3 THEN 1
         WHEN email ILIKE $2 THEN 2
         ELSE 3
       END, email LIMIT 10)
     UNION ALL
     (SELECT 'group' AS kind, g.id, g.name, NULL AS email, NULL AS picture,
        (SELECT count(*) FROM group_members m WHERE m.group_id = g.id) AS members, false AS is_agent
       FROM groups g WHERE g.name ILIKE $1 ORDER BY g.name LIMIT 10)`,
    [likePattern(query), `${likeEscaped(query)}%`, `% ${likeEscaped(query)}%`],
  );
  return result.rows.map((raw) => {
    const row = DirectoryRow.parse(raw);
    return {
      principal: { kind: row.kind, id: row.id },
      name: row.name,
      email: row.email,
      members: row.members,
      ...pictureField(row.picture),
      ...(row.is_agent ? { agent: true } : {}),
    };
  });
}

export async function personFaces(
  sql: Sql,
  query: { org: readonly string[]; person: readonly string[] },
): Promise<DrivePersonFace[]> {
  const result = await sql.query(
    "SELECT org_id, id, picture FROM people WHERE org_id = ANY($1::text[]) OR id = ANY($2::text[])",
    [query.org, query.person],
  );
  return result.rows.map((raw) => {
    const row = FaceRow.parse(raw);
    return { orgId: row.org_id, id: row.id, ...pictureField(row.picture) };
  });
}
