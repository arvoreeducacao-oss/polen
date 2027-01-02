import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  AppBridgeCall,
  ArtifactStorageCall,
  appBridgeMethods,
  artifactStorageMethods,
  declaredAsks,
} from "@polen/shared";
import { appBridgeScript, artifactStorageBridgeScript } from "@polen/shared/frames";
import { previewDocument } from "../work/artifacts/preview.ts";

type Listener = (event: { source: unknown; data: unknown }) => void;

function frame(script = appBridgeScript()) {
  const posted: unknown[] = [];
  const listeners: Listener[] = [];
  const host = { postMessage: (message: unknown) => posted.push(JSON.parse(JSON.stringify(message))) };
  const window: Record<string, unknown> = {
    parent: host,
    addEventListener: (type: string, listener: Listener) => {
      if (type === "message") listeners.push(listener);
    },
  };
  runInNewContext(script, { window });
  const polen = window.polen as {
    notify: (options: unknown) => Promise<unknown>;
    menuBar: { set: (options: unknown) => Promise<unknown> };
    shortcut: { set: (options: unknown) => Promise<unknown> };
    window: { alwaysOnTop: (options: unknown) => Promise<unknown> };
    permissions: { request: (permission: string) => Promise<unknown> };
    storage: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<unknown>;
      remove: (key: string) => Promise<unknown>;
      shared: {
        get: (key: string) => Promise<unknown>;
        set: (key: string, value: unknown) => Promise<unknown>;
        remove: (key: string) => Promise<unknown>;
        list: (prefix?: string) => Promise<unknown>;
      };
    };
    connectors: { call: (id: string, tool: string, input?: unknown) => Promise<unknown> };
  };
  const deliver = (data: unknown, source: unknown = host) => {
    for (const listener of listeners) listener({ source, data });
  };
  return { window, polen, posted, deliver, host };
}

async function settled(promise: Promise<unknown>): Promise<string> {
  return Promise.race([
    promise.then(
      (value) => `resolved:${JSON.stringify(value)}`,
      (error: { code?: string }) => `rejected:${error.code ?? "?"}`,
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve("waiting"), 20)),
  ]);
}

