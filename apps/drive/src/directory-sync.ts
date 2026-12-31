import { z } from "zod";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import { DirectoryPage, maxDirectoryPage, type DirectoryPerson } from "@polen/shared";
import { appendAudit } from "./audit.ts";
import { inAllowedDomain, newDriveId } from "./auth.ts";

export const directoryLockKey = 7_301_443;
export const directoryPath = "/org/internal/directory";

const maxPagesPerRun = 100;

export type DirectorySyncFailure = "unreachable" | "refused" | "invalid";

export type DirectorySyncResult =
  { ok: true; applied: number; seq: number } | { ok: false; reason: DirectorySyncFailure };

type PageChange = DirectoryPage["changes"][number];

const CursorRow = z.object({ seq: z.coerce.number().int().nonnegative() });
const PersonRef = z.object({ id: z.string(), email: z.string() });

async function readCursor(sql: Sql): Promise<number> {
  const result = await sql.query("SELECT seq FROM directory_cursor WHERE id = 1");
  return CursorRow.parse(result.rows[0]).seq;
}

function wellOrdered(page: DirectoryPage, after: number): boolean {
  let previous = after;
  for (const change of page.changes) {
    if (change.seq <= previous) return false;
    previous = change.seq;
  }
  return page.seq >= previous && (page.changes.length > 0 || page.seq === after);
}

export class DirectorySync {
  private readonly sql: Sql;
  private readonly orgUrl: string;
  private readonly orgKey: Buffer;
  private readonly allowedDomains: readonly string[];
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly pageSize: number;
  private running: Promise<DirectorySyncResult> | null = null;

  constructor(options: {
    sql: Sql;
    orgUrl: string;
    orgKey: Buffer;
    allowedDomains: readonly string[];
    fetch?: typeof fetch;
    timeoutMs?: number;
    pageSize?: number;
  }) {
    this.sql = options.sql;
    this.orgUrl = new URL(options.orgUrl).origin;
    this.orgKey = options.orgKey;
    this.allowedDomains = options.allowedDomains;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.pageSize = Math.min(options.pageSize ?? maxDirectoryPage, maxDirectoryPage);
  }

  syncOnce(): Promise<DirectorySyncResult> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<DirectorySyncResult> {
    let applied = 0;
    let seq = await readCursor(this.sql);
    for (let pages = 0; pages < maxPagesPerRun; pages += 1) {
      const page = await this.fetchPage(seq);
      if (!page.ok) return page;
      const done = await this.apply(seq, page.data);
      applied += done.applied;
      seq = done.seq;
      if (!page.data.more) break;
    }
    return { ok: true, applied, seq };
  }

