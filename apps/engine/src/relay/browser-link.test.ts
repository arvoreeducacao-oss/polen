import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { linkCode } from "@polen/identity";
import { DesktopCallVerifier } from "@polen/identity/device";
import { translate } from "@polen/shared/i18n";
import { createEngine, type Engine } from "../app.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { DesktopUnlinked, RelayClient, deviceKeyName, deviceName } from "./client.ts";
import { renderBrowserLinkPage } from "./link-page.ts";
import { brand } from "@polen/shared/brand";

const computer = "moss-0a1b2c3d4e5f60718293";
const token = `moss1.${computer}.dev_abcdefghij012345.${"t".repeat(43)}`;
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function desktopEngine(): Promise<{ engine: Engine; keys: MemoryKeyStore }> {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-browser-link-"));
  const keys = new MemoryKeyStore();
  const engine = await createEngine(
    { mode: "local", dataDir, host: "127.0.0.1", port: 4510, webDir: null, devOrigins: [] },
    { keys, database: await openDatabase({ memory: true }), cliEnv: { PATH: "" } },
  );
  engine.setPort(4510);
  cleanups.push(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return { engine, keys };
}

async function fakeGateway() {
  const issued: { challenge: string; publicKey: string }[] = [];
  let refuse = false;
  const server: Server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += String(chunk);
    const body = JSON.parse(text || "{}") as { code?: string; verifier?: string };
    const link = issued.find((item) => body.code === `mossl.${computer}.${item.challenge.slice(0, 43)}`);
    const proven =
      link &&
      createHash("sha256")
        .update(body.verifier ?? "")
        .digest("base64url") === link.challenge;
    response.setHeader("content-type", "application/json");
    if (refuse || !proven) {
      response.statusCode = 400;
      response.end(JSON.stringify({ error: "invalid_code" }));
      return;
    }
    response.statusCode = 201;
    response.end(
      JSON.stringify({ computer, device: { id: "dev_abcdefghij012345", name: "Ada's laptop", createdAt: "" }, token }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    accept: (url: string) => {
      const query = new URL(url).searchParams;
      const challenge = query.get("challenge") ?? "";
      issued.push({ challenge, publicKey: query.get("public_key") ?? "" });
      return `mossl.${computer}.${challenge.slice(0, 43)}`;
    },
    refuse: () => {
      refuse = true;
    },
  };
}

async function clientFor(engine: Engine, keys: MemoryKeyStore, now = () => Date.now()) {
  const client = new RelayClient({
    approvals: engine.services.approvals,
    settings: engine.services.settings,
    keys,
    now,
  });
  cleanups.push(() => client.close());
  await client.start();
  return client;
}

describe("linking this desktop in the browser", () => {
  it("opens the gateway's link page with a fresh key and PKCE, and shows the same code the page shows", async () => {
    const { engine, keys } = await desktopEngine();
    const gateway = await fakeGateway();
    const client = await clientFor(engine, keys);
    const started = client.startBrowserLink(
      { serverUrl: `${gateway.origin}/approvals` },
      "http://127.0.0.1:4510/relay/link/callback",
    );
    const url = new URL(started.url);
    expect(`${url.origin}${url.pathname}`).toBe(`${gateway.origin}/gateway/devices/link`);
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:4510/relay/link/callback");
    expect(url.searchParams.get("name")).toBe(deviceName());
    expect(url.searchParams.get("public_key")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.code).toBe(
      linkCode(url.searchParams.get("public_key") ?? "", url.searchParams.get("challenge") ?? ""),
    );
    expect(client.status()).toMatchObject({ linked: false, linking: { code: started.code }, browserLinkFailed: false });
    expect(keys.get(deviceKeyName)).toBeNull();
  });

  it("keeps the link, the private key and the device once the browser comes back", async () => {
    const { engine, keys } = await desktopEngine();
    const gateway = await fakeGateway();
    const client = await clientFor(engine, keys);
    const started = client.startBrowserLink({ serverUrl: gateway.origin }, "http://127.0.0.1:4510/relay/link/callback");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const publicKey = new URL(started.url).searchParams.get("public_key") ?? "";
    const code = gateway.accept(started.url);
    expect(await client.finishBrowserLink({ code, state: "wrong-state-wrong-state" })).toBe("expired");
    const again = client.startBrowserLink({ serverUrl: gateway.origin }, "http://127.0.0.1:4510/relay/link/callback");
    const againState = new URL(again.url).searchParams.get("state") ?? "";
    const againKey = new URL(again.url).searchParams.get("public_key") ?? "";
    expect(againKey).not.toBe(publicKey);
    expect(await client.finishBrowserLink({ code: gateway.accept(again.url), state: againState })).toBe("linked");
    expect(await client.finishBrowserLink({ code, state })).toBe("expired");
    expect(client.status()).toMatchObject({ linked: true, serverUrl: gateway.origin, linking: null, state: "idle" });
    expect(keys.get("relay-token")).toBe(token);
    const privateKey = createPrivateKey({
      key: Buffer.from(keys.get(deviceKeyName) ?? "", "base64"),
      format: "der",
      type: "pkcs8",
    });
    const publicFromStore = createPublicKey(privateKey).export({ format: "jwk" }).x;
    expect(publicFromStore).toBe(againKey);
    const signature = sign(null, Buffer.from("northwind"), privateKey);
    expect(verify(null, Buffer.from("northwind"), createPublicKey(privateKey), signature)).toBe(true);
    const settings = await engine.app.request("http://127.0.0.1:4510/api/relay/link", {
      headers: { host: "127.0.0.1:4510", cookie: `${engine.auth.cookieName()}=${await engine.auth.createSession()}` },
    });
    expect(settings.status).toBe(200);
    await client.unlink();
    expect(keys.get(deviceKeyName)).toBeNull();
    expect(keys.get("relay-token")).toBeNull();
  });

  it("signs calls as the linked desktop for the gateway, and stops the moment it is unlinked", async () => {
    const { engine, keys } = await desktopEngine();
    const gateway = await fakeGateway();
    const client = await clientFor(engine, keys);
    expect(client.desktopSigner()).toBeNull();
    const started = client.startBrowserLink({ serverUrl: gateway.origin }, "http://127.0.0.1:4510/relay/link/callback");
    const state = new URL(started.url).searchParams.get("state") ?? "";
    const publicKey = new URL(started.url).searchParams.get("public_key") ?? "";
    expect(client.desktopSigner()).toBeNull();
    expect(await client.finishBrowserLink({ code: gateway.accept(started.url), state })).toBe("linked");

    const signer = client.desktopSigner();
    expect(signer?.origin).toBe(gateway.origin);
    const verifier = new DesktopCallVerifier({ publicKeyFor: async () => publicKey });
    const header = signer?.sign("POST", "/drive/api/items?parent=root", '{"name":"Plan"}') ?? null;
    const checked = await verifier.verify({
      method: "POST",
      target: "/drive/api/items?parent=root",
      body: '{"name":"Plan"}',
      header,
    });
    expect(checked).toMatchObject({
      ok: true,
      claims: { device: { kind: "desktop", computer, id: "dev_abcdefghij012345" } },
    });
    expect(
      await verifier.verify({
        method: "POST",
        target: "/gateway/drive/api/items?parent=root",
        body: '{"name":"Plan"}',
        header,
      }),
    ).toMatchObject({ ok: false });
    expect(await verifier.returnPort(signer?.returnState(50780, "n".repeat(43)) ?? "")).toBe(50780);

    const restarted = await clientFor(engine, keys);
    expect(restarted.desktopSigner()?.origin).toBe(gateway.origin);

    await client.unlink();
    expect(client.desktopSigner()).toBeNull();
    expect(() => signer?.sign("GET", "/drive/api/items", "")).toThrow(DesktopUnlinked);
    expect(() => signer?.returnState(50780, "n".repeat(43))).toThrow(DesktopUnlinked);
  });

  it("says when the gateway refuses, and forgets a request after five minutes", async () => {
    const { engine, keys } = await desktopEngine();
    const gateway = await fakeGateway();
    let clock = Date.parse("2026-11-25T12:00:00Z");
    const client = await clientFor(engine, keys, () => clock);
    const started = client.startBrowserLink({ serverUrl: gateway.origin }, "http://127.0.0.1:4510/relay/link/callback");
    gateway.refuse();
    expect(
      await client.finishBrowserLink({
        code: gateway.accept(started.url),
        state: new URL(started.url).searchParams.get("state") ?? "",
      }),
    ).toBe("failed");
    expect(client.status()).toMatchObject({ linked: false, browserLinkFailed: true, linking: null });
    expect(keys.get(deviceKeyName)).toBeNull();
    const late = client.startBrowserLink({ serverUrl: gateway.origin }, "http://127.0.0.1:4510/relay/link/callback");
    clock += 5 * 60_000 + 1;
    expect(client.status().linking).toBeNull();
    expect(
      await client.finishBrowserLink({
        code: gateway.accept(late.url),
        state: new URL(late.url).searchParams.get("state") ?? "",
      }),
    ).toBe("expired");
  });

  it("starts through the engine's routes and answers the browser on its callback", async () => {
    const { engine } = await desktopEngine();
    const session = await engine.auth.createSession();
    const headers = {
      host: "127.0.0.1:4510",
      cookie: `${engine.auth.cookieName()}=${session}`,
      "x-polen": "1",
      "content-type": "application/json",
    };
    const refused = await engine.app.request("http://127.0.0.1:4510/api/relay/browser-link", {
      method: "POST",
      headers,
      body: JSON.stringify({ serverUrl: "http://polen.example.com" }),
    });
    expect(refused.status).toBe(400);
    const started = await engine.app.request("http://127.0.0.1:4510/api/relay/browser-link", {
      method: "POST",
      headers,
      body: JSON.stringify({ serverUrl: "https://polen.example.com" }),
    });
    const body = (await started.json()) as { browserLink: { url: string; code: string } };
    expect(new URL(body.browserLink.url).searchParams.get("redirect_uri")).toBe(
      "http://127.0.0.1:4510/relay/link/callback",
    );
    const callback = await engine.app.request("http://127.0.0.1:4510/relay/link/callback?code=x&state=y", {
      headers: { host: "127.0.0.1:4510", "accept-language": "pt-BR" },
    });
    expect(callback.status).toBe(400);
    expect(callback.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(await callback.text()).toContain(translate("pt-BR", "relay.browser.expired.title"));
    const cancelled = await engine.app.request("http://127.0.0.1:4510/api/relay/browser-link", {
      method: "DELETE",
      headers,
    });
    expect(((await cancelled.json()) as { link: { linking: unknown } }).link.linking).toBeNull();
  });

  it("names the device after this computer, without characters the gateway refuses", () => {
    expect(deviceName("Ada's <laptop>")).toBe("Ada's laptop");
    expect(deviceName("   ")).toBe(`${brand.name} desktop`);
    expect(deviceName("x".repeat(80))).toHaveLength(60);
    expect(renderBrowserLinkPage("linked", "en")).toContain("This computer is linked");
  });
});
