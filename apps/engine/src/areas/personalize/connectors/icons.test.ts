import { createServer, type Server } from "node:http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import type { Lookup } from "../../../net/network-guard.ts";
import { guardedFetch, type OutboundSend } from "../../../net/outbound-fetch.ts";
import { ProjectSettingsStore } from "../projects/store.ts";
import { ConnectorIcons, decodeDataUri, iconHrefOf, maxIconBytes, parentDomain, sniffImageType } from "./icons.ts";
import { ConnectorManager } from "./manager.ts";
import { PendingSignIns } from "./oauth.ts";
import { connectorRoutes } from "./routes.ts";
import { ConnectorStore } from "./store.ts";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const ico = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8"/></svg>';

const folders: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

const addresses: Record<string, string[]> = {
  "mcp.northwind.example": ["93.184.216.34"],
  "northwind.example": ["93.184.216.34"],
  "cdn.northwind.example": ["93.184.216.35"],
  "crm-api.northwind.com.br": ["93.184.216.36"],
  "northwind.com.br": ["93.184.216.36"],
  "metadata.northwind.example": ["169.254.169.254"],
  "intranet.northwind.example": ["10.0.0.5"],
};

const lookup: Lookup = async (host) => {
  const found = addresses[host];
  if (!found) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
  return found.map((address) => ({ address, family: 4 }));
};

type Answer = () => Response;

const image = (bytes: Uint8Array<ArrayBuffer> | string, type: string, headers: Record<string, string> = {}): Answer => {
  return () => new Response(bytes, { status: 200, headers: { "content-type": type, ...headers } });
};

const page = (html: string): Answer => {
  return () => new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
};

const redirect = (location: string): Answer => {
  return () => new Response(null, { status: 302, headers: { location } });
};

async function harness(answers: Record<string, Answer>, now: () => number = Date.now) {
  const folder = await mkdtemp(join(tmpdir(), "connector-icons-"));
  folders.push(folder);
  const sent: string[] = [];
  const send: OutboundSend = async (url, init) => {
    sent.push(url.toString());
    expect(init.method).toBe("GET");
    expect(new Headers(init.headers).has("authorization")).toBe(false);
    expect(new Headers(init.headers).has("cookie")).toBe(false);
    const answer = answers[url.toString()];
    return answer ? answer() : new Response("missing", { status: 404, headers: { "content-type": "text/html" } });
  };
  const icons = new ConnectorIcons({ folder, fetch: guardedFetch({ lookup, send }), now });
  return { icons, sent, folder };
}

describe("the parent domain of a server", () => {
  it("drops labels down to the registrable domain and stops at a public suffix", () => {
    expect(parentDomain("mcp.northwind.app")).toBe("northwind.app");
    expect(parentDomain("crm-api.northwind.com.br")).toBe("northwind.com.br");
    expect(parentDomain("a.b.northwind.co.uk")).toBe("northwind.co.uk");
    expect(parentDomain("northwind.com")).toBe("northwind.com");
    expect(parentDomain("tools.northwind.vercel.app")).toBe("northwind.vercel.app");
    expect(parentDomain("93.184.216.34")).toBe("93.184.216.34");
  });
});

describe("reading a page for its icon", () => {
  it("takes the first icon link, then a touch icon", () => {
    expect(
      iconHrefOf('<head><link rel="stylesheet" href="/a.css"><link rel="shortcut icon" href="/fav.png"></head>'),
    ).toBe("/fav.png");
    expect(
      iconHrefOf("<link href='https://cdn.northwind.example/i.svg?v=1&amp;x=2' rel='icon' type='image/svg+xml'>"),
    ).toBe("https://cdn.northwind.example/i.svg?v=1&x=2");
    expect(iconHrefOf('<link rel="apple-touch-icon" href="/touch.png"><link rel="ICON" href="/real.ico">')).toBe(
      "/real.ico",
    );
    expect(iconHrefOf('<link rel="apple-touch-icon" href="/touch.png">')).toBe("/touch.png");
    expect(iconHrefOf('<link rel="preload" href="/font.woff2">')).toBeNull();
  });
});

