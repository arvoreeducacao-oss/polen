import { afterEach, describe, expect, it } from "vitest";
import type { AppEvent, InstalledApp } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const queueCode = `export default function Queue() {
  polen.notify({ title: "New request" });
  polen.menuBar.set({ title: "3" });
  polen.window.alwaysOnTop({ on: true });
  polen.shortcut.set({ accelerator: "Alt+Q" });
  polen.connectors.call("requests", "list_requests", {});
  return <h1>Queue</h1>;
}`;

const icon = { glyph: "list-checks", color: "#2E6B47" };

async function setup() {
  current = await testEngine();
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const artifact = await artifacts.create({
    conversationId: null,
    projectId: null,
    title: "Support queue",
    kind: "react",
    language: "jsx",
    content: queueCode,
  });
  const events: AppEvent[] = [];
  current.engine.apps.onEvent((event) => events.push(event));
  const install = async (artifactId = artifact.id) =>
    current!.send("/api/apps", "POST", { artifactId, name: "Support queue", icon });
  const json = async <T>(response: Response | Promise<Response>) => (await (await response).json()) as T;
  return { ...current, artifacts, artifact, events, install, json };
}

async function installed(context: Awaited<ReturnType<typeof setup>>): Promise<InstalledApp> {
  return (await context.json<{ app: InstalledApp }>(context.install())).app;
}

