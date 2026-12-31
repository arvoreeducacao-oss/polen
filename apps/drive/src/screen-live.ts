import { createHash } from "node:crypto";
import { z } from "zod";
import {
  ScreensAgentActivity,
  ScreensLiveCursor,
  ScreensLiveView,
  ScreensLiveClient,
  maxScreensLiveAgents,
  screenKeyOf,
  screenPersonHandle,
  screensAgentForgetMs,
  screensLiveStaleMs,
  screensLiveWaitMs,
  type ScreensAgentAction,
  type ScreensLivePerson,
  type ScreensLiveRead,
  type ScreensLiveState,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import { openFile } from "./screens.ts";
import { StoredPicture, pictureField } from "./readers.ts";

export type ScreensAgentReport = {
  action: ScreensAgentAction;
  session?: string;
  screen?: string;
  proposal?: string;
  version?: number;
  name?: string;
  el?: string;
  section?: string;
  page?: string;
  boardX?: number;
  boardY?: number;
  variantOf?: string;
  after?: string;
};

type OpenedLive = { fileId: string; proposal: string | null; until: number };

type Waiter = { after: number; wake: () => void };

const accessMs = 30_000;
const cleanupEveryMs = 10 * 60 * 1000;
const forgetRowsMs = 60 * 60 * 1000;

const Row = z.object({
  client_id: z.string(),
  person_id: z.string(),
  kind: z.enum(["person", "agent"]),
  state: z.unknown(),
  seq: z.coerce.number().int(),
  gone: z.boolean(),
  fresh: z.boolean(),
  picture: StoredPicture,
});

const PersonState = z.object({
  name: z.string(),
  login: z.string().optional(),
  cursor: ScreensLiveCursor.nullable().catch(null),
  view: ScreensLiveView.nullable().catch(null),
  following: ScreensLiveClient.nullable().catch(null),
});

const MaxRow = z.object({ file_id: z.string(), seq: z.coerce.number().int() });

function slug(text: string, fallback: string): string {
  const key = screenKeyOf(text).slice(0, 38).replace(/-+$/g, "");
  if (!key) return fallback;
  return /^[a-z]/.test(key) ? key : `a-${key}`.slice(0, 38);
}

function firstName(caller: DriveCaller): string {
  const name = caller.name?.trim() || caller.email.slice(0, caller.email.indexOf("@"));
  return name.split(/\s+/)[0] ?? name;
}

export function agentIdentity(caller: DriveCaller): { handle: string; via: string | null } {
  if (caller.agent) return { handle: slug(caller.name ?? "", "agent"), via: null };
  const via = slug(firstName(caller), "someone");
  if (caller.app) return { handle: slug(caller.app.name, "agent"), via };
  return { handle: brand.slug, via };
}

function digest(text: string, length: number): string {
  return createHash("sha256").update(text).digest("hex").slice(0, length);
}

export class ScreensLive {
  private readonly sql: Sql;
  private readonly tickMs: number;
  private readonly waitMs: number;
  private readonly opened = new Map<string, OpenedLive>();
  private readonly waiters = new Map<string, Set<Waiter>>();
  private ticking = false;
  private cleanedAt = 0;

  constructor(sql: Sql, options: { tickMs?: number; waitMs?: number } = {}) {
    this.sql = sql;
    this.tickMs = options.tickMs ?? 150;
    this.waitMs = options.waitMs ?? screensLiveWaitMs;
  }

  private async open(caller: DriveCaller, itemId: string): Promise<OpenedLive> {
    const key = `${caller.personId}\u0000${itemId}`;
    const cached = this.opened.get(key);
    if (cached && cached.until > Date.now()) return cached;
    const file = await openFile(this.sql, caller, itemId, "read");
    if (this.opened.size > 5_000) this.opened.clear();
    const fresh = { fileId: file.fileId, proposal: file.proposal?.key ?? null, until: Date.now() + accessMs };
    this.opened.set(key, fresh);
    return fresh;
  }

  async write(caller: DriveCaller, itemId: string, state: ScreensLiveState): Promise<void> {
    const { fileId } = await this.open(caller, itemId);
    const stored = {
      name: caller.name?.trim() || caller.email,
      login: screenPersonHandle(caller.email),
      cursor: state.cursor ?? null,
      view: state.view ?? null,
      following: state.following ?? null,
    };
    const saved = await this.sql.query<{ seq: string }>(
      `INSERT INTO screen_live (file_id, client_id, person_id, kind, state, seq, seen_at, gone)
       VALUES ($1, $2, $3, 'person', $4, nextval('screen_live_seq'), now(), false)
       ON CONFLICT (file_id, client_id) DO UPDATE
       SET state = EXCLUDED.state, seq = EXCLUDED.seq, seen_at = now(), gone = false
       WHERE screen_live.person_id = EXCLUDED.person_id AND screen_live.kind = 'person'
       RETURNING seq`,
      [fileId, state.client, caller.personId, JSON.stringify(stored)],
    );
    const seq = saved.rows[0]?.seq;
    if (seq === undefined) throw new DriveFailure("forbidden", 403);
    this.wakeFile(fileId, Number(seq));
    await this.cleanup();
  }

  async leave(caller: DriveCaller, itemId: string, client: string): Promise<void> {
    const { fileId } = await this.open(caller, itemId);
    const left = await this.sql.query<{ seq: string }>(
      `UPDATE screen_live SET gone = true, seq = nextval('screen_live_seq')
       WHERE file_id = $1 AND client_id = $2 AND person_id = $3 AND kind = 'person' AND NOT gone
       RETURNING seq`,
      [fileId, client, caller.personId],
    );
    const seq = left.rows[0]?.seq;
    if (seq !== undefined) this.wakeFile(fileId, Number(seq));
  }

  async agent(caller: DriveCaller, itemId: string, report: ScreensAgentReport): Promise<void> {
    const { fileId, proposal } = await this.open(caller, itemId);
    const { handle, via } = agentIdentity(caller);
    const session = report.session ?? digest(caller.deviceId, 12);
    const activity = ScreensAgentActivity.safeParse({
      ...report,
      ...(report.proposal || proposal ? { proposal: report.proposal ?? proposal } : {}),
      ...(report.name ? { name: report.name.slice(0, 120) } : {}),
      ...(report.el ? { el: report.el.slice(0, 120) } : {}),
      handle,
      session,
      ...(via ? { via } : {}),
      at: new Date().toISOString(),
    });
    if (!activity.success) return;
    const saved = await this.sql.query<{ seq: string }>(
      `INSERT INTO screen_live (file_id, client_id, person_id, kind, state, seq, seen_at, gone)
       VALUES ($1, $2, $3, 'agent', $4, nextval('screen_live_seq'), now(), false)
       ON CONFLICT (file_id, client_id) DO UPDATE
       SET state = EXCLUDED.state, seq = EXCLUDED.seq, seen_at = now(), gone = false
       WHERE screen_live.person_id = EXCLUDED.person_id AND screen_live.kind = 'agent'
       RETURNING seq`,
      [
        fileId,
        `agent-${digest(`${caller.deviceId}\u0000${session}`, 24)}`,
        caller.personId,
        JSON.stringify(activity.data),
      ],
    );
    const seq = saved.rows[0]?.seq;
    if (seq !== undefined) this.wakeFile(fileId, Number(seq));
  }

  async read(
    caller: DriveCaller,
    itemId: string,
    after: number,
    wait: boolean,
    signal?: AbortSignal,
  ): Promise<ScreensLiveRead> {
    const { fileId } = await this.open(caller, itemId);
    const first = await this.changes(fileId, after);
    if (!wait || first.changed || signal?.aborted) return first.read;
    await this.until(fileId, after, signal);
    return (await this.changes(fileId, after)).read;
  }

  private async changes(fileId: string, after: number): Promise<{ changed: boolean; read: ScreensLiveRead }> {
    const stale = screensLiveStaleMs / 1000;
    const found = await this.sql.query(
      `SELECT l.client_id, l.person_id, l.kind, l.state, l.seq, l.gone,
         l.seen_at > now() - make_interval(secs => $3) AS fresh, p.picture
       FROM screen_live l LEFT JOIN people p ON p.id = l.person_id
       WHERE l.file_id = $1 AND l.seq > $2 ORDER BY l.seq`,
      [fileId, after, stale],
    );
    const rows = found.rows.map((row) => Row.parse(row));
    const people: ScreensLivePerson[] = [];
    for (const row of rows) {
      if (row.kind !== "person") continue;
      if (after === 0 && (row.gone || !row.fresh)) continue;
      const state = PersonState.safeParse(row.state);
      if (!state.success) continue;
      people.push({
        client: row.client_id,
        personId: row.person_id,
        ...state.data,
        ...pictureField(row.picture),
        gone: row.gone || !row.fresh,
      });
    }
    const present = await this.sql.query<{ client_id: string }>(
      `SELECT client_id FROM screen_live
       WHERE file_id = $1 AND kind = 'person' AND NOT gone AND seen_at > now() - make_interval(secs => $2)`,
      [fileId, stale],
    );
    const agentsChanged = after === 0 || rows.some((row) => row.kind === "agent");
    const agents = agentsChanged ? await this.agents(fileId) : null;
    const seq = rows.reduce((top, row) => Math.max(top, row.seq), after);
    return {
      changed: rows.length > 0,
      read: { seq, people, present: present.rows.map((row) => row.client_id), agents },
    };
  }

  private async agents(fileId: string): Promise<ScreensAgentActivity[]> {
    const found = await this.sql.query<{ state: unknown }>(
      `SELECT state FROM screen_live
       WHERE file_id = $1 AND kind = 'agent' AND seen_at > now() - make_interval(secs => $2)
       ORDER BY seen_at DESC LIMIT $3`,
      [fileId, screensAgentForgetMs / 1000, maxScreensLiveAgents],
    );
    return found.rows.flatMap((row) => {
      const parsed = ScreensAgentActivity.safeParse(row.state);
      return parsed.success ? [parsed.data] : [];
    });
  }

  private until(fileId: string, after: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      let set = this.waiters.get(fileId);
      if (!set) {
        set = new Set();
        this.waiters.set(fileId, set);
      }
      const waiters = set;
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        waiters.delete(waiter);
        if (waiters.size === 0 && this.waiters.get(fileId) === waiters) this.waiters.delete(fileId);
        resolve();
      };
      const waiter: Waiter = { after, wake: finish };
      const timer = setTimeout(finish, this.waitMs);
      signal?.addEventListener("abort", finish, { once: true });
      waiters.add(waiter);
      this.tick();
    });
  }

  private wakeFile(fileId: string, seq: number): void {
    for (const waiter of [...(this.waiters.get(fileId) ?? [])]) if (seq > waiter.after) waiter.wake();
  }

  private tick(): void {
    if (this.ticking || this.waiters.size === 0) return;
    this.ticking = true;
    const timer = setTimeout(() => {
      void this.poll().finally(() => {
        this.ticking = false;
        this.tick();
      });
    }, this.tickMs);
    timer.unref?.();
  }

  private async poll(): Promise<void> {
    const files = [...this.waiters.keys()];
    if (files.length === 0) return;
    const found = await this.sql
      .query("SELECT file_id, max(seq) AS seq FROM screen_live WHERE file_id = ANY($1::text[]) GROUP BY file_id", [
        files,
      ])
      .catch(() => ({ rows: [] }));
    for (const row of found.rows) {
      const parsed = MaxRow.safeParse(row);
      if (parsed.success) this.wakeFile(parsed.data.file_id, parsed.data.seq);
    }
  }

  private async cleanup(): Promise<void> {
    if (Date.now() - this.cleanedAt < cleanupEveryMs) return;
    this.cleanedAt = Date.now();
    await this.sql
      .query("DELETE FROM screen_live WHERE seen_at < now() - make_interval(secs => $1)", [forgetRowsMs / 1000])
      .catch(() => undefined);
  }
}
