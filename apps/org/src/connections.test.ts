import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { CompanyConnection, CompanyEventPage, fitsAnAgent } from "@polen/shared";
import { connectionKey } from "./connections.ts";
import { SecretBoxError, openSecret, sealSecret } from "./secret-box.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";
import {
  UpstreamRefused,
  assertPublicHttps,
  checkKey,
  privateAddress,
  toCompanyModels,
  upstreamBase,
} from "./upstream.ts";

const key = "sk-northwind-example-first";
const replacedKey = "sk-northwind-example-second";
const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

type Seen = { url: string; headers: Headers; redirect: RequestInit["redirect"] };

function fakeProvider(reply: (seen: Seen) => Response) {
  const calls: Seen[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const seen = { url: String(input), headers: new Headers(init?.headers), redirect: init?.redirect };
    calls.push(seen);
    return reply(seen);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const modelList = () =>
  new Response(JSON.stringify({ data: [{ id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" }, { id: "gpt-5.5" }] }));

describe("the key box", () => {
  it("opens only with the same key and the same connection", () => {
    const secret = randomBytes(32);
    const sealed = sealSecret(secret, "conn-a", key);
    expect(sealed.ciphertext.includes(Buffer.from(key))).toBe(false);
    expect(openSecret(secret, "conn-a", sealed)).toBe(key);
    expect(() => openSecret(secret, "conn-b", sealed)).toThrow(SecretBoxError);
    expect(() => openSecret(randomBytes(32), "conn-a", sealed)).toThrow(SecretBoxError);
    const tampered = { ...sealed, ciphertext: Buffer.from(sealed.ciphertext) };
    tampered.ciphertext[0] = (tampered.ciphertext[0] ?? 0) ^ 1;
    expect(() => openSecret(secret, "conn-a", tampered)).toThrow(SecretBoxError);
  });
});

describe("where a company key may be sent", () => {
  it("knows each provider's address and takes the admin's only for an OpenAI-compatible one", () => {
    expect(upstreamBase("anthropic", null)).toBe("https://api.anthropic.com");
    expect(upstreamBase("openai", null)).toBe("https://api.openai.com/v1");
    expect(upstreamBase("google", null)).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(upstreamBase("openrouter", null)).toBe("https://openrouter.ai/api/v1");
    expect(upstreamBase("custom", "https://models.example.com/v1/")).toBe("https://models.example.com/v1");
    expect(() => upstreamBase("custom", null)).toThrow(UpstreamRefused);
  });

  it("refuses addresses inside the network, whatever the name says", async () => {
    for (const address of [
      "10.1.2.3",
      "127.0.0.1",
      "169.254.169.254",
      "172.20.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
    ]) {
      expect(privateAddress(address)).toBe(true);
    }
    expect(privateAddress("203.0.113.10")).toBe(false);
    expect(privateAddress("2001:db8::1")).toBe(false);
    const resolvesTo = (addresses: string[]) => async () => addresses;
    await expect(
      assertPublicHttps("https://models.example.com/v1", resolvesTo(["203.0.113.10"])),
    ).resolves.toBeUndefined();
    await expect(
      assertPublicHttps("https://models.example.com/v1", resolvesTo(["203.0.113.10", "10.0.0.5"])),
    ).rejects.toBeInstanceOf(UpstreamRefused);
    await expect(assertPublicHttps("https://models.example.com/v1", resolvesTo([]))).rejects.toBeInstanceOf(
      UpstreamRefused,
    );
    await expect(
      assertPublicHttps("http://models.example.com/v1", resolvesTo(["203.0.113.10"])),
    ).rejects.toBeInstanceOf(UpstreamRefused);
    await expect(
      assertPublicHttps("https://user:pass@models.example.com", resolvesTo(["203.0.113.10"])),
    ).rejects.toBeInstanceOf(UpstreamRefused);
    await expect(assertPublicHttps("https://169.254.169.254/latest", resolvesTo([]))).rejects.toBeInstanceOf(
      UpstreamRefused,
    );
  });

  it("reads IPv4 addresses carried inside IPv6 ones, and refuses the ranges that carry them", async () => {
    for (const address of [
      "::ffff:7f00:1",
      "::ffff:a00:5",
      "::ffff:a9fe:a9fe",
      "64:ff9b::7f00:1",
      "64:ff9b::10.0.0.5",
      "64:ff9b:1::a00:5",
      "2002:7f00:1::1",
      "2002:cb00:710a::1",
      "2001:0:4136:e378:8000:63bf:3fff:fdd2",
      "::7f00:1",
      "::cb00:710a",
      "::",
      "fec0::1",
      "ff02::1",
      "fe80::1%eth0",
      "FD00::1",
    ]) {
      expect(privateAddress(address)).toBe(true);
    }
    for (const address of ["::ffff:cb00:710a", "64:ff9b::cb00:710a", "64:ff9b::203.0.113.10", "2606:4700::1111"]) {
      expect(privateAddress(address)).toBe(false);
    }
    const anyName = async () => ["203.0.113.10"];
    for (const url of [
      "https://[::ffff:127.0.0.1]/v1",
      "https://[::ffff:10.0.0.5]/v1",
      "https://[64:ff9b::127.0.0.1]/v1",
      "https://[::127.0.0.1]/v1",
    ]) {
      await expect(assertPublicHttps(url, anyName)).rejects.toBeInstanceOf(UpstreamRefused);
    }
  });
});

describe("checking a key", () => {
  it("lists the models with each provider's own header, and never follows a redirect", async () => {
    const provider = fakeProvider(modelList);
    const lookup = async () => ["203.0.113.10"];
    expect(await checkKey({ fetch: provider.fetchImpl, lookup }, "anthropic", null, key)).toEqual({
      ok: true,
      models: [
        { id: "claude-sonnet-5-5", label: "Sonnet 5.5", kind: "chat", price: null, tiered: false },
        { id: "gpt-5.5", label: "GPT-5.5", kind: "chat", price: null, tiered: false },
      ],
    });
    expect(provider.calls[0]?.url).toBe("https://api.anthropic.com/v1/models?limit=1000");
    expect(provider.calls[0]?.headers.get("x-api-key")).toBe(key);
    expect(provider.calls[0]?.headers.get("authorization")).toBeNull();
    expect(provider.calls[0]?.redirect).toBe("error");
    await checkKey({ fetch: provider.fetchImpl, lookup }, "openai", null, key);
    expect(provider.calls[1]?.url).toBe("https://api.openai.com/v1/models");
    expect(provider.calls[1]?.headers.get("authorization")).toBe(`Bearer ${key}`);
  });

  it("says why a key does not work", async () => {
    const lookup = async () => ["203.0.113.10"];
    const answering = (status: number) => fakeProvider(() => new Response("{}", { status })).fetchImpl;
    expect(await checkKey({ fetch: answering(401), lookup }, "openai", null, key)).toEqual({
      ok: false,
      reason: "key_refused",
    });
    expect(await checkKey({ fetch: answering(429), lookup }, "openai", null, key)).toEqual({
      ok: false,
      reason: "quota",
    });
    expect(await checkKey({ fetch: answering(500), lookup }, "openai", null, key)).toEqual({
      ok: false,
      reason: "unknown",
    });
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await checkKey({ fetch: down, lookup }, "openai", null, key)).toEqual({ ok: false, reason: "unreachable" });
  });

  it("does not send a key to an address inside the network", async () => {
    const provider = fakeProvider(modelList);
    const result = await checkKey(
      { fetch: provider.fetchImpl, lookup: async () => ["10.0.0.7"] },
      "custom",
      "https://models.example.com/v1",
      key,
    );
    expect(result).toEqual({ ok: false, reason: "unreachable" });
    expect(provider.calls).toHaveLength(0);
  });
});

describe("company connections", () => {
  async function org(reply: (seen: Seen) => Response = modelList) {
    const provider = fakeProvider(reply);
    const opened = await openTestOrg({
      people: ["iara", "davi"],
      fixedAdmins: ["davi"],
      upstream: { fetch: provider.fetchImpl },
    });
    orgs.push(opened);
    return { ...opened, provider };
  }

  it("adds a checked key that nobody can read back, the admin included", async () => {
    const { call, database, secretKey } = await org();
    await call("iara", "GET", "/me");
    expect((await call("iara", "GET", "/admin/connections")).status).toBe(403);
    expect((await call("davi", "POST", "/admin/connections/check", { provider: "anthropic", key })).json).toMatchObject(
      { ok: true },
    );

    const created = await call("davi", "POST", "/admin/connections", {
      provider: "anthropic",
      key,
      audience: { everyone: true },
    });
    expect(created.status).toBe(201);
    const connection = CompanyConnection.parse(created.json);
    expect(connection).toMatchObject({
      label: "Anthropic",
      status: "working",
      baseUrl: null,
      addedBy: { name: "davi@northwind.example.com" },
    });
    expect(connection.models.map((model) => model.id)).toEqual(["claude-sonnet-5-5", "gpt-5.5"]);
    expect(JSON.stringify(created.json)).not.toContain(key);

    const listed = await call("davi", "GET", "/admin/connections");
    expect(listed.json).toMatchObject({ people: 2 });
    expect(JSON.stringify(listed.json)).not.toContain(key);
    const stored = await database.query<{ key_ciphertext: Uint8Array }>("SELECT key_ciphertext FROM org_connections");
    expect(Buffer.from(stored.rows[0]?.key_ciphertext ?? []).includes(Buffer.from(key))).toBe(false);
    expect(await connectionKey(database, secretKey, connection.id)).toBe(key);
    expect(JSON.stringify((await call("davi", "GET", "/admin/audit/events")).json)).not.toContain(key);
  });

  it("refuses a key the provider refuses, and an OpenAI-compatible address without https", async () => {
    const { call } = await org(() => new Response("{}", { status: 401 }));
    expect(
      await call("davi", "POST", "/admin/connections", { provider: "openai", key, audience: { everyone: true } }),
    ).toEqual({
      status: 400,
      json: { error: "invalid", reason: "key_refused" },
    });
    expect(
      (
        await call("davi", "POST", "/admin/connections", {
          provider: "custom",
          baseUrl: "http://models.example.com",
          key,
          audience: { everyone: true },
        })
      ).status,
    ).toBe(400);
    expect((await call("davi", "GET", "/admin/connections")).json).toMatchObject({ connections: [] });
  });

  it("changes who may use it, replaces the key only after checking it, and removes it, logging each step", async () => {
    let refuse = false;
    const { call, database, secretKey } = await org(() => (refuse ? new Response("{}", { status: 401 }) : modelList()));
    const id = String(
      (await call("davi", "POST", "/admin/connections", { provider: "openai", key, audience: { everyone: true } })).json
        .id,
    );
    const group = await call("davi", "POST", "/admin/groups", { name: "Engineering" });
    const audience = { everyone: false, groupIds: [String(group.json.id)] };
    expect(
      (await call("davi", "PATCH", `/admin/connections/${id}`, { label: "Northwind OpenAI", audience })).json,
    ).toMatchObject({
      label: "Northwind OpenAI",
      audience,
    });

    refuse = true;
    expect((await call("davi", "PUT", `/admin/connections/${id}/key`, { key: replacedKey })).json).toEqual({
      error: "invalid",
      reason: "key_refused",
    });
    expect(await connectionKey(database, secretKey, id)).toBe(key);
    refuse = false;
    const replaced = CompanyConnection.parse(
      (await call("davi", "PUT", `/admin/connections/${id}/key`, { key: replacedKey })).json,
    );
    expect(replaced.keyReplacedAt).not.toBeNull();
    expect(await connectionKey(database, secretKey, id)).toBe(replacedKey);

    expect((await call("davi", "DELETE", `/admin/connections/${id}`)).status).toBe(204);
    expect((await call("davi", "PATCH", `/admin/connections/${id}`, { label: "Gone" })).status).toBe(404);
    const events = CompanyEventPage.parse((await call("davi", "GET", "/admin/audit/events?category=settings")).json);
    expect(events.events.map((event) => event.action)).toEqual([
      "connection_removed",
      "connection_key_replaced",
      "connection_changed",
      "group_created",
      "connection_added",
    ]);
    expect(JSON.stringify(events)).not.toContain("sk-northwind");
  });
});

describe("reading a gateway's model list", () => {
  it("takes the AI Gateway price at its lowest tier, its type, its owner, its tiers and its cache prices", () => {
    const [haiku, sonnet, embedding, batch] = toCompanyModels([
      {
        id: "anthropic/claude-haiku-5.5",
        name: "Claude Haiku 5.5",
        owned_by: "anthropic",
        type: "language",
        pricing: {
          input: "0.0000001",
          output: "0.0000005",
          input_tiers: [
            { cost: "0.0000001", min: 0, max: 100001 },
            { cost: "0.0000005", min: 100001 },
          ],
          output_tiers: [
            { cost: "0.0000005", min: 0, max: 100001 },
            { cost: "0.0000025", min: 100001 },
          ],
          input_cache_read: "0.00000001",
          input_cache_write: "0.000000125",
          input_cache_read_tiers: [
            { cost: "0.00000001", min: 0, max: 100001 },
            { cost: "0.00000005", min: 100001 },
          ],
          input_cache_write_tiers: [
            { cost: "0.000000125", min: 0, max: 100001 },
            { cost: "0.000000625", min: 100001 },
          ],
        },
      },
      {
        id: "anthropic/claude-sonnet-5.5",
        name: "Claude Sonnet 5.5",
        owned_by: "anthropic",
        type: "language",
        pricing: { input: "0.000002", output: "0.00001" },
      },
      { id: "alibaba/qwen3-embedding-4b", owned_by: "alibaba", type: "embedding", pricing: { input: "0.00000002" } },
      { id: "anthropic/claude-haiku-5.5-batch", owned_by: "anthropic", type: "language" },
    ]);
    expect(haiku).toEqual({
      id: "anthropic/claude-haiku-5.5",
      label: "Claude Haiku 5.5",
      kind: "chat",
      owner: "anthropic",
      price: { inputMicrosPerMillion: 100000, outputMicrosPerMillion: 500000 },
      tiered: true,
      rates: [
        {
          fromPromptTokens: 0,
          inputMicrosPerMillion: 100000,
          outputMicrosPerMillion: 500000,
          cacheReadMicrosPerMillion: 10000,
          cacheWriteMicrosPerMillion: 125000,
        },
        {
          fromPromptTokens: 100001,
          inputMicrosPerMillion: 500000,
          outputMicrosPerMillion: 2500000,
          cacheReadMicrosPerMillion: 50000,
          cacheWriteMicrosPerMillion: 625000,
        },
      ],
    });
    expect(sonnet).toMatchObject({
      price: { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 10000000 },
      tiered: false,
    });
    expect(sonnet).not.toHaveProperty("rates");
    expect(embedding).toMatchObject({ kind: "embedding", owner: "alibaba", price: null });
    expect(batch).toMatchObject({ kind: "batch" });
  });

  it("reads OpenRouter's prompt and completion prices and its output modalities", () => {
    const [chat, image, unknown] = toCompanyModels([
      {
        id: "openai/gpt-5.5",
        name: "OpenAI: GPT-5.5",
        pricing: { prompt: "0.000005", completion: "0.00003" },
        architecture: { output_modalities: ["text"] },
      },
      {
        id: "google/gemini-image",
        pricing: { prompt: "0.0000003", completion: "0.0000025" },
        architecture: { output_modalities: ["image"] },
      },
      { id: "openrouter/auto", pricing: { prompt: "-1", completion: "-1" } },
    ]);
    expect(chat).toMatchObject({
      kind: "chat",
      owner: "openai",
      price: { inputMicrosPerMillion: 5000000, outputMicrosPerMillion: 30000000 },
    });
    expect(image).toMatchObject({ kind: "image" });
    expect(unknown).toMatchObject({ kind: "chat", price: null });
  });

  it("keeps the context window the gateway or OpenRouter lists, so a small model is not picked for an agent", () => {
    const [small, large, unknown] = toCompanyModels([
      { id: "alibaba/qwen-3-14b", context_window: 40960 },
      { id: "openai/gpt-5.5", context_length: 400000 },
      { id: "northwind/plain" },
    ]);
    expect(small).toMatchObject({ contextTokens: 40960 });
    expect(fitsAnAgent(small ?? {})).toBe(false);
    expect(large).toMatchObject({ contextTokens: 400000 });
    expect(fitsAnAgent(large ?? {})).toBe(true);
    expect(unknown).not.toHaveProperty("contextTokens");
    expect(fitsAnAgent(unknown ?? {})).toBe(true);
  });

  it("keeps one flat rate with the cache prices when a model has no tiers", () => {
    const [sonnet] = toCompanyModels([
      {
        id: "anthropic/claude-sonnet-5.5",
        pricing: {
          input: "0.000002",
          output: "0.00001",
          input_cache_read: "0.0000001",
          input_cache_write: "0.0000025",
        },
      },
    ]);
    expect(sonnet?.rates).toEqual([
      {
        fromPromptTokens: 0,
        inputMicrosPerMillion: 2000000,
        outputMicrosPerMillion: 10000000,
        cacheReadMicrosPerMillion: 100000,
        cacheWriteMicrosPerMillion: 2500000,
      },
    ]);
  });

  it("skips entries it can't read", () => {
    expect(toCompanyModels([{ id: "" }, { nope: true }, { id: "mistral-large" }]).map((model) => model.id)).toEqual([
      "mistral-large",
    ]);
  });
});