describe("app routes", () => {
  it("install an html or react artifact with the permissions and connectors its code declares", async () => {
    const context = await setup();
    const response = await context.install();
    expect(response.status).toBe(201);
    const { app } = (await response.json()) as { app: InstalledApp };
    expect(app).toMatchObject({
      artifactId: context.artifact.id,
      name: "Support queue",
      icon,
      version: 1,
      grants: [],
      asks: ["notifications", "menu_bar", "global_shortcut", "always_on_top"],
      pending: ["notifications", "menu_bar", "global_shortcut", "always_on_top"],
      connectors: [{ connectorId: "requests", tool: "list_requests" }],
      shortcut: null,
    });
    expect(context.events).toEqual([{ type: "apps.changed" }]);
    const listed = await context.json<{ apps: InstalledApp[] }>(context.get("/api/apps"));
    expect(listed.apps.map((entry) => entry.id)).toEqual([app.id]);
    expect((await context.get(`/api/apps/${app.id}`)).status).toBe(200);
    expect((await context.engine.apps.list()).map((entry) => entry.id)).toEqual([app.id]);
    expect((await context.engine.apps.get(app.id))?.name).toBe("Support queue");
    expect(await context.engine.apps.get("app_missing")).toBeNull();
  });

  it("show what an artifact will ask before it is installed", async () => {
    const context = await setup();
    const manifest = await context.json(context.get(`/api/apps/manifest?artifactId=${context.artifact.id}`));
    expect(manifest).toEqual({
      name: "Support queue",
      asks: ["notifications", "menu_bar", "global_shortcut", "always_on_top"],
      connectors: [
        { connectorId: "requests", tool: "list_requests", connectorName: null, label: null, access: "unavailable" },
      ],
    });
    expect((await context.get("/api/apps/manifest?artifactId=art_missing")).status).toBe(404);
    expect((await context.get("/api/apps/manifest")).status).toBe(400);
    const notes = await context.artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Notes",
      kind: "markdown",
      language: null,
      content: "polen.notify()",
    });
    expect((await context.get(`/api/apps/manifest?artifactId=${notes.id}`)).status).toBe(400);
  });

  it("say what the desktop host can do, and nothing where there is no desktop", async () => {
    const context = await setup();
    expect(await context.json(context.get("/api/apps"))).toEqual({ apps: [], host: null });
    const support = { menuBar: "unavailable", globalShortcut: "unknown", alwaysOnTop: "available" } as const;
    context.engine.apps.setHost(support);
    expect(context.events).toEqual([{ type: "apps.changed" }]);
    expect(await context.json(context.get("/api/apps"))).toEqual({ apps: [], host: support });
    context.engine.apps.setHost(null);
    expect((await context.json<{ host: unknown }>(context.get("/api/apps"))).host).toBeNull();
  });

  it("refuse what the desktop cannot give, in the engine and not only on the screen", async () => {
    const context = await setup();
    const app = await installed(context);
    const path = `/api/apps/${app.id}`;
    await context.send(`${path}/grants`, "PUT", { permission: "menu_bar", state: "allowed" });
    await context.send(`${path}/grants`, "PUT", { permission: "always_on_top", state: "allowed" });
    await context.send(`${path}/grants`, "PUT", { permission: "global_shortcut", state: "allowed" });
    const support = { menuBar: "unavailable", globalShortcut: "unavailable", alwaysOnTop: "unknown" } as const;
    context.engine.apps.setHost(support);
    expect(await context.json(context.get(path))).toMatchObject({ app: { id: app.id }, host: support });
    const refusedGrant = await context.send(`${path}/grants`, "PUT", { permission: "menu_bar", state: "allowed" });
    expect(refusedGrant.status).toBe(400);
    expect(await refusedGrant.json()).toEqual({ error: "unavailable", permission: "menu_bar" });
    expect((await context.send(`${path}/grants`, "PUT", { permission: "menu_bar", state: "denied" })).status).toBe(200);
    expect((await context.send(`${path}/menu-bar`, "POST", { title: "3" })).status).toBe(400);
    expect((await context.send(`${path}/shortcut`, "PUT", { accelerator: "Alt+Q" })).status).toBe(400);
    expect((await context.send(`${path}/shortcut`, "PUT", { accelerator: null })).status).toBe(200);
    expect((await context.send(`${path}/always-on-top`, "POST", { on: true })).status).toBe(204);
    expect((await context.send(`${path}/notify`, "POST", { title: "Hi" })).status).toBe(403);
  });

  it("refuse other kinds, missing artifacts, a second install and bad bodies", async () => {
    const context = await setup();
    const notes = await context.artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Notes",
      kind: "markdown",
      language: null,
      content: "# Notes",
    });
    expect((await context.install(notes.id)).status).toBe(400);
    expect((await context.install("art_missing")).status).toBe(404);
    const first = await installed(context);
    const second = await context.install();
    expect(second.status).toBe(409);
    expect(await second.json()).toEqual({ error: "already_installed", appId: first.id });
    const badIcon = await context.send("/api/apps", "POST", {
      artifactId: context.artifact.id,
      name: "Queue",
      icon: { glyph: "x", color: "javascript:alert(1)" },
    });
    expect(badIcon.status).toBe(400);
  });

  it("need a session", async () => {
    const context = await setup();
    expect((await context.anonymous("/api/apps")).status).toBe(401);
  });

  it("carry decisions to a new version that still declares them, and ask only what it adds", async () => {
    const context = await setup();
    const plainCode = "export default function Queue() { return null; }";
    const notifyOnly = `export default function Queue() { polen.notify({ title: "New" }); return null; }`;
    const base = await context.artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Queue",
      kind: "react",
      language: "jsx",
      content: notifyOnly,
    });
    const app = await installed({ ...context, install: () => context.install(base.id) });
    const path = `/api/apps/${app.id}`;
    const granted = await context.send(`${path}/grants`, "PUT", { permission: "notifications", state: "allowed" });
    const after = ((await granted.json()) as { app: InstalledApp }).app;
    expect(after.grants).toEqual([
      expect.objectContaining({ permission: "notifications", version: 1, state: "allowed" }),
    ]);
    expect(after.pending).toEqual([]);
    expect((await context.send(`${path}/notify`, "POST", { title: "Hi" })).status).toBe(204);
    const read = async () => (await context.json<{ app: InstalledApp }>(context.get(path))).app;
    await context.artifacts.addVersion(base.id, {
      content: `${notifyOnly}
polen.menuBar.set({ title: "1" });`,
    });
    const second = await read();
    expect(second.version).toBe(2);
    expect(second.grants).toEqual([
      expect.objectContaining({ permission: "notifications", version: 2, state: "allowed" }),
    ]);
    expect(second.pending).toEqual(["menu_bar"]);
    expect((await context.send(`${path}/notify`, "POST", { title: "Hi" })).status).toBe(204);
    await context.send(`${path}/grants`, "PUT", { permission: "menu_bar", state: "denied" });
    await context.artifacts.addVersion(base.id, {
      content: `${plainCode}
polen.menuBar.set({ title: "1" });`,
    });
    const third = await read();
    expect(third.grants).toEqual([expect.objectContaining({ permission: "menu_bar", version: 3, state: "denied" })]);
    expect((await context.send(`${path}/notify`, "POST", { title: "Hi" })).status).toBe(403);
    await context.artifacts.addVersion(base.id, { content: notifyOnly });
    const fourth = await read();
    expect(fourth.grants).toEqual([]);
    expect(fourth.pending).toEqual(["notifications"]);
    expect((await context.send(`${path}/notify`, "POST", { title: "Hi" })).status).toBe(403);
  });

  it("refuse a grant the code never declared", async () => {
    const context = await setup();
    const plain = await context.artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Timer",
      kind: "html",
      language: null,
      content: "<p>Timer</p>",
    });
    const app = await installed({ ...context, install: () => context.install(plain.id) });
    const response = await context.send(`/api/apps/${app.id}/grants`, "PUT", {
      permission: "always_on_top",
      state: "allowed",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "not_declared" });
  });

  it("answer 403 to window and menu bar actions without the grant, and emit them with it", async () => {
    const context = await setup();
    const app = await installed(context);
    const base = `/api/apps/${app.id}`;
    expect((await context.send(`${base}/menu-bar`, "POST", { title: "3 open" })).status).toBe(403);
    expect((await context.send(`${base}/always-on-top`, "POST", { on: true })).status).toBe(403);
    expect((await context.send(`${base}/shortcut`, "PUT", { accelerator: "Alt+Q" })).status).toBe(403);
    expect((await context.send(`${base}/notify`, "POST", { title: "New request" })).status).toBe(403);
    expect((await context.send(`${base}/always-on-top`, "POST", { on: false })).status).toBe(204);
    for (const permission of ["menu_bar", "always_on_top", "global_shortcut"]) {
      await context.send(`${base}/grants`, "PUT", { permission, state: "allowed" });
    }
    context.events.length = 0;
    expect((await context.send(`${base}/menu-bar`, "POST", { title: "3 open" })).status).toBe(204);
    expect((await context.send(`${base}/menu-bar`, "POST", { title: "x".repeat(25) })).status).toBe(400);
    expect((await context.send(`${base}/always-on-top`, "POST", { on: true })).status).toBe(204);
    const shortcut = await context.send(`${base}/shortcut`, "PUT", { accelerator: "Alt+Q" });
    expect(((await shortcut.json()) as { app: InstalledApp }).app.shortcut).toBe("Alt+Q");
    expect((await context.send(`${base}/shortcut`, "PUT", { accelerator: "Q" })).status).toBe(400);
    expect((await context.send(`${base}/open`, "POST")).status).toBe(204);
    expect(context.events).toEqual([
      { type: "app.menu_bar", appId: app.id, title: "3 open" },
      { type: "app.always_on_top", appId: app.id, on: true },
      { type: "apps.changed" },
      { type: "app.open", appId: app.id },
    ]);
  });

  it("turn the window and menu bar back off when the person takes the grant away", async () => {
    const context = await setup();
    const app = await installed(context);
    const base = `/api/apps/${app.id}`;
    await context.send(`${base}/grants`, "PUT", { permission: "always_on_top", state: "allowed" });
    await context.send(`${base}/grants`, "PUT", { permission: "menu_bar", state: "allowed" });
    context.events.length = 0;
    await context.send(`${base}/grants`, "PUT", { permission: "always_on_top", state: "denied" });
    await context.send(`${base}/grants`, "PUT", { permission: "menu_bar", state: "denied" });
    expect(context.events).toEqual([
      { type: "apps.changed" },
      { type: "app.always_on_top", appId: app.id, on: false },
      { type: "apps.changed" },
      { type: "app.menu_bar", appId: app.id, title: null },
    ]);
  });

  it("keep one shortcut per app and hide it when the grant lapses", async () => {
    const context = await setup();
    const first = await installed(context);
    const other = await context.artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Other",
      kind: "react",
      language: "jsx",
      content: queueCode,
    });
    const second = await installed({ ...context, install: () => context.install(other.id) });
    for (const app of [first, second]) {
      await context.send(`/api/apps/${app.id}/grants`, "PUT", { permission: "global_shortcut", state: "allowed" });
    }
    expect((await context.send(`/api/apps/${first.id}/shortcut`, "PUT", { accelerator: "Alt+Q" })).status).toBe(200);
    const taken = await context.send(`/api/apps/${second.id}/shortcut`, "PUT", { accelerator: "alt+q" });
    expect(taken.status).toBe(400);
    const clash = await context.send(`/api/apps/${second.id}/shortcut`, "PUT", { accelerator: "Alt+Q" });
    expect(clash.status).toBe(409);
    const asked: string[] = [];
    context.engine.apps.setShortcutApplier((appId, accelerator) => {
      asked.push(`${appId} ${accelerator}`);
      return accelerator !== "Alt+W";
    });
    const heldByAnotherProgram = await context.send(`/api/apps/${second.id}/shortcut`, "PUT", { accelerator: "Alt+W" });
    expect(heldByAnotherProgram.status).toBe(409);
    expect(await heldByAnotherProgram.json()).toEqual({ error: "shortcut_taken" });
    expect((await context.send(`/api/apps/${second.id}/shortcut`, "PUT", { accelerator: "Alt+E" })).status).toBe(200);
    expect(asked).toEqual([`${second.id} Alt+W`, `${second.id} Alt+E`]);
    context.engine.apps.setShortcutApplier(null);
    await context.artifacts.addVersion(context.artifact.id, { content: `${queueCode}\n` });
    const carried = await context.json<{ app: InstalledApp }>(context.get(`/api/apps/${first.id}`));
    expect(carried.app.shortcut).toBe("Alt+Q");
    await context.artifacts.addVersion(context.artifact.id, { content: queueCode.replace(/polen\.shortcut/g, "noop") });
    const lapsed = await context.json<{ app: InstalledApp }>(context.get(`/api/apps/${first.id}`));
    expect(lapsed.app.shortcut).toBeNull();
    expect((await context.send(`/api/apps/${first.id}/shortcut`, "PUT", { accelerator: null })).status).toBe(200);
  });

  it("store JSON values on the app's artifact within the limits", async () => {
    const context = await setup();
    const app = await installed(context);
    const key = `/api/apps/${app.id}/data/filters`;
    expect((await context.get(key)).status).toBe(404);
    expect((await context.send(key, "PUT", { value: { owner: "me", open: true } })).status).toBe(204);
    expect(await context.json(context.get(key))).toEqual({ value: { owner: "me", open: true } });
    expect(await context.json(context.get(`/api/artifacts/${context.artifact.id}/data/filters`))).toEqual({
      value: { owner: "me", open: true },
    });
    const tooLarge = await context.send(key, "PUT", { value: "x".repeat(70_000) });
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toEqual({ error: "value_too_large" });
    const huge = await context.send(key, "PUT", { value: "x".repeat(300_000) });
    expect(huge.status).toBe(413);
    expect(await huge.json()).toEqual({ error: "too_large" });
    expect((await context.send(`/api/apps/${app.id}/data/bad%20key`, "PUT", { value: 1 })).status).toBe(400);
    expect((await context.send(key, "PUT", {})).status).toBe(400);
    expect((await context.send(`/api/apps/app_missing/data/filters`, "PUT", { value: 1 })).status).toBe(404);
    expect((await context.send(key, "DELETE")).status).toBe(204);
    expect((await context.get(key)).status).toBe(404);
  });

  it("remove the app with its grants and keep the data of its artifact", async () => {
    const context = await setup();
    const app = await installed(context);
    await context.send(`/api/apps/${app.id}/grants`, "PUT", { permission: "notifications", state: "allowed" });
    await context.send(`/api/apps/${app.id}/data/filters`, "PUT", { value: 1 });
    expect((await context.send(`/api/apps/${app.id}`, "DELETE")).status).toBe(204);
    expect((await context.get(`/api/apps/${app.id}`)).status).toBe(404);
    const again = await installed(context);
    expect(again.grants).toEqual([]);
    expect(await context.json(context.get(`/api/apps/${again.id}/data/filters`))).toEqual({ value: 1 });
    expect((await context.send(`/api/apps/${app.id}`, "DELETE")).status).toBe(404);
  });

  it("drop the app when its artifact is deleted", async () => {
    const context = await setup();
    const app = await installed(context);
    await context.artifacts.remove(context.artifact.id);
    expect((await context.get(`/api/apps/${app.id}`)).status).toBe(404);
    expect((await context.json<{ apps: InstalledApp[] }>(context.get("/api/apps"))).apps).toEqual([]);
  });

  it("serve the latest version through a signed link, sandboxed and without network", async () => {
    const context = await setup();
    const app = await installed(context);
    const { url } = await context.json<{ url: string }>(context.get(`/api/apps/${app.id}/preview-url?theme=dark`));
    expect(url).toMatch(new RegExp(`^/api/app-preview/${app.id}/1\\?`));
    const preview = await context.anonymous(url);
    expect(preview.status).toBe(200);
    const policy = preview.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("sandbox allow-scripts");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).not.toContain("allow-same-origin");
    expect(await preview.text()).toContain("Support queue");
    expect((await context.anonymous(url.replace(/sig=[^&]+/, "sig=forged"))).status).toBe(403);
    await context.artifacts.addVersion(context.artifact.id, { content: `${queueCode}\n` });
    expect((await context.anonymous(url)).status).toBe(409);
  });
});
