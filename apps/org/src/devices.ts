import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import {
  GatewayAccessBody,
  GatewayDevicePage,
  gatewayAccessPath,
  gatewayDevicesPath,
  type CompanyDevice,
  type CompanyDevicePage,
  type GatewayDevice,
} from "@polen/shared";
import { OrgFailure } from "./directory.ts";

export type DeviceRemoval = "removed" | "not_found" | "not_removable";

export type GatewayPerson = { sub: string; email: string };

export interface DeviceInventory {
  list(): Promise<GatewayDevice[]>;
  remove(id: string): Promise<DeviceRemoval>;
  setAccess(person: GatewayPerson, blocked: boolean): Promise<void>;
}

export class DeviceInventoryUnavailable extends Error {
  constructor() {
    super("unavailable");
  }
}

const maxPages = 200;

export class GatewayDevices implements DeviceInventory {
  private readonly gatewayUrl: string;
  private readonly serviceKey: Buffer;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: { gatewayUrl: string; orgMasterKey: Buffer; fetch?: typeof fetch; timeoutMs?: number }) {
    this.gatewayUrl = new URL(options.gatewayUrl).origin;
    this.serviceKey = deriveServiceKey(options.orgMasterKey, "org");
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private async call(method: "GET" | "DELETE" | "POST", target: string, body = ""): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.gatewayUrl}${target}`, {
        method,
        headers: {
          ...deviceHeaders(
            signDeviceCall({
              key: this.serviceKey,
              device: { kind: "service", name: "org" },
              method,
              target,
              body,
            }),
          ),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new DeviceInventoryUnavailable();
    }
  }

  async list(): Promise<GatewayDevice[]> {
    const devices: GatewayDevice[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < maxPages; page += 1) {
      const target: string =
        cursor === null ? gatewayDevicesPath : `${gatewayDevicesPath}?cursor=${encodeURIComponent(cursor)}`;
      const response = await this.call("GET", target);
      if (!response.ok) throw new DeviceInventoryUnavailable();
      const parsed = GatewayDevicePage.safeParse(await response.json().catch(() => undefined));
      if (!parsed.success) throw new DeviceInventoryUnavailable();
      devices.push(...parsed.data.devices);
      cursor = parsed.data.nextCursor;
      if (cursor === null) return devices;
    }
    throw new DeviceInventoryUnavailable();
  }

  async remove(id: string): Promise<DeviceRemoval> {
    const response = await this.call("DELETE", `${gatewayDevicesPath}/${encodeURIComponent(id)}`);
    if (response.status === 204) return "removed";
    if (response.status === 404) return "not_found";
    if (response.status === 400) return "not_removable";
    throw new DeviceInventoryUnavailable();
  }

  async setAccess(person: GatewayPerson, blocked: boolean): Promise<void> {
    const body = JSON.stringify(GatewayAccessBody.parse({ sub: person.sub, email: person.email, blocked }));
    const response = await this.call("POST", gatewayAccessPath, body);
    if (response.status !== 200) throw new DeviceInventoryUnavailable();
  }
}

export class CachedDevices implements DeviceInventory {
  private readonly inner: DeviceInventory;
  private readonly freshMs: number;
  private readonly now: () => number;
  private cached: { devices: GatewayDevice[]; at: number } | null = null;

  constructor(inner: DeviceInventory, options: { freshMs?: number; now?: () => number } = {}) {
    this.inner = inner;
    this.freshMs = options.freshMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  async list(): Promise<GatewayDevice[]> {
    if (this.cached && this.now() - this.cached.at < this.freshMs) return this.cached.devices;
    const devices = await this.inner.list();
    this.cached = { devices, at: this.now() };
    return devices;
  }

  async remove(id: string): Promise<DeviceRemoval> {
    const outcome = await this.inner.remove(id);
    this.cached = null;
    return outcome;
  }

  async setAccess(person: GatewayPerson, blocked: boolean): Promise<void> {
    this.cached = null;
    await this.inner.setAccess(person, blocked);
    this.cached = null;
  }
}

const kindOrder: Record<CompanyDevice["kind"], number> = { desktop: 0, phone: 1, computer: 2 };
const clientKinds: Record<CompanyDevice["kind"], CompanyDevice["client"]["kind"]> = {
  desktop: "desktop",
  phone: "web_app",
  computer: "cloud",
};

type CompanyMember = { id: string; name: string | null; email: string };

async function membersByEmail(sql: Sql): Promise<Map<string, CompanyMember>> {
  const result = await sql.query<CompanyMember>(
    "SELECT id, name, email FROM org_people WHERE NOT EXISTS (SELECT 1 FROM org_agents agent WHERE agent.id = org_people.id)",
  );
  return new Map(result.rows.map((row) => [row.email.toLowerCase(), row]));
}

type OwnedDevice = { device: CompanyDevice; email: string };

async function companyDevices(sql: Sql, inventory: DeviceInventory): Promise<OwnedDevice[]> {
  let devices: GatewayDevice[];
  try {
    devices = await inventory.list();
  } catch (error) {
    if (error instanceof DeviceInventoryUnavailable) throw new OrgFailure("unavailable", 503);
    throw error;
  }
  const members = await membersByEmail(sql);
  const owned: OwnedDevice[] = [];
  for (const device of devices) {
    const member = members.get(device.owner.email.toLowerCase());
    if (!member) continue;
    owned.push({
      email: member.email,
      device: {
        id: device.id,
        kind: device.kind,
        name: device.kind === "computer" ? "" : device.name,
        os: device.os ?? null,
        person: { id: member.id, name: member.name ?? member.email },
        client: { kind: device.client ?? clientKinds[device.kind], version: null, outdated: false },
        notifications: device.notifications,
        lastSeenAt: device.lastSeenAt,
      },
    });
  }
  return owned.sort(
    (a, b) =>
      (a.device.person.name ?? "").localeCompare(b.device.person.name ?? "") ||
      kindOrder[a.device.kind] - kindOrder[b.device.kind] ||
      a.device.id.localeCompare(b.device.id),
  );
}

export async function listCompanyDevices(
  sql: Sql,
  inventory: DeviceInventory,
  filter: {
    query?: string | undefined;
    kind?: CompanyDevice["kind"] | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
  },
): Promise<CompanyDevicePage> {
  const all = await companyDevices(sql, inventory);
  const text = filter.query?.trim().toLowerCase() ?? "";
  const matching = all.filter(
    ({ device, email }) =>
      (!filter.kind || device.kind === filter.kind) &&
      (!text ||
        device.name.toLowerCase().includes(text) ||
        (device.person.name ?? "").toLowerCase().includes(text) ||
        email.toLowerCase().includes(text)),
  );
  if (filter.cursor !== undefined && !/^\d{1,6}$/.test(filter.cursor)) throw new OrgFailure("invalid", 400);
  const start = filter.cursor === undefined ? 0 : Number(filter.cursor);
  const limit = filter.limit ?? 50;
  const page = matching.slice(start, start + limit);
  return {
    counts: {
      desktops: all.filter(({ device }) => device.client.kind === "desktop").length,
      phones: all.filter(({ device }) => device.kind === "phone" && device.notifications).length,
      computers: all.filter(({ device }) => device.kind === "computer").length,
    },
    devices: page.map(({ device }) => device),
    nextCursor: start + limit < matching.length ? String(start + limit) : null,
  };
}

export async function removeCompanyDevice(
  sql: Sql,
  inventory: DeviceInventory,
  id: string,
): Promise<{ device: CompanyDevice; email: string }> {
  const found = (await companyDevices(sql, inventory)).find((item) => item.device.id === id);
  if (!found) throw new OrgFailure("not_found", 404);
  if (found.device.kind === "computer") throw new OrgFailure("not_removable", 400);
  let outcome: DeviceRemoval;
  try {
    outcome = await inventory.remove(id);
  } catch (error) {
    if (error instanceof DeviceInventoryUnavailable) throw new OrgFailure("unavailable", 503);
    throw error;
  }
  if (outcome === "not_removable") throw new OrgFailure("not_removable", 400);
  if (outcome === "not_found") throw new OrgFailure("not_found", 404);
  return found;
}
