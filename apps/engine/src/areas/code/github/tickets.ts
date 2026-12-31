import { randomBytes } from "node:crypto";

export type PushGrant = {
  conversationId: string;
  repository: string;
  ref: string;
  commit: string;
  previous: string;
};

export type TicketUse = "advertise" | "probe" | "push";

type Entry = PushGrant & { expiresAt: number; advertised: boolean; probes: number };

const maxProbes = 2;

export class PushTickets {
  private readonly entries = new Map<string, Entry>();
  private readonly outcomes = new Map<string, boolean>();
  private readonly awaiting = new Set<string>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: { ttlMs?: number; now?: () => number } = {}) {
    this.ttlMs = options.ttlMs ?? 60_000;
    this.now = options.now ?? Date.now;
  }

  mint(grant: PushGrant): string {
    this.sweep();
    const ticket = randomBytes(32).toString("base64url");
    this.entries.set(ticket, {
      ...grant,
      repository: grant.repository.toLowerCase(),
      commit: grant.commit.toLowerCase(),
      previous: grant.previous.toLowerCase(),
      expiresAt: this.now() + this.ttlMs,
      advertised: false,
      probes: 0,
    });
    return ticket;
  }

  use(ticket: string, repository: string, use: TicketUse): PushGrant | null {
    const entry = this.entries.get(ticket);
    if (!entry) return null;
    if (this.now() > entry.expiresAt || entry.repository !== repository.toLowerCase()) {
      this.entries.delete(ticket);
      return null;
    }
    const grant = {
      conversationId: entry.conversationId,
      repository: entry.repository,
      ref: entry.ref,
      commit: entry.commit,
      previous: entry.previous,
    };
    if (use === "advertise") {
      if (entry.advertised) {
        this.entries.delete(ticket);
        return null;
      }
      entry.advertised = true;
      return grant;
    }
    if (use === "probe") {
      if (entry.probes >= maxProbes) {
        this.entries.delete(ticket);
        return null;
      }
      entry.probes += 1;
      return grant;
    }
    this.entries.delete(ticket);
    this.awaiting.add(ticket);
    return grant;
  }

  burn(ticket: string): void {
    this.entries.delete(ticket);
  }

  settle(ticket: string, accepted: boolean): void {
    if (!this.awaiting.delete(ticket)) return;
    this.outcomes.set(ticket, accepted);
  }

  outcome(ticket: string): boolean {
    this.awaiting.delete(ticket);
    const accepted = this.outcomes.get(ticket) ?? false;
    this.outcomes.delete(ticket);
    return accepted;
  }

  private sweep(): void {
    const now = this.now();
    for (const [ticket, entry] of this.entries) if (now > entry.expiresAt) this.entries.delete(ticket);
  }
}

export type ReadGrant = {
  conversationId: string;
  repository: string;
};

export type ReadTicketUse = "advertise" | "upload";

type ReadEntry = ReadGrant & { expiresAt: number; advertises: number; uploads: number };

const maxReadAdvertises = 4;
const maxReadUploads = 32;

export class ReadTickets {
  private readonly entries = new Map<string, ReadEntry>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly maxAdvertises: number;
  private readonly maxUploads: number;

  constructor(options: { ttlMs?: number; now?: () => number; maxAdvertises?: number; maxUploads?: number } = {}) {
    this.ttlMs = options.ttlMs ?? 600_000;
    this.now = options.now ?? Date.now;
    this.maxAdvertises = options.maxAdvertises ?? maxReadAdvertises;
    this.maxUploads = options.maxUploads ?? maxReadUploads;
  }

  mint(grant: ReadGrant): string {
    this.sweep();
    const ticket = randomBytes(32).toString("base64url");
    this.entries.set(ticket, {
      conversationId: grant.conversationId,
      repository: grant.repository.toLowerCase(),
      expiresAt: this.now() + this.ttlMs,
      advertises: 0,
      uploads: 0,
    });
    return ticket;
  }

  use(ticket: string, repository: string, use: ReadTicketUse): ReadGrant | null {
    const entry = this.entries.get(ticket);
    if (!entry) return null;
    if (this.now() > entry.expiresAt || entry.repository !== repository.toLowerCase()) {
      this.entries.delete(ticket);
      return null;
    }
    if (use === "advertise") {
      if (entry.advertises >= this.maxAdvertises) {
        this.entries.delete(ticket);
        return null;
      }
      entry.advertises += 1;
    } else {
      if (entry.uploads >= this.maxUploads) {
        this.entries.delete(ticket);
        return null;
      }
      entry.uploads += 1;
    }
    return {
      conversationId: entry.conversationId,
      repository: entry.repository,
    };
  }

  burn(ticket: string): void {
    this.entries.delete(ticket);
  }

  private sweep(): void {
    const now = this.now();
    for (const [ticket, entry] of this.entries) if (now > entry.expiresAt) this.entries.delete(ticket);
  }
}