describe("telling an image apart", () => {
  it("knows the image formats by their bytes and refuses scripts in an SVG", () => {
    expect(sniffImageType(png)).toBe("image/png");
    expect(sniffImageType(ico)).toBe("image/x-icon");
    expect(sniffImageType(new TextEncoder().encode(`<?xml version="1.0"?>\n${svg}`))).toBe("image/svg+xml");
    expect(sniffImageType(new TextEncoder().encode("<!doctype html><html></html>"))).toBeNull();
    expect(decodeDataUri(`data:image/svg+xml,${encodeURIComponent(svg)}`)?.contentType).toBe("image/svg+xml");
    expect(decodeDataUri(`data:image/svg+xml,${encodeURIComponent('<svg onload="alert(1)"></svg>')}`)).toBeNull();
    expect(decodeDataUri(`data:text/html;base64,${Buffer.from(png).toString("base64")}`)).toBeNull();
  });
});

describe("resolving a connector icon", () => {
  it("never reaches a private or internal address", async () => {
    const { icons, sent } = await harness({});
    expect(await icons.resolve("https://intranet.northwind.example/mcp")).toBeNull();
    expect(await icons.resolve("https://169.254.169.254/mcp")).toBeNull();
    expect(await icons.resolve("https://tools.internal/mcp")).toBeNull();
    expect(sent.some((url) => url.includes("intranet") || url.includes("169.254") || url.includes("internal"))).toBe(
      false,
    );
  });

  it("refuses a redirect to a private address", async () => {
    const { icons, sent } = await harness({
      "https://mcp.northwind.example/favicon.ico": redirect("https://metadata.northwind.example/icon.png"),
      "https://northwind.example/favicon.ico": redirect("http://cdn.northwind.example/icon.png"),
    });
    expect(await icons.resolve("https://mcp.northwind.example/mcp")).toBeNull();
    expect(sent).toContain("https://mcp.northwind.example/favicon.ico");
    expect(sent.some((url) => url.includes("metadata") || url.startsWith("http:"))).toBe(false);
  });

  it("stops after three redirects", async () => {
    const { icons, sent } = await harness({
      "https://mcp.northwind.example/favicon.ico": redirect("https://cdn.northwind.example/1"),
      "https://cdn.northwind.example/1": redirect("https://cdn.northwind.example/2"),
      "https://cdn.northwind.example/2": redirect("https://cdn.northwind.example/3"),
      "https://cdn.northwind.example/3": redirect("https://cdn.northwind.example/4"),
      "https://cdn.northwind.example/4": image(png, "image/png"),
    });
    expect(await icons.resolve("https://mcp.northwind.example/mcp")).toBeNull();
    expect(sent).not.toContain("https://cdn.northwind.example/4");
  });

  it("follows a short redirect and serves the server's favicon by its bytes", async () => {
    const { icons } = await harness({
      "https://mcp.northwind.example/favicon.ico": redirect("https://cdn.northwind.example/favicon.ico"),
      "https://cdn.northwind.example/favicon.ico": image(png, "application/octet-stream"),
    });
    const icon = await icons.resolve("https://mcp.northwind.example/mcp?token=hidden");
    expect(icon?.contentType).toBe("image/png");
    expect(Array.from(icon?.bytes ?? [])).toEqual(Array.from(png));
  });

  it("refuses an icon over the size cap, with or without its length", async () => {
    const big = new Uint8Array(maxIconBytes + 1);
    big.set(png);
    const { icons } = await harness({
      "https://mcp.northwind.example/favicon.ico": image(big, "image/png"),
      "https://northwind.example/favicon.ico": image(big, "image/png", { "content-length": String(big.byteLength) }),
    });
    expect(await icons.resolve("https://mcp.northwind.example/mcp")).toBeNull();
  });

  it("refuses an answer that is not an image", async () => {
    const { icons } = await harness({
      "https://mcp.northwind.example/favicon.ico": image("<html>not found</html>", "text/html"),
      "https://northwind.example/favicon.ico": image(png, "text/html"),
    });
    expect(await icons.resolve("https://mcp.northwind.example/mcp")).toBeNull();
  });

  it("falls back to the parent domain's favicon", async () => {
    const { icons, sent } = await harness({
      "https://northwind.com.br/favicon.ico": image(ico, "image/vnd.microsoft.icon"),
    });
    const icon = await icons.resolve("https://crm-api.northwind.com.br/mcp");
    expect(icon?.contentType).toBe("image/x-icon");
    expect(sent).toEqual(["https://crm-api.northwind.com.br/favicon.ico", "https://northwind.com.br/favicon.ico"]);
  });

  it("reads the parent domain's home page for an icon on another host", async () => {
    const { icons, sent } = await harness({
      "https://northwind.example/": page(
        '<html><head><link rel="shortcut icon" href="https://cdn.northwind.example/brand/icon.svg"></head></html>',
      ),
      "https://cdn.northwind.example/brand/icon.svg": image(svg, "image/svg+xml"),
    });
    const icon = await icons.resolve("https://mcp.northwind.example/mcp");
    expect(icon?.contentType).toBe("image/svg+xml");
    expect(sent.at(-1)).toBe("https://cdn.northwind.example/brand/icon.svg");
  });

  it("never takes a data address from a web page", async () => {
    const { icons } = await harness({
      "https://northwind.example/": page(
        `<link rel="icon" href="data:image/png;base64,${Buffer.from(png).toString("base64")}">`,
      ),
    });
    expect(await icons.resolve("https://mcp.northwind.example/mcp")).toBeNull();
  });

  it("uses the icon the server declared, a data address as it is, without fetching", async () => {
    const { icons, sent } = await harness({});
    await icons.rememberDeclared("https://intranet.northwind.example/mcp", {
      name: "northwind-crm",
      version: "1.0.0",
      icons: [
        { src: "javascript:alert(1)" },
        { src: `data:image/png;base64,${Buffer.from(png).toString("base64")}`, mimeType: "image/png" },
      ],
    });
    const icon = await icons.resolve("https://intranet.northwind.example/mcp");
    expect(icon?.contentType).toBe("image/png");
    expect(sent).toEqual([]);
  });

  it("fetches a declared https icon through the same guard and keeps it", async () => {
    const { icons, folder } = await harness({ "https://cdn.northwind.example/crm.png": image(png, "image/png") });
    await icons.rememberDeclared("https://mcp.northwind.example/mcp", {
      icons: [
        { src: "https://metadata.northwind.example/icon.png", theme: "dark" },
        { src: "https://cdn.northwind.example/crm.png" },
      ],
    });
    expect((await icons.resolve("https://mcp.northwind.example/mcp"))?.contentType).toBe("image/png");
    const later = new ConnectorIcons({
      folder,
      fetch: async () => {
        throw new Error("no network");
      },
    });
    expect((await later.resolve("https://mcp.northwind.example/mcp"))?.contentType).toBe("image/png");
  });

  it("remembers a miss for about a day", async () => {
    let now = 1_000_000;
    const { icons, sent } = await harness({}, () => now);
    expect(await icons.resolve("https://mcp.northwind.example/mcp")).toBeNull();
    const first = sent.length;
    expect(first).toBeGreaterThan(0);
    expect(await icons.resolve("https://mcp.northwind.example/mcp")).toBeNull();
    expect(sent).toHaveLength(first);
    now += 25 * 60 * 60 * 1000;
    await icons.resolve("https://mcp.northwind.example/mcp");
    expect(sent.length).toBeGreaterThan(first);
  });
});

