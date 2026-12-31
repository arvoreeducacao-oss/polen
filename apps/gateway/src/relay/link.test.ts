import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { Person } from "@polen/identity";
import { StaticComputers } from "../computers.ts";
import type { GatewayConfig } from "../config.ts";
import { OidcClient } from "../oidc.ts";
import { MemoryPersonStore } from "../push/store.ts";
import type { DeviceNotice } from "../device-notices.ts";
import { createGateway } from "../server.ts";
import { signedInCookie } from "../testing/sessions.ts";
import { deviceLimit, linkCode, readDeviceToken } from "./devices.ts";

const publicOrigin = "https://polen.example.com";
const computer = "moss-ada";
const sessionKey = randomBytes(32);
const ada: Person = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

async function setup(notices: DeviceNotice[] = []) {
  const people = new MemoryPersonStore();
  const config: GatewayConfig = {
    host: "127.0.0.1",
    port: 0,
    publicOrigin,
    secure: true,
    allowedDomains: ["northwind.example.com"],
    oidc: { issuer: "https://accounts.google.com", clientId: "moss", requireHostedDomain: true, pictureHosts: [] },
    sessionSeconds: 3600,
    push: null,
    computers: { kind: "static", url: "http://127.0.0.1:9", name: computer },
  };
  const gateway = createGateway(config, {
    computers: new StaticComputers({ url: "http://127.0.0.1:9", name: computer }),
    oidc: new OidcClient({
      issuer: "https://accounts.google.com",
      clientId: "moss",
      clientSecret: "unused",
      redirectUri: `${publicOrigin}/gateway/callback`,
      domains: ["northwind.example.com"],
      requireHostedDomain: true,
    }),
    sessionKey,
    identityMasterKey: randomBytes(32),
    people,
    deviceNotices: (notice) => notices.push(notice),
  });
  cleanups.push(() => gateway.close());
  const base = await listen(gateway.server);
  const { cookie } = await signedInCookie({ people, sessionKey, person: ada, computer });
  const { verifier, challenge } = pkce();
  const publicKey = randomBytes(32).toString("base64url");
  const request = {
    challenge,
    public_key: publicKey,
    name: "Ada's laptop & dock",
    redirect_uri: "http://127.0.0.1:47123/relay/link/callback",
    state: randomBytes(16).toString("base64url"),
  };
  const query = (overrides: Record<string, string> = {}) =>
    new URLSearchParams({ ...request, ...overrides }).toString();
  const show = (overrides: Record<string, string> = {}, signedIn = true) =>
    fetch(`${base}/gateway/devices/link?${query(overrides)}`, {
      redirect: "manual",
      headers: signedIn ? { cookie } : {},
    });
  const confirm = (overrides: Record<string, string> = {}, origin = publicOrigin) =>
    fetch(`${base}/gateway/devices/link`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" },
      body: query(overrides),
    });
  const exchange = (code: string, codeVerifier = verifier) =>
    fetch(`${base}/gateway/devices/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, verifier: codeVerifier }),
    });
  const codeFrom = async (response: Response) => {
    const location = new URL(response.headers.get("location") ?? "");
    return { location, code: location.searchParams.get("code") ?? "" };
  };
  return { people, request, publicKey, show, confirm, exchange, codeFrom };
}

describe("linking a desktop from the browser", () => {
  it("asks the person to sign in first, then shows the same short code the desktop shows", async () => {
    const { request, show } = await setup();
    const signedOut = await show({}, false);
    expect(signedOut.status).toBe(303);
    const next = new URL(signedOut.headers.get("location") ?? "", publicOrigin);
    expect(next.pathname).toBe("/gateway/sign-in");
    expect(next.searchParams.get("next")).toMatch(/^\/gateway\/devices\/link\?/);
    const page = await show();
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("form-action 'self' http://127.0.0.1:*");
    expect(page.headers.get("referrer-policy")).toBe("same-origin");
    const html = await page.text();
    expect(html).toContain(linkCode(request.public_key, request.challenge));
    expect(html).toContain("Ada&#39;s laptop &amp; dock");
    expect(html).not.toContain("Ada's laptop & dock");
  });

  it("refuses a request that does not come back to this computer", async () => {
    const { show } = await setup();
    const refused: Record<string, string>[] = [
      { redirect_uri: "https://attacker.example.com/callback" },
      { redirect_uri: "http://localhost:47123/callback" },
      { redirect_uri: "http://127.0.0.1/callback" },
      { redirect_uri: "http://user@127.0.0.1:47123/callback" },
      { public_key: "short" },
      { challenge: "short" },
      { state: "x" },
      { name: "<script>" },
    ];
    for (const overrides of refused) {
      expect((await show(overrides)).status).toBe(400);
    }
  });

  it("links the desktop with its key once the person confirms and the desktop proves it started the request", async () => {
    const { people, request, publicKey, confirm, exchange, codeFrom } = await setup();
    expect((await confirm({}, "https://attacker.example.com")).status).toBe(403);
    expect((await confirm({}, "null")).status).toBe(403);
    expect((await confirm({}, "http://127.0.0.1:47123")).status).toBe(403);
    const confirmed = await confirm();
    expect(confirmed.status).toBe(303);
    const { location, code } = await codeFrom(confirmed);
    expect(`${location.origin}${location.pathname}`).toBe(request.redirect_uri);
    expect(location.searchParams.get("state")).toBe(request.state);

    expect((await exchange(code, randomBytes(32).toString("base64url"))).status).toBe(400);
    const second = await codeFrom(await confirm());
    const linked = await exchange(second.code);
    expect(linked.status).toBe(201);
    const body = (await linked.json()) as { computer: string; device: { id: string; name: string }; token: string };
    expect(body).toMatchObject({ computer, device: { name: "Ada's laptop & dock" } });
    expect(readDeviceToken(`Bearer ${body.token}`)).toMatchObject({ computer, id: body.device.id });
    expect((await exchange(second.code)).status).toBe(400);

    const state = await people.read(computer);
    expect(state.devices).toHaveLength(1);
    expect(state.devices[0]).toMatchObject({ id: body.device.id, publicKey, person: ada });
    expect(state.pendingLinks).toEqual([]);
  });

  it("hands out link codes under the new name and still takes one issued under the old name", async () => {
    const { people, confirm, exchange, codeFrom } = await setup();
    const { code } = await codeFrom(await confirm());
    expect(code.startsWith("polenl.")).toBe(true);
    const legacy = code.replace("polenl.", "mossl.");
    await people.update(computer, (state) => ({
      ...state,
      pendingLinks: state.pendingLinks.map((link) => ({
        ...link,
        codeHash: createHash("sha256").update(legacy).digest("hex"),
      })),
    }));
    expect((await exchange(legacy)).status).toBe(201);
  });

  it("reads a device token under the old and the new version name", () => {
    const tail = `${computer}.dev_${"a".repeat(16)}.${"b".repeat(43)}`;
    expect(readDeviceToken(`Bearer moss1.${tail}`)).toMatchObject({ computer, id: `dev_${"a".repeat(16)}` });
    expect(readDeviceToken(`Bearer polen1.${tail}`)).toMatchObject({ computer, id: `dev_${"a".repeat(16)}` });
    expect(readDeviceToken(`Bearer other1.${tail}`)).toBeNull();
  });

  it("forgets a request after five minutes and stops at the device limit", async () => {
    const { people, confirm, exchange, codeFrom, show } = await setup();
    const { code } = await codeFrom(await confirm());
    await people.update(computer, (state) => ({
      ...state,
      pendingLinks: state.pendingLinks.map((link) => ({
        ...link,
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      })),
    }));
    expect((await exchange(code)).status).toBe(400);
    expect((await exchange("mossl.moss-ada.not-a-code")).status).toBe(400);

    for (let index = 0; index < deviceLimit; index += 1) {
      const next = await codeFrom(await confirm());
      expect((await exchange(next.code)).status).toBe(201);
    }
    expect((await show()).status).toBe(409);
    expect((await confirm()).status).toBe(409);
  });

  it("tells the organization service when a desktop is linked, and only then", async () => {
    const notices: DeviceNotice[] = [];
    const { confirm, exchange, codeFrom } = await setup(notices);
    const { code } = await codeFrom(await confirm());
    expect((await exchange(code, randomBytes(32).toString("base64url"))).status).toBe(400);
    expect(notices).toEqual([]);
    const second = await codeFrom(await confirm());
    const linked = await exchange(second.code);
    expect(linked.status).toBe(201);
    const { device } = (await linked.json()) as { device: { id: string } };
    expect(notices).toEqual([
      {
        email: "ada@northwind.example.com",
        device: { id: `desktop:${device.id}`, kind: "desktop", name: "Ada's laptop & dock" },
        at: expect.any(Date),
      },
    ]);
  });
});
