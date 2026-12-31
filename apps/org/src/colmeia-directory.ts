import { z } from "zod";
import type { Sql } from "@polen/service";
import { recordEvent, type AuditSource } from "./audit.ts";
import {
  PersonRow,
  directoryPerson,
  lockDirectory,
  newOrgId,
  notAgent,
  personColumns,
  recordChange,
} from "./directory.ts";

export const maxColmeiaDirectoryPeople = 5_000;
export const maxColmeiaGroupPrefixLength = 40;
export const colmeiaChangeFloor = 10;
export const colmeiaLossShare = 0.2;
export const colmeiaMoveShare = 0.5;

const Email = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .transform((value) => value.toLowerCase());

const AreaName = z.string().trim().min(1).max(120);

export const ColmeiaDirectoryEntry = z.object({
  email: Email,
  area: AreaName.nullable(),
  managerEmail: Email.nullable(),
});
export type ColmeiaDirectoryEntry = z.infer<typeof ColmeiaDirectoryEntry>;

export const ColmeiaDirectoryBody = z.object({
  people: z.array(ColmeiaDirectoryEntry).min(1).max(maxColmeiaDirectoryPeople),
});

export type ColmeiaSyncResult = {
  matched: number;
  groupsCreated: number;
  groupsRemoved: number;
  membersAdded: number;
  membersRemoved: number;
  managersChanged: number;
  nameConflicts: number;
};

export type ColmeiaUpheaval = { areasLost: number; areasMoved: number; managersLost: number };

export class ColmeiaPushRefused extends Error {
  readonly upheaval: ColmeiaUpheaval;
  constructor(upheaval: ColmeiaUpheaval) {
    super("the directory push would change the area or the manager of too many people");
    this.upheaval = upheaval;
  }
}

function tooMany(changed: number, placed: number, share: number): boolean {
  return changed > Math.max(colmeiaChangeFloor, placed * share);
}

const colmeiaSource: AuditSource = { actorId: null, deviceId: null, from: { kind: "automatic", name: "Colmeia" } };

const GroupRow = z.object({ id: z.string(), name: z.string() });
const MemberRow = z.object({ group_id: z.string(), person_id: z.string() });

type GroupChange = { id: string; name: string; added: number; removed: number; created: boolean };
type ManagerChange = { person: PersonRow; previous: string | null };

function groupNameFor(prefix: string, area: string): string {
  return `${prefix}${area}`.slice(0, 200);
}

async function wouldLoop(tx: Sql, personId: string, managerId: string): Promise<boolean> {
  if (managerId === personId) return true;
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
  return chain.rows.length > 0;
}

