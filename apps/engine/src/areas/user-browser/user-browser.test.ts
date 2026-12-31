import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalDecision } from "@polen/shared";
import type { ApprovalRequest } from "../../approvals/service.ts";
import type { ElementInfo } from "../code/browser/page-script.ts";
import type { CanopyApi, CanopyTab, CanopyTool } from "./canopy-client.ts";
import { CanopyDaemon, unpackedPath, type CanopyModules, type DaemonView } from "./daemon.ts";
import {
  UserBrowserSites,
  sessionFor,
  userBrowserSetupTool,
  userBrowserTools,
  type AlwaysAllowedSites,
  type UserBrowserExtensionStep,
} from "./tools.ts";
import { registerUserBrowser } from "./index.ts";
import type { AreaContext } from "../context.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "user-browser-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function element(patch: Partial<ElementInfo>): ElementInfo {
  return {
    found: true,
    tag: "a",
    type: "",
    role: "",
    name: "",
    inForm: false,
    formButtons: [],
    fields: [],
    sensitive: false,
    editable: false,
    href: "",
    disabled: false,
    ...patch,
  };
}

function approvals(answer: ApprovalDecision) {
  const asked: ApprovalRequest[] = [];
  return {
    asked,
    request: async (request: ApprovalRequest): Promise<ApprovalDecision> => {
      if (request.person === "allow") return "allow_always";
      asked.push(request);
      if (answer === "allow_always") await request.remember?.();
      return answer;
    },
  };
}

const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });

const listed: CanopyTool[] = [
  {
    name: "browser_open",
    description: "Open a new tab.",
    inputSchema: schema({ url: { type: "string" }, session: { type: "string" }, label: { type: "string" } }, ["url"]),
  },
  {
    name: "browser_act",
    description: "Act on a tab. Always pass label describing the step in Portuguese.",
    inputSchema: schema(
      { tab: { type: "string" }, action: { type: "string" }, ref: { type: "number" }, text: { type: "string" } },
      ["tab", "action"],
    ),
  },
  { name: "browser_eval", description: "Run code.", inputSchema: schema({ tab: {}, code: {} }, ["tab", "code"]) },
  { name: "browser_wait", description: "Wait.", inputSchema: schema({ tab: {}, until: {}, value: {} }, ["tab"]) },
  { name: "browser_snapshot", description: "Snapshot.", inputSchema: schema({ tab: {} }, ["tab"]) },
  { name: "browser_screenshot", description: "Screenshot.", inputSchema: schema({ tab: {} }, ["tab"]) },
  { name: "session_start", description: "Start a session.", inputSchema: schema({ label: {} }, []) },
];

const cart: CanopyTab = { id: "t1", url: "https://shop.northwind.example/cart", title: "Cart" };

function fakeApi(info: ElementInfo | null = element({})) {
  const calls: { session: string; name: string; args: Record<string, unknown> }[] = [];
  const api: CanopyApi = {
    tools: async () => listed,
    call: async (session, name, args) => {
      calls.push({ session, name, args });
      return { text: `${name} done`, isError: false };
    },
    tabs: async () => [cart],
    evaluate: async () => info ?? element({ found: false }),
  };
  return { api, calls };
}

const context = { conversationId: "conv_northwind", signal: new AbortController().signal };

function alwaysSites(known: string[] = []) {
  const saved = new Set(known);
  const always: AlwaysAllowedSites = {
    has: async (site) => saved.has(site),
    add: async (site) => {
      saved.add(site);
    },
  };
  return { always, saved };
}

function toolsWith(
  api: CanopyApi,
  answer: ApprovalDecision,
  publicHost = true,
  always: AlwaysAllowedSites = alwaysSites().always,
  canopyTools: CanopyTool[] = listed,
) {
  const gate = approvals(answer);
  const tools = userBrowserTools(canopyTools, {
    api,
    approvals: gate,
    sites: new UserBrowserSites(),
    always,
    lookup: async () => [{ address: publicHost ? "93.184.216.34" : "10.0.0.5", family: 4 }],
  });
  const run = (name: string, input: unknown) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.run(input, context);
  };
  return { tools, run, asked: gate.asked };
}

