import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, type DeviceRef, signDeviceCall } from "@polen/identity/device";
import { GatewayDevicePage } from "@polen/shared";
import type { ComputerListing, ComputerOwner, ComputerTarget, Computers, OpenResult } from "./computers.ts";
import { createDevicesRoute, devicesPageSize, subscriptionId } from "./devices.ts";
import { MemoryPersonStore } from "./push/store.ts";
import { newDevice } from "./relay/devices.ts";
import { createServiceCallVerifier } from "./service-calls.ts";
import { addSession, describeAgent, newSessionId, withoutSession } from "./sessions.ts";
import { iphoneAgent } from "./testing/sessions.ts";

const macChromeAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const driveMaster = randomBytes(32);
const orgMaster = randomBytes(32);
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const computerOf = (index: number) => `moss-${index.toString(16).padStart(20, "0")}`;
const ownerOf = (index: number): ComputerOwner => ({
  sub: `sub-${index}`,
  email: `person${index}@northwind.example.com`,
  name: `Person ${index}`,
});

class ListedComputers implements Computers {
  listings: ComputerListing[] = [];
  nameFor(): string {
    return computerOf(0);
  }
  async open(): Promise<OpenResult> {
    return { state: "failed", name: computerOf(0) };
  }
  async running(): Promise<ComputerTarget | null> {
    return null;
  }
  touch(): void {
    return;
  }
  report(): void {
    return;
  }
  async ownerOf(): Promise<null> {
    return null;
  }
  async list(): Promise<ComputerListing[]> {
    return this.listings;
  }
  close(): void {
    return;
  }
}

const endpoint = "https://fcm.googleapis.com/fcm/send/northwind-phone-1";
const subscription = {
  endpoint,
  keys: { p256dh: "B".repeat(87), auth: "A".repeat(22) },
};