  private async fetchPage(
    after: number,
  ): Promise<{ ok: true; data: DirectoryPage } | { ok: false; reason: DirectorySyncFailure }> {
    const target = `${directoryPath}?after=${after}&limit=${this.pageSize}`;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.orgUrl}${target}`, {
        headers: {
          ...deviceHeaders(
            signDeviceCall({
              key: this.orgKey,
              device: { kind: "service", name: "drive" },
              method: "GET",
              target,
              body: "",
            }),
          ),
        },
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      return { ok: false, reason: "unreachable" };
    }
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "refused" };
    if (!response.ok) return { ok: false, reason: "unreachable" };
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return { ok: false, reason: "invalid" };
    }
    const page = DirectoryPage.safeParse(json);
    if (!page.success || !wellOrdered(page.data, after)) return { ok: false, reason: "invalid" };
    return { ok: true, data: page.data };
  }

  private apply(after: number, page: DirectoryPage): Promise<{ applied: number; seq: number }> {
    return this.sql.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock($1)", [directoryLockKey]);
      const current = await readCursor(tx);
      if (current !== after) return { applied: 0, seq: current };
      for (const change of page.changes) await this.applyChange(tx, change);
      await linkManagers(tx);
      await tx.query("UPDATE directory_cursor SET seq = $1, synced_at = now() WHERE id = 1", [page.seq]);
      return { applied: page.changes.length, seq: page.seq };
    });
  }

  private async applyChange(tx: Sql, change: PageChange): Promise<void> {
    switch (change.kind) {
      case "person":
        await this.applyPerson(tx, change.person);
        return;
      case "group":
        await tx.query(
          "INSERT INTO groups (id, name) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name",
          [change.group.id, change.group.name],
        );
        return;
      case "group_removed": {
        const removed = await tx.query(
          "DELETE FROM grants WHERE principal_kind = 'group' AND principal_id = $1 RETURNING item_id",
          [change.groupId],
        );
        const group = await tx.query("DELETE FROM groups WHERE id = $1 RETURNING id", [change.groupId]);
        if (group.rows.length === 0 && removed.rows.length === 0) return;
        await appendAudit(tx, {
          actorId: null,
          deviceId: null,
          action: "group.removed",
          itemId: null,
          details: { groupId: change.groupId, grants: removed.rows.length },
        });
        return;
      }
      case "member_added":
        await tx.query(
          `INSERT INTO group_members (group_id, person_id)
           SELECT g.id, p.id FROM groups g, people p WHERE g.id = $1 AND p.org_id = $2
           ON CONFLICT DO NOTHING`,
          [change.groupId, change.personId],
        );
        return;
      case "member_removed":
        await tx.query(
          "DELETE FROM group_members WHERE group_id = $1 AND person_id IN (SELECT id FROM people WHERE org_id = $2)",
          [change.groupId, change.personId],
        );
        return;
    }
  }

  private async applyPerson(tx: Sql, person: DirectoryPerson): Promise<void> {
    const email = person.email.toLowerCase();
    const allowed = inAllowedDomain(email, this.allowedDomains);
    const active = person.active && allowed;
    const known = await tx.query("SELECT id, email FROM people WHERE org_id = $1", [person.id]);
    const row = known.rows[0] ? PersonRef.parse(known.rows[0]) : null;
    if (row) {
      const emailTaken =
        email !== row.email && (await tx.query("SELECT 1 FROM people WHERE email = $1", [email])).rows.length > 0;
      await tx.query(
        `UPDATE people SET email = $2, name = COALESCE($3, name), active = $4, role = $5, manager_org_id = $6,
           picture = $7, inactive_since = CASE WHEN $4 THEN NULL ELSE COALESCE(inactive_since, now()) END
         WHERE id = $1`,
        [
          row.id,
          emailTaken || !allowed ? row.email : email,
          person.name,
          active,
          person.role,
          person.managerId ?? null,
          person.picture ?? null,
        ],
      );
      return;
    }
    if (!allowed) {
      await tx.query(
        "UPDATE people SET active = false, inactive_since = COALESCE(inactive_since, now()) WHERE email = $1",
        [email],
      );
      return;
    }
    await tx.query(
      `INSERT INTO people (id, email, name, active, role, org_id, manager_org_id, picture, inactive_since)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $4 THEN NULL ELSE now() END)
       ON CONFLICT (email) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, people.name),
         active = EXCLUDED.active,
         role = EXCLUDED.role,
         org_id = EXCLUDED.org_id,
         manager_org_id = EXCLUDED.manager_org_id,
         picture = EXCLUDED.picture,
         inactive_since = CASE WHEN EXCLUDED.active THEN NULL ELSE COALESCE(people.inactive_since, now()) END`,
      [
        newDriveId(),
        email,
        person.name,
        active,
        person.role,
        person.id,
        person.managerId ?? null,
        person.picture ?? null,
      ],
    );
  }
}

async function linkManagers(tx: Sql): Promise<void> {
  await tx.query(
    `UPDATE people p SET manager_id = m.id FROM people m
     WHERE p.org_id IS NOT NULL AND p.manager_org_id IS NOT NULL AND m.org_id = p.manager_org_id
       AND m.id <> p.id AND p.manager_id IS DISTINCT FROM m.id`,
  );
  await tx.query(
    `UPDATE people SET manager_id = NULL
     WHERE org_id IS NOT NULL AND manager_id IS NOT NULL AND (
       manager_org_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM people m WHERE m.org_id = people.manager_org_id))`,
  );
}
