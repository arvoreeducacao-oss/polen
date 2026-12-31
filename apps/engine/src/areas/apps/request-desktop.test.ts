import { afterEach, describe, expect, it } from "vitest";
import {
  AppEvent,
  appHostHeader,
  appHostHeaderValue,
  type AppDesktopHost,
  type AppHostSupport,
  type InstalledApp,
} from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { AppEvents } from "./events.ts";

let current: TestEngine | null = null;
const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];

afterEach(async () => {
  for (const reader of readers.splice(0)) await reader.cancel().catch(() => undefined);
  current?.close();
  current = null;
});

const everything: AppHostSupport = { menuBar: "available", globalShortcut: "available", alwaysOnTop: "available" };
const laptop: AppDesktopHost = { desktop: "northwind-laptop-0001", support: everything };
const linuxBox: AppDesktopHost = {
  desktop: "northwind-linux-box-02",
  support: { menuBar: "unavailable", globalShortcut: "unknown", alwaysOnTop: "unknown" },
};

const from = (desktop: AppDesktopHost) => ({ [appHostHeader]: appHostHeaderValue(desktop) });

async function setup() {
  current = await testEngine();
  const engine = current;
  const artifact = await new ArtifactRepository(engine.engine.database.db).create({
    conversationId: null,
    projectId: null,
    title: "Support queue",
    kind: "react",
    language: "jsx",
    content: `export default function Queue() { polen.notify({ title: "New" }); polen.menuBar.set({ title: "3" }); return null; }`,
  });
  const send = (path: string, method: string, body: unknown, headers: Record<string, string> = {}) =>
    engine.get(path, {
      method,
      headers: { "x-polen": "1", "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const installed = await send("/api/apps", "POST", {
    artifactId: artifact.id,
    name: "Support queue",
    icon: { glyph: "list-checks", color: "#2E6B47" },
  });
  const { app } = (await installed.json()) as { app: InstalledApp };
  return { ...engine, app, send };
}

async function listen(context: TestEngine, headers: Record<string, string>) {
  const response = await context.get("/api/apps/events", { headers });
  const body = response.body;
  if (!body) throw new Error("no event stream");
  const reader = body.getReader();
  readers.push(reader);
  const decoder = new TextDecoder();
  const received: AppEvent[] = [];
  let buffer = "";
  let ready = false;
  const readUntil = async (done: () => boolean) => {
    while (!done()) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("the stream ended");
      buffer += decoder.decode(chunk.value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        if (frame.includes("event: ready")) ready = true;
        const data = frame.split("\n").find((line) => line.startsWith("data: ") && !frame.includes("event: "));
        if (data) received.push(AppEvent.parse(JSON.parse(data.slice("data: ".length))));
      }
    }
  };
  await readUntil(() => ready);
  return {
    received,
    next: async (type: AppEvent["type"]) => {
      const before = received.length;
      await readUntil(() => received.slice(before).some((event) => event.type === type));
    },
  };
}

describe("apps on a company server used from several desktops", () => {
  it("answer each request with what the computer that sent it can do", async () => {
    const context = await setup();
    const hostOf = async (headers: Record<string, string>) =>
      ((await (await context.get("/api/apps", { headers })).json()) as { host: unknown }).host;
    expect(await hostOf(from(laptop))).toEqual(laptop.support);
    expect(await hostOf(from(linuxBox))).toEqual(linuxBox.support);
    expect(await hostOf({})).toBeNull();
    expect(await hostOf({ [appHostHeader]: "{broken" })).toBeNull();
    expect(await hostOf({ "x-moss-app-host": appHostHeaderValue(laptop) })).toEqual(laptop.support);
    const detail = await context.get(`/api/apps/${context.app.id}`, { headers: from(linuxBox) });
    expect(((await detail.json()) as { host: unknown }).host).toEqual(linuxBox.support);
  });

  it("refuse on the computer that cannot give a feature and allow it on the one that can", async () => {
    const context = await setup();
    const grants = `/api/apps/${context.app.id}/grants`;
    const menuBar = { permission: "menu_bar", state: "allowed" };
    const refused = await context.send(grants, "PUT", menuBar, from(linuxBox));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "unavailable", permission: "menu_bar" });
    expect((await context.send(grants, "PUT", menuBar, from(laptop))).status).toBe(200);
    const title = `/api/apps/${context.app.id}/menu-bar`;
    expect((await context.send(title, "POST", { title: "3" }, from(linuxBox))).status).toBe(400);
    expect((await context.send(title, "POST", { title: "3" }, from(laptop))).status).toBe(204);
  });

  it("send what an app does only to the desktop it runs on, and list changes to everyone", async () => {
    const context = await setup();
    const base = `/api/apps/${context.app.id}`;
    await context.send(`${base}/grants`, "PUT", { permission: "notifications", state: "allowed" });
    const onLaptop = await listen(context, from(laptop));
    const onLinuxBox = await listen(context, from(linuxBox));
    const inBrowser = await listen(context, {});
    expect((await context.send(`${base}/notify`, "POST", { title: "New request" }, from(laptop))).status).toBe(204);
    await onLaptop.next("app.notify");
    await inBrowser.next("app.notify");
    context.engine.apps.setHost(null);
    await onLinuxBox.next("apps.changed");
    await onLaptop.next("apps.changed");
    expect(onLinuxBox.received).toEqual([{ type: "apps.changed" }]);
    expect(onLaptop.received).toEqual([
      { type: "app.notify", appId: context.app.id, title: "New request", body: "" },
      { type: "apps.changed" },
    ]);
    expect((await context.send(`${base}/open`, "POST", {})).status).toBe(204);
    await onLinuxBox.next("app.open");
    await onLaptop.next("app.open");
  });

  it("turn a menu bar item or a window on top off on every desktop when the grant goes away", async () => {
    const context = await setup();
    const grants = `/api/apps/${context.app.id}/grants`;
    await context.send(grants, "PUT", { permission: "menu_bar", state: "allowed" }, from(laptop));
    const onLaptop = await listen(context, from(laptop));
    const onLinuxBox = await listen(context, from(linuxBox));
    await context.send(grants, "PUT", { permission: "menu_bar", state: "denied" }, from(laptop));
    await onLinuxBox.next("app.menu_bar");
    await onLaptop.next("app.menu_bar");
    expect(onLinuxBox.received).toEqual([
      { type: "apps.changed" },
      { type: "app.menu_bar", appId: context.app.id, title: null },
    ]);
  });
});

describe("app events", () => {
  it("reach the desktop that caused them, every listener that names none, and everyone for a change or a turn off", () => {
    let desktop: string | null = null;
    const events = new AppEvents(() => desktop);
    const everywhere: AppEvent[] = [];
    const laptopOnly: AppEvent[] = [];
    events.on((event) => everywhere.push(event));
    desktop = laptop.desktop;
    const stop = events.on((event) => laptopOnly.push(event));
    desktop = linuxBox.desktop;
    events.emit({ type: "app.open", appId: "app_queue" });
    events.emit({ type: "apps.changed" });
    events.emit({ type: "app.menu_bar", appId: "app_queue", title: null });
    events.emit({ type: "app.always_on_top", appId: "app_queue", on: true });
    desktop = laptop.desktop;
    events.emit({ type: "app.open", appId: "app_queue" });
    stop();
    events.emit({ type: "app.open", appId: "app_queue" });
    expect(everywhere).toHaveLength(6);
    expect(laptopOnly).toEqual([
      { type: "apps.changed" },
      { type: "app.menu_bar", appId: "app_queue", title: null },
      { type: "app.open", appId: "app_queue" },
    ]);
  });
});