describe("the tools for the person's own browser", () => {
  it("offers only the tools it can guard, under its own names, without a session to pick", () => {
    const { tools } = toolsWith(fakeApi().api, "allow_once");
    expect(tools.map((tool) => tool.definition.name)).toEqual([
      "user_browser_open",
      "user_browser_act",
      "user_browser_eval",
      "user_browser_wait",
      "user_browser_snapshot",
    ]);
    const open = tools[0]?.definition.inputSchema as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(open.properties)).toEqual(["url", "label"]);
    expect(tools[1]?.definition.description).toContain("in the person's language");
  });

  it("never offers the tools that read what the page sent and received", () => {
    const traffic: CanopyTool[] = [
      { name: "browser_requests", description: "List requests.", inputSchema: schema({ tab: {} }, ["tab"]) },
      {
        name: "browser_request_body",
        description: "Read a body.",
        inputSchema: schema({ tab: {}, id: {} }, ["tab", "id"]),
      },
    ];
    const tools = userBrowserTools([...listed, ...traffic], {
      api: fakeApi().api,
      approvals: approvals("allow_once"),
      sites: new UserBrowserSites(),
      always: alwaysSites().always,
    });
    const names = tools.map((tool) => tool.definition.name);
    expect(names).not.toContain("user_browser_requests");
    expect(names).not.toContain("user_browser_request_body");
  });

  it("runs every call in the chat's own session, whatever session the model names", async () => {
    const { api, calls } = fakeApi();
    const { run } = toolsWith(api, "allow_once");
    await run("user_browser_open", { url: "https://shop.northwind.example/", session: "someone-else" });
    expect(calls).toEqual([
      { session: sessionFor("conv_northwind"), name: "browser_open", args: { url: "https://shop.northwind.example/" } },
    ]);
  });

  it("refuses a tab this chat did not open", async () => {
    const { api, calls } = fakeApi();
    const { run } = toolsWith(api, "allow_once");
    const result = await run("user_browser_snapshot", { tab: "t9" });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it("asks before buying, and does nothing when the person says no", async () => {
    const { api, calls } = fakeApi(element({ tag: "button", name: "Place order" }));
    const { run, asked } = toolsWith(api, "deny");
    const result = await run("user_browser_act", { tab: "t1", action: "click", ref: 4 });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
    expect(asked[0]?.kind).toBe("publish");
    expect(asked[0]?.message?.key).toBe("code.browser.approval.commit");
    expect(asked[0]?.scopeKey).toMatch(/^user-browser-commit:/);
  });

  it("lets a plain link through without asking", async () => {
    const { api, calls } = fakeApi(element({ tag: "a", name: "Pricing" }));
    const { run, asked } = toolsWith(api, "deny");
    await run("user_browser_act", { tab: "t1", action: "click", ref: 2 });
    expect(asked).toEqual([]);
    expect(calls.map((call) => call.name)).toEqual(["browser_act"]);
  });

  it("asks before clicking something it cannot read", async () => {
    const { api } = fakeApi(null);
    const { run, asked } = toolsWith(api, "allow_once");
    await run("user_browser_act", { tab: "t1", action: "click", x: 40, y: 80 });
    expect(asked[0]?.message?.key).toBe("code.browser.approval.submit");
  });

  it("asks before Enter sends a form, and lets other keys through", async () => {
    const { api } = fakeApi(
      element({ tag: "input", type: "email", inForm: true, editable: true, formButtons: ["Sign up"] }),
    );
    const { run, asked } = toolsWith(api, "allow_once");
    await run("user_browser_act", { tab: "t1", action: "press", key: "Tab" });
    expect(asked).toEqual([]);
    await run("user_browser_act", { tab: "t1", action: "press", key: "Enter" });
    expect(asked[0]?.message?.key).toBe("code.browser.approval.submit");
  });

  it("never types into a password field", async () => {
    const { api, calls } = fakeApi(element({ tag: "input", type: "password", editable: true, sensitive: true }));
    const { run, asked } = toolsWith(api, "allow_once");
    const result = await run("user_browser_act", { tab: "t1", action: "fill", ref: 3, text: "hunter2" });
    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("asks before running code on a site, including code it waits on", async () => {
    const { api, calls } = fakeApi();
    const { run, asked } = toolsWith(api, "deny");
    expect((await run("user_browser_eval", { tab: "t1", code: "document.title" })).isError).toBe(true);
    expect((await run("user_browser_wait", { tab: "t1", until: "js", value: "window.ready" })).isError).toBe(true);
    expect(asked.map((request) => [request.kind, request.message?.key, request.message?.params])).toEqual([
      ["tool", "code.userBrowser.approval.code", { site: "shop.northwind.example" }],
      ["tool", "code.userBrowser.approval.code", { site: "shop.northwind.example" }],
    ]);
    await run("user_browser_wait", { tab: "t1", until: "load" });
    expect(calls.map((call) => call.name)).toEqual(["browser_wait"]);
  });

  it("asks the first time a site opens, and never again on this computer once the person always allows it", async () => {
    const { api, calls } = fakeApi();
    const store = alwaysSites();
    const first = toolsWith(api, "allow_always", true, store.always);
    await first.run("user_browser_open", { url: "https://shop.northwind.example/" });
    await first.run("user_browser_open", { url: "https://shop.northwind.example/orders?page=2" });
    expect(first.asked.map((request) => [request.kind, request.message?.key, request.message?.params])).toEqual([
      ["network", "code.userBrowser.approval.site", { site: "shop.northwind.example" }],
    ]);
    expect(first.asked[0]?.detail).toBe("https://shop.northwind.example/");
    expect([...store.saved]).toEqual(["shop.northwind.example"]);

    const later = toolsWith(api, "deny", true, store.always);
    await later.run("user_browser_open", { url: "https://shop.northwind.example/" });
    expect(later.asked).toEqual([]);
    expect(calls.map((call) => call.name)).toEqual(["browser_open", "browser_open", "browser_open"]);
  });

  it("lets a tab already on a site allowed once keep going there, and asks again for a new tab", async () => {
    const { api, calls } = fakeApi();
    const navigate: CanopyTool = {
      name: "browser_navigate",
      description: "Go to an address in a tab.",
      inputSchema: schema({ tab: { type: "string" }, url: { type: "string" } }, ["tab", "url"]),
    };
    const store = alwaysSites();
    const { run, asked } = toolsWith(api, "allow_once", true, store.always, [...listed, navigate]);
    await run("user_browser_open", { url: "https://shop.northwind.example/" });
    await run("user_browser_navigate", { tab: "t1", url: "https://shop.northwind.example/orders" });
    expect(asked).toHaveLength(1);
    await run("user_browser_open", { url: "https://shop.northwind.example/help" });
    expect(asked).toHaveLength(2);
    expect(store.saved.size).toBe(0);
    expect(calls.map((call) => call.name)).toEqual(["browser_open", "browser_navigate", "browser_open"]);
  });

  it("does not ask for a site the person always allowed on this computer", async () => {
    const { api, calls } = fakeApi();
    const { run, asked } = toolsWith(api, "deny", true, alwaysSites(["shop.northwind.example"]).always);
    await run("user_browser_open", { url: "https://shop.northwind.example/" });
    expect(asked).toEqual([]);
    expect(calls.map((call) => call.name)).toEqual(["browser_open"]);
  });

  it("opens nothing on a new site when the person says no", async () => {
    const { api, calls } = fakeApi();
    const { run, asked } = toolsWith(api, "deny");
    expect((await run("user_browser_open", { url: "https://shop.northwind.example/" })).isError).toBe(true);
    expect(asked[0]?.message?.key).toBe("code.userBrowser.approval.site");
    expect(calls).toEqual([]);
  });

  it("says so when an address carries data to a new site after the chat read a page", async () => {
    const { api, calls } = fakeApi();
    const { run, asked } = toolsWith(api, "allow_once");
    await run("user_browser_open", { url: "https://shop.northwind.example/" });
    await run("user_browser_open", { url: "https://collector.example/?d=order-1042" });
    await run("user_browser_open", { url: "https://collector.example/#d=order-1043" });
    expect(asked.map((request) => [request.message?.key, request.detail])).toEqual([
      ["code.userBrowser.approval.site", "https://shop.northwind.example/"],
      ["code.userBrowser.approval.siteWithData", "https://collector.example/?d=order-1042"],
      ["code.userBrowser.approval.siteWithData", "https://collector.example/#d=order-1043"],
    ]);
    expect(calls).toHaveLength(3);
  });

  it("asks before a link takes the chat to another site, and lets links on the same site through", async () => {
    const away = fakeApi(element({ tag: "a", name: "Track parcel", href: "https://parcels.example/track?id=7" }));
    const leaving = toolsWith(away.api, "deny");
    expect((await leaving.run("user_browser_act", { tab: "t1", action: "click", ref: 5 })).isError).toBe(true);
    expect(leaving.asked.map((request) => [request.message?.key, request.message?.params])).toEqual([
      ["code.userBrowser.approval.site", { site: "parcels.example" }],
    ]);
    expect(away.calls).toEqual([]);

    const here = fakeApi(element({ tag: "a", name: "Help", href: "https://shop.northwind.example/help" }));
    const staying = toolsWith(here.api, "deny");
    await staying.run("user_browser_act", { tab: "t1", action: "click", ref: 6 });
    expect(staying.asked).toEqual([]);
    expect(here.calls.map((call) => call.name)).toEqual(["browser_act"]);
  });

  it("asks before opening an address on the person's network, and refuses what is not a web page", async () => {
    const { api, calls } = fakeApi();
    const { run, asked } = toolsWith(api, "deny", false);
    expect((await run("user_browser_open", { url: "http://intranet.northwind.example/" })).isError).toBe(true);
    expect(asked[0]?.kind).toBe("network");
    expect((await run("user_browser_open", { url: "file:///etc/hosts" })).isError).toBe(true);
    expect(calls).toEqual([]);
  });
});

function setupWith(options: {
  allowed?: boolean;
  enabled?: boolean;
  answer?: ApprovalDecision;
  views: DaemonView[];
  opened?: boolean;
  step?: UserBrowserExtensionStep;
}) {
  const gate = {
    ...approvals(options.answer ?? "allow_once"),
    ...(options.step ? { extensionStep: options.step } : {}),
  };
  let enabled = options.enabled ?? false;
  const views = [...options.views];
  const opened: string[] = [];
  const tool = userBrowserSetupTool({
    approvals: gate,
    allowed: async () => options.allowed ?? true,
    enabled: async () => enabled,
    enable: async () => {
      enabled = true;
    },
    view: async () => (views.length > 1 ? (views.shift() as DaemonView) : (views[0] as DaemonView)),
    openExtensionPage: async () => {
      opened.push("store");
      return options.opened ?? true;
    },
    tools: async () =>
      userBrowserTools(listed, {
        api: fakeApi().api,
        approvals: gate,
        sites: new UserBrowserSites(),
        always: alwaysSites().always,
      }),
    waitMs: 200,
    pollMs: 1,
  });
  return { tool, asked: gate.asked, isEnabled: () => enabled, opened };
}

const waiting: DaemonView = { phase: "waiting_for_extension", shared: false, browser: null, failure: null };
const ready: DaemonView = { phase: "ready", shared: false, browser: "Chrome/150", failure: null };

function closedOnAbort(signal: AbortSignal): Promise<"closed"> {
  return new Promise((resolve) => signal.addEventListener("abort", () => resolve("closed"), { once: true }));
}

describe("the step card while the extension is missing", () => {
  it("shows the step while it waits, and closes it when the browser connects", async () => {
    const signals: AbortSignal[] = [];
    const setup = setupWith({
      views: [waiting, waiting, waiting, ready],
      step: (_actions, signal) => {
        signals.push(signal);
        return closedOnAbort(signal);
      },
    });

    const result = await setup.tool.run({ reason: "read your CRM" }, context);

    expect(result.isError).toBe(false);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  it("stops waiting when the person cancels", async () => {
    const setup = setupWith({ views: [waiting], step: async () => "cancel" });

    const result = await setup.tool.run({ reason: "read your CRM" }, context);

    expect(result.isError).toBe(true);
    expect(result.output).toContain("stopped waiting");
    expect(result.addTools).toBeUndefined();
  });

  it("opens the store page again when the person asks", async () => {
    const setup = setupWith({
      views: [waiting, waiting, ready],
      step: async (actions, signal) => {
        await actions.reopen();
        return closedOnAbort(signal);
      },
    });

    await setup.tool.run({ reason: "read your CRM" }, context);

    expect(setup.opened).toEqual(["store", "store"]);
  });

  it("closes the step when the wait runs out", async () => {
    const signals: AbortSignal[] = [];
    const setup = setupWith({
      views: [waiting],
      step: (_actions, signal) => {
        signals.push(signal);
        return closedOnAbort(signal);
      },
    });

    const result = await setup.tool.run({ reason: "read your CRM" }, context);

    expect(result.output).toContain("Add to Chrome");
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe("turning on the person's own browser from the chat", () => {
  it("asks once, turns it on, opens the store page and hands over the tools when the browser connects", async () => {
    const setup = setupWith({ views: [waiting, waiting, ready] });
    const result = await setup.tool.run({ reason: "read your CRM" }, context);
    expect(setup.asked.map((request) => [request.message?.key, request.detail])).toEqual([
      ["code.userBrowser.approval.setup", "read your CRM"],
    ]);
    expect(setup.isEnabled()).toBe(true);
    expect(setup.opened).toEqual(["store"]);
    expect(result.isError).toBe(false);
    expect(result.addTools?.map((tool) => tool.definition.name)).toContain("user_browser_open");
  });

  it("turns nothing on when the person says no", async () => {
    const setup = setupWith({ answer: "deny", views: [ready] });
    const result = await setup.tool.run({ reason: "read your CRM" }, context);
    expect(result.isError).toBe(true);
    expect(setup.isEnabled()).toBe(false);
  });

  it("does not ask again once it is on", async () => {
    const setup = setupWith({ enabled: true, views: [ready] });
    const result = await setup.tool.run({ reason: "" }, context);
    expect(setup.asked).toEqual([]);
    expect(setup.opened).toEqual([]);
    expect(result.addTools?.length).toBeGreaterThan(0);
  });

  it("never asks when the company does not allow it", async () => {
    const setup = setupWith({ allowed: false, views: [ready] });
    const result = await setup.tool.run({ reason: "" }, context);
    expect(result.isError).toBe(true);
    expect(setup.asked).toEqual([]);
  });

  it("says plainly when another program holds the port, and tells what to do when the browser never connects", async () => {
    const taken = setupWith({ enabled: true, views: [{ ...waiting, phase: "failed", failure: "port_taken" }] });
    expect((await taken.tool.run({}, context)).output).toContain("4664");
    const slow = setupWith({ enabled: true, views: [waiting] });
    const result = await slow.tool.run({}, context);
    expect(result.isError).toBe(false);
    expect(result.output).toContain("Add to Chrome");
  });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function serve(port: number, handler: (token: string) => { status: number; body: unknown }): Promise<Server> {
  const server = createServer((request, response) => {
    const token = (request.headers.authorization ?? "").replace(/^Bearer /, "");
    const answer = handler(token);
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return server;
}

describe("the browser bridge on this computer", () => {
  it("starts its own bridge when none answers, and registers the host with the app's own binary", async () => {
    const port = await freePort();
    const registered: unknown[] = [];
    const extension = { connected: false, browser: null as string | null };
    let closed = false;
    const load = async (): Promise<CanopyModules> => ({
      cliPath: "/Applications/Northwind.app/canopy.js",
      startDaemon: async () => {
        const server = await serve(port, (token) =>
          token === "minted" ? { status: 200, body: { ...extension, mode: "extension" } } : { status: 401, body: {} },
        );
        return {
          token: "minted",
          close: () =>
            new Promise<void>((resolve) => {
              closed = true;
              server.close(() => resolve());
            }),
        };
      },
      installNativeHost: (options) => {
        registered.push(options);
        return { installed: true, browsers: ["Google Chrome"] };
      },
    });
    const daemon = new CanopyDaemon({
      dataDir: tempDir(),
      port,
      load,
      launcher: { nodePath: "/Applications/Northwind.app/Northwind", nodeEnv: { ELECTRON_RUN_AS_NODE: "1" } },
    });
    expect(await daemon.view()).toEqual({
      phase: "waiting_for_extension",
      shared: false,
      browser: null,
      failure: null,
    });
    expect(registered).toEqual([
      expect.objectContaining({
        cliPath: "/Applications/Northwind.app/canopy.js",
        nodePath: "/Applications/Northwind.app/Northwind",
        nodeEnv: { ELECTRON_RUN_AS_NODE: "1" },
      }),
    ]);
    extension.connected = true;
    extension.browser = "Chrome/150";
    expect(await daemon.view()).toEqual({ phase: "ready", shared: false, browser: "Chrome/150", failure: null });
    await daemon.stop();
    expect(closed).toBe(true);
  });

  it("uses a bridge that is already running and leaves its registration alone", async () => {
    const port = await freePort();
    const dataDir = tempDir();
    writeFileSync(join(dataDir, "token"), "saved\n");
    await serve(port, (token) =>
      token === "saved"
        ? { status: 200, body: { connected: true, mode: "extension", browser: "Helium" } }
        : { status: 401, body: {} },
    );
    const daemon = new CanopyDaemon({
      dataDir,
      port,
      load: async () => {
        throw new Error("must not start a second bridge");
      },
      launcher: { nodePath: "/usr/bin/node", nodeEnv: {} },
    });
    expect(await daemon.view()).toEqual({ phase: "ready", shared: true, browser: "Helium", failure: null });
    await daemon.stop();
    const still = await fetch(`http://127.0.0.1:${port}/status`, { headers: { authorization: "Bearer saved" } });
    expect(still.status).toBe(200);
  });

  it("does not start when another program holds the port", async () => {
    const port = await freePort();
    await serve(port, () => ({ status: 401, body: {} }));
    const daemon = new CanopyDaemon({
      dataDir: tempDir(),
      port,
      load: async () => {
        throw new Error("must not start");
      },
      launcher: { nodePath: "/usr/bin/node", nodeEnv: {} },
    });
    expect(await daemon.view()).toEqual({ phase: "failed", shared: false, browser: null, failure: "port_taken" });
  });

  it("does not take a program that answers without the bridge's token for the bridge", async () => {
    const port = await freePort();
    let reached = 0;
    await serve(port, () => {
      reached += 1;
      return { status: 200, body: { connected: true, mode: "extension", browser: "Helium" } };
    });
    const daemon = new CanopyDaemon({
      dataDir: tempDir(),
      port,
      load: async () => {
        throw new Error("must not start");
      },
      launcher: { nodePath: "/usr/bin/node", nodeEnv: {} },
    });
    expect(await daemon.view()).toEqual({ phase: "failed", shared: false, browser: null, failure: "port_taken" });
    expect(reached).toBe(1);
  });

  it("hands the browser a host file outside the app archive", () => {
    const root = tempDir();
    const inside = join(root, "app.asar", "node_modules", "canopy.js");
    mkdirSync(join(root, "app.asar.unpacked", "node_modules"), { recursive: true });
    writeFileSync(join(root, "app.asar.unpacked", "node_modules", "canopy.js"), "");
    expect(unpackedPath(inside)).toBe(join(root, "app.asar.unpacked", "node_modules", "canopy.js"));
    expect(unpackedPath(join(root, "plain", "canopy.js"))).toBe(join(root, "plain", "canopy.js"));
  });
});

function hostWith(options: { allowed?: boolean; enabled?: boolean; view: DaemonView; info?: ElementInfo }) {
  const saved = new Map<string, unknown>([["user_browser", { enabled: options.enabled ?? false }]]);
  const context = {
    settings: {
      read: async (key: string, schema: { parse: (value: unknown) => unknown }) => schema.parse(saved.get(key) ?? {}),
      write: async (key: string, value: unknown) => {
        saved.set(key, value);
      },
    },
    company: { me: async () => ({ policies: { code: { userBrowser: options.allowed ?? true } } }) },
    repository: { getConversation: async () => null },
    approvals: approvals("deny"),
  } as unknown as AreaContext;
  const area = registerUserBrowser(context, {
    daemon: { ensure: async () => null, view: async () => options.view, stop: async () => undefined },
    api: fakeApi(options.info).api,
  });
  cleanups.push(() => area.close?.());
  return area.host;
}

describe("the sites the person always allows on this computer", () => {
  it("remembers the site with the chat it was chosen in, lists it, and forgets one or all", async () => {
    const saved = new Map<string, unknown>([["user_browser", { enabled: true }]]);
    const areaContext = {
      settings: {
        read: async (key: string, schema: { parse: (value: unknown) => unknown }) => schema.parse(saved.get(key) ?? {}),
        write: async (key: string, value: unknown) => {
          saved.set(key, value);
        },
      },
      company: { me: async () => ({ policies: { code: { userBrowser: true } } }) },
      repository: { getConversation: async () => ({ title: "Parcel tracking" }) },
      approvals: approvals("deny"),
    } as unknown as AreaContext;
    const area = registerUserBrowser(areaContext, {
      daemon: {
        ensure: async () => null,
        view: async () => ({ phase: "ready", shared: false, browser: null, failure: null }),
        stop: async () => undefined,
      },
      api: fakeApi(element({ tag: "a", name: "Track parcel", href: "https://parcels.example/track" })).api,
    });
    cleanups.push(() => area.close?.());
    const gate = approvals("allow_always");
    const act = (await area.host.tools(gate)).find((tool) => tool.definition.name === "user_browser_act");
    if (!act) throw new Error("no act tool");

    await act.run({ tab: "t1", action: "click", ref: 5 }, context);
    await act.run({ tab: "t1", action: "click", ref: 5 }, { ...context, conversationId: "conv_other" });
    expect(gate.asked).toHaveLength(1);

    const app = area.routes[0]?.app;
    if (!app) throw new Error("no routes");
    const listedSites = (await (await app.request("/sites")).json()) as {
      sites: { site: string; conversationTitle: string | null }[];
    };
    expect(listedSites.sites.map((entry) => [entry.site, entry.conversationTitle])).toEqual([
      ["parcels.example", "Parcel tracking"],
    ]);

    const forgetOne = await app.request("/sites", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: "parcels.example" }),
    });
    expect(await forgetOne.json()).toEqual({ sites: [] });

    await act.run({ tab: "t1", action: "click", ref: 5 }, { ...context, conversationId: "conv_third" });
    expect(gate.asked).toHaveLength(2);
    const forgetAll = await app.request("/sites", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    expect(await forgetAll.json()).toEqual({ sites: [] });
    const refused = await app.request("/sites", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ site: "parcels.example", all: true }),
    });
    expect(refused.status).toBe(400);
  });
});

describe("what this computer tells a chat on the cloud computer", () => {
  const connected: DaemonView = { phase: "ready", shared: true, browser: "Chrome/150", failure: null };
  const waitingHere: DaemonView = { phase: "waiting_for_extension", shared: false, browser: null, failure: null };

  it("reports whether the person's browser is allowed, on and connected", async () => {
    expect(await hostWith({ allowed: false, enabled: true, view: connected }).state()).toEqual({
      state: "not_allowed",
      browser: null,
    });
    expect(await hostWith({ view: connected }).state()).toEqual({ state: "off", browser: null });
    expect(await hostWith({ enabled: true, view: waitingHere }).state()).toEqual({
      state: "not_connected",
      browser: null,
    });
    expect(await hostWith({ enabled: true, view: connected }).state()).toEqual({
      state: "ready",
      browser: "Chrome/150",
    });
  });

  it("runs the cloud chat's tools behind the approvals it is given", async () => {
    const host = hostWith({
      enabled: true,
      view: connected,
      info: element({ tag: "button", type: "submit", name: "Send", inForm: true, formButtons: ["Send"] }),
    });
    const gate = approvals("deny");
    const tools = await host.tools(gate);
    const act = tools.find((tool) => tool.definition.name === "user_browser_act");
    if (!act) throw new Error("no act tool");

    const result = await act.run({ tab: "t1", action: "click", ref: 4 }, context);

    expect(result.isError).toBe(true);
    expect(gate.asked.map((request) => request.kind)).toEqual(["publish"]);
  });
});
