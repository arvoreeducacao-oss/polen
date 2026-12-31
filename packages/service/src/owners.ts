import { z } from "zod";
import { PersonPicture } from "@polen/identity";
import { deviceHeaders, type ServiceName, signDeviceCall } from "@polen/identity/device";

export type ComputerOwner = { sub: string | null; email: string; name: string | null; picture?: string | null };

export class OwnerLookupUnavailable extends Error {
  constructor() {
    super("owner lookup unavailable");
  }
}

export interface ComputerOwners {
  ownerOf(computer: string): Promise<ComputerOwner | null>;
}

export class StaticComputerOwners implements ComputerOwners {
  private readonly owners: ReadonlyMap<string, string>;

  constructor(owners: ReadonlyMap<string, string>) {
    this.owners = owners;
  }

  async ownerOf(computer: string): Promise<ComputerOwner | null> {
    const email = this.owners.get(computer);
    return email ? { sub: null, email, name: null } : null;
  }
}

export const principalsPath = "/gateway/internal/principals/computer/";

const ComputerPrincipal = z.object({
  kind: z.literal("computer"),
  id: z.string(),
  owner: z.object({
    sub: z.string().max(255).nullable(),
    email: z.email().max(320),
    name: z.string().max(200).nullable(),
    picture: PersonPicture.nullable().optional().catch(null),
  }),
  publicKey: z.null(),
  revokedAt: z.iso.datetime().nullable(),
});

type CachedOwner = { owner: ComputerOwner | null; fetchedAt: number };

export class GatewayComputerOwners implements ComputerOwners {
  private readonly gatewayUrl: string;
  private readonly serviceKey: Buffer;
  private readonly service: ServiceName;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly freshMs: number;
  private readonly staleMs: number;
  private readonly maxEntries: number;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, CachedOwner>();

  constructor(options: {
    gatewayUrl: string;
    serviceKey: Buffer;
    service: ServiceName;
    fetch?: typeof fetch;
    now?: () => number;
    freshMs?: number;
    staleMs?: number;
    maxEntries?: number;
    timeoutMs?: number;
  }) {
    this.gatewayUrl = new URL(options.gatewayUrl).origin;
    this.serviceKey = options.serviceKey;
    this.service = options.service;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.freshMs = options.freshMs ?? 60_000;
    this.staleMs = options.staleMs ?? 15 * 60_000;
    this.maxEntries = options.maxEntries ?? 10_000;
    this.timeoutMs = options.timeoutMs ?? 5_000;
  }

  async ownerOf(computer: string): Promise<ComputerOwner | null> {
    const cached = this.cache.get(computer);
    const now = this.now();
    if (cached && now - cached.fetchedAt < this.freshMs) return cached.owner;
    try {
      const owner = await this.ask(computer);
      this.remember(computer, { owner, fetchedAt: now });
      return owner;
    } catch (error) {
      if (!(error instanceof OwnerLookupUnavailable)) throw error;
      if (cached && now - cached.fetchedAt < this.staleMs) return cached.owner;
      throw error;
    }
  }

  private remember(computer: string, entry: CachedOwner): void {
    this.cache.delete(computer);
    this.cache.set(computer, entry);
    while (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private async ask(computer: string): Promise<ComputerOwner | null> {
    const target = `${principalsPath}${encodeURIComponent(computer)}`;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.gatewayUrl}${target}`, {
        method: "GET",
        headers: {
          ...deviceHeaders(
            signDeviceCall({
              key: this.serviceKey,
              device: { kind: "service", name: this.service },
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
      throw new OwnerLookupUnavailable();
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new OwnerLookupUnavailable();
    const parsed = ComputerPrincipal.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success || parsed.data.id !== computer) throw new OwnerLookupUnavailable();
    if (parsed.data.revokedAt !== null) return null;
    return parsed.data.owner;
  }
}
