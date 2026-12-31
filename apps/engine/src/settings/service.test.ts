import { describe, expect, it } from "vitest";
import { defaultCompanyPolicies, type CompanyPolicies } from "@polen/shared";
import { openDatabase } from "../db/client.ts";
import { Preferences, SettingsService, allowEverythingSource, settingsRoutes, type CompanyReach } from "./service.ts";

async function routes() {
  const { db } = await openDatabase({ memory: true });
  return settingsRoutes(new SettingsService(db));
}

async function put(app: Awaited<ReturnType<typeof routes>>, body: unknown) {
  const response = await app.request("/preferences", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return (await response.json()) as { preferences: Record<string, unknown> };
}

describe("preferences", () => {
  it("keeps the other preferences when one changes", async () => {
    const app = await routes();
    await put(app, { theme: "dark", locale: "pt-BR" });
    const result = await put(app, { name: "Iara Teles" });
    expect(result.preferences).toMatchObject({ theme: "dark", locale: "pt-BR", name: "Iara Teles" });
  });

  it("starts motion at the system choice and keeps the one the person picks", async () => {
    const app = await routes();
    const initial = (await (await app.request("/preferences")).json()) as { preferences: Record<string, unknown> };
    expect(initial.preferences.motion).toBe("system");
    expect((await put(app, { motion: "reduced" })).preferences).toMatchObject({ motion: "reduced", theme: "system" });
    const refused = await app.request("/preferences", {
      method: "PUT",
      body: JSON.stringify({ motion: "slow" }),
      headers: { "content-type": "application/json" },
    });
    expect(refused.status).toBe(400);
  });

  it("starts the sidebar at its initial width and keeps a width inside the limits", async () => {
    const app = await routes();
    const initial = (await (await app.request("/preferences")).json()) as { preferences: Record<string, unknown> };
    expect(initial.preferences.sidebarWidth).toBe(256);
    expect((await put(app, { sidebarWidth: 320 })).preferences.sidebarWidth).toBe(320);
    for (const sidebarWidth of [120, 900, 300.5]) {
      const refused = await app.request("/preferences", {
        method: "PUT",
        body: JSON.stringify({ sidebarWidth }),
        headers: { "content-type": "application/json" },
      });
      expect(refused.status).toBe(400);
    }
  });

  it("rejects a value outside the schema", async () => {
    const app = await routes();
    const response = await app.request("/preferences", {
      method: "PUT",
      body: JSON.stringify({ theme: "sepia" }),
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(400);
  });

  it("keeps a valid quick ask shortcut, refuses a bare key and tells listeners", async () => {
    const { db } = await openDatabase({ memory: true });
    const service = new SettingsService(db);
    const app = settingsRoutes(service);
    const changed: string[] = [];
    service.onChange((key) => changed.push(key));
    const initial = await (await app.request("/preferences")).json();
    expect(initial).toMatchObject({ preferences: { quickAskShortcut: "Alt+Space" } });
    expect((await put(app, { quickAskShortcut: "Control+Shift+Space" })).preferences.quickAskShortcut).toBe(
      "Control+Shift+Space",
    );
    expect((await put(app, { quickAskShortcut: "" })).preferences.quickAskShortcut).toBe("");
    const bare = await app.request("/preferences", {
      method: "PUT",
      body: JSON.stringify({ quickAskShortcut: "Space" }),
      headers: { "content-type": "application/json" },
    });
    expect(bare.status).toBe(400);
    expect(changed).toEqual(["preferences", "preferences"]);
  });

  it("refuses a shortcut the desktop cannot register and keeps the one it had", async () => {
    const { db } = await openDatabase({ memory: true });
    const service = new SettingsService(db);
    const app = settingsRoutes(service);
    const tried: string[] = [];
    service.setShortcutApplier((accelerator) => {
      tried.push(accelerator);
      return accelerator !== "Command+Space";
    });
    const changed: string[] = [];
    service.onChange((key) => changed.push(key));
    const taken = await app.request("/preferences", {
      method: "PUT",
      body: JSON.stringify({ quickAskShortcut: "Command+Space" }),
      headers: { "content-type": "application/json" },
    });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "shortcut_taken" });
    expect(await service.read("preferences", Preferences)).toMatchObject({ quickAskShortcut: "Alt+Space" });
    expect(changed).toEqual([]);
    expect((await put(app, { quickAskShortcut: "Control+Alt+K" })).preferences.quickAskShortcut).toBe("Control+Alt+K");
    await put(app, { theme: "dark", quickAskShortcut: "Control+Alt+K" });
    expect((await put(app, { quickAskShortcut: "" })).preferences.quickAskShortcut).toBe("");
    expect(tried).toEqual(["Command+Space", "Control+Alt+K", ""]);
  });
});

describe("allow everything", () => {
  const withAsks = (alwaysAsk: Partial<CompanyPolicies["alwaysAsk"]>) => ({
    policies: {
      ...defaultCompanyPolicies,
      alwaysAsk: { publishCode: false, sendMessages: false, runCommands: false, ...alwaysAsk },
    },
  });

  async function setup(company?: CompanyReach) {
    const { db } = await openDatabase({ memory: true });
    const service = new SettingsService(db);
    const app = settingsRoutes(service, company);
    const changed: string[] = [];
    service.onChange((key) => changed.push(key));
    const turn = async (body: unknown) =>
      app.request("/allow-everything", {
        method: "PUT",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      });
    return { service, app, changed, turn };
  }

  it("starts off and keeps when the person turned it on and off", async () => {
    const { app, changed, turn } = await setup();
    expect(await (await app.request("/allow-everything")).json()).toEqual({
      allowEverything: { on: false, changedAt: null },
      company: { readable: true, alwaysAsk: [] },
    });
    const on = (await (await turn({ on: true })).json()) as { allowEverything: { on: boolean; changedAt: string } };
    expect(on.allowEverything.on).toBe(true);
    expect(Date.parse(on.allowEverything.changedAt)).not.toBeNaN();
    const again = (await (await turn({ on: true })).json()) as { allowEverything: { changedAt: string } };
    expect(again.allowEverything.changedAt).toBe(on.allowEverything.changedAt);
    const off = (await (await turn({ on: false })).json()) as { allowEverything: { on: boolean } };
    expect(off.allowEverything.on).toBe(false);
    expect(changed).toEqual(["allow_everything", "allow_everything"]);
  });

  it("refuses a body that is not a plain on or off", async () => {
    const { turn, changed } = await setup();
    expect((await turn({ on: "yes" })).status).toBe(400);
    expect((await turn({ on: true, changedAt: "2020-01-01T00:00:00.000Z" })).status).toBe(400);
    expect(changed).toEqual([]);
  });

  it("lists the company rules that still ask, or says they cannot be read", async () => {
    let me: ReturnType<typeof withAsks> | null = withAsks({ publishCode: true, runCommands: true });
    const { app, turn } = await setup({ place: () => "https://org.northwind.example", me: async () => me });
    expect(((await (await turn({ on: true })).json()) as { company: unknown }).company).toEqual({
      readable: true,
      alwaysAsk: ["publishCode", "runCommands"],
    });
    me = null;
    expect(((await (await app.request("/allow-everything")).json()) as { company: unknown }).company).toEqual({
      readable: false,
      alwaysAsk: [],
    });
  });

  it("allows everything only when it is on and the company rules can be read", async () => {
    const { service, turn } = await setup();
    let place: string | null = null;
    let company: ReturnType<typeof withAsks> | null = null;
    const allows = allowEverythingSource({
      settings: service,
      company: { place: () => place, me: async () => company },
    });
    expect(await allows()).toBe(false);
    await turn({ on: true });
    expect(await allows()).toBe(true);
    place = "https://org.northwind.example";
    expect(await allows()).toBe(false);
    company = withAsks({ sendMessages: true });
    expect(await allows()).toBe(true);
    await turn({ on: false });
    expect(await allows()).toBe(false);
  });
});
