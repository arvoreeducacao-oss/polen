import type { ColmeiaSettings } from "./colmeia-directory.ts";
import { randomBytes } from "node:crypto";
import { deriveOrgKey, deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  StaticComputerOwners,
  postgresNonceStore,
  type ComputerOwner,
  type ComputerOwners,
  type Database,
} from "@polen/service";
import { openMigratedDatabase } from "@polen/service/testing";
import type { AgentComputerChoices, LiveTokenMinter } from "@polen/shared";
import { createOrgApp } from "./app.ts";
import type { DeviceInventory } from "./devices.ts";
import { serviceKeyResolver, orgKeyResolver } from "./keys.ts";
import { migrateOrg } from "./migrations.ts";
import { Notifier } from "./notifications.ts";
import { PhoneNotices } from "./phone-notices.ts";
import type { FeatureFlags } from "./feature-flags.ts";
import type { ChatTrace, LlmTraces, ModelCallTrace } from "./llm-traces.ts";
import type { HostLookup } from "./upstream.ts";
import type { AgentTurns } from "./agent-turns.ts";
import type { MeetingLookupTurns } from "./meeting-requests.ts";
import type { WidgetPhones } from "./widget-phones.ts";

export const domain = "northwind.example.com";
export const mailFrom = `moss@${domain}`;
export const agentsDomain = "agents.northwind.example.com";

export type TestCall = { status: number; json: Record<string, unknown> };

export type TestOrg = {
  database: Database;
  master: Buffer;
  secretKey: Buffer;
  call: (who: string, method: string, path: string, payload?: unknown) => Promise<TestCall>;
  signed: (who: string, method: string, path: string, payload?: unknown) => Promise<Response>;
  feed: (query: string, key?: Buffer) => Promise<TestCall>;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  addOwner: (computer: string, owner: ComputerOwner) => void;
  notifier: Notifier | null;
  phoneNotices: PhoneNotices | null;
  close: () => Promise<void>;
};

