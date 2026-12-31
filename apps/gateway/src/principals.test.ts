import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { deriveDriveKey, deriveOrgKey, deriveServiceKey } from "@polen/identity";
import { deviceHeaders, type DeviceRef, signDeviceCall } from "@polen/identity/device";
import type { ComputerOwner, ComputerTarget, Computers, OpenResult } from "./computers.ts";
import { createPrincipalsRoute } from "./principals.ts";
import { MemoryPersonStore } from "./push/store.ts";
import { newDevice } from "./relay/devices.ts";
import { createServiceCallVerifier } from "./service-calls.ts";

const driveMaster = randomBytes(32);
const orgMaster = randomBytes(32);
const computer = "moss-0a1b2c3d4e5f60718293";
const ada: ComputerOwner = { sub: "1001", email: "ada@northwind.example.com", name: "Ada Lovelace" };
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

class OwnedComputers implements Computers {
  failing = false;
  nameFor(): string {
    return computer;
  }
  async open(): Promise<OpenResult> {
    return { state: "failed", name: computer };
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
  async ownerOf(name: string): Promise<ComputerOwner | null> {
    if (this.failing) throw new Error("cluster unavailable");
    return name === computer ? ada : null;
  }
  async list(): Promise<[]> {
    return [];
  }
  close(): void {
    return;
  }
}

async function setup(options: { driveMasterKey?: Buffer | null; orgMasterKey?: Buffer | null } = {}) {
  const computers = new OwnedComputers();
  const people = new MemoryPersonStore();
  const route = createPrincipalsRoute({
    verify: createServiceCallVerifier({
      driveMasterKey: options.driveMasterKey === undefined ? driveMaster : options.driveMasterKey,
      orgMasterKey: options.orgMasterKey === undefined ? orgMaster : options.orgMasterKey,
    }),
    computers,
    store: people,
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
  const signed = (target: string, signer: { key?: Buffer; device?: DeviceRef } = {}) =>
    signDeviceCall({
      key: signer.key ?? deriveServiceKey(driveMaster, "drive"),
      device: signer.device ?? { kind: "service", name: "drive" },
      method: "GET",
      target,
      body: "",
    });
  const ask = (target: string, header?: string, method = "GET") =>
    fetch(`${base}${target}`, { method, headers: header ? { ...deviceHeaders(header) } : {} });
  return { computers, people, signed, ask };
}

describe("who a computer belongs to, for the Drive", () => {
  it("answers the Drive with the computer's owner", async () => {
    const { signed, ask } = await setup();
    const target = `/gateway/internal/principals/computer/${computer}`;
    const response = await ask(target, signed(target));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kind: "computer",
      id: computer,
      owner: ada,
      publicKey: null,
      revokedAt: null,
    });
  });

  it("adds the photo of the owner's last sign-in, and leaves it out until they sign in again", async () => {
    const { people, signed, ask } = await setup();
    const target = `/gateway/internal/principals/computer/${computer}`;
    expect(((await (await ask(target, signed(target))).json()) as { owner: unknown }).owner).toEqual(ada);
    const photo = "https://lh3.googleusercontent.com/a/ada-photo=s96-c";
    await people.update(computer, (state) => ({ ...state, picture: photo }));
    expect(((await (await ask(target, signed(target))).json()) as { owner: unknown }).owner).toEqual({
      ...ada,
      picture: photo,
    });
    await people.update(computer, (state) => ({ ...state, picture: null }));
    expect(((await (await ask(target, signed(target))).json()) as { owner: unknown }).owner).toEqual({
      ...ada,
      picture: null,
    });
  });

  it("says not found for a computer that does not exist, so the Drive treats it as revoked", async () => {
    const { signed, ask } = await setup();
    for (const target of [
      "/gateway/internal/principals/computer/moss-ffffffffffffffffffff",
      "/gateway/internal/principals/computer/Not-A-Name",
      "/gateway/internal/principals/device/dev_1",
      `/gateway/internal/principals/computer/${computer}/extra`,
    ]) {
      expect((await ask(target, signed(target))).status).toBe(404);
    }
  });

  it("refuses anyone but the Drive, and a call used twice", async () => {
    const { signed, ask } = await setup();
    const target = `/gateway/internal/principals/computer/${computer}`;
    expect((await ask(target)).status).toBe(401);
    expect(
      (
        await ask(
          target,
          signed(target, { key: deriveDriveKey(driveMaster, computer), device: { kind: "computer", name: computer } }),
        )
      ).status,
    ).toBe(401);
    expect((await ask(target, signed(target, { key: randomBytes(32) }))).status).toBe(401);
    expect((await ask(target, signed("/gateway/internal/principals/computer/moss-other"))).status).toBe(401);
    const once = signed(target);
    expect((await ask(target, once)).status).toBe(200);
    expect((await ask(target, once)).status).toBe(401);
    expect((await ask(target, signed(target), "POST")).status).toBe(405);
  });

  it("answers the organization service with its own key, and never takes one service's key for the other", async () => {
    const { signed, ask } = await setup();
    const target = `/gateway/internal/principals/computer/${computer}`;
    const asOrg = { key: deriveServiceKey(orgMaster, "org"), device: { kind: "service", name: "org" } as const };
    const response = await ask(target, signed(target, asOrg));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ kind: "computer", owner: ada });
    expect(
      (await ask(target, signed(target, { key: deriveServiceKey(driveMaster, "drive"), device: asOrg.device }))).status,
    ).toBe(401);
    expect((await ask(target, signed(target, { key: asOrg.key }))).status).toBe(401);
    expect(
      (
        await ask(
          target,
          signed(target, { key: deriveOrgKey(orgMaster, computer), device: { kind: "computer", name: computer } }),
        )
      ).status,
    ).toBe(401);

    const orgOnly = await setup({ driveMasterKey: null });
    expect((await orgOnly.ask(target, orgOnly.signed(target, asOrg))).status).toBe(200);
    expect((await orgOnly.ask(target, orgOnly.signed(target))).status).toBe(401);
  });

