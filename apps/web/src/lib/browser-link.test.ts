import { afterEach, describe, expect, it } from "vitest";
import { browserExtensionId } from "@polen/shared";
import {
  browserCanLink,
  browserFamily,
  browserIdOf,
  linkThisBrowser,
  systemName,
  type LinkPhase,
} from "./browser-link.ts";

const chromeOnLinux =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const chromeOnMac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const desktopApp =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) polen/0.1.0 Chrome/140.0.7339.41 Electron/45.3.0 Safari/537.36";
const iphone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";

const device = "brw_k2n8q4w7z1x5c9v3_polen-iara";
const publicKey = { kty: "EC", crv: "P-256", x: "a".repeat(43), y: "b".repeat(43) };

type Sent = { id: string; message: Record<string, unknown> };

function fakeExtension(answers: (message: Record<string, unknown>) => unknown) {
  const sent: Sent[] = [];
  const runtime = {
    lastError: undefined as { message?: string } | undefined,
    sendMessage: (id: string, message: Record<string, unknown>, callback: (answer: unknown) => void) => {
      sent.push({ id, message });
      const answer = answers(message);
      queueMicrotask(() => callback(answer));
    },
  };
  (globalThis as { chrome?: unknown }).chrome = { runtime };
  return sent;
}

function fakeGateway(status: number, body: unknown) {
  const posted: { path: string; body: unknown; marker: string | null }[] = [];
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    posted.push({
      path,
      body: JSON.parse(String(init.body)),
      marker: new Headers(init.headers).get("x-polen"),
    });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return posted;
}

function fakePageBridge(answers: (message: Record<string, unknown>) => unknown) {
  const origin = "https://polen.example.com";
  const page = new EventTarget();
  const asked: Record<string, unknown>[] = [];
  const deliver = (data: unknown) => {
    const event = new Event("message");
    Object.defineProperties(event, { data: { value: data }, origin: { value: origin }, source: { value: page } });
    page.dispatchEvent(event);
  };
  Object.assign(page, {
    location: { origin },
    document: { documentElement: { hasAttribute: (name: string) => name === "data-polen-extension" } },
    postMessage: (data: { polenExtension: string; id: string; message: Record<string, unknown> }, target: string) => {
      if (target !== origin) return;
      queueMicrotask(() => deliver(data));
      if (data.polenExtension !== "ask") return;
      asked.push(data.message);
      queueMicrotask(() => deliver({ polenExtension: "answer", id: data.id, answer: answers(data.message) }));
    },
  });
  (globalThis as { window?: unknown }).window = page;
  return asked;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome;
  delete (globalThis as { window?: unknown }).window;
  globalThis.fetch = realFetch;
});

function run(options: { openStore?: () => void; signal?: AbortSignal } = {}) {
  const phases: LinkPhase[] = [];
  const outcome = linkThisBrowser({
    name: (browser) => `${browserFamily(browser)} on Linux`,
    onPhase: (phase) => phases.push(phase),
    openStore: options.openStore ?? (() => undefined),
    signal: options.signal ?? new AbortController().signal,
    pollMs: 5,
  });
  return { phases, outcome };
}

describe("which browsers can be linked", () => {
  it("links Chromium browsers on a computer, and never the desktop app, a phone or Firefox", () => {
    expect(browserCanLink({ userAgent: chromeOnLinux, mobile: false })).toBe(true);
    expect(browserCanLink({ userAgent: chromeOnMac, mobile: false })).toBe(true);
    expect(browserCanLink({ userAgent: desktopApp, mobile: false })).toBe(false);
    expect(browserCanLink({ userAgent: iphone, mobile: true })).toBe(false);
    expect(browserCanLink({ userAgent: firefox, mobile: false })).toBe(false);
  });

  it("names the browser and the system, and reads the browser id from the extension's device", () => {
    expect(browserFamily("Chrome/140.0.7339.41")).toBe("Chrome");
    expect(browserFamily(null)).toBe("Chrome");
    expect(systemName({ userAgent: chromeOnMac, mobile: false })).toBe("Mac");
    expect(systemName({ userAgent: chromeOnLinux, mobile: false })).toBe("Linux");
    expect(browserIdOf(device)).toBe("brw_k2n8q4w7z1x5c9v3");
    expect(browserIdOf("dev_k2n8q4w7z1x5c9v3")).toBeNull();
  });
});

