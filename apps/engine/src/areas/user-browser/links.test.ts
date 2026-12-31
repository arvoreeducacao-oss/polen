import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { ExecutorHub } from "../../executor/hub.ts";
import type { AreaContext } from "../context.ts";
import { CanopyUnavailable, type CanopyTool } from "./canopy-client.ts";
import { registerRemoteUserBrowser } from "./index.ts";
import { BrowserLinks, browserLinkCloseCodes, browserLinkProtocol, browserLinkSocketPath } from "./links.ts";

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const device = "brw_k2n8q4w7z1x5c9v3";
const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });
const tools: CanopyTool[] = [
  { name: "browser_open", description: "Open a new tab.", inputSchema: schema({ url: {}, session: {} }, ["url"]) },
  { name: "browser_tabs", description: "List agent tabs.", inputSchema: schema({ session: {} }, []) },
  { name: "browser_read", description: "Read a tab.", inputSchema: schema({ tab: {} }, ["tab"]) },
  { name: "browser_eval", description: "Run code.", inputSchema: schema({ tab: {}, code: {} }, ["tab", "code"]) },
  { name: "browser_screenshot", description: "Screenshot.", inputSchema: schema({ tab: {} }, ["tab"]) },
  { name: "session_start", description: "Start a recorded session.", inputSchema: schema({ name: {} }, []) },
];

type Call = { id: string; tool: string; args: Record<string, unknown>; session?: string };
type Answer = (call: Call) => { text: string; isError?: boolean } | null;

const text = (value: unknown) => [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }];

