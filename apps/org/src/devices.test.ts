import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader } from "@polen/identity/device";
import { CompanyDevicePage, CompanyEventPage, MyCompany, type GatewayDevice } from "@polen/shared";
import {
  CachedDevices,
  DeviceInventoryUnavailable,
  GatewayDevices,
  type DeviceInventory,
  type DeviceRemoval,
} from "./devices.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const owner = (who: string, domain = "northwind.example.com") => ({
  sub: `sub-${who}`,
  email: `${who}@${domain}`,
  name: null,
});

const computerName = (who: string) => `moss-${who.padEnd(20, "0")}`;

function gatewayDevice(who: string, kind: GatewayDevice["kind"], suffix = "", domain?: string): GatewayDevice {
  const computer = computerName(who);
  const id =
    kind === "computer"
      ? `computer:${computer}`
      : kind === "desktop"
        ? `desktop:${computer}:dev_${`${who}${suffix}`.padEnd(16, "a")}`
        : `phone:${computer}:${"b".repeat(24)}`;
  return {
    id,
    kind,
    name: kind === "desktop" ? `${who}'s laptop${suffix}` : kind === "phone" ? "" : computer,
    owner: owner(who, domain),
    createdAt: null,
    lastSeenAt: kind === "computer" ? "2026-11-25T10:00:00.000Z" : null,
    notifications: kind === "phone",
  };
}

class FakeInventory implements DeviceInventory {
  devices: GatewayDevice[] = [];
  removed: string[] = [];
  down = false;
  async list(): Promise<GatewayDevice[]> {
    if (this.down) throw new DeviceInventoryUnavailable();
    return this.devices;
  }
  async remove(id: string): Promise<DeviceRemoval> {
    if (this.down) throw new DeviceInventoryUnavailable();
    this.removed.push(id);
    const before = this.devices.length;
    this.devices = this.devices.filter((device) => device.id !== id);
    return this.devices.length < before ? "removed" : "not_found";
  }
  async setAccess(): Promise<void> {
    return;
  }
}

async function setup() {
  const inventory = new FakeInventory();
  const org = await openTestOrg({ people: ["iara", "caio", "davi"], fixedAdmins: ["davi"], devices: inventory });
  orgs.push(org);
  for (const who of ["iara", "caio", "davi"]) MyCompany.parse((await org.call(who, "GET", "/me")).json);
  inventory.devices = [
    gatewayDevice("iara", "computer"),
    gatewayDevice("iara", "desktop"),
    gatewayDevice("iara", "phone"),
    gatewayDevice("caio", "computer"),
    gatewayDevice("caio", "desktop", "2"),
    gatewayDevice("zed", "computer", "", "elsewhere.example.com"),
  ];
  return { org, inventory };
}

const page = async (org: TestOrg, query = "") =>
  CompanyDevicePage.parse((await org.call("davi", "GET", `/admin/devices${query}`)).json);

describe("the company's devices", () => {
  it("lists the devices of company people only, and filters, searches and pages them", async () => {
    const { org } = await setup();
    expect((await org.call("iara", "GET", "/admin/devices")).status).toBe(403);
    const all = await page(org);
    expect(all.counts).toEqual({ desktops: 2, phones: 1, computers: 2 });
    expect(all.devices).toHaveLength(5);
    expect(all.devices.map((device) => device.person.name)).not.toContain("zed@elsewhere.example.com");
    expect(all.devices.find((device) => device.kind === "desktop" && device.name === "iara's laptop")).toMatchObject({
      client: { kind: "desktop", version: null, outdated: false },
      notifications: false,
      person: { name: "iara@northwind.example.com" },
    });
    expect(all.devices.find((device) => device.kind === "computer")).toMatchObject({
      name: "",
      client: { kind: "cloud" },
      lastSeenAt: "2026-11-25T10:00:00.000Z",
    });
    expect(all.devices.find((device) => device.kind === "phone")).toMatchObject({
      name: "",
      client: { kind: "web_app" },
      notifications: true,
    });

    expect((await page(org, "?kind=desktop")).devices.map((device) => device.name)).toEqual([
      "caio's laptop2",
      "iara's laptop",
    ]);
    expect((await page(org, "?query=caio")).devices).toHaveLength(2);
    const first = await page(org, "?limit=2");
    expect(first.devices).toHaveLength(2);
    expect(first.nextCursor).toBe("2");
    const rest = await page(org, `?limit=10&cursor=${first.nextCursor ?? ""}`);
    expect(rest.devices).toHaveLength(3);
    expect(rest.nextCursor).toBeNull();
    expect((await org.call("davi", "GET", "/admin/devices?cursor=abc")).status).toBe(400);
  });

  it("shows a signed-in browser with its name, system and the browser as its client, outside the app counts", async () => {
    const { org, inventory } = await setup();
    inventory.devices.push({
      id: `session:${computerName("caio")}:ses_${"c".repeat(24)}`,
      kind: "desktop",
      name: "Mac · Safari",
      owner: owner("caio"),
      createdAt: "2026-11-24T09:00:00.000Z",
      lastSeenAt: "2026-11-25T09:30:00.000Z",
      notifications: false,
      os: "macOS",
      client: "browser",
    });
    inventory.devices.push({
      ...gatewayDevice("caio", "phone", "3"),
      id: `session:${computerName("caio")}:ses_${"d".repeat(24)}`,
      notifications: false,
      client: "browser",
    });
    const listed = await page(org, "?query=caio");
    expect(listed.counts).toEqual({ desktops: 2, phones: 1, computers: 2 });
    const browser = listed.devices.find((device) => device.id.startsWith("session:"));
    expect(browser).toMatchObject({
      kind: "desktop",
      name: "Mac · Safari",
      os: "macOS",
      client: { kind: "browser", version: null, outdated: false },
      lastSeenAt: "2026-11-25T09:30:00.000Z",
    });
    expect((await org.call("davi", "DELETE", `/admin/devices/${browser?.id ?? ""}`)).status).toBe(204);
    expect(inventory.removed).toEqual([browser?.id]);
  });

  it("removes a desktop or a phone, logs who it belonged to, and never removes a cloud computer", async () => {
    const { org, inventory } = await setup();
    const desktop = gatewayDevice("iara", "desktop");
    expect((await org.call("davi", "DELETE", `/admin/devices/${desktop.id}`)).status).toBe(204);
    expect(inventory.removed).toEqual([desktop.id]);
    const events = CompanyEventPage.parse((await org.call("davi", "GET", "/admin/audit/events")).json);
    expect(events.events[0]).toMatchObject({
      action: "device_removed",
      object: { kind: "desktop", id: desktop.id, label: "iara's laptop" },
      detail: { owner: "iara@northwind.example.com" },
    });

    const computer = gatewayDevice("iara", "computer");
    const refused = await org.call("davi", "DELETE", `/admin/devices/${computer.id}`);
    expect(refused).toEqual({ status: 400, json: { error: "not_removable" } });
    expect(inventory.removed).toEqual([desktop.id]);

    const outsider = gatewayDevice("zed", "desktop", "", "elsewhere.example.com");
    inventory.devices.push(outsider);
    expect((await org.call("davi", "DELETE", `/admin/devices/${outsider.id}`)).status).toBe(404);
    expect((await org.call("davi", "DELETE", "/admin/devices/not-a-device")).status).toBe(404);
    expect((await org.call("iara", "DELETE", `/admin/devices/${gatewayDevice("iara", "phone").id}`)).status).toBe(403);

    inventory.down = true;
    expect((await org.call("davi", "GET", "/admin/devices")).json).toEqual({ error: "unavailable" });
  });
});

