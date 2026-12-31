import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  DirectoryChange,
  PersonPicture,
  type CompanyErrorCode,
  type CompanyGroup,
  type CompanyPersonRef,
  type CompanyPersonRow,
  type CompanyPersonAccess,
  type CompanyRole,
  type DirectoryPage,
  type DirectoryPerson,
} from "@polen/shared";
import { orgDirectoryLockKey } from "./migrations.ts";
import { currentMonth, spendBy } from "./spend.ts";

export function newOrgId(): string {
  return randomBytes(12).toString("base64url");
}

export class OrgFailure extends Error {
  readonly code: CompanyErrorCode;
  readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 429 | 503;

  constructor(code: CompanyErrorCode, status: OrgFailure["status"]) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export const PersonRow = z.object({
  id: z.string(),
  email: z.string(),
  sub: z.string().nullable(),
  name: z.string().nullable(),
  picture: PersonPicture.nullable().catch(null),
  role: z.enum(["admin", "member"]),
  active: z.boolean(),
  last_active_at: z.coerce.date(),
  manager_id: z.string().nullable(),
  agent: z.boolean().default(false),
});
export type PersonRow = z.infer<typeof PersonRow>;

export const personColumns = "id, email, sub, name, picture, role, active, last_active_at, manager_id";
export const notAgent = "NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)";
const activeTouchMs = 60_000;

export type SignedInOwner = { sub: string | null; email: string; name: string | null; picture?: string | null };

export function directoryPerson(row: PersonRow): DirectoryPerson {
  return {
    id: row.id,
    email: row.email,
    sub: row.sub,
    name: row.name,
    picture: row.picture,
    active: row.active,
    role: row.role,
    managerId: row.manager_id,
  };
}

export async function recordChange(tx: Sql, change: DirectoryChange): Promise<void> {
  await tx.query("INSERT INTO org_directory_changes (change) VALUES ($1)", [JSON.stringify(change)]);
}

export function lockDirectory(tx: Sql): Promise<unknown> {
  return tx.query("SELECT pg_advisory_xact_lock($1)", [orgDirectoryLockKey]);
}

async function readPerson(sql: Sql, email: string): Promise<PersonRow | null> {
  const result = await sql.query(
    `SELECT ${personColumns}, EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id) AS agent
     FROM org_people WHERE email = $1`,
    [email],
  );
  return result.rows[0] ? PersonRow.parse(result.rows[0]) : null;
}

function wantedFor(known: PersonRow | null, owner: SignedInOwner, fixedAdmin: boolean) {
  return {
    sub: owner.sub ?? known?.sub ?? null,
    name: owner.name ?? known?.name ?? null,
    picture: owner.picture === undefined ? (known?.picture ?? null) : owner.picture,
    role: fixedAdmin ? ("admin" as const) : (known?.role ?? ("member" as const)),
  };
}

function unchanged(known: PersonRow, wanted: ReturnType<typeof wantedFor>): boolean {
  return (
    known.sub === wanted.sub &&
    known.name === wanted.name &&
    known.picture === wanted.picture &&
    known.role === wanted.role
  );
}

export async function signIn(
  sql: Sql,
  owner: SignedInOwner,
  fixedAdmin: boolean,
  now: () => number = Date.now,
): Promise<PersonRow> {
  const email = owner.email.toLowerCase();
  const known = await readPerson(sql, email);
  if (known?.agent) throw new OrgFailure("forbidden", 403);
  if (known && unchanged(known, wantedFor(known, owner, fixedAdmin))) {
    if (now() - known.last_active_at.getTime() > activeTouchMs) {
      await sql.query("UPDATE org_people SET last_active_at = now() WHERE id = $1", [known.id]);
    }
    return known;
  }
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    const fresh = await readPerson(tx, email);
    if (fresh?.agent) throw new OrgFailure("forbidden", 403);
    const wanted = wantedFor(fresh, owner, fixedAdmin);
    if (fresh && unchanged(fresh, wanted)) return fresh;
    const result = await tx.query(
      `INSERT INTO org_people (id, email, sub, name, picture, role) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email) DO UPDATE SET sub = EXCLUDED.sub, name = EXCLUDED.name, picture = EXCLUDED.picture,
         role = EXCLUDED.role, last_active_at = now()
       WHERE ${notAgent}
       RETURNING ${personColumns}`,
      [newOrgId(), email, wanted.sub, wanted.name, wanted.picture, wanted.role],
    );
    if (!result.rows[0]) throw new OrgFailure("forbidden", 403);
    const person = PersonRow.parse(result.rows[0]);
    await recordChange(tx, { kind: "person", person: directoryPerson(person) });
    return person;
  });
}

