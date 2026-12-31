import { z } from "zod";
import { ComputerName, PersonPicture } from "@polen/identity";
import { JsonFolder } from "../json-folder.ts";
import type { KubernetesApi } from "../kubernetes/client.ts";
import { Device, PendingLink, deviceLimit, pendingLinkLimit } from "../relay/devices.ts";
import { LinkedBrowser, browserLimit } from "../browsers.ts";
import { computerLabel, legacyComputerLabel, managedByLabel, managedByValue } from "../kubernetes/template.ts";
import { SessionId, WebSession, sessionLimit } from "../sessions.ts";

const pushHosts = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
  "notify.windows.com",
];

export const subscriptionLimit = 10;

export const PushSubscription = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine((value) => {
      const host = new URL(value).hostname;
      return pushHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    }),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{60,120}={0,2}$/),
    auth: z.string().regex(/^[A-Za-z0-9_-]{16,40}={0,2}$/),
  }),
});
export type PushSubscription = z.infer<typeof PushSubscription>;

export const StoredSubscription = PushSubscription.extend({ sessionId: SessionId.optional() });
export type StoredSubscription = z.infer<typeof StoredSubscription>;

export const windowTicketLimit = 5;

export const WindowTicket = z.object({
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  device: z.string().regex(/^dev_[a-z0-9]{16}$/),
  expiresAt: z.string(),
});
export type WindowTicket = z.infer<typeof WindowTicket>;

export const PersonState = z.object({
  subscriptions: z.array(StoredSubscription).max(subscriptionLimit).default([]),
  devices: z.array(Device).max(deviceLimit).default([]),
  browsers: z.array(LinkedBrowser).max(browserLimit).catch([]).default([]),
  pendingLinks: z.array(PendingLink).max(pendingLinkLimit).default([]),
  sessions: z.array(WebSession).max(sessionLimit).default([]),
  windowTickets: z.array(WindowTicket).max(windowTicketLimit).default([]),
  blocked: z.boolean().default(false),
  picture: PersonPicture.nullable().optional().catch(null),
});
export type PersonState = z.infer<typeof PersonState>;

export function emptyPersonState(): PersonState {
  return {
    subscriptions: [],
    devices: [],
    browsers: [],
    pendingLinks: [],
    sessions: [],
    windowTickets: [],
    blocked: false,
  };
}

export interface PersonStore {
  read(computer: string): Promise<PersonState>;
  recent?(computer: string, maxAgeMs: number): PersonState | null;
  update(computer: string, change: (state: PersonState) => PersonState): Promise<PersonState>;
}

export function addSubscription(state: PersonState, subscription: StoredSubscription): PersonState {
  const others = state.subscriptions.filter((item) => item.endpoint !== subscription.endpoint);
  return { ...state, subscriptions: [...others, subscription].slice(-subscriptionLimit) };
}

export function removeSubscriptions(state: PersonState, endpoints: string[]): PersonState {
  return { ...state, subscriptions: state.subscriptions.filter((item) => !endpoints.includes(item.endpoint)) };
}

export class MemoryPersonStore implements PersonStore {
  private readonly states = new Map<string, PersonState>();

  async read(computer: string): Promise<PersonState> {
    return this.states.get(computer) ?? emptyPersonState();
  }

  async update(computer: string, change: (state: PersonState) => PersonState): Promise<PersonState> {
    const next = PersonState.parse(change(await this.read(computer)));
    this.states.set(computer, next);
    return next;
  }
}

export class FilePersonStore implements PersonStore {
  private readonly files: JsonFolder;

  constructor(folder: string) {
    this.files = new JsonFolder(folder);
  }

  async read(computer: string): Promise<PersonState> {
    if (!ComputerName.safeParse(computer).success) return emptyPersonState();
    const parsed = PersonState.safeParse(await this.files.read(computer));
    return parsed.success ? parsed.data : emptyPersonState();
  }

  async update(computer: string, change: (state: PersonState) => PersonState): Promise<PersonState> {
    return this.files.serialize(computer, async () => {
      const next = PersonState.parse(change(await this.read(computer)));
      await this.files.write(computer, next);
      return next;
    });
  }
}

function decode(data: Record<string, string> | null | undefined): PersonState {
  const raw = data?.["state.json"];
  if (!raw) return emptyPersonState();
  try {
    const parsed = PersonState.safeParse(JSON.parse(Buffer.from(raw, "base64").toString("utf8")));
    return parsed.success ? parsed.data : emptyPersonState();
  } catch {
    return emptyPersonState();
  }
}

export function personSecretName(computer: string): string {
  return `${computer}-gateway`;
}

export class KubernetesPersonStore implements PersonStore {
  private readonly api: KubernetesApi;
  private readonly resourceOf: (computer: string) => string;
  private readonly now: () => number;
  private readonly known = new Map<string, { state: PersonState; at: number }>();
  private readonly writes = new Map<string, number>();

  constructor(
    api: KubernetesApi,
    resourceOf: (computer: string) => string = (computer) => computer,
    now: () => number = Date.now,
  ) {
    this.api = api;
    this.resourceOf = resourceOf;
    this.now = now;
  }

  async read(computer: string): Promise<PersonState> {
    const at = this.now();
    const writesBefore = this.writes.get(computer);
    const secret = await this.api.getSecret(personSecretName(this.resourceOf(computer)));
    const state = decode(secret?.data);
    if (secret && this.writes.get(computer) === writesBefore) this.known.set(computer, { state, at });
    return state;
  }

  recent(computer: string, maxAgeMs: number): PersonState | null {
    const known = this.known.get(computer);
    return known && this.now() - known.at < maxAgeMs ? known.state : null;
  }

  async update(computer: string, change: (state: PersonState) => PersonState): Promise<PersonState> {
    this.forget(computer);
    try {
      return await this.write(computer, change);
    } finally {
      this.forget(computer);
    }
  }

  private forget(computer: string): void {
    this.writes.set(computer, (this.writes.get(computer) ?? 0) + 1);
    this.known.delete(computer);
  }

  private async write(computer: string, change: (state: PersonState) => PersonState): Promise<PersonState> {
    const resource = this.resourceOf(computer);
    const name = personSecretName(resource);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const existing = await this.api.getSecret(name);
      const next = PersonState.parse(change(decode(existing?.data)));
      const body = {
        apiVersion: "v1",
        kind: "Secret",
        type: "Opaque",
        metadata: {
          name,
          labels: { [managedByLabel]: managedByValue, [computerLabel]: resource, [legacyComputerLabel]: resource },
          ...(existing?.metadata.resourceVersion ? { resourceVersion: existing.metadata.resourceVersion } : {}),
        },
        data: { "state.json": Buffer.from(JSON.stringify(next), "utf8").toString("base64") },
      };
      if (!existing) {
        if ((await this.api.create("secrets", body)) === "created") return next;
        continue;
      }
      if ((await this.api.replaceSecret(name, body)) === "replaced") return next;
    }
    throw new Error("person_state_conflict");
  }
}