export async function openTestOrg(options: {
  people: readonly string[];
  fixedAdmins?: readonly string[];
  outsiders?: readonly string[];
  now?: () => number;
  upstream?: { fetch?: typeof fetch; lookup?: HostLookup };
  internalUrl?: string | null;
  publicUrl?: string | null;
  colmeiaApiKey?: string | null;
  colmeia?: ColmeiaSettings | null;
  devices?: DeviceInventory;
  mail?: boolean;
  phoneNotices?: { fetch: typeof fetch; readToken: () => Promise<string>; log?: (line: string) => void };
  agentsDomain?: string | null;
  traces?: LlmTraces;
  featureFlags?: FeatureFlags;
  agentVoice?: { apiKey: string; mint: LiveTokenMinter };
  responsesWaitMs?: number;
  computerChoices?: AgentComputerChoices;
  agentTurns?: AgentTurns;
  meetingTurns?: MeetingLookupTurns;
  widgetPhones?: WidgetPhones;
  phoneApp?: string;
  onPhoneWidget?: () => void;
}): Promise<TestOrg> {
  const master = randomBytes(32);
  const secretKey = randomBytes(32);
  const database = await openMigratedDatabase("org", migrateOrg);
  const owners = new Map<string, string>([
    ...options.people.map((who): [string, string] => [`moss-${who}`, `${who}@${domain}`]),
    ...(options.outsiders ?? []).map((who): [string, string] => [`moss-${who}`, `${who}@elsewhere.example.com`]),
  ]);
  const extraOwners = new Map<string, ComputerOwner>();
  const staticOwners = new StaticComputerOwners(owners);
  const ownerLookup: ComputerOwners = {
    ownerOf: async (computer) => extraOwners.get(computer) ?? staticOwners.ownerOf(computer),
  };
  const firstUse = postgresNonceStore(database, "org_device_nonces");
  const notifier = options.mail
    ? new Notifier({
        sql: database,
        company: { name: "Northwind", domains: [domain] },
        publicUrl: "https://polen.northwind.example.com",
        fromAddress: mailFrom,
        defaultLocale: "en",
        ...(options.now ? { now: options.now } : {}),
      })
    : null;
  const phoneNotices = options.phoneNotices
    ? new PhoneNotices({
        ...options.phoneNotices,
        url: "http://notices.northwind.test:3001",
        tokenFile: "/var/run/secrets/phone-notices/token",
        publicUrl: "https://polen.northwind.example.com",
        sql: database,
        owners: ownerLookup,
        allowedDomains: [domain],
        defaultLocale: "en",
      })
    : null;
  const app = createOrgApp({
    sql: database,
    verifier: new DeviceCallVerifier({ keyFor: orgKeyResolver(master), firstUse }),
    serviceVerifier: new DeviceCallVerifier({ keyFor: serviceKeyResolver(master), firstUse }),
    owners: ownerLookup,
    allowedDomains: [domain],
    fixedAdmins: (options.fixedAdmins ?? []).map((who) => `${who}@${domain}`),
    companyName: "Northwind",
    secretKey,
    colmeiaApiKey: options.colmeiaApiKey ?? null,
    colmeia: options.colmeia ?? null,
    internalUrl: options.internalUrl === undefined ? "http://org.test" : options.internalUrl,
    publicUrl: options.publicUrl === undefined ? "https://polen.northwind.example.com" : options.publicUrl,
    upstream: {
      fetch: options.upstream?.fetch ?? (async () => new Response("{}", { status: 503 })),
      lookup: options.upstream?.lookup ?? (async () => ["203.0.113.10"]),
    },
    devices: options.devices ?? {
      list: async () => [],
      remove: async () => "not_found",
      setAccess: async () => undefined,
    },
    notifier,
    phoneNotices,
    traces: options.traces ?? null,
    ...(options.featureFlags ? { featureFlags: options.featureFlags } : {}),
    widgetPhones: options.widgetPhones ?? null,
    phoneApp: options.phoneApp ?? null,
    ...(options.onPhoneWidget ? { onPhoneWidget: options.onPhoneWidget } : {}),
    ...(options.agentVoice ? { agentVoice: options.agentVoice } : {}),
    agentsDomain: options.agentsDomain === undefined ? agentsDomain : options.agentsDomain,
    ...(options.responsesWaitMs !== undefined ? { responsesWaitMs: options.responsesWaitMs } : {}),
    ...(options.agentTurns ? { agentTurns: options.agentTurns } : {}),
    ...(options.meetingTurns ? { meetingTurns: options.meetingTurns } : {}),
    ...(options.computerChoices ? { computerChoices: options.computerChoices } : {}),
    ...(options.now ? { now: options.now } : {}),
  });

  const read = async (response: Response): Promise<TestCall> => ({
    status: response.status,
    json: response.status === 204 ? {} : ((await response.json()) as Record<string, unknown>),
  });

  const signed = async (who: string, method: string, path: string, payload?: unknown): Promise<Response> => {
    const body = payload === undefined ? "" : JSON.stringify(payload);
    const target = `/org/api${path}`;
    const computer = `moss-${who}`;
    return app.request(`http://org.test${target}`, {
      method,
      ...(body ? { body } : {}),
      headers: {
        "content-type": "application/json",
        ...deviceHeaders(
          signDeviceCall({
            key: deriveOrgKey(master, computer),
            device: { kind: "computer", name: computer },
            method,
            target,
            body,
          }),
        ),
      },
    });
  };

  return {
    database,
    master,
    secretKey,
    call: async (who, method, path, payload) => read(await signed(who, method, path, payload)),
    signed,
    feed: async (query, key = deriveServiceKey(master, "drive")) => {
      const target = `/org/internal/directory${query}`;
      return read(
        await app.request(`http://org.test${target}`, {
          headers: {
            ...deviceHeaders(
              signDeviceCall({
                key,
                device: { kind: "service", name: "drive" },
                method: "GET",
                target,
                body: "",
              }),
            ),
          },
        }),
      );
    },
    request: async (path, init) => app.request(`http://org.test${path}`, init),
    addOwner: (computer, owner) => extraOwners.set(computer, owner),
    notifier,
    phoneNotices,
    close: () => database.close(),
  };
}

export function recordedTraces(): LlmTraces & { calls: ModelCallTrace[]; chats: ChatTrace[] } {
  const calls: ModelCallTrace[] = [];
  const chats: ChatTrace[] = [];
  return { calls, chats, modelCall: (call) => void calls.push(call), chat: (chat) => void chats.push(chat) };
}
