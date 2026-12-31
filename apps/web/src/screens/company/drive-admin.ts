import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  DriveAdminFolders,
  DriveAdminPeople,
  DriveAuditPage,
  DriveHold,
  DriveHoldCount,
  DriveHoldList,
  DrivePolicy,
  defaultDrivePolicy,
  type CreateHoldBody,
  type DriveAdminFolder,
  type DriveAdminPerson,
  type DriveAuditEvent,
  type DriveHoldKind,
} from "@polen/shared";
import { ApiError, request } from "../../lib/api.ts";
import { usesSimulatedCompany } from "./api.ts";
import { settle } from "./simulated.ts";

export type {
  DriveAdminFolder,
  DriveAdminPerson,
  DriveAuditEvent,
  DriveAuditPage,
  DriveHold,
  DriveHoldKind,
  DrivePolicy,
};

export type DriveAuditFilter = { action?: string; personId?: string; itemId?: string };

export type DriveAdminApi = {
  policy: () => Promise<DrivePolicy>;
  putPolicy: (policy: DrivePolicy) => Promise<DrivePolicy>;
  audit: (filter: DriveAuditFilter, before: number | null) => Promise<DriveAuditPage>;
  holds: () => Promise<DriveHold[]>;
  previewHold: (kind: DriveHoldKind, id: string) => Promise<DriveHoldCount>;
  createHold: (body: CreateHoldBody) => Promise<DriveHold>;
  releaseHold: (holdId: string) => Promise<void>;
  findPeople: (query: string) => Promise<DriveAdminPerson[]>;
  findFolders: (query: string) => Promise<DriveAdminFolder[]>;
};

export const driveAuditPageSize = 50;
const adminPath = "/api/drive/admin";

export function driveAuditQuery(filter: DriveAuditFilter, before: number | null): string {
  const query = new URLSearchParams({ limit: String(driveAuditPageSize) });
  if (before !== null) query.set("before", String(before));
  if (filter.action) query.set("action", filter.action);
  if (filter.personId) query.set("personId", filter.personId);
  if (filter.itemId) query.set("itemId", filter.itemId);
  return query.toString();
}

export const httpDriveAdminApi: DriveAdminApi = {
  policy: async () => DrivePolicy.parse(await request(`${adminPath}/policy`)),
  putPolicy: async (policy) =>
    DrivePolicy.parse(await request(`${adminPath}/policy`, { method: "PUT", body: JSON.stringify(policy) })),
  audit: async (filter, before) =>
    DriveAuditPage.parse(await request(`${adminPath}/audit?${driveAuditQuery(filter, before)}`)),
  holds: async () => DriveHoldList.parse(await request(`${adminPath}/holds`)).holds,
  previewHold: async (kind, id) =>
    DriveHoldCount.parse(await request(`${adminPath}/holds/preview?${new URLSearchParams({ kind, id })}`)),
  createHold: async (body) =>
    DriveHold.parse(await request(`${adminPath}/holds`, { method: "POST", body: JSON.stringify(body) })),
  releaseHold: async (holdId) => {
    await request(`${adminPath}/holds/${encodeURIComponent(holdId)}`, { method: "DELETE" });
  },
  findPeople: async (query) =>
    DriveAdminPeople.parse(await request(`${adminPath}/people?${new URLSearchParams({ q: query })}`)).people,
  findFolders: async (query) =>
    DriveAdminFolders.parse(await request(`${adminPath}/folders?${new URLSearchParams({ q: query })}`)).folders,
};

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const iara = { id: "per-iara00", name: "Iara Teles", email: "iara.teles@northwind.example.com" };
const davi = { id: "per-davi00", name: "Davi Rocha", email: "davi.rocha@northwind.example.com" };
const lia = { id: "per-lia000", name: "Lia Moreno", email: "lia.moreno@northwind.example.com" };
const pricing = { id: "itm-pricing", title: "Pricing calculator" };
const board = { id: "itm-board00", title: "Board update draft" };
const refunds = { id: "itm-refunds", title: "Refund policy, Spanish" };

let simulatedPolicy: DrivePolicy = defaultDrivePolicy;

