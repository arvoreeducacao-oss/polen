import { z } from "zod";
import {
  DriveRole,
  PersonPicture,
  driveRoles,
  maxDriveAppWriteAudienceGroups,
  maxDriveItemReaders,
  maxDriveReaderNameLength,
  maxDriveTeamNameLength,
  type DriveAppWriteAudience,
  type DriveItem,
  type DriveItemReaders,
} from "@polen/shared";
import type { Sql } from "@polen/service";

export const StoredPicture = PersonPicture.nullable().catch(null);

const ReaderRow = z.object({
  item_id: z.string(),
  total: z.coerce.number().int(),
  person_id: z.string(),
  name: z.string().nullable(),
  email: z.string(),
  picture: StoredPicture,
});

export function pictureField(picture: string | null): { picture?: string } {
  return picture ? { picture } : {};
}

export function displayName(name: string | null, email: string | null): string {
  if (name) return name;
  if (email) return email.slice(0, email.indexOf("@"));
  return "";
}

const readersOfItems = `
  SELECT item_id, total, person_id, name, email, picture FROM (
    SELECT r.item_id, p.id AS person_id, p.name, p.email, p.picture,
      count(*) OVER (PARTITION BY r.item_id) AS total,
      row_number() OVER (
        PARTITION BY r.item_id ORDER BY lower(COALESCE(NULLIF(p.name, ''), p.email)), p.id
      ) AS position
    FROM (
      SELECT a.item_id, g.principal_id AS person_id
      FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'person'
      WHERE a.item_id = ANY($1::text[])
      UNION
      SELECT a.item_id, m.person_id
      FROM item_ancestors a
      JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'group'
      JOIN group_members m ON m.group_id = g.principal_id
      WHERE a.item_id = ANY($1::text[])
      UNION
      SELECT a.item_id, folder.owner_id
      FROM item_ancestors a JOIN items folder ON folder.id = a.ancestor_id
      WHERE a.item_id = ANY($1::text[]) AND a.depth > 0 AND folder.owner_id IS NOT NULL
      UNION
      SELECT a.item_id, member.id
      FROM item_ancestors a
      JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'company'
      JOIN people member ON member.active
      WHERE a.item_id = ANY($1::text[])
    ) r
    JOIN items i ON i.id = r.item_id
    JOIN people p ON p.id = r.person_id AND p.active
    WHERE i.owner_id IS DISTINCT FROM r.person_id
  ) ranked
  WHERE position <= $2
  ORDER BY item_id, position`;

const sharedWithCompany = `
  SELECT DISTINCT a.item_id
  FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'company'
  WHERE a.item_id = ANY($1::text[])`;

const companyRolesOfItems = `
  SELECT a.item_id, g.role
  FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'company'
  WHERE a.item_id = ANY($1::text[])`;

const ItemIdRow = z.object({ item_id: z.string() });
const CompanyRoleRow = z.object({ item_id: z.string(), role: DriveRole });

async function companyRoles(sql: Sql, itemIds: string[]): Promise<Map<string, DriveRole>> {
  const roles = new Map<string, DriveRole>();
  for (const raw of (await sql.query(companyRolesOfItems, [itemIds])).rows) {
    const row = CompanyRoleRow.parse(raw);
    const known = roles.get(row.item_id);
    if (!known || driveRoles.indexOf(row.role) > driveRoles.indexOf(known)) roles.set(row.item_id, row.role);
  }
  return roles;
}

export async function companySharedItemIds(sql: Sql, itemIds: string[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  return new Set((await sql.query(sharedWithCompany, [itemIds])).rows.map((raw) => ItemIdRow.parse(raw).item_id));
}

export async function withReaders(sql: Sql, items: DriveItem[]): Promise<DriveItem[]> {
  if (items.length === 0) return items;
  const ids = items.map((item) => item.id);
  const result = await sql.query(readersOfItems, [ids, maxDriveItemReaders]);
  const company = await companyRoles(sql, ids);
  const readers = new Map<string, DriveItemReaders>();
  for (const raw of result.rows) {
    const row = ReaderRow.parse(raw);
    const entry = readers.get(row.item_id) ?? { count: row.total, people: [] };
    entry.people.push({
      id: row.person_id,
      name: displayName(row.name, row.email).slice(0, maxDriveReaderNameLength),
      ...pictureField(row.picture),
    });
    readers.set(row.item_id, entry);
  }
  return items.map((item) => {
    const found = readers.get(item.id) ?? { count: 0, people: [] };
    const companyRole = company.get(item.id);
    return { ...item, readers: companyRole ? { ...found, company: true, companyRole } : found };
  });
}

const peopleWhoCanOpen = `
  SELECT count(DISTINCT r.person_id)::int AS people FROM (
    SELECT g.principal_id AS person_id
    FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'person'
    WHERE a.item_id = $1
    UNION
    SELECT m.person_id
    FROM item_ancestors a
    JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'group'
    JOIN group_members m ON m.group_id = g.principal_id
    WHERE a.item_id = $1
    UNION
    SELECT folder.owner_id
    FROM item_ancestors a JOIN items folder ON folder.id = a.ancestor_id
    WHERE a.item_id = $1 AND folder.owner_id IS NOT NULL
  ) r
  JOIN people p ON p.id = r.person_id AND p.active`;

const groupsThatCanOpen = `
  SELECT name FROM groups WHERE id IN (
    SELECT g.principal_id
    FROM item_ancestors a JOIN grants g ON g.item_id = a.ancestor_id AND g.principal_kind = 'group'
    WHERE a.item_id = $1
  )
  ORDER BY lower(name), id`;

const PeopleRow = z.object({ people: z.coerce.number().int().nonnegative() });
const GroupRow = z.object({ name: z.string() });

export const onlyTheCaller: DriveAppWriteAudience = { company: false, groups: [], groupCount: 0, people: 1 };

export async function audienceOf(sql: Sql, itemId: string): Promise<DriveAppWriteAudience> {
  const company = await sql.query(sharedWithCompany, [[itemId]]);
  const people = PeopleRow.parse((await sql.query(peopleWhoCanOpen, [itemId])).rows[0] ?? { people: 0 }).people;
  const groups = (await sql.query(groupsThatCanOpen, [itemId])).rows.map((raw) => GroupRow.parse(raw).name);
  return {
    company: company.rows.length > 0,
    groups: groups.slice(0, maxDriveAppWriteAudienceGroups).map((name) => name.slice(0, 200)),
    groupCount: groups.length,
    people,
  };
}

const teamNamesOfFolders = `
  SELECT DISTINCT ON (g.item_id) g.item_id, team.name
  FROM grants g JOIN groups team ON team.id = g.principal_id
  WHERE g.item_id = ANY($1::text[]) AND g.principal_kind = 'group'
  ORDER BY g.item_id, g.created_at, g.principal_id`;

const TeamNameRow = z.object({ item_id: z.string(), name: z.string() });

export async function withTeamNames(sql: Sql, items: DriveItem[]): Promise<DriveItem[]> {
  const ids = items.filter((item) => item.teamFolder).map((item) => item.id);
  if (ids.length === 0) return items;
  const names = new Map(
    (await sql.query(teamNamesOfFolders, [ids])).rows.map((raw) => {
      const row = TeamNameRow.parse(raw);
      return [row.item_id, row.name.slice(0, maxDriveTeamNameLength)];
    }),
  );
  return items.map((item) => {
    const teamName = names.get(item.id);
    return teamName ? { ...item, teamName } : item;
  });
}