describe("app bridge script", () => {
  it("send one valid bridge call for every method", () => {
    const { polen, posted } = frame();
    void polen.permissions.request("notifications");
    void polen.notify({ title: "New request", body: "R-1" });
    void polen.menuBar.set({ title: "3" });
    void polen.shortcut.set({ accelerator: "Alt+Q" });
    void polen.window.alwaysOnTop({ on: true });
    void polen.storage.get("filters");
    void polen.storage.set("filters", { owner: "me" });
    void polen.storage.remove("filters");
    void polen.storage.shared.get("ticket:1042");
    void polen.storage.shared.set("ticket:1042", { status: "open" });
    void polen.storage.shared.remove("ticket:1042");
    void polen.storage.shared.list("ticket:");
    void polen.connectors.call("requests", "list_requests", { page: 1 });
    const methods = posted.map((message) => {
      const parsed = AppBridgeCall.safeParse(message);
      expect(parsed.success).toBe(true);
      return parsed.success ? parsed.data.method : null;
    });
    expect(methods).toEqual(appBridgeMethods);
    expect(new Set(posted.map((message) => (message as { id: string }).id)).size).toBe(posted.length);
  });

  it("use the names that declaredAsks looks for", () => {
    const code = `polen.notify({title:"a"}); polen.menuBar.set({title:"b"}); polen.shortcut.set({accelerator:"Alt+Q"}); polen.window.alwaysOnTop({on:true}); polen.connectors.call("requests", "list_requests", {});`;
    const declared = declaredAsks(code);
    expect(declared.asks).toEqual(["notifications", "menu_bar", "global_shortcut", "always_on_top"]);
    expect(declared.connectors).toEqual([{ connectorId: "requests", tool: "list_requests" }]);
  });

  it("settle a call only from a well formed answer of the parent", async () => {
    const { polen, posted, deliver } = frame();
    const pending = polen.storage.get("filters");
    const { id } = posted[0] as { id: string };
    deliver({ type: "polen:app-result", id, ok: true, value: "forged" }, {});
    deliver({ type: "something-else", id, ok: true, value: "x" });
    deliver({ type: "polen:app-result", ok: true, value: "x" });
    deliver({ type: "polen:app-result", id: "call-999", ok: true, value: "x" });
    deliver("polen:app-result");
    deliver(null);
    expect(await settled(pending)).toBe("waiting");
    deliver({ type: "polen:app-result", id, ok: true, value: { owner: "me" } });
    expect(await settled(pending)).toBe('resolved:{"owner":"me"}');
    deliver({ type: "polen:app-result", id, ok: true, value: "second answer" });
    const refused = polen.window.alwaysOnTop({ on: true });
    deliver({ type: "polen:app-result", id: (posted[1] as { id: string }).id, ok: false, error: "not_allowed" });
    expect(await settled(refused)).toBe("rejected:not_allowed");
  });

  it("give the chat preview storage and nothing else", async () => {
    const { window, polen, posted, deliver } = frame(artifactStorageBridgeScript());
    expect(Object.keys(polen)).toEqual(["storage"]);
    expect(Object.keys(polen.storage)).toEqual(["get", "set", "remove", "shared"]);
    expect(Object.keys(polen.storage.shared)).toEqual(["get", "set", "remove", "list"]);
    expect(Object.isFrozen(polen) && Object.isFrozen(polen.storage) && Object.isFrozen(polen.storage.shared)).toBe(
      true,
    );
    expect(() => Object.defineProperty(window, "polen", { value: {} })).toThrow();
    const read = polen.storage.get("items");
    void polen.storage.set("items", ["Milk"]);
    void polen.storage.set("empty", undefined);
    void polen.storage.remove("items");
    const ticket = polen.storage.shared.get("ticket:1042");
    void polen.storage.shared.set("ticket:1042", undefined);
    void polen.storage.shared.remove("ticket:1042");
    void polen.storage.shared.list();
    const methods = posted.map((message) => {
      const parsed = ArtifactStorageCall.safeParse(message);
      expect(parsed.success).toBe(true);
      return parsed.success ? parsed.data.method : null;
    });
    expect(methods).toEqual([
      "storage.get",
      "storage.set",
      "storage.set",
      "storage.remove",
      "storage.shared.get",
      "storage.shared.set",
      "storage.shared.remove",
      "storage.shared.list",
    ]);
    expect(new Set(methods)).toEqual(new Set(artifactStorageMethods));
    expect((posted[2] as { args: unknown }).args).toEqual({ key: "empty", value: null });
    expect((posted[5] as { args: unknown }).args).toEqual({ key: "ticket:1042", value: null });
    expect((posted[7] as { args: unknown }).args).toEqual({ prefix: "" });
    deliver({ type: "polen:app-result", id: (posted[4] as { id: string }).id, ok: false, error: "shared_unavailable" });
    expect(await settled(ticket)).toBe("rejected:shared_unavailable");
    const { id } = posted[0] as { id: string };
    deliver({ type: "polen:app-result", id, ok: true, value: ["Milk"] });
    expect(await settled(read)).toBe('resolved:["Milk"]');
  });

  it("not let the artifact replace the bridge", () => {
    const { window, polen } = frame();
    expect(() => Object.defineProperty(window, "polen", { value: {} })).toThrow();
    expect(window.polen).toBe(polen);
    expect(Object.isFrozen(polen) && Object.isFrozen(polen.connectors)).toBe(true);
  });

  it("load before the artifact code in html and react apps", () => {
    const boot = appBridgeScript();
    const html = previewDocument({
      kind: "html",
      title: "Timer",
      content: "<!doctype html><html><head><title>Timer</title></head><body><header>Top</header></body></html>",
      language: null,
      theme: "light",
      mode: "preview",
      bootScript: boot,
    });
    expect(html.startsWith("<!doctype html><html><head><script>")).toBe(true);
    expect(html.indexOf('window, "polen"')).toBeLessThan(html.indexOf("<title>"));
    const fragment = previewDocument({
      kind: "html",
      title: "Timer",
      content: "<header>Top</header><p>Hi</p>",
      language: null,
      theme: "light",
      mode: "preview",
      bootScript: boot,
    });
    expect(fragment.startsWith("<script>")).toBe(true);
    const react = previewDocument({
      kind: "react",
      title: "Queue",
      content: "export default function App() { return <h1>Queue</h1>; }",
      language: "jsx",
      theme: "light",
      mode: "preview",
      bootScript: boot,
    });
    expect(react.indexOf('window, "polen"')).toBeLessThan(react.indexOf('__polenDefine("artifact"'));
    const exported = previewDocument({
      kind: "html",
      title: "Timer",
      content: "<p>Hi</p>",
      language: null,
      theme: "light",
      mode: "export",
      bootScript: boot,
    });
    expect(exported).not.toContain("polen");
  });
});
