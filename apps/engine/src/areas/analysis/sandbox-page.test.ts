import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appContentSecurityPolicy } from "../../http/static.ts";
import { startTestEngine } from "../code/test-engine.ts";
import { analysisRoutes } from "./routes.ts";
import { AnalysisRuns } from "./runs.ts";
import { sandboxBootstrap } from "./sandbox-page.ts";

type Listener = (event: { source: unknown; data: unknown }) => void;

function runBootstrap() {
  const listeners: Listener[] = [];
  const toParent: unknown[] = [];
  const workers: {
    source: string;
    posted: { data: unknown; transfer: unknown[] }[];
    onmessage?: (event: { data: unknown }) => void;
  }[] = [];
  const parent = { postMessage: (data: unknown) => toParent.push(data) };
  class FakeBlob {
    readonly parts: string[];
    constructor(parts: string[]) {
      this.parts = parts;
    }
  }
  class FakeWorker {
    readonly record: (typeof workers)[number];
    constructor(url: string) {
      this.record = { source: url, posted: [] };
      workers.push(this.record);
    }
    set onmessage(handler: (event: { data: unknown }) => void) {
      this.record.onmessage = handler;
    }
    set onerror(_handler: () => void) {}
    postMessage(data: unknown, transfer: unknown[]) {
      this.record.posted.push({ data, transfer });
    }
  }
  const fakeUrl = { createObjectURL: (blob: FakeBlob) => blob.parts.join("") };
  const addEventListener = (_type: string, listener: Listener) => listeners.push(listener);
  new Function("addEventListener", "parent", "Worker", "URL", "Blob", sandboxBootstrap)(
    addEventListener,
    parent,
    FakeWorker,
    fakeUrl,
    FakeBlob,
  );
  const send = (source: unknown, data: unknown) => {
    for (const listener of listeners) listener({ source, data });
  };
  return { parent, send, toParent, workers };
}

describe("analysis sandbox page", () => {
  it("is its own page with its own policy, behind sign-in, and never the app's policy", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-sandbox-")));
    const { engine, close } = await startTestEngine(join(base, "data"));
    try {
      const signedOut = await engine.app.request("http://127.0.0.1:4310/api/analysis/sandbox", {
        headers: { host: "127.0.0.1:4310" },
      });
      expect(signedOut.status).toBe(401);

      const token = await engine.auth.createSession();
      const open = () =>
        engine.app.request("http://127.0.0.1:4310/api/analysis/sandbox", {
          headers: { host: "127.0.0.1:4310", cookie: `${engine.auth.cookieName()}=${token}` },
        });
      const response = await open();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-store");
      const policy = response.headers.get("content-security-policy") ?? "";
      expect(policy).not.toBe(appContentSecurityPolicy);
      const nonce = /'nonce-([0-9a-f]{32})'/.exec(policy)?.[1] ?? "";
      expect(nonce).not.toBe("");
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain(`script-src 'nonce-${nonce}' https://cdn.jsdelivr.net blob:`);
      expect(policy).toContain("worker-src blob:");
      expect(policy).toContain("connect-src https://cdn.jsdelivr.net");
      expect(policy).toContain("frame-ancestors 'self'");
      expect(policy).toContain("sandbox allow-scripts");
      expect(policy).not.toContain("allow-same-origin");
      const html = await response.text();
      expect(html).toContain(`<script nonce="${nonce}">`);
      expect(html.match(/<\/script>/g)).toHaveLength(1);

      const again = (await open()).headers.get("content-security-policy") ?? "";
      expect(again).not.toContain(`'nonce-${nonce}'`);
    } finally {
      await close();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("starts the worker its parent sends once, then only passes runs and replies along", () => {
    const { parent, send, toParent, workers } = runBootstrap();
    send({}, { type: "boot", worker: "stranger()" });
    expect(workers).toEqual([]);

    send(parent, { type: "boot", worker: "postMessage({ type: 'ready' })" });
    expect(workers.map((worker) => worker.source)).toEqual(["postMessage({ type: 'ready' })"]);

    send(parent, { type: "boot", worker: "again()" });
    expect(workers).toHaveLength(1);
    expect(workers[0]?.posted).toEqual([]);

    const bytes = new ArrayBuffer(4);
    send(parent, { code: "print(1)", files: [{ name: "a.csv", bytes }] });
    expect(workers[0]?.posted).toEqual([
      { data: { code: "print(1)", files: [{ name: "a.csv", bytes }] }, transfer: [bytes] },
    ]);

    workers[0]?.onmessage?.({ data: { type: "started" } });
    expect(toParent).toEqual([{ type: "started" }]);
  });

  it("points the browser and the sandbox policy at the app's own Python when it is bundled", async () => {
    const runs = new AnalysisRuns({ claimTimeoutMs: 1000, graceMs: 100 });
    const bundled = analysisRoutes(runs, { bundledPython: true });
    const runtime = await bundled.request("http://127.0.0.1:4310/runtime");
    expect(await runtime.json()).toEqual({ indexUrl: "http://127.0.0.1:4310/pyodide/" });
    const policy = (await bundled.request("http://127.0.0.1:4310/sandbox")).headers.get("content-security-policy");
    expect(policy).toContain("connect-src http://127.0.0.1:4310;");
    expect(policy).not.toContain("cdn.jsdelivr.net");

    const online = analysisRoutes(runs);
    expect(await (await online.request("http://127.0.0.1:4310/runtime")).json()).toEqual({ indexUrl: null });
    const cdnPolicy = (await online.request("http://127.0.0.1:4310/sandbox")).headers.get("content-security-policy");
    expect(cdnPolicy).toContain("connect-src https://cdn.jsdelivr.net;");
    expect(cdnPolicy).not.toContain("127.0.0.1");
    runs.close();
  });
});