export async function syncColmeiaDirectory(
  sql: Sql,
  input: { entries: readonly ColmeiaDirectoryEntry[]; groupPrefix: string },
): Promise<ColmeiaSyncResult> {
  const result: ColmeiaSyncResult = {
    matched: 0,
    groupsCreated: 0,
    groupsRemoved: 0,
    membersAdded: 0,
    membersRemoved: 0,
    managersChanged: 0,
    nameConflicts: 0,
  };
  const groupChanges = new Map<string, GroupChange>();
  const removedGroups: { id: string; name: string }[] = [];
  const managerChanges: ManagerChange[] = [];

  await sql.transaction(async (tx) => {
    await lockDirectory(tx);
    const peopleRows = await tx.query(`SELECT ${personColumns} FROM org_people WHERE ${notAgent}`);
    const people = peopleRows.rows.map((row) => PersonRow.parse(row));
    const byEmail = new Map(people.map((person) => [person.email.toLowerCase(), person]));

    const syncedRows = await tx.query("SELECT id, name FROM org_groups WHERE managed_by = 'colmeia'");
    const synced = new Map(
      syncedRows.rows.map((row) => GroupRow.parse(row)).map((group) => [group.name.toLowerCase(), group]),
    );
    const memberRows = await tx.query(
      `SELECT m.group_id, m.person_id FROM org_group_members m
       JOIN org_groups g ON g.id = m.group_id WHERE g.managed_by = 'colmeia'`,
    );
    const membership = new Map<string, Set<string>>();
    for (const row of memberRows.rows.map((raw) => MemberRow.parse(raw))) {
      const groups = membership.get(row.person_id) ?? new Set<string>();
      groups.add(row.group_id);
      membership.set(row.person_id, groups);
    }

    const entries = new Map(input.entries.map((entry) => [entry.email.toLowerCase(), entry]));
    const activeManagerId = (managerEmail: string | null): string | null => {
      const manager = managerEmail === null ? null : (byEmail.get(managerEmail) ?? null);
      return manager?.active ? manager.id : null;
    };
    const active = people.filter((person) => person.active);
    const withArea = active.filter((person) => (membership.get(person.id)?.size ?? 0) > 0);
    const withManager = active.filter((person) => person.manager_id !== null);
    const handMadeRows = await tx.query<{ name: string }>(
      "SELECT lower(name) AS name FROM org_groups WHERE managed_by IS NULL",
    );
    const handMade = new Set(handMadeRows.rows.map((row) => row.name));
    const areaOf = (person: PersonRow) => entries.get(person.email.toLowerCase())?.area ?? null;
    const areasLost = withArea.filter((person) => areaOf(person) === null).length;
    const areasMoved = withArea.filter((person) => {
      const area = areaOf(person);
      if (area === null) return false;
      const name = groupNameFor(input.groupPrefix, area).toLowerCase();
      if (handMade.has(name)) return false;
      const target = synced.get(name);
      return !target || !membership.get(person.id)?.has(target.id);
    }).length;
    const managersLost = withManager.filter((person) => {
      const entry = entries.get(person.email.toLowerCase());
      return entry !== undefined && activeManagerId(entry.managerEmail) === null;
    }).length;
    if (
      tooMany(areasLost, withArea.length, colmeiaLossShare) ||
      tooMany(areasMoved, withArea.length, colmeiaMoveShare) ||
      tooMany(managersLost, withManager.length, colmeiaLossShare)
    ) {
      throw new ColmeiaPushRefused({ areasLost, areasMoved, managersLost });
    }

    const changeFor = (group: { id: string; name: string }, created = false): GroupChange => {
      const known = groupChanges.get(group.id);
      if (known) return known;
      const fresh = { id: group.id, name: group.name, added: 0, removed: 0, created };
      groupChanges.set(group.id, fresh);
      return fresh;
    };

    const groupForArea = async (area: string): Promise<{ id: string; name: string } | null> => {
      const name = groupNameFor(input.groupPrefix, area);
      const known = synced.get(name.toLowerCase());
      if (known) return known;
      const taken = await tx.query("SELECT 1 FROM org_groups WHERE lower(name) = lower($1)", [name]);
      if (taken.rows.length > 0) {
        result.nameConflicts += 1;
        return null;
      }
      const group = { id: newOrgId(), name };
      await tx.query("INSERT INTO org_groups (id, name, managed_by) VALUES ($1, $2, 'colmeia')", [group.id, name]);
      await recordChange(tx, { kind: "group", group });
      synced.set(name.toLowerCase(), group);
      changeFor(group, true);
      result.groupsCreated += 1;
      return group;
    };

    const placeInArea = async (person: PersonRow, area: string | null) => {
      const target = area === null ? null : await groupForArea(area);
      const current = membership.get(person.id) ?? new Set<string>();
      for (const groupId of [...current]) {
        if (target && groupId === target.id) continue;
        if (area !== null && target === null) continue;
        await tx.query("DELETE FROM org_group_members WHERE group_id = $1 AND person_id = $2", [groupId, person.id]);
        await recordChange(tx, { kind: "member_removed", groupId, personId: person.id });
        current.delete(groupId);
        const group = [...synced.values()].find((candidate) => candidate.id === groupId);
        if (group) changeFor(group).removed += 1;
        result.membersRemoved += 1;
      }
      if (target && !current.has(target.id)) {
        await tx.query("INSERT INTO org_group_members (group_id, person_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
          target.id,
          person.id,
        ]);
        await recordChange(tx, { kind: "member_added", groupId: target.id, personId: person.id });
        current.add(target.id);
        changeFor(target).added += 1;
        result.membersAdded += 1;
      }
      membership.set(person.id, current);
    };

    const setManager = async (person: PersonRow, managerEmail: string | null) => {
      const managerId = activeManagerId(managerEmail);
      if (person.manager_id === managerId) return;
      if (managerId !== null && (await wouldLoop(tx, person.id, managerId))) return;
      const updated = PersonRow.parse(
        (
          await tx.query(`UPDATE org_people SET manager_id = $2 WHERE id = $1 RETURNING ${personColumns}`, [
            person.id,
            managerId,
          ])
        ).rows[0],
      );
      await recordChange(tx, { kind: "person", person: directoryPerson(updated) });
      managerChanges.push({ person: updated, previous: person.manager_id });
      byEmail.set(updated.email.toLowerCase(), updated);
      result.managersChanged += 1;
    };

    for (const person of people) {
      const entry = entries.get(person.email.toLowerCase());
      if (entry) result.matched += 1;
      await placeInArea(person, entry?.area ?? null);
    }
    for (const person of people) {
      const entry = entries.get(person.email.toLowerCase());
      if (!entry) continue;
      const fresh = byEmail.get(person.email.toLowerCase()) ?? person;
      await setManager(fresh, entry.managerEmail);
    }

    const wanted = new Set(
      input.entries.flatMap((entry) => (entry.area ? [groupNameFor(input.groupPrefix, entry.area).toLowerCase()] : [])),
    );
    for (const [key, group] of synced) {
      if (wanted.has(key)) continue;
      const members = await tx.query("SELECT 1 FROM org_group_members WHERE group_id = $1 LIMIT 1", [group.id]);
      if (members.rows.length > 0) continue;
      await tx.query("DELETE FROM org_groups WHERE id = $1", [group.id]);
      await recordChange(tx, { kind: "group_removed", groupId: group.id });
      synced.delete(key);
      groupChanges.delete(group.id);
      removedGroups.push(group);
      result.groupsRemoved += 1;
    }
  });

  for (const change of groupChanges.values()) {
    if (change.created) {
      await recordEvent(sql, colmeiaSource, {
        action: "group_created",
        object: { kind: "group", id: change.id, label: change.name },
        detail: {},
      });
    }
    if (change.added + change.removed > 0) {
      await recordEvent(sql, colmeiaSource, {
        action: "group_members_changed",
        object: { kind: "group", id: change.id, label: change.name },
        detail: { added: change.added, removed: change.removed },
      });
    }
  }
  for (const group of removedGroups) {
    await recordEvent(sql, colmeiaSource, {
      action: "group_removed",
      object: { kind: "group", id: group.id, label: group.name },
      detail: {},
    });
  }
  for (const change of managerChanges) {
    await recordEvent(sql, colmeiaSource, {
      action: "manager_changed",
      object: { kind: "person", id: change.person.id, label: change.person.name ?? change.person.email },
      detail: { from: change.previous ?? "none", to: change.person.manager_id ?? "none" },
    });
  }
  return result;
}

export type ColmeiaSettings = {
  directoryKey: string | null;
  groupPrefix: string;
};
