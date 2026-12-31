import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { PersonState, PersonStore } from "./push/store.ts";

export const sessionLimit = 20;
const staleFactor = 30;
export const SessionId = z.string().regex(/^ses_[a-z0-9]{24}$/);

export const WebSession = z.object({
  id: SessionId,
  createdAt: z.string(),
  lastSeenAt: z.string(),
  agent: z.string().max(80),
  os: z.string().max(40).nullable(),
  mobile: z.boolean(),
  device: z
    .string()
    .regex(/^dev_[a-z0-9]{16}$/)
    .optional(),
});
export type WebSession = z.infer<typeof WebSession>;

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";

export function newSessionId(): string {
  return `ses_${[...randomBytes(24)].map((byte) => alphabet[byte % alphabet.length]).join("")}`;
}

type AgentFacts = { agent: string; os: string | null; mobile: boolean };

function osOf(ua: string): string | null {
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return null;
}

function browserOf(ua: string): string | null {
  if (/Edg\//.test(ua)) return "Edge";
  if (/OPR\//.test(ua)) return "Opera";
  if (/FxiOS|Firefox\//.test(ua)) return "Firefox";
  if (/CriOS|Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return null;
}

function deviceOf(ua: string, os: string | null): string | null {
  if (/iPad/.test(ua)) return "iPad";
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (os === "Android") return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (os === "macOS") return "Mac";
  if (os === "Windows") return "Windows PC";
  if (os === "ChromeOS") return "Chromebook";
  if (os === "Linux") return "Linux PC";
  return null;
}

export function describeAgent(userAgent: string | undefined): AgentFacts {
  const ua = (userAgent ?? "").slice(0, 512);
  const os = osOf(ua);
  const parts = [deviceOf(ua, os), browserOf(ua)].filter((part): part is string => part !== null);
  return {
    agent: parts.length > 0 ? parts.join(" · ") : "Browser",
    os,
    mobile: /iPhone|iPod|Android.*Mobile|Mobile Safari/.test(ua),
  };
}

export function addSession(state: PersonState, session: WebSession): PersonState {
  const kept = state.sessions.filter((item) => item.id !== session.id).slice(-(sessionLimit - 1));
  return { ...state, sessions: [...kept, session] };
}

export function withoutSession(state: PersonState, sessionId: string): PersonState {
  return {
    ...state,
    sessions: state.sessions.filter((item) => item.id !== sessionId),
    subscriptions: state.subscriptions.filter((item) => item.sessionId !== sessionId),
  };
}

export function withoutAnyAccess(state: PersonState): PersonState {
  return { ...state, sessions: [], subscriptions: [], devices: [], pendingLinks: [], windowTickets: [] };
}

export type ForgetAccess = (computer: string, before: PersonState, after: PersonState) => void;

export async function changeAccess(
  store: PersonStore,
  computer: string,
  edit: (state: PersonState) => PersonState,
  forgetAccess: ForgetAccess,
): Promise<{ before: PersonState; after: PersonState }> {
  const seen: { before?: PersonState } = {};
  const after = await store.update(computer, (state) => {
    seen.before = state;
    return edit(state);
  });
  const before = seen.before ?? after;
  forgetAccess(computer, before, after);
  return { before, after };
}

type Known = { ids: ReadonlySet<string>; blocked: boolean; at: number; turn: number; missing: Set<string> };

export class SessionBook {
  private readonly store: PersonStore;
  private readonly freshMs: number;
  private readonly now: () => number;
  private readonly known = new Map<string, Known>();
  private readonly renewing = new Set<string>();
  private turns = 0;

  constructor(options: { store: PersonStore; freshMs?: number; now?: () => number }) {
    this.store = options.store;
    this.freshMs = options.freshMs ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  async valid(computer: string, sessionId: string): Promise<boolean> {
    const cached = this.known.get(computer);
    const fresh = cached && this.now() - cached.at < this.freshMs ? cached : null;
    if (fresh && (fresh.blocked || fresh.ids.has(sessionId) || fresh.missing.has(sessionId))) {
      if (this.now() - fresh.at >= this.freshMs / 2) this.renew(computer, fresh);
      return !fresh.blocked && fresh.ids.has(sessionId);
    }
    const entry = await this.read(computer, cached);
    if (entry === null) return false;
    if (!entry.ids.has(sessionId)) entry.missing.add(sessionId);
    return !entry.blocked && entry.ids.has(sessionId);
  }

  private renew(computer: string, cached: Known): void {
    if (this.renewing.has(computer)) return;
    this.renewing.add(computer);
    void this.read(computer, cached).finally(() => this.renewing.delete(computer));
  }

  private async read(computer: string, cached: Known | undefined): Promise<Known | null> {
    const asked = { at: this.now(), turn: this.nextTurn() };
    try {
      const state = await this.store.read(computer);
      const latest = this.known.get(computer);
      return latest && latest.turn > asked.turn ? latest : this.remember(computer, state, asked);
    } catch {
      return cached && this.now() - cached.at < this.freshMs * staleFactor ? cached : null;
    }
  }

  private nextTurn(): number {
    this.turns += 1;
    return this.turns;
  }

  remember(
    computer: string,
    state: PersonState,
    asked: { at: number; turn: number } = { at: this.now(), turn: this.nextTurn() },
  ): Known {
    const entry = {
      ids: new Set(state.sessions.map((item) => item.id)),
      blocked: state.blocked,
      at: asked.at,
      turn: asked.turn,
      missing: new Set<string>(),
    };
    this.known.delete(computer);
    this.known.set(computer, entry);
    while (this.known.size > 10_000) {
      const oldest = this.known.keys().next().value;
      if (oldest === undefined) break;
      this.known.delete(oldest);
    }
    return entry;
  }
}
