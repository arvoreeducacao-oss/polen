import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DesktopCallVerifier, deviceHeader } from "@polen/identity/device";
import { createEngine } from "../app.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { RelayClient, sameSite } from "./client.ts";
import { companyAccountRoutes } from "./company-account.ts";
import { windowRoutes } from "./window.ts";

const origin = "https://moss.example.com";
const computer = "moss-0a1b2c3d4e5f60718293";
const deviceId = "dev_abcdefghij012345";
const token = `moss1.${computer}.${deviceId}.${"t".repeat(43)}`;
const ticketUrl = `${origin}/gateway/desktop/window?ticket=${computer}.${"s".repeat(43)}`;
const movedOrigin = "https://polen.example.com";
const movedTicketUrl = `${movedOrigin}/gateway/desktop/window?ticket=${computer}.${"m".repeat(43)}`;
const cleanups: (() => void)[] = [];
const RelaySettingsShape = z.object({
  serverUrl: z.string().nullable(),
  computer: z.string().nullable(),
  deviceId: z.string().nullable(),
  removed: z.boolean(),
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function linkedDesktop() {
  const dataDir = mkdtempSync(join(tmpdir(), "moss-window-"));
  const keys = new MemoryKeyStore();
  const engine = await createEngine(
    { mode: "local", dataDir, host: "127.0.0.1", port: 4512, webDir: null, devOrigins: [] },
    { keys, database: await openDatabase({ memory: true }), cliEnv: { PATH: "" } },
  );
  cleanups.push(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const gate: {
    mode: "ticket" | "refuse" | "edge" | "down";
    moved: "ticket" | "refuse" | "down" | "foreign";
    headers: Headers[];
    asked: string[];
  } = { mode: "ticket", moved: "ticket", headers: [], asked: [] };
  const send: typeof fetch = async (input, init) => {
    const url = String(input);
    gate.asked.push(url);
    if (url === `${movedOrigin}/gateway/desktop/window-ticket`) {
      gate.headers.push(new Headers(init?.headers));
      if (gate.moved === "down") throw new TypeError("fetch failed");
      if (gate.moved === "refuse") return Response.json({ error: "unknown_device" }, { status: 401 });
      return Response.json({ url: gate.moved === "foreign" ? ticketUrl : movedTicketUrl }, { status: 201 });
    }
    if (url === `${origin}/gateway/devices/token`) {
      return Response.json(
        { computer, device: { id: deviceId, name: "Iara's MacBook", createdAt: "" }, token },
        { status: 201 },
      );
    }
    if (url === `${origin}/gateway/desktop/window-ticket`) {
      gate.headers.push(new Headers(init?.headers));
      if (gate.mode === "down") throw new TypeError("fetch failed");
      if (gate.mode === "refuse") return Response.json({ error: "forbidden" }, { status: 403 });
      if (gate.mode === "edge")
        return new Response("<!DOCTYPE html><title>Forbidden</title>", {
          status: 403,
          headers: { "content-type": "text/html" },
        });
      return Response.json({ url: ticketUrl }, { status: 201 });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const client = new RelayClient({
    approvals: engine.services.approvals,
    settings: engine.services.settings,
    keys,
    send,
  });
  cleanups.push(() => client.close());
  await client.start();
  const before = client.companyOrigin();
  const started = client.startBrowserLink({ serverUrl: origin }, "http://127.0.0.1:4512/relay/link/callback");
  const state = new URL(started.url).searchParams.get("state") ?? "";
  const publicKey = new URL(started.url).searchParams.get("public_key") ?? "";
  expect(await client.finishBrowserLink({ code: "mossl.code", state })).toBe("linked");
  return { client, gate, publicKey, before, routes: windowRoutes(client), settings: engine.services.settings };
}

describe("the desktop window of a linked Mac", () => {
  it("opens the company's computer with a ticket the Mac signs, and keeps the desktop shell", async () => {
    const { client, gate, publicKey, before, routes } = await linkedDesktop();

    const opened = await routes.request("/open?shell=desktop-mac");

    expect(before).toBeNull();
    expect(client.companyOrigin()).toBe(origin);
    expect(opened.status).toBe(302);
    expect(opened.headers.get("location")).toBe(`${ticketUrl}&next=${encodeURIComponent("/?shell=desktop-mac")}`);
    const headers = gate.headers[0];
    expect(headers?.get("authorization")).toBe(`Bearer ${token}`);
    const verifier = new DesktopCallVerifier({ publicKeyFor: async () => publicKey });
    expect(
      await verifier.verify({
        method: "POST",
        target: "/gateway/desktop/window-ticket",
        body: "",
        header: headers?.get(deviceHeader) ?? null,
      }),
    ).toMatchObject({ ok: true });
  });

  it("shows the page for an unreachable company, and goes back to this Mac when the company refuses it", async () => {
    const { gate, routes } = await linkedDesktop();

    gate.mode = "down";
    const unreachable = await routes.request("/open?shell=desktop-mac");
    gate.mode = "refuse";
    const refused = await routes.request("/open?shell=desktop-mac");
    gate.mode = "ticket";
    const odd = await routes.request("/open?shell=../../evil");

    expect(unreachable.headers.get("location")).toBe("/unreachable?shell=desktop-mac");
    expect(refused.headers.get("location")).toBe("/?shell=desktop-mac");
    expect(odd.headers.get("location")).toBe(`${ticketUrl}&next=${encodeURIComponent("/")}`);
  });

  it("shows the page for an unreachable company when something in front of the server refuses the call", async () => {
    const { gate, routes } = await linkedDesktop();

    gate.mode = "edge";
    const blocked = await routes.request("/open?shell=desktop-mac");

    expect(blocked.headers.get("location")).toBe("/unreachable?shell=desktop-mac");
  });
});

describe("moving a linked Mac to its company's new address", () => {
  it("keeps the link when the server at the new address knows this Mac, and opens the window there", async () => {
    const { client, gate, publicKey, routes, settings } = await linkedDesktop();
    const changes: string[] = [];
    client.onLinkChange(() => changes.push(client.companyOrigin() ?? "none"));
    const account = companyAccountRoutes(client, { baseUrl: () => "http://127.0.0.1:4512", defaultServer: null });

    const moved = await account.request("/server", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ server: `${movedOrigin}/settings` }),
    });
    const opened = await routes.request("/open?shell=desktop-mac");

    expect(await moved.json()).toMatchObject({ outcome: "moved", account: { status: "linked", server: movedOrigin } });
    expect(changes).toEqual([movedOrigin]);
    expect(client.companyOrigin()).toBe(movedOrigin);
    expect(await settings.read("relay", RelaySettingsShape)).toMatchObject({
      serverUrl: movedOrigin,
      computer,
      deviceId,
      removed: false,
    });
    expect(opened.headers.get("location")).toBe(`${movedTicketUrl}&next=${encodeURIComponent("/?shell=desktop-mac")}`);
    const verifier = new DesktopCallVerifier({ publicKeyFor: async () => publicKey });
    expect(
      await verifier.verify({
        method: "POST",
        target: "/gateway/desktop/window-ticket",
        body: "",
        header: gate.headers[0]?.get(deviceHeader) ?? null,
      }),
    ).toMatchObject({ ok: true });
  });

  it("keeps the old address when the new one is on another site, doesn't know this Mac or doesn't answer", async () => {
    const { client, gate } = await linkedDesktop();

    const otherSite = await client.moveServer("https://polen.contoso.example");
    const askedElsewhere = gate.asked.some((url) => url.startsWith("https://polen.contoso.example"));
    gate.moved = "refuse";
    const unknown = await client.moveServer(movedOrigin);
    gate.moved = "down";
    const silent = await client.moveServer(movedOrigin);
    gate.moved = "foreign";
    const foreign = await client.moveServer(movedOrigin);

    expect([otherSite, unknown, silent, foreign]).toEqual([
      "other_site",
      "not_recognized",
      "unreachable",
      "unreachable",
    ]);
    expect(askedElsewhere).toBe(false);
    expect(client.companyOrigin()).toBe(origin);
  });

  it("refuses an address that isn't https", async () => {
    const { client } = await linkedDesktop();
    const account = companyAccountRoutes(client, { baseUrl: () => "http://127.0.0.1:4512", defaultServer: null });

    const refused = await account.request("/server", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ server: "http://polen.example.com" }),
    });

    expect(refused.status).toBe(400);
    expect(client.companyOrigin()).toBe(origin);
  });

  it("counts two addresses as one site only under the same registered domain", () => {
    expect(sameSite("https://moss.northwind.com.br", "https://polen.northwind.com.br")).toBe(true);
    expect(sameSite("https://northwind.com.br", "https://polen.contoso.com.br")).toBe(false);
    expect(sameSite("https://northwind.com.br", "https://contoso.com.br")).toBe(false);
    expect(sameSite("https://polen-northwind.fly.dev", "https://polen-contoso.fly.dev")).toBe(false);
    expect(sameSite("https://10.0.0.5", "https://10.0.0.6")).toBe(false);
    expect(sameSite("https://10.0.0.5:8443", "https://10.0.0.5")).toBe(true);
  });
});