const simulatedEvents: DriveAuditEvent[] = [
  { seq: 213, at: minutesAgo(2), actor: iara, action: "policy.changed", item: null, details: { trashDays: 60 } },
  { seq: 212, at: minutesAgo(6), actor: iara, action: "item.shared", item: pricing, details: { group: "Finance" } },
  { seq: 211, at: minutesAgo(18), actor: lia, action: "access.requested", item: board, details: {} },
  { seq: 210, at: minutesAgo(40), actor: davi, action: "item.version_added", item: pricing, details: { version: 4 } },
  { seq: 209, at: minutesAgo(95), actor: null, action: "item.transferred", item: refunds, details: { to: "Ana Lima" } },
  { seq: 208, at: minutesAgo(160), actor: lia, action: "device.first_seen", item: null, details: { device: "phone" } },
  { seq: 207, at: minutesAgo(300), actor: iara, action: "item.renamed", item: board, details: { from: "Board notes" } },
  { seq: 206, at: minutesAgo(420), actor: davi, action: "item.moved", item: refunds, details: {} },
  { seq: 205, at: minutesAgo(900), actor: iara, action: "access.request_dismissed", item: board, details: {} },
  { seq: 204, at: minutesAgo(1400), actor: null, action: "group.removed", item: null, details: { group: "Interns" } },
  {
    seq: 203,
    at: minutesAgo(2000),
    actor: davi,
    action: "item.unshared",
    item: pricing,
    details: { person: "Bruno Sato" },
  },
  { seq: 202, at: minutesAgo(2600), actor: lia, action: "item.created", item: refunds, details: {} },
  { seq: 201, at: minutesAgo(3100), actor: null, action: "device.refused", item: null, details: {} },
];

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const simulatedPeople: DriveAdminPerson[] = [
  {
    id: "per-rita00",
    name: "Rita Faria",
    email: "rita.faria@northwind.example.com",
    active: false,
    inactiveSince: daysAgo(10),
  },
  {
    id: "per-iara00",
    name: "Iara Teles",
    email: "iara.teles@northwind.example.com",
    active: true,
    inactiveSince: null,
  },
  {
    id: "per-davi00",
    name: "Davi Rocha",
    email: "davi.rocha@northwind.example.com",
    active: true,
    inactiveSince: null,
  },
  {
    id: "per-lia000",
    name: "Lia Moreno",
    email: "lia.moreno@northwind.example.com",
    active: true,
    inactiveSince: null,
  },
  {
    id: "per-bruno0",
    name: "Bruno Sato",
    email: "bruno.sato@northwind.example.com",
    active: true,
    inactiveSince: null,
  },
];

const simulatedFolders: DriveAdminFolder[] = [
  { id: "fld-contracts", title: "Contracts", ownerName: null, teamFolder: true, path: ["Finance"] },
  { id: "fld-pricing0", title: "Pricing", ownerName: null, teamFolder: true, path: ["Sales"] },
  {
    id: "fld-renewals",
    title: "Renewals 2026",
    ownerName: "Lia Moreno",
    teamFolder: false,
    path: ["Customer Success"],
  },
];

const simulatedCounts: Record<string, { items: number; inTrash: number }> = {
  "per-rita00": { items: 1204, inTrash: 12 },
  "per-iara00": { items: 318, inTrash: 4 },
  "per-davi00": { items: 541, inTrash: 9 },
  "per-lia000": { items: 276, inTrash: 2 },
  "per-bruno0": { items: 133, inTrash: 0 },
  "fld-contracts": { items: 148, inTrash: 3 },
  "fld-pricing0": { items: 37, inTrash: 1 },
  "fld-renewals": { items: 64, inTrash: 0 },
};

let simulatedHolds: DriveHold[] = [
  {
    id: "hld-harbor0",
    name: "Contract review, Harbor Legal",
    note: "Outside counsel asked to keep every draft",
    target: { kind: "folder", folder: { id: "fld-contracts", title: "Contracts" } },
    items: 148,
    inTrash: 3,
    createdAt: daysAgo(54),
    createdBy: { id: "per-ana000", name: "Ana Lima" },
  },
  {
    id: "hld-claim00",
    name: "Employment claim",
    note: "Keep until the case closes",
    target: {
      kind: "person",
      person: { id: "per-rita00", name: "Rita Faria", email: "rita.faria@northwind.example.com" },
    },
    items: 1204,
    inTrash: 12,
    createdAt: daysAgo(14),
    createdBy: { id: "per-davi00", name: "Davi Rocha" },
  },
  {
    id: "hld-pricing",
    name: "Q3 pricing inquiry",
    note: null,
    target: { kind: "folder", folder: { id: "fld-pricing0", title: "Pricing" } },
    items: 37,
    inTrash: 1,
    createdAt: daysAgo(6),
    createdBy: { id: "per-iara00", name: "Iara Teles" },
  },
];

function matches(query: string, ...fields: (string | null)[]): boolean {
  const needle = query.trim().toLowerCase();
  return fields.some((field) => field?.toLowerCase().includes(needle));
}

function simulatedEmpty(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("simulate") === "empty";
}