  it("is off without a Drive or org master key, and says when the cluster cannot answer", async () => {
    const off = await setup({ driveMasterKey: null, orgMasterKey: null });
    const target = `/gateway/internal/principals/computer/${computer}`;
    expect((await off.ask(target, off.signed(target))).status).toBe(404);
    const { computers, signed, ask } = await setup();
    computers.failing = true;
    expect((await ask(target, signed(target))).status).toBe(503);
  });

  it("gives the Drive a linked desktop's public key, and nothing for a desktop without one or unlinked", async () => {
    const { people, signed, ask } = await setup();
    const person = { sub: "1001", email: ada.email, name: ada.name };
    const publicKey = randomBytes(32).toString("base64url");
    const withKey = newDevice({ computer, name: "Ada's laptop", person, now: new Date(), publicKey }).device;
    const withoutKey = newDevice({ computer, name: "Old link", person, now: new Date() }).device;
    await people.update(computer, (state) => ({ ...state, devices: [withKey, withoutKey] }));
    const target = `/gateway/internal/principals/device/${computer}/${withKey.id}`;
    const response = await ask(target, signed(target));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kind: "device",
      id: withKey.id,
      computer,
      owner: person,
      publicKey,
      revokedAt: null,
    });
    const old = `/gateway/internal/principals/device/${computer}/${withoutKey.id}`;
    expect((await ask(old, signed(old))).status).toBe(404);
    await people.update(computer, (state) => ({ ...state, devices: [] }));
    expect((await ask(target, signed(target))).status).toBe(404);
  });

  it("says not found for the computer and the desktops of a person the company blocked", async () => {
    const { people, signed, ask } = await setup();
    const person = { sub: "1001", email: ada.email, name: ada.name };
    const publicKey = randomBytes(32).toString("base64url");
    const desktop = newDevice({ computer, name: "Ada's laptop", person, now: new Date(), publicKey }).device;
    await people.update(computer, (state) => ({ ...state, devices: [desktop], blocked: true }));
    const ofComputer = `/gateway/internal/principals/computer/${computer}`;
    const ofDesktop = `/gateway/internal/principals/device/${computer}/${desktop.id}`;

    expect((await ask(ofComputer, signed(ofComputer))).status).toBe(404);
    expect((await ask(ofDesktop, signed(ofDesktop))).status).toBe(404);
    await people.update(computer, (state) => ({ ...state, blocked: false }));
    expect((await ask(ofComputer, signed(ofComputer))).status).toBe(200);
    expect((await ask(ofDesktop, signed(ofDesktop))).status).toBe(200);
  });
});