async function engine(links: BrowserLinks) {
  const server = createServer();
  server.on("upgrade", (request, socket, head) => {
    if (!links.handleUpgrade(request, socket, head)) socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  cleanups.push(() => links.close());
  return `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function extension(
  base: string,
  options: { answer?: Answer; hello?: boolean; pong?: boolean; name?: string; id?: string } = {},
) {
  const calls: Call[] = [];
  const query = new URLSearchParams({ device: options.id ?? device, name: options.name ?? "Work Chrome" });
  const socket = new WebSocket(`${base}${browserLinkSocketPath}?${query.toString()}`);
  cleanups.push(() => socket.close());
  const closed = new Promise<number>((resolve) => socket.on("close", (code) => resolve(code)));
  socket.on("message", (data) => {
    const message = JSON.parse(String(data)) as { t: string } & Call;
    if (message.t === "ping" && options.pong !== false) socket.send(JSON.stringify({ t: "pong" }));
    if (message.t !== "call") return;
    calls.push({
      id: message.id,
      tool: message.tool,
      args: message.args,
      ...(message.session ? { session: message.session } : {}),
    });
    const reply = options.answer?.(message) ?? { text: "Done." };
    socket.send(
      JSON.stringify({ t: "result", id: message.id, content: text(reply.text), isError: reply.isError === true }),
    );
  });
  await new Promise<void>((resolve, reject) => {
    socket.on("open", () => resolve());
    socket.on("error", reject);
  });
  if (options.hello !== false) {
    socket.send(
      JSON.stringify({
        t: "hello",
        protocol: browserLinkProtocol,
        browser: "Chrome/140.0.7339.41",
        version: "0.6.0",
        tools,
      }),
    );
  }
  return { socket, calls, closed };
}

async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out waiting");
}

describe("a browser linked from the web app", () => {
  it("becomes ready on hello and runs a tool in the person's browser", async () => {
    const links = new BrowserLinks();
    const base = await engine(links);
    const { calls } = await extension(base, { answer: () => ({ text: "Opened t1." }) });
    await until(() => links.latest() !== null);

    expect(links.connected()).toEqual([
      { id: device, name: "Work Chrome", browser: "Chrome/140.0.7339.41", connectedAt: expect.any(String) },
    ]);
    const result = await links
      .api()
      .call("moss-1a2b", "browser_open", { url: "https://parcels.example" }, new AbortController().signal);

    expect(result).toEqual({ text: "Opened t1.", isError: false });
    expect(calls).toEqual([
      { id: expect.any(String), tool: "browser_open", args: { url: "https://parcels.example" }, session: "moss-1a2b" },
    ]);
  });

  it("reads the chat's tabs and evaluates code through the extension's own tools", async () => {
    const links = new BrowserLinks();
    const base = await engine(links);
    const { calls } = await extension(base, {
      answer: (call) =>
        call.tool === "browser_tabs"
          ? {
              text: JSON.stringify([
                { id: "t1", url: "https://parcels.example/", title: "Parcels", session: "moss-1a2b" },
              ]),
            }
          : { text: JSON.stringify({ result: { found: true } }) },
    });
    await until(() => links.latest() !== null);
    const api = links.api();

    expect(await api.tabs("moss-1a2b")).toEqual([{ id: "t1", url: "https://parcels.example/", title: "Parcels" }]);
    expect(await api.evaluate("t1", "document.title")).toEqual({ found: true });
    expect(calls.map((call) => [call.tool, call.args, call.session ?? null])).toEqual([
      ["browser_tabs", { session: "moss-1a2b" }, "moss-1a2b"],
      ["browser_eval", { tab: "t1", code: "document.title" }, null],
    ]);
  });

  it("says the browser is not connected when there is none, or when it leaves mid-call", async () => {
    const links = new BrowserLinks();
    const base = await engine(links);
    const signal = new AbortController().signal;

    await expect(links.api().call("s", "browser_tabs", {}, signal)).rejects.toBeInstanceOf(CanopyUnavailable);
    await expect(links.api().tools()).rejects.toBeInstanceOf(CanopyUnavailable);

    const { socket } = await extension(base);
    socket.removeAllListeners("message");
    await until(() => links.latest() !== null);
    const pending = links.api().call("s", "browser_tabs", {}, signal);
    socket.terminate();

    await expect(pending).rejects.toBeInstanceOf(CanopyUnavailable);
    await until(() => links.latest() === null);
  });

  it("stops waiting when the chat stops the call", async () => {
    const links = new BrowserLinks();
    const base = await engine(links);
    const { socket } = await extension(base);
    socket.removeAllListeners("message");
    await until(() => links.latest() !== null);
    const stop = new AbortController();
    const pending = links.api().call("s", "browser_tabs", {}, stop.signal);
    stop.abort();

    await expect(pending).rejects.toThrow("browser_link_aborted");
  });

  it("turns away an arrival without a browser id and closes one that never says hello", async () => {
    const links = new BrowserLinks({ helloTimeoutMs: 50 });
    const base = await engine(links);

    const stranger = new WebSocket(`${base}${browserLinkSocketPath}?device=dev_k2n8q4w7z1x5c9v3&name=x`);
    cleanups.push(() => stranger.close());
    await new Promise<void>((resolve) => stranger.on("error", () => resolve()));

    const silent = await extension(base, { hello: false });
    expect(await silent.closed).toBe(browserLinkCloseCodes.helloMissing);
    expect(links.latest()).toBeNull();
  });

  it("keeps only the newest connection of the same browser", async () => {
    const links = new BrowserLinks();
    const base = await engine(links);
    const first = await extension(base);
    await until(() => links.latest() !== null);
    const second = await extension(base, { name: "Home Chrome" });

    expect(await first.closed).toBe(browserLinkCloseCodes.replaced);
    await until(() => links.latest()?.name === "Home Chrome");
    expect(links.connected()).toHaveLength(1);
    expect(second.calls).toEqual([]);
  });

  it("pings the extension and drops it when it stops answering", async () => {
    const links = new BrowserLinks({ heartbeatMs: 30 });
    const base = await engine(links);
    const quiet = await extension(base, { pong: false });

    expect(await quiet.closed).toBe(1006);
    expect(links.latest()).toBeNull();
  });
});

function areaContext(allowed = true) {
  return {
    settings: {
      read: async (_key: string, schema: { parse: (value: unknown) => unknown }) => schema.parse({}),
      write: async () => undefined,
    },
    company: { me: async () => ({ policies: { code: { userBrowser: allowed } } }) },
    repository: { getConversation: async () => null },
    approvals: { request: async () => "deny" },
  } as unknown as AreaContext;
}

describe("the person's browser in a cloud chat", () => {
  it("links the browser the person is in when they allow it, and hands over its tools", async () => {
    const hub = new ExecutorHub();
    cleanups.push(() => hub.close());
    const links = new BrowserLinks();
    const base = await engine(links);
    const asked: { key: string | undefined; detail: string }[] = [];
    const context = {
      ...areaContext(),
      approvals: {
        request: async (input: { message?: { key: string }; detail: string }) => {
          asked.push({ key: input.message?.key, detail: input.detail });
          await extension(base);
          return "allow_once";
        },
      },
    } as unknown as AreaContext;
    const area = registerRemoteUserBrowser(context, hub, { links });
    const [setup] = (await area.contributors[0]?.("conv_parcels", request))?.tools ?? [];

    const result = await setup?.run(
      { reason: "check where the order is" },
      { conversationId: "conv_parcels", signal: new AbortController().signal },
    );

    expect(asked).toEqual([{ key: "code.userBrowser.approval.link", detail: "check where the order is" }]);
    expect(result?.isError).toBe(false);
    expect(result?.output).toContain("(Chrome/140.0.7339.41) is connected");
    expect(result?.addTools?.map((tool) => tool.definition.name)).toContain("user_browser_read");
  });

  it("says so when the person does not link, and when the browser never connects", async () => {
    const hub = new ExecutorHub();
    cleanups.push(() => hub.close());
    const links = new BrowserLinks();
    await engine(links);
    let answer = "deny";
    const context = { ...areaContext(), approvals: { request: async () => answer } } as unknown as AreaContext;
    const { linkedBrowserSetupTool } = await import("./link-setup.ts");
    const setup = linkedBrowserSetupTool({
      links,
      approvals: context.approvals,
      allowed: async () => true,
      tools: () => [],
      waitMs: 60,
      pollMs: 10,
    });
    const run = () =>
      setup.run({ reason: "" }, { conversationId: "conv_parcels", signal: new AbortController().signal });

    expect(await run()).toEqual({
      output: "The person did not link a browser. Do the task without it, or ask them what they want instead.",
      isError: true,
    });
    answer = "allow_once";
    expect((await run()).output).toBe(
      "The browser was linked but did not connect. Ask the person to keep that browser open, and try again.",
    );
  });

  it("keeps the desktop path when a desktop is connected and no browser is linked", async () => {
    const hub = new ExecutorHub();
    cleanups.push(() => hub.close());
    const links = new BrowserLinks();
    await engine(links);
    const desktops = hub as unknown as { desktops: () => unknown[] };
    desktops.desktops = () => [
      {
        id: "dev_k2n8q4w7z1x5c9v3",
        name: "Iara's MacBook",
        version: 3,
        connectedAt: new Date().toISOString(),
        folders: [],
        plans: [],
      },
    ];
    hub.call = async () => ({ ok: false, refusal: "unsupported" });
    const area = registerRemoteUserBrowser(areaContext(), hub, { links });

    const offered = await area.contributors[0]?.("conv_parcels", request);

    expect(offered?.tools).toEqual([]);
    expect(offered?.instructions.join(" ")).toContain("too old to use their own web browser");
  });

  const request = {} as Parameters<ReturnType<typeof registerRemoteUserBrowser>["contributors"][number]>[1];

  it("uses the linked browser's tools when one is connected, and the desktop path otherwise", async () => {
    const hub = new ExecutorHub();
    cleanups.push(() => hub.close());
    const links = new BrowserLinks();
    const base = await engine(links);
    const area = registerRemoteUserBrowser(areaContext(), hub, { links });
    const [contributor] = area.contributors;
    if (!contributor) throw new Error("no contributor");

    const before = await contributor("conv_parcels", request);
    expect(before.tools.map((tool) => tool.definition.name)).toEqual(["user_browser_setup"]);
    expect(before.instructions.join(" ")).toContain("No browser of theirs is linked now");

    const { calls } = await extension(base, {
      answer: (call) =>
        call.tool === "browser_tabs"
          ? { text: JSON.stringify([{ id: "t1", url: "https://parcels.example/", title: "Parcels" }]) }
          : { text: "Parcel 4471 is out for delivery." },
    });
    await until(() => links.latest() !== null);
    const after = await contributor("conv_parcels", request);

    expect(after.tools.map((tool) => tool.definition.name)).toEqual([
      "user_browser_open",
      "user_browser_tabs",
      "user_browser_read",
      "user_browser_eval",
    ]);
    expect(after.instructions.join(" ")).toContain("(Chrome/140.0.7339.41)");
    const read = after.tools.find((tool) => tool.definition.name === "user_browser_read");
    const result = await read?.run(
      { tab: "t1" },
      { conversationId: "conv_parcels", signal: new AbortController().signal },
    );
    expect(result).toEqual({ output: "Parcel 4471 is out for delivery.", isError: false });
    expect(calls.map((call) => call.tool)).toEqual(["browser_tabs", "browser_read"]);

    const app = area.routes[0]?.app;
    const listed = (await (await app?.request("/"))?.json()) as { browsers: { id: string }[] };
    expect(listed.browsers.map((browser) => browser.id)).toEqual([device]);
  });

  it("offers nothing when the company turned the person's browser off", async () => {
    const hub = new ExecutorHub();
    cleanups.push(() => hub.close());
    const links = new BrowserLinks();
    const base = await engine(links);
    const area = registerRemoteUserBrowser(areaContext(false), hub, { links });
    await extension(base);
    await until(() => links.latest() !== null);

    expect(await area.contributors[0]?.("conv_parcels", request)).toEqual({ instructions: [], tools: [] });
  });
});