async function setup() {
  const computers = new ListedComputers();
  const people = new MemoryPersonStore();
  const disconnected: string[] = [];
  const route = createDevicesRoute({
    verify: createServiceCallVerifier({ driveMasterKey: driveMaster, orgMasterKey: orgMaster }),
    computers,
    store: people,
    forgetAccess: (_computer, before, after) => {
      for (const device of before.devices)
        if (!after.devices.some((item) => item.id === device.id)) disconnected.push(device.id);
      for (const session of before.sessions)
        if (!after.sessions.some((item) => item.id === session.id)) disconnected.push(session.id);
    },
    json: (response, status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    },
  });
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://gateway.invalid");
    if (!(await route(request, response, url))) {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (method: string, target: string, signer: { key?: Buffer; device?: DeviceRef } = {}) =>
    fetch(`${base}${target}`, {
      method,
      headers: {
        ...deviceHeaders(
          signDeviceCall({
            key: signer.key ?? deriveServiceKey(orgMaster, "org"),
            device: signer.device ?? { kind: "service", name: "org" },
            method,
            target,
            body: "",
          }),
        ),
      },
    });
  return { computers, people, disconnected, call };
}

async function seedAda(people: MemoryPersonStore, computers: ListedComputers) {
  const owner = ownerOf(1);
  computers.listings = [{ name: computerOf(1), owner, lastActiveAt: "2026-11-25T10:00:00.000Z" }];
  const person = { sub: owner.sub ?? "", email: owner.email, name: owner.name };
  const { device } = newDevice({ computer: computerOf(1), name: "Ada's laptop", person, now: new Date() });
  await people.update(computerOf(1), (state) => ({ ...state, devices: [device], subscriptions: [subscription] }));
  return device;
}

describe("the gateway's device inventory", () => {
  it("lists each cloud computer with its desktops and phones, only to the organization service", async () => {
    const { people, computers, call } = await setup();
    const desktop = await seedAda(people, computers);
    const answer = await call("GET", "/gateway/internal/devices");
    expect(answer.status).toBe(200);
    const page = GatewayDevicePage.parse(await answer.json());
    expect(page.nextCursor).toBeNull();
    expect(page.devices.map((device) => [device.kind, device.id])).toEqual([
      ["computer", `computer:${computerOf(1)}`],
      ["desktop", `desktop:${computerOf(1)}:${desktop.id}`],
      ["phone", `phone:${computerOf(1)}:${subscriptionId(endpoint)}`],
    ]);
    expect(page.devices[0]).toMatchObject({ lastSeenAt: "2026-11-25T10:00:00.000Z", notifications: false });
    expect(page.devices[1]).toMatchObject({ name: "Ada's laptop", owner: { email: "person1@northwind.example.com" } });
    expect(page.devices[2]).toMatchObject({ notifications: true });
    expect(JSON.stringify(page)).not.toContain("tokenHash");
    expect(JSON.stringify(page)).not.toContain(endpoint);

    const drive = await call("GET", "/gateway/internal/devices", {
      key: deriveServiceKey(driveMaster, "drive"),
      device: { kind: "service", name: "drive" },
    });
    expect(drive.status).toBe(401);
    expect((await fetch(answer.url)).status).toBe(401);
  });

  it("pages by computer", async () => {
    const { computers, call } = await setup();
    computers.listings = Array.from({ length: devicesPageSize + 3 }, (_, index) => ({
      name: computerOf(index + 1),
      owner: ownerOf(index + 1),
      lastActiveAt: null,
    })).reverse();
    const first = GatewayDevicePage.parse(await (await call("GET", "/gateway/internal/devices")).json());
    expect(first.devices).toHaveLength(devicesPageSize);
    expect(first.nextCursor).toBe(computerOf(devicesPageSize));
    const second = GatewayDevicePage.parse(
      await (await call("GET", `/gateway/internal/devices?cursor=${first.nextCursor ?? ""}`)).json(),
    );
    expect(second.devices.map((device) => device.id)).toEqual(
      [devicesPageSize + 1, devicesPageSize + 2, devicesPageSize + 3].map((index) => `computer:${computerOf(index)}`),
    );
    expect(second.nextCursor).toBeNull();
    expect((await call("GET", "/gateway/internal/devices?cursor=..%2Fsecrets")).status).toBe(400);
  });

  it("removes a desktop's link and a phone's notifications, and never a cloud computer", async () => {
    const { people, computers, disconnected, call } = await setup();
    const desktop = await seedAda(people, computers);
    expect((await call("DELETE", `/gateway/internal/devices/computer:${computerOf(1)}`)).status).toBe(400);
    expect((await call("DELETE", `/gateway/internal/devices/desktop:${computerOf(1)}:${desktop.id}`)).status).toBe(204);
    expect(disconnected).toEqual([desktop.id]);
    expect(
      (await call("DELETE", `/gateway/internal/devices/phone:${computerOf(1)}:${subscriptionId(endpoint)}`)).status,
    ).toBe(204);
    const state = await people.read(computerOf(1));
    expect(state.devices).toEqual([]);
    expect(state.subscriptions).toEqual([]);
    expect((await call("DELETE", `/gateway/internal/devices/desktop:${computerOf(1)}:${desktop.id}`)).status).toBe(404);
    expect((await call("DELETE", "/gateway/internal/devices/desktop:not-a-computer:dev_x")).status).toBe(404);
    expect((await call("DELETE", "/gateway/internal/devices/desktop%E0%A4%A")).status).toBe(404);
  });

  it("lists each signed-in browser as a device and signs it out when removed", async () => {
    const { people, computers, disconnected, call } = await setup();
    await seedAda(people, computers);
    const sid = newSessionId();
    await people.update(computerOf(1), (state) => ({
      ...addSession(state, {
        id: sid,
        createdAt: "2026-11-24T09:00:00.000Z",
        lastSeenAt: "2026-11-25T09:30:00.000Z",
        ...describeAgent(iphoneAgent),
      }),
      subscriptions: [{ ...subscription, sessionId: sid }],
    }));
    const page = GatewayDevicePage.parse(await (await call("GET", "/gateway/internal/devices")).json());
    const browser = page.devices.find((device) => device.id === `session:${computerOf(1)}:${sid}`);
    expect(browser).toMatchObject({
      kind: "phone",
      name: "iPhone · Safari",
      os: "iOS",
      client: "web_app",
      notifications: true,
      lastSeenAt: "2026-11-25T09:30:00.000Z",
    });
    expect(page.devices.filter((device) => device.id.startsWith("phone:"))).toEqual([]);

    const tab = newSessionId();
    await people.update(computerOf(1), (state) =>
      addSession(state, {
        id: tab,
        createdAt: "2026-11-25T10:00:00.000Z",
        lastSeenAt: "2026-11-25T10:00:00.000Z",
        ...describeAgent(macChromeAgent),
      }),
    );
    const withTab = GatewayDevicePage.parse(await (await call("GET", "/gateway/internal/devices")).json());
    expect(withTab.devices.find((device) => device.id === `session:${computerOf(1)}:${tab}`)).toMatchObject({
      kind: "desktop",
      name: "Mac · Chrome",
      client: "browser",
      notifications: false,
    });
    await people.update(computerOf(1), (state) => withoutSession(state, tab));

    expect((await call("DELETE", `/gateway/internal/devices/session:${computerOf(1)}:${sid}`)).status).toBe(204);
    expect(disconnected).toEqual([sid]);
    const state = await people.read(computerOf(1));
    expect(state.sessions).toEqual([]);
    expect(state.subscriptions).toEqual([]);
    expect(state.devices).toHaveLength(1);
    expect((await call("DELETE", `/gateway/internal/devices/session:${computerOf(1)}:${sid}`)).status).toBe(404);
    expect((await call("DELETE", `/gateway/internal/devices/session:${computerOf(1)}:ses_short`)).status).toBe(404);
  });
});