describe("linking the browser the person is in", () => {
  it("asks the extension, stores the key in the gateway and hands the device back to the extension", async () => {
    const sent = fakeExtension((message) => {
      if (message.t === "link.status") return { ok: true, linked: false, device: null };
      if (message.t === "link.begin") return { ok: true, publicKey, browser: "Chrome/140.0.7339.41" };
      return { ok: true };
    });
    const posted = fakeGateway(201, {
      browser: {
        id: "brw_k2n8q4w7z1x5c9v3",
        name: "Chrome on Linux",
        createdAt: "2026-11-30T10:00:00Z",
        lastSeenAt: null,
      },
      device,
      url: "wss://polen.example.com/gateway/browser/connect",
    });

    const { phases, outcome } = run();

    expect(await outcome).toBe("linked");
    expect(phases).toEqual(["confirm", "connecting"]);
    expect(posted).toEqual([{ path: "/gateway/browsers", body: { name: "Chrome on Linux", publicKey }, marker: "1" }]);
    expect(sent.map((item) => [item.id, item.message])).toEqual([
      [browserExtensionId, { t: "link.status" }],
      [browserExtensionId, { t: "link.begin" }],
      [browserExtensionId, { t: "link.finish", device, url: "wss://polen.example.com/gateway/browser/connect" }],
    ]);
  });

  it("asks through the page when the extension runs on a server the person chose", async () => {
    const asked = fakePageBridge((message) =>
      message.t === "link.begin" ? { ok: true, publicKey, browser: "Chrome/140" } : { ok: true, device: null },
    );
    fakeGateway(201, {
      browser: {
        id: "brw_k2n8q4w7z1x5c9v3",
        name: "Chrome on Linux",
        createdAt: "2026-11-30T10:00:00Z",
        lastSeenAt: null,
      },
      device,
      url: "wss://polen.example.com/gateway/browser/connect",
    });
    let opened = 0;

    const { phases, outcome } = run({ openStore: () => (opened += 1) });

    expect(await outcome).toBe("linked");
    expect(opened).toBe(0);
    expect(phases).toEqual(["confirm", "connecting"]);
    expect(asked).toEqual([
      { t: "link.status" },
      { t: "link.begin" },
      { t: "link.finish", device, url: "wss://polen.example.com/gateway/browser/connect" },
    ]);
  });

  it("says at once that the extension is missing when the page has no mark of it", async () => {
    (globalThis as { window?: unknown }).window = {
      document: { documentElement: { hasAttribute: () => false } },
      postMessage: () => {
        throw new Error("nothing should be posted");
      },
    };
    const stop = new AbortController();
    const phases: LinkPhase[] = [];
    const outcome = linkThisBrowser({
      name: () => "Chrome on Linux",
      onPhase: (phase) => phases.push(phase),
      openStore: () => stop.abort(),
      signal: stop.signal,
      pollMs: 5,
    });

    expect(await outcome).toBe("cancelled");
    expect(phases).toEqual(["missing"]);
  });

  it("opens the store when the extension is missing and goes on once it answers", async () => {
    let installed = false;
    let opened = 0;
    fakeExtension((message) => {
      if (message.t === "link.status") return installed ? { ok: true, device: null } : undefined;
      if (message.t === "link.begin") return { ok: true, publicKey, browser: null };
      return { ok: true };
    });
    fakeGateway(201, {
      browser: {
        id: "brw_k2n8q4w7z1x5c9v3",
        name: "Chrome on Linux",
        createdAt: "2026-11-30T10:00:00Z",
        lastSeenAt: null,
      },
      device,
      url: "wss://polen.example.com/gateway/browser/connect",
    });

    const { phases, outcome } = run({
      openStore: () => {
        opened += 1;
        setTimeout(() => {
          installed = true;
        }, 20);
      },
    });

    expect(await outcome).toBe("linked");
    expect(opened).toBe(1);
    expect(phases).toEqual(["missing", "confirm", "connecting"]);
  });

  it("stops when the person closes the extension's window, or when five browsers are already linked", async () => {
    fakeExtension((message) =>
      message.t === "link.begin" ? { ok: false, error: "declined" } : { ok: true, device: null },
    );
    expect(await run().outcome).toBe("declined");

    fakeExtension((message) => (message.t === "link.begin" ? { ok: true, publicKey, browser: null } : { ok: true }));
    fakeGateway(409, { error: "too_many_browsers" });
    expect(await run().outcome).toBe("full");
  });

  it("gives up waiting for the extension when the person cancels", async () => {
    fakeExtension(() => undefined);
    const stop = new AbortController();
    const { outcome } = run({ openStore: () => setTimeout(() => stop.abort(), 10), signal: stop.signal });

    expect(await outcome).toBe("cancelled");
  });
});