export type PeopleFilter = {
  personId?: string | undefined;
  query?: string | undefined;
  groupId?: string | undefined;
  role?: CompanyRole | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
};

const ListedPerson = PersonRow.extend({
  groups: z.array(z.object({ id: z.string(), name: z.string() })).nullable(),
  manager_name: z.string().nullable(),
  manager_email: z.string().nullable(),
});

export async function listPeople(
  sql: Sql,
  filter: PeopleFilter,
  fixedAdmins: readonly string[],
): Promise<{ people: CompanyPersonRow[]; total: number; nextCursor: string | null }> {
  const limit = filter.limit ?? 50;
  const conditions: string[] = ["NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = p.id)"];
  const params: unknown[] = [];
  if (filter.personId) {
    params.push(filter.personId);
    conditions.push(`p.id = $${params.length}`);
  }
  if (filter.query) {
    params.push(`%${filter.query.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`);
    conditions.push(`(p.email ILIKE $${params.length} OR p.name ILIKE $${params.length})`);
  }
  if (filter.groupId) {
    params.push(filter.groupId);
    conditions.push(
      `EXISTS (SELECT 1 FROM org_group_members m WHERE m.person_id = p.id AND m.group_id = $${params.length})`,
    );
  }
  if (filter.role) {
    params.push(filter.role);
    conditions.push(`p.role = $${params.length}`);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const total = await sql.query<{ count: string }>(`SELECT count(*) AS count FROM org_people p ${where}`, params);
  const pageParams = [...params];
  let pageWhere = where;
  if (filter.cursor) {
    pageParams.push(filter.cursor);
    pageWhere = `${where ? `${where} AND` : "WHERE"} p.email > $${pageParams.length}`;
  }
  pageParams.push(limit + 1);
  const rows = await sql.query(
    `SELECT p.id, p.email, p.sub, p.name, p.role, p.active, p.last_active_at, p.manager_id,
       manager.name AS manager_name, manager.email AS manager_email,
       (SELECT json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.name)
          FROM org_group_members m JOIN org_groups g ON g.id = m.group_id WHERE m.person_id = p.id) AS groups
     FROM org_people p LEFT JOIN org_people manager ON manager.id = p.manager_id
     ${pageWhere} ORDER BY p.email LIMIT $${pageParams.length}`,
    pageParams,
  );
  const parsed = rows.rows.map((row) => ListedPerson.parse(row));
  const page = parsed.slice(0, limit);
  const spend = await spendBy(sql, "person_id", await currentMonth(sql));
  return {
    people: page.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      groups: row.groups ?? [],
      role: row.role,
      fixedAdmin: fixedAdmins.includes(row.email),
      access: row.active ? "active" : "removed",
      monthSpendMicros: spend.get(row.id) ?? 0,
      limitShare: null,
      lastActiveAt: row.last_active_at.toISOString(),
      manager: row.manager_id ? { id: row.manager_id, name: row.manager_name ?? row.manager_email } : null,
    })),
    total: Number(total.rows[0]?.count ?? 0),
    nextCursor: parsed.length > limit ? (page.at(-1)?.email ?? null) : null,
  };
}

export async function setRole(
  sql: Sql,
  personId: string,
  role: CompanyRole,
  fixedAdmins: readonly string[],
): Promise<{ person: PersonRow; previous: CompanyRole }> {
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    const found = await tx.query(`SELECT ${personColumns} FROM org_people WHERE id = $1 AND ${notAgent}`, [personId]);
    if (!found.rows[0]) throw new OrgFailure("not_found", 404);
    const current = PersonRow.parse(found.rows[0]);
    if (current.role === role) return { person: current, previous: current.role };
    if (role === "member" && fixedAdmins.includes(current.email)) throw new OrgFailure("fixed_admin", 403);
    if (role === "member") {
      const others = await tx.query<{ count: string }>(
        "SELECT count(*) AS count FROM org_people WHERE role = 'admin' AND active AND id <> $1",
        [personId],
      );
      if (Number(others.rows[0]?.count ?? 0) === 0) throw new OrgFailure("last_admin", 409);
    }
    const updated = PersonRow.parse(
      (await tx.query(`UPDATE org_people SET role = $2 WHERE id = $1 RETURNING ${personColumns}`, [personId, role]))
        .rows[0],
    );
    await recordChange(tx, { kind: "person", person: directoryPerson(updated) });
    return { person: updated, previous: current.role };
  });
}