export const simulatedDriveAdminApi: DriveAdminApi = {
  policy: () => settle(() => simulatedPolicy),
  putPolicy: (policy) =>
    settle(() => {
      simulatedPolicy = policy;
      return simulatedPolicy;
    }),
  audit: (filter, before) =>
    settle(() => {
      const matching = simulatedEmpty()
        ? []
        : simulatedEvents.filter(
            (event) =>
              (before === null || event.seq < before) &&
              (!filter.action || event.action === filter.action) &&
              (!filter.personId || event.actor?.id === filter.personId) &&
              (!filter.itemId || event.item?.id === filter.itemId),
          );
      const pageSize = 8;
      const events = matching.slice(0, pageSize);
      return { events, next: matching.length > pageSize ? (events.at(-1)?.seq ?? null) : null };
    }),
  holds: () => settle(() => (simulatedEmpty() ? [] : simulatedHolds)),
  previewHold: (_kind, id) => settle(() => simulatedCounts[id] ?? { items: 0, inTrash: 0 }),
  createHold: (body) =>
    settle(() => {
      const count = simulatedCounts[body.target.id] ?? { items: 0, inTrash: 0 };
      const person = simulatedPeople.find((item) => item.id === body.target.id);
      const folder = simulatedFolders.find((item) => item.id === body.target.id);
      const hold: DriveHold = {
        id: `hld-${Date.now()}`,
        name: body.name,
        note: body.note ?? null,
        target:
          body.target.kind === "person" && person
            ? { kind: "person", person: { id: person.id, name: person.name, email: person.email } }
            : { kind: "folder", folder: { id: body.target.id, title: folder?.title ?? "" } },
        ...count,
        createdAt: new Date().toISOString(),
        createdBy: { id: "per-iara00", name: "Iara Teles" },
      };
      simulatedHolds = [hold, ...simulatedHolds];
      return hold;
    }),
  releaseHold: (holdId) =>
    settle(() => {
      simulatedHolds = simulatedHolds.filter((hold) => hold.id !== holdId);
    }),
  findPeople: (query) => settle(() => simulatedPeople.filter((person) => matches(query, person.name, person.email))),
  findFolders: (query) =>
    settle(() => simulatedFolders.filter((folder) => matches(query, folder.title, ...folder.path, folder.ownerName))),
};

export const driveAdminApi: DriveAdminApi = usesSimulatedCompany ? simulatedDriveAdminApi : httpDriveAdminApi;

export function driveNotConnected(error: unknown): boolean {
  return error instanceof ApiError && error.code === "not_connected";
}

export const driveAdminKeys = {
  policy: ["company", "drive", "policy"] as const,
  holds: ["company", "drive", "holds"] as const,
  preview: (kind: DriveHoldKind, id: string) => ["company", "drive", "holds", "preview", kind, id] as const,
  people: (query: string) => ["company", "drive", "people", query] as const,
  folders: (query: string) => ["company", "drive", "folders", query] as const,
  audit: (filter: DriveAuditFilter) => ["company", "drive", "audit", filter] as const,
};

export function useDrivePolicy() {
  return useQuery({ queryKey: driveAdminKeys.policy, queryFn: driveAdminApi.policy });
}

export function useDriveHolds() {
  return useQuery({ queryKey: driveAdminKeys.holds, queryFn: driveAdminApi.holds });
}

export function useHoldPreview(target: { kind: DriveHoldKind; id: string } | null) {
  return useQuery({
    queryKey: driveAdminKeys.preview(target?.kind ?? "person", target?.id ?? ""),
    queryFn: () => driveAdminApi.previewHold(target?.kind ?? "person", target?.id ?? ""),
    enabled: target !== null,
  });
}

export function useHoldTargets(kind: DriveHoldKind, query: string) {
  const people = useQuery({
    queryKey: driveAdminKeys.people(query),
    queryFn: () => driveAdminApi.findPeople(query),
    enabled: kind === "person" && query.length > 0,
  });
  const folders = useQuery({
    queryKey: driveAdminKeys.folders(query),
    queryFn: () => driveAdminApi.findFolders(query),
    enabled: kind === "folder" && query.length > 0,
  });
  return { people, folders };
}

export function useDriveAudit(filter: DriveAuditFilter) {
  return useInfiniteQuery({
    queryKey: driveAdminKeys.audit(filter),
    queryFn: ({ pageParam }) => driveAdminApi.audit(filter, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => page.next,
  });
}

export const driveAuditActions = [
  "item.created",
  "item.renamed",
  "item.version_added",
  "item.moved",
  "item.shared",
  "item.unshared",
  "item.transferred",
  "access.requested",
  "access.request_dismissed",
  "group.removed",
  "device.first_seen",
  "device.refused",
  "policy.changed",
  "hold.created",
  "hold.released",
  "comment.added",
  "comment.deleted",
  "item.status_changed",
] as const;

export type KnownDriveAuditAction = (typeof driveAuditActions)[number];

export function isKnownDriveAction(action: string): action is KnownDriveAuditAction {
  return (driveAuditActions as readonly string[]).includes(action);
}

export const trashDayChoices = [7, 14, 30, 60, 90, 180, 365];
export const offlineDayChoices = [1, 3, 7, 14, 30];

export function withCurrent(choices: number[], current: number | null): number[] {
  if (current === null || choices.includes(current)) return choices;
  return [...choices, current].sort((a, b) => a - b);
}
