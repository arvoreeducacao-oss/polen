import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PythonSandbox,
  pyodideIndexUrl,
  sandboxFileNames,
  sandboxFrameUrl,
  sandboxRuntimeUrl,
  sandboxWorkerSource,
  startupTimeoutMs,
} from "./sandbox.ts";

type MessageListener = (event: { source: unknown; data: unknown }) => void;

type FakeFrame = {
  src: string;
  srcdoc: string | null;
  sandbox: string[];
  posted: unknown[];
  removed: boolean;
  load: () => void;
  reply: (data: unknown) => void;
};

function fakePage(runtime: unknown = { indexUrl: null }): FakeFrame[] {
  const listeners = new Set<MessageListener>();
  const frames: FakeFrame[] = [];
  vi.stubGlobal("fetch", (url: string) =>
    url === sandboxRuntimeUrl && runtime !== "offline"
      ? Promise.resolve(new Response(JSON.stringify(runtime)))
      : Promise.reject(new Error("offline")),
  );
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: MessageListener) => {
      if (type === "message") listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: MessageListener) => listeners.delete(listener),
  });
  vi.stubGlobal("document", {
    body: { appendChild: () => undefined },
    createElement: () => {
      let onLoad: (() => void) | null = null;
      const posted: unknown[] = [];
      const contentWindow = { postMessage: (data: unknown) => posted.push(data) };
      const record: FakeFrame = {
        src: "",
        srcdoc: null,
        sandbox: [],
        posted,
        removed: false,
        load: () => onLoad?.(),
        reply: (data) => {
          for (const listener of [...listeners]) listener({ source: contentWindow, data });
        },
      };
      frames.push(record);
      return {
        set src(value: string) {
          record.src = value;
        },
        set srcdoc(value: string) {
          record.srcdoc = value;
        },
        tabIndex: 0,
        style: {},
        sandbox: { add: (token: string) => record.sandbox.push(token) },
        setAttribute: () => undefined,
        addEventListener: (type: string, listener: () => void) => {
          if (type === "load") onLoad = listener;
        },
        remove: () => {
          record.removed = true;
        },
        contentWindow,
      };
    },
  });
  return frames;
}

const result = { type: "result", stdout: "30\n", error: null, images: [], outputs: [] };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("python sandbox", () => {
  it("opens the sandbox as its own page, so the app's security policy does not pass into it", async () => {
    const frames = fakePage();
    const sandbox = new PythonSandbox();
    const outcome = sandbox.run("print(30)", [], 10_000);
    await vi.waitFor(() => expect(frames).toHaveLength(1));
    const [frame] = frames;
    if (!frame) throw new Error("no frame");
    expect(frame.src).toBe(sandboxFrameUrl);
    expect(frame.srcdoc).toBeNull();
    expect(frame.sandbox).toEqual(["allow-scripts"]);
    frame.load();
    await vi.waitFor(() => expect(frame.posted).toEqual([{ type: "boot", worker: sandboxWorkerSource() }]));
    frame.reply({ type: "ready" });
    frame.reply({ type: "started" });
    await vi.waitFor(() => expect(frame.posted).toHaveLength(2));
    expect(frame.posted[1]).toEqual({ code: "print(30)", files: [] });
    frame.reply(result);
    await expect(outcome).resolves.toEqual(result);
    sandbox.dispose();
  });

  it("says so when Python does not open in 20 seconds, and keeps it loading for the next try", async () => {
    vi.useFakeTimers();
    const frames = fakePage();
    const sandbox = new PythonSandbox();
    const first = sandbox.run("print(30)", [], 150_000);
    await vi.advanceTimersByTimeAsync(0);
    const [frame] = frames;
    if (!frame) throw new Error("no frame");
    frame.load();
    frame.reply({ type: "ready" });
    await vi.advanceTimersByTimeAsync(startupTimeoutMs);
    await expect(first).resolves.toEqual({ type: "failed", reason: "runtime_slow" });
    expect(frame.removed).toBe(false);

    const second = sandbox.run("print(30)", [], 150_000);
    frame.reply({ type: "started" });
    await vi.advanceTimersByTimeAsync(0);
    expect(frame.posted[1]).toEqual({ code: "print(30)", files: [] });
    frame.reply(result);
    await expect(second).resolves.toEqual(result);
    expect(frames).toHaveLength(1);
    sandbox.dispose();
  });

  it("gives up when the sandbox page never comes up or Python cannot load", async () => {
    vi.useFakeTimers();
    const frames = fakePage();
    const sandbox = new PythonSandbox();
    const blocked = sandbox.run("print(30)", [], 150_000);
    await vi.advanceTimersByTimeAsync(0);
    frames[0]?.load();
    await vi.advanceTimersByTimeAsync(startupTimeoutMs);
    await expect(blocked).resolves.toEqual({ type: "failed", reason: "runtime_unavailable" });
    expect(frames[0]?.removed).toBe(true);

    const offline = sandbox.run("print(30)", [], 150_000);
    await vi.advanceTimersByTimeAsync(0);
    frames[1]?.reply({ type: "ready" });
    frames[1]?.reply({ type: "failed", reason: "runtime_unavailable" });
    await expect(offline).resolves.toEqual({ type: "failed", reason: "runtime_unavailable" });
    expect(frames[1]?.removed).toBe(true);
  });

  it("loads Python from the app when the engine bundles it, and from the CDN otherwise", async () => {
    const bundled = "http://127.0.0.1:4310/pyodide/";
    for (const [runtime, expected] of [
      [{ indexUrl: bundled }, bundled],
      [{ indexUrl: null }, pyodideIndexUrl],
      ["offline", pyodideIndexUrl],
      [{ indexUrl: "not a url" }, pyodideIndexUrl],
    ] as const) {
      const frames = fakePage(runtime);
      const sandbox = new PythonSandbox();
      void sandbox.run("print(30)", [], 10_000);
      await vi.waitFor(() => expect(frames).toHaveLength(1));
      frames[0]?.load();
      await vi.waitFor(() =>
        expect(frames[0]?.posted).toEqual([{ type: "boot", worker: sandboxWorkerSource(expected) }]),
      );
      expect(sandboxWorkerSource(expected)).toContain(JSON.stringify(expected));
      sandbox.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("builds a self-contained worker that loads Python only from the CDN", () => {
    const source = sandboxWorkerSource();
    expect(source).toContain("blockedGlobals");
    expect(source).toContain(JSON.stringify(pyodideIndexUrl));
    expect(source).not.toMatch(/\bimport\s*[({]/);
    expect(pyodideIndexUrl).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v[\d.]+\/full\/$/);
  });

  it("gives every file a flat, unique name inside /data", () => {
    expect(sandboxFileNames(["sales.csv", "../../etc/passwd", "sales.csv", "a\u0000b.csv", ""])).toEqual([
      "sales.csv",
      ".._.._etc_passwd",
      "2-sales.csv",
      "a_b.csv",
      "file",
    ]);
  });
});