export async function setAccess(
  sql: Sql,
  change: {
    personId: string;
    access: CompanyPersonAccess;
    callerId: string;
    fixedAdmins: readonly string[];
    tellGateway: (person: { sub: string; email: string }, blocked: boolean) => Promise<void>;
  },
): Promise<{ person: PersonRow; previous: CompanyPersonAccess }> {
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    const found = await tx.query(`SELECT ${personColumns} FROM org_people WHERE id = $1 AND ${notAgent}`, [
      change.personId,
    ]);
    if (!found.rows[0]) throw new OrgFailure("not_found", 404);
    const current = PersonRow.parse(found.rows[0]);
    const previous: CompanyPersonAccess = current.active ? "active" : "removed";
    if (previous === change.access) return { person: current, previous };
    const removing = change.access === "removed";
    if (removing && current.id === change.callerId) throw new OrgFailure("own_access", 409);
    if (removing && change.fixedAdmins.includes(current.email)) throw new OrgFailure("fixed_admin", 403);
    if (removing && current.role === "admin") {
      const others = await tx.query<{ count: string }>(
        "SELECT count(*) AS count FROM org_people WHERE role = 'admin' AND active AND id <> $1",
        [current.id],
      );
      if (Number(others.rows[0]?.count ?? 0) === 0) throw new OrgFailure("last_admin", 409);
    }
    const updated = PersonRow.parse(
      (
        await tx.query(`UPDATE org_people SET active = $2 WHERE id = $1 RETURNING ${personColumns}`, [
          current.id,
          !removing,
        ])
      ).rows[0],
    );
    await recordChange(tx, { kind: "person", person: directoryPerson(updated) });
    if (updated.sub) await change.tellGateway({ sub: updated.sub, email: updated.email }, removing);
    return { person: updated, previous };
  });
}

export async function setManager(
  sql: Sql,
  personId: string,
  managerId: string | null,
): Promise<{ person: PersonRow; previous: string | null }> {
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    const found = await tx.query(`SELECT ${personColumns} FROM org_people WHERE id = $1 AND ${notAgent}`, [personId]);
    if (!found.rows[0]) throw new OrgFailure("not_found", 404);
    const current = PersonRow.parse(found.rows[0]);
    if (current.manager_id === managerId) return { person: current, previous: current.manager_id };
    if (managerId !== null) {
      if (managerId === personId) throw new OrgFailure("invalid", 400);
      const manager = await tx.query<{ active: boolean }>(
        `SELECT active FROM org_people WHERE id = $1 AND ${notAgent}`,
        [managerId],
      );
      if (!manager.rows[0]?.active) throw new OrgFailure("invalid", 400);
      const chain = await tx.query<{ id: string }>(
        `WITH RECURSIVE chain(id, depth) AS (
           SELECT manager_id, 1 FROM org_people WHERE id = $1
           UNION ALL
           SELECT p.manager_id, chain.depth + 1 FROM org_people p JOIN chain ON p.id = chain.id
           WHERE chain.depth < 1000
         )
         SELECT id FROM chain WHERE id = $2 LIMIT 1`,
        [managerId, personId],
      );
      if (chain.rows.length > 0) throw new OrgFailure("invalid", 400);
    }
    const updated = PersonRow.parse(
      (
        await tx.query(`UPDATE org_people SET manager_id = $2 WHERE id = $1 RETURNING ${personColumns}`, [
          personId,
          managerId,
        ])
      ).rows[0],
    );
    await recordChange(tx, { kind: "person", person: directoryPerson(updated) });
    return { person: updated, previous: current.manager_id };
  });
}

const GroupRow = z.object({ id: z.string(), name: z.string(), members: z.coerce.number().int() });

export async function listGroups(sql: Sql): Promise<CompanyGroup[]> {
  const result = await sql.query(
    `SELECT g.id, g.name, (SELECT count(*) FROM org_group_members m WHERE m.group_id = g.id) AS members
     FROM org_groups g ORDER BY g.name`,
  );
  const spend = await spendBy(sql, "billing_group_id", await currentMonth(sql));
  return result.rows.map((row) => {
    const group = GroupRow.parse(row);
    return { ...group, monthSpendMicros: spend.get(group.id) ?? 0 };
  });
}

async function groupById(tx: Sql, groupId: string): Promise<CompanyGroup> {
  const result = await tx.query(
    `SELECT g.id, g.name, (SELECT count(*) FROM org_group_members m WHERE m.group_id = g.id) AS members
     FROM org_groups g WHERE g.id = $1`,
    [groupId],
  );
  if (!result.rows[0]) throw new OrgFailure("not_found", 404);
  const group = GroupRow.parse(result.rows[0]);
  const spend = await spendBy(tx, "billing_group_id", await currentMonth(tx));
  return { ...group, monthSpendMicros: spend.get(group.id) ?? 0 };
}

async function nameTaken(tx: Sql, name: string, exceptId: string | null): Promise<boolean> {
  const result = await tx.query("SELECT id FROM org_groups WHERE lower(name) = lower($1) AND id <> $2", [
    name,
    exceptId ?? "",
  ]);
  return result.rows.length > 0;
}

