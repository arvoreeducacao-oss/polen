import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { appContentSecurityPolicy, screensViewerSecurityPolicy, staticHandler } from "./static.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function webFolder() {
  const root = mkdtempSync(join(tmpdir(), "polen-static-"));
  folders.push(root);
  writeFileSync(join(root, "index.html"), "<!doctype html><title>Moss</title>");
  mkdirSync(join(root, "pyodide"));
  writeFileSync(join(root, "pyodide", "pyodide.asm.mjs"), "export default 1;");
  writeFileSync(join(root, "pyodide", "numpy.whl"), "wheel");
  const app = new Hono();
  app.get("*", staticHandler(root));
  return app;
}

describe("static files", () => {
  it("serves the bundled Python to the sandbox and nothing else across origins", async () => {
    const app = webFolder();
    const module = await app.request("http://127.0.0.1:4310/pyodide/pyodide.asm.mjs");
    expect(module.status).toBe(200);
    expect(module.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(module.headers.get("access-control-allow-origin")).toBe("*");
    expect(module.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect((await app.request("http://127.0.0.1:4310/pyodide/numpy.whl")).headers.get("content-type")).toBe(
      "application/zip",
    );

    expect((await app.request("http://127.0.0.1:4310/pyodide/pandas.whl")).status).toBe(404);

    const page = await app.request("http://127.0.0.1:4310/settings");
    expect(page.headers.get("content-security-policy")).toBe(appContentSecurityPolicy);
    expect(page.headers.get("access-control-allow-origin")).toBeNull();
    const escaped = await app.request("http://127.0.0.1:4310/pyodide/%2e%2e/index.html");
    expect(escaped.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("loads images only from the app itself, data and blob addresses, Google profile photos and Slack agent pictures", () => {
    const imageSources = appContentSecurityPolicy.split("; ").find((directive) => directive.startsWith("img-src "));
    expect(imageSources).toBe(
      "img-src 'self' data: blob: https://lh3.googleusercontent.com https://avatars.slack-edge.com https://emoji.slack-edge.com",
    );
    expect(appContentSecurityPolicy.replace(imageSources ?? "", "")).not.toContain("https:");
  });

  it("connects only to the app itself and the agent voice, and keeps the screens viewer to the app", () => {
    const connections = (policy: string) =>
      policy.split("; ").find((directive) => directive.startsWith("connect-src "));
    expect(connections(appContentSecurityPolicy)).toBe("connect-src 'self' wss://generativelanguage.googleapis.com");
    expect(connections(screensViewerSecurityPolicy)).toBe("connect-src 'self'");
  });
});
