import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import type { Lookup } from "../net/network-guard.ts";
import { guardedFetch, type OutboundFetch } from "../net/outbound-fetch.ts";
import { ConnectionService } from "./service.ts";

const lookupTo =
  (table: Record<string, string[]>): Lookup =>
  async (host) => {
    const found = table[host];
    if (!found) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };

const modelList = {
  object: "list",
  data: [{ id: "northwind-large", object: "model", created: 0, owned_by: "northwind" }],
};

async function service(outbound?: OutboundFetch) {
  const { db } = await openDatabase({ memory: true });
  return new ConnectionService({
    db,
    keys: new MemoryKeyStore(),
    workRoot: join(mkdtempSync(join(tmpdir(), "polen-connections-")), "work"),
    ...(outbound ? { outbound } : {}),
  });
}

function guarded(table: Record<string, string[]>) {
  const sent: string[] = [];
  const outbound = guardedFetch({
    lookup: lookupTo(table),
    send: async (url) => {
      sent.push(url.toString());
      return Response.json(modelList);
    },
  });
  return { sent, outbound };
}

describe("API key connections", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("on a cloud computer, never send a request to a base URL that resolves inside the network", async () => {
    const { sent, outbound } = guarded({ "models.northwind.test": ["10.0.0.7"] });
    const connections = await service(outbound);
    const created = await connections.create({ provider: "custom", baseUrl: "https://models.northwind.test/v1" });
    expect(created).toMatchObject({ status: "error", errorCode: "unreachable" });
    expect(sent).toEqual([]);
  }, 15_000);

  it("on a cloud computer, reach a public base URL through the outbound fetch", async () => {
    const { sent, outbound } = guarded({ "models.northwind.test": ["8.8.8.8"] });
    const connections = await service(outbound);
    const created = await connections.create({ provider: "custom", baseUrl: "https://models.northwind.test/v1" });
    expect(created.status).toBe("ready");
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent)).toEqual(new Set(["https://models.northwind.test/v1/models"]));
  });

  it("on a person's machine, keep the computer's own fetch", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      sent.push(input instanceof Request ? input.url : input.toString());
      return Response.json(modelList);
    });
    const connections = await service();
    const created = await connections.create({ provider: "custom", baseUrl: "http://127.0.0.1:1234/v1" });
    expect(created.status).toBe("ready");
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent)).toEqual(new Set(["http://127.0.0.1:1234/v1/models"]));
  });
});