describe("the icon a connected server declares", () => {
  it("keeps the declared icon when a lookup runs while the server declares it", async () => {
    const { icons, sent } = await harness({});
    const url = "http://127.0.0.1:9/mcp";
    const declared = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    const remembering = icons.rememberDeclared(url, { icons: [{ src: declared }] });
    const looking = icons.resolve(url);
    await Promise.all([remembering, looking]);
    expect((await icons.resolve(url))?.contentType).toBe("image/svg+xml");
    expect(sent).toEqual([]);
  });

  it("never answers a kept miss when the server declares its icon during the lookup", async () => {
    let now = 1_000_000;
    const { icons } = await harness({ "https://cdn.northwind.example/crm.png": image(png, "image/png") }, () => now);
    const url = "http://127.0.0.1:9/mcp";
    expect(await icons.resolve(url)).toBeNull();
    now += 1000;
    const looking = icons.resolve(url);
    await icons.rememberDeclared(url, { icons: [{ src: "https://cdn.northwind.example/crm.png" }] });
    expect((await looking)?.contentType).toBe("image/png");
  });

  it("never keeps a miss found before the server declared its icon", async () => {
    const { icons } = await harness({ "https://cdn.northwind.example/crm.png": image(png, "image/png") });
    const url = "http://127.0.0.1:9/mcp";
    const looking = icons.resolve(url);
    await icons.rememberDeclared(url, { icons: [{ src: "https://cdn.northwind.example/crm.png" }] });
    await looking;
    expect((await icons.resolve(url))?.contentType).toBe("image/png");
  });

  it("is kept when the connection opens", async () => {
    const declared = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    const server = createServer(async (request, response) => {
      const mcp = new McpServer({ name: "northwind-crm", version: "1.0.0", icons: [{ src: declared }] });
      mcp.registerTool("list_accounts", { description: "List accounts." }, async () => ({
        content: [{ type: "text", text: "Lumen" }],
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      response.on("close", () => void transport.close());
      await mcp.connect(transport);
      let body = "";
      for await (const chunk of request) body += chunk;
      await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;

    const { icons, sent, folder } = await harness({});
    const { db } = await openDatabase({ memory: true });
    const store = new ConnectorStore(db);
    const manager = new ConnectorManager({
      store,
      keys: new MemoryKeyStore(),
      mode: "local",
      pending: new PendingSignIns(),
      icons,
    });
    const row = await store.create({
      name: "Northwind CRM",
      transport: "http",
      url,
      command: null,
      args: [],
      envNames: [],
      catalogId: null,
    });
    expect((await manager.connect(row)).status).toBe("ready");
    await vi.waitFor(async () => expect((await icons.resolve(url))?.contentType).toBe("image/svg+xml"), {
      timeout: 5000,
    });
    const stored = async () => (await readdir(join(folder, "declared"))).filter((file) => file.endsWith(".json"));
    await vi.waitFor(async () => expect(await stored()).toHaveLength(1), { timeout: 5000 });
    const restarted = new ConnectorIcons({ folder, fetch: async () => new Response(null, { status: 404 }) });
    expect((await restarted.resolve(url))?.contentType).toBe("image/svg+xml");
    expect(sent).toEqual([]);
    await manager.closeAll();
  }, 20_000);
});

describe("the icon route", () => {
  async function routes(resolve: (url: string) => Promise<{ bytes: Uint8Array; contentType: string } | null>) {
    const { db } = await openDatabase({ memory: true });
    const store = new ConnectorStore(db);
    const keys = new MemoryKeyStore();
    const pending = new PendingSignIns();
    return connectorRoutes({
      store,
      manager: new ConnectorManager({ store, keys, mode: "local", pending }),
      projects: new ProjectSettingsStore(db),
      keys,
      pending,
      mode: "local",
      fallbackOrigin: () => "http://127.0.0.1:0",
      icons: { resolve },
    });
  }

  it("serves the image so it never runs as a page, and says when there is none", async () => {
    const asked: string[] = [];
    const app = await routes(async (url) => {
      asked.push(url);
      return url.includes("crm") ? { bytes: new TextEncoder().encode(svg), contentType: "image/svg+xml" } : null;
    });
    const found = await app.request(`/icon?url=${encodeURIComponent("https://crm.northwind.example/mcp")}`);
    expect(found.status).toBe(200);
    expect(found.headers.get("content-type")).toBe("image/svg+xml");
    expect(found.headers.get("x-content-type-options")).toBe("nosniff");
    expect(found.headers.get("content-security-policy")).toContain("sandbox");
    expect(found.headers.get("cache-control")).toContain("max-age=86400");
    expect(await found.text()).toBe(svg);

    const missing = await app.request(`/icon?url=${encodeURIComponent("https://docs.northwind.example/mcp")}`);
    expect(missing.status).toBe(404);

    expect((await app.request("/icon?url=javascript:alert(1)")).status).toBe(400);
    expect((await app.request("/icon?url=file:///etc/passwd")).status).toBe(400);
    expect((await app.request("/icon")).status).toBe(400);
    expect(asked).toEqual(["https://crm.northwind.example/mcp", "https://docs.northwind.example/mcp"]);
  });
});
