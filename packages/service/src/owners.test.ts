import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { DeviceCallVerifier, deviceHeader, deviceLabel } from "@polen/identity/device";
import { GatewayComputerOwners, OwnerLookupUnavailable, principalsPath } from "./owners.ts";

const driveMaster = randomBytes(32);
const gatewayUrl = "http://moss-gateway.moss.svc";
const asDrive = { serviceKey: deriveServiceKey(driveMaster, "drive"), service: "drive" } as const;
const ada = { sub: "sub-ada", email: "ada@northwind.example.com", name: "Ada Park" };

type Reply = { status: number; body?: unknown } | "down";

function fakeGateway(replies: Record<string, Reply>) {
  const calls: { url: string; header: string | null }[] = [];
  const verifier = new DeviceCallVerifier({
    keyFor: (device) =>
      device.kind === "service" && device.name === "drive" ? deriveServiceKey(driveMaster, "drive") : null,
    firstUse: async () => true,
  });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const header = new Headers(init?.headers).get(deviceHeader);
    calls.push({ url, header });
    const target = url.slice(gatewayUrl.length);
    const signed = await verifier.verify({ method: init?.method ?? "GET", target, body: "", header });
    if (!signed.ok) return new Response(JSON.stringify({ error: "unsigned" }), { status: 401 });
    const computer = target.slice(principalsPath.length);
    const reply = replies[computer] ?? { status: 404, body: { error: "not_found" } };
    if (reply === "down") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function principal(id: string, revokedAt: string | null = null) {
  return { status: 200, body: { kind: "computer", id, owner: ada, publicKey: null, revokedAt } };
}

describe("computer owners from the gateway", () => {
  it("asks the gateway with the Drive's service key and caches the answer for a minute", async () => {
    const gateway = fakeGateway({ "moss-ada": principal("moss-ada") });
    let clock = 0;
    const owners = new GatewayComputerOwners({
      gatewayUrl,
      ...asDrive,
      fetch: gateway.fetchImpl,
      now: () => clock,
    });
    expect(await owners.ownerOf("moss-ada")).toEqual(ada);
    expect(gateway.calls[0]?.url).toBe(`${gatewayUrl}${principalsPath}moss-ada`);
    clock = 59_000;
    expect(await owners.ownerOf("moss-ada")).toEqual(ada);
    expect(gateway.calls).toHaveLength(1);
    clock = 61_000;
    await owners.ownerOf("moss-ada");
    expect(gateway.calls).toHaveLength(2);
  });

  it("treats an unknown, deleted or revoked computer as having no owner", async () => {
    const gateway = fakeGateway({ "moss-old": principal("moss-old", "2026-11-20T10:00:00.000Z") });
    const owners = new GatewayComputerOwners({ gatewayUrl, ...asDrive, fetch: gateway.fetchImpl });
    expect(await owners.ownerOf("moss-gone")).toBeNull();
    expect(await owners.ownerOf("moss-old")).toBeNull();
  });

  it("keeps the last answer while the gateway is down, and says so when it has none", async () => {
    const replies: Record<string, Reply> = { "moss-ada": principal("moss-ada") };
    const gateway = fakeGateway(replies);
    let clock = 0;
    const owners = new GatewayComputerOwners({
      gatewayUrl,
      ...asDrive,
      fetch: gateway.fetchImpl,
      now: () => clock,
      staleMs: 10 * 60_000,
    });
    await owners.ownerOf("moss-ada");
    replies["moss-ada"] = { status: 503, body: { error: "unavailable" } };
    clock = 2 * 60_000;
    expect(await owners.ownerOf("moss-ada")).toEqual(ada);
    replies["moss-ada"] = "down";
    expect(await owners.ownerOf("moss-ada")).toEqual(ada);
    clock = 11 * 60_000;
    await expect(owners.ownerOf("moss-ada")).rejects.toBeInstanceOf(OwnerLookupUnavailable);
    replies["moss-grace"] = "down";
    await expect(owners.ownerOf("moss-grace")).rejects.toBeInstanceOf(OwnerLookupUnavailable);
  });

  it("passes on the owner's photo when the gateway knows one, and drops one that is not an https address", async () => {
    const photo = "https://lh3.googleusercontent.com/a/ada-photo=s96-c";
    const withPicture = (id: string, picture: unknown) => ({
      status: 200,
      body: { kind: "computer", id, owner: { ...ada, picture }, publicKey: null, revokedAt: null },
    });
    const gateway = fakeGateway({
      "moss-ada": withPicture("moss-ada", photo),
      "moss-lin": withPicture("moss-lin", "javascript:alert(1)"),
      "moss-mae": withPicture("moss-mae", null),
      "moss-rui": principal("moss-rui"),
    });
    const owners = new GatewayComputerOwners({ gatewayUrl, ...asDrive, fetch: gateway.fetchImpl });
    expect(await owners.ownerOf("moss-ada")).toEqual({ ...ada, picture: photo });
    expect(await owners.ownerOf("moss-lin")).toEqual({ ...ada, picture: null });
    expect(await owners.ownerOf("moss-mae")).toEqual({ ...ada, picture: null });
    const older = await owners.ownerOf("moss-rui");
    expect(older).toEqual(ada);
    expect(older && "picture" in older).toBe(false);
  });

  it("does not trust an answer about another computer or outside the contract", async () => {
    const gateway = fakeGateway({
      "moss-ada": principal("moss-grace"),
      "moss-lin": { status: 200, body: { kind: "computer", id: "moss-lin", owner: { email: "not-an-email" } } },
    });
    const owners = new GatewayComputerOwners({ gatewayUrl, ...asDrive, fetch: gateway.fetchImpl });
    await expect(owners.ownerOf("moss-ada")).rejects.toBeInstanceOf(OwnerLookupUnavailable);
    await expect(owners.ownerOf("moss-lin")).rejects.toBeInstanceOf(OwnerLookupUnavailable);
  });

  it("asks as the service it was built for, with that service's key", async () => {
    const orgMaster = randomBytes(32);
    const seen: string[] = [];
    const verifier = new DeviceCallVerifier({
      keyFor: (device) =>
        device.kind === "service" && device.name === "org" ? deriveServiceKey(orgMaster, "org") : null,
      firstUse: async () => true,
    });
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = String(input).slice(gatewayUrl.length);
      const signed = await verifier.verify({
        method: "GET",
        target,
        body: "",
        header: new Headers(init?.headers).get(deviceHeader),
      });
      if (!signed.ok) return new Response("{}", { status: 401 });
      seen.push(deviceLabel(signed.claims.device));
      return new Response(JSON.stringify(principal("moss-ada").body), { status: 200 });
    }) as typeof fetch;
    const asOrg = new GatewayComputerOwners({
      gatewayUrl,
      serviceKey: deriveServiceKey(orgMaster, "org"),
      service: "org",
      fetch: fetchImpl,
    });
    expect(await asOrg.ownerOf("moss-ada")).toEqual(ada);
    expect(seen).toEqual(["org"]);
    const wrongKey = new GatewayComputerOwners({ gatewayUrl, ...asDrive, fetch: fetchImpl });
    await expect(wrongKey.ownerOf("moss-ada")).rejects.toBeInstanceOf(OwnerLookupUnavailable);
  });

  it("forgets the oldest computers past the cache limit", async () => {
    const gateway = fakeGateway({ "moss-a": principal("moss-a"), "moss-b": principal("moss-b") });
    const owners = new GatewayComputerOwners({
      gatewayUrl,
      ...asDrive,
      fetch: gateway.fetchImpl,
      now: () => 0,
      maxEntries: 1,
    });
    await owners.ownerOf("moss-a");
    await owners.ownerOf("moss-b");
    await owners.ownerOf("moss-a");
    expect(gateway.calls.map((call) => call.url.split("/").pop())).toEqual(["moss-a", "moss-b", "moss-a"]);
  });
});