describe("the gateway device client", () => {
  it("signs each call as the organization service and follows every page", async () => {
    const orgMaster = randomBytes(32);
    const verifier = new DeviceCallVerifier({
      keyFor: (device) =>
        device.kind === "service" && device.name === "org" ? deriveServiceKey(orgMaster, "org") : null,
      firstUse: async () => true,
    });
    const calls: string[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const target = `${url.pathname}${url.search}`;
      const sent = typeof init?.body === "string" ? init.body : "";
      const result = await verifier.verify({
        method: init?.method ?? "GET",
        target,
        body: sent,
        header: new Headers(init?.headers).get(deviceHeader),
      });
      if (!result.ok) return new Response(null, { status: 401 });
      calls.push(`${init?.method ?? "GET"} ${target}${sent ? ` ${sent}` : ""}`);
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      if (init?.method === "POST") return Response.json({ blocked: true });
      const cursor = url.searchParams.get("cursor");
      const body =
        cursor === null
          ? { devices: [gatewayDevice("iara", "computer")], nextCursor: computerName("iara") }
          : { devices: [gatewayDevice("caio", "computer")], nextCursor: null };
      return Response.json(body);
    };
    const client = new GatewayDevices({
      gatewayUrl: "https://polen.northwind.example.com",
      orgMasterKey: orgMaster,
      fetch: fakeFetch,
    });
    let now = 0;
    const cached = new CachedDevices(client, { now: () => now });
    expect((await cached.list()).map((device) => device.id)).toEqual([
      `computer:${computerName("iara")}`,
      `computer:${computerName("caio")}`,
    ]);
    await cached.list();
    expect(calls).toHaveLength(2);
    now += 31_000;
    await cached.list();
    expect(calls).toHaveLength(4);
    expect(await cached.remove(gatewayDevice("iara", "desktop").id)).toBe("removed");
    expect(calls.at(-1)).toBe(
      `DELETE /gateway/internal/devices/${encodeURIComponent(gatewayDevice("iara", "desktop").id)}`,
    );

    await cached.list();
    const listed = calls.length;
    await cached.setAccess({ sub: "sub-iara", email: "iara@northwind.example.com" }, true);
    expect(calls.at(-1)).toBe(
      'POST /gateway/internal/access {"sub":"sub-iara","email":"iara@northwind.example.com","blocked":true}',
    );
    await cached.list();
    expect(calls).toHaveLength(listed + 3);

    const broken = new GatewayDevices({
      gatewayUrl: "https://polen.northwind.example.com",
      orgMasterKey: randomBytes(32),
      fetch: fakeFetch,
    });
    await expect(broken.list()).rejects.toBeInstanceOf(DeviceInventoryUnavailable);
    await expect(
      broken.setAccess({ sub: "sub-iara", email: "iara@northwind.example.com" }, true),
    ).rejects.toBeInstanceOf(DeviceInventoryUnavailable);
  });
});