export async function createGroup(sql: Sql, name: string): Promise<CompanyGroup> {
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    if (await nameTaken(tx, name, null)) throw new OrgFailure("name_taken", 409);
    const id = newOrgId();
    await tx.query("INSERT INTO org_groups (id, name) VALUES ($1, $2)", [id, name]);
    await recordChange(tx, { kind: "group", group: { id, name } });
    return groupById(tx, id);
  });
}

export async function renameGroup(
  sql: Sql,
  groupId: string,
  name: string,
): Promise<{ group: CompanyGroup; previous: string }> {
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    const before = await groupById(tx, groupId);
    if (await nameTaken(tx, name, groupId)) throw new OrgFailure("name_taken", 409);
    await tx.query("UPDATE org_groups SET name = $2 WHERE id = $1", [groupId, name]);
    await recordChange(tx, { kind: "group", group: { id: groupId, name } });
    return { group: { ...before, name }, previous: before.name };
  });
}

export async function removeGroup(sql: Sql, groupId: string): Promise<CompanyGroup> {
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    const group = await groupById(tx, groupId);
    const members = await tx.query<{ person_id: string }>(
      "DELETE FROM org_group_members WHERE group_id = $1 RETURNING person_id",
      [groupId],
    );
    for (const member of members.rows) {
      await recordChange(tx, { kind: "member_removed", groupId, personId: member.person_id });
    }
    await tx.query("DELETE FROM org_groups WHERE id = $1", [groupId]);
    await recordChange(tx, { kind: "group_removed", groupId });
    return group;
  });
}

export async function changeMembers(
  sql: Sql,
  groupId: string,
  change: { add: readonly string[]; remove: readonly string[] },
): Promise<{ group: CompanyGroup; added: number; removed: number }> {
  return sql.transaction(async (tx) => {
    await lockDirectory(tx);
    await groupById(tx, groupId);
    const add = [...new Set(change.add)];
    if (add.length > 0) {
      const known = await tx.query<{ id: string }>(`SELECT id FROM org_people WHERE id = ANY($1) AND ${notAgent}`, [
        add,
      ]);
      if (known.rows.length !== add.length) throw new OrgFailure("not_found", 404);
    }
    let added = 0;
    for (const personId of add) {
      const inserted = await tx.query(
        "INSERT INTO org_group_members (group_id, person_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING person_id",
        [groupId, personId],
      );
      if (inserted.rows.length === 0) continue;
      added += 1;
      await recordChange(tx, { kind: "member_added", groupId, personId });
    }
    let removed = 0;
    for (const personId of new Set(change.remove)) {
      const deleted = await tx.query(
        "DELETE FROM org_group_members WHERE group_id = $1 AND person_id = $2 RETURNING person_id",
        [groupId, personId],
      );
      if (deleted.rows.length === 0) continue;
      removed += 1;
      await recordChange(tx, { kind: "member_removed", groupId, personId });
    }
    return { group: await groupById(tx, groupId), added, removed };
  });
}

export async function groupMembers(sql: Sql, groupId: string): Promise<CompanyPersonRef[]> {
  await groupById(sql, groupId);
  const result = await sql.query(
    `SELECT p.id, p.name, p.email FROM org_group_members m JOIN org_people p ON p.id = m.person_id
     WHERE m.group_id = $1 ORDER BY p.email`,
    [groupId],
  );
  return result.rows.map((row) =>
    z.object({ id: z.string(), name: z.string().nullable(), email: z.string() }).parse(row),
  );
}

export async function groupsOf(sql: Sql, personId: string): Promise<{ id: string; name: string }[]> {
  const result = await sql.query(
    `SELECT g.id, g.name FROM org_group_members m JOIN org_groups g ON g.id = m.group_id WHERE m.person_id = $1
     UNION
     SELECT g.id, g.name FROM org_agent_groups a JOIN org_groups g ON g.id = a.group_id WHERE a.agent_id = $1
     ORDER BY name`,
    [personId],
  );
  return result.rows.map((row) => z.object({ id: z.string(), name: z.string() }).parse(row));
}

export async function directoryPage(sql: Sql, after: number, limit: number): Promise<DirectoryPage> {
  const result = await sql.query("SELECT seq, change FROM org_directory_changes WHERE seq > $1 ORDER BY seq LIMIT $2", [
    after,
    limit + 1,
  ]);
  const rows = result.rows.map((row) => z.object({ seq: z.coerce.number().int(), change: DirectoryChange }).parse(row));
  const page = rows.slice(0, limit);
  return {
    seq: page.at(-1)?.seq ?? after,
    more: rows.length > limit,
    changes: page.map((row) => ({ seq: row.seq, ...row.change })),
  };
}
