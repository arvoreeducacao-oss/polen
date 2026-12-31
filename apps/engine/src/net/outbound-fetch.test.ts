import { createServer as createHttpServer, type IncomingHttpHeaders } from "node:http";
import { createServer } from "node:net";
import type { LookupAddress } from "node:dns";
import { afterEach, describe, expect, it } from "vitest";
import { InternalHostsText } from "./internal-hosts.ts";
import { BlockedAddressError, type Lookup } from "./network-guard.ts";
import { guardedFetch, outboundFetch, OutboundRefusal, pinnedLookup, type OutboundSend } from "./outbound-fetch.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const lookupTo =
  (table: Record<string, string[]>, asked: string[] = []): Lookup =>
  async (host) => {
    asked.push(host);
    const found = table[host];
    if (!found) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };

type Sent = {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
  redirect: RequestInit["redirect"];
};

function recorder(answers: Response[] = []) {
  const sent: Sent[] = [];
  const send: OutboundSend = async (url, init) => {
    sent.push({
      url: url.toString(),
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body: typeof init.body === "string" ? init.body : null,
      redirect: init.redirect,
    });
    return answers.shift() ?? new Response("ok");
  };
  return { sent, send };
}

function redirectTo(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(TypeError);
  expect((error as TypeError).message).toBe("fetch failed");
  return (error as TypeError).cause;
}

const publicApi = { "api.northwind.test": ["8.8.8.8"] };

describe("the guarded fetch of a cloud computer", () => {
  it("refuses plain http and addresses with credentials before anything is sent", async () => {
    const { sent, send } = recorder();
    const guarded = guardedFetch({ lookup: lookupTo(publicApi), send });
    expect(await refusal(guarded("http://api.northwind.test/v1/models"))).toMatchObject({ reason: "insecure" });
    expect(await refusal(guarded("https://ada:hunter2@api.northwind.test/"))).toMatchObject({ reason: "credentials" });
    expect(sent).toEqual([]);
  });

  it("refuses loopback, private, link-local, shared, unique-local and translated addresses, and cluster names", async () => {
    const { sent, send } = recorder();
    const guarded = guardedFetch({
      lookup: lookupTo({
        "inside.northwind.test": ["10.0.0.5"],
        "mixed.northwind.test": ["8.8.8.8", "fd00:ec2::254"],
        "spelled-out.northwind.test": ["0:0:0:0:0:ffff:a9fe:a9fe"],
      }),
      send,
    });
    const targets = [
      "https://127.0.0.1/",
      "https://10.1.2.3/",
      "https://172.20.0.1/",
      "https://192.168.1.1/",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/",
      "https://[::1]/",
      "https://[::7f00:1]/",
      "https://[fd00:ec2::254]/",
      "https://[fc00::1]/",
      "https://[fe80::1]/",
      "https://[::ffff:10.0.0.1]/",
      "https://[::ffff:a9fe:a9fe]/",
      "https://[64:ff9b::a9fe:a9fe]/",
      "https://[2002:a00:1::]/",
      "https://gateway/",
      "https://kubernetes.default.svc/",
      "https://org.moss.svc.cluster.local/",
      "https://inside.northwind.test/",
      "https://mixed.northwind.test/",
      "https://spelled-out.northwind.test/",
    ];
    for (const target of targets) {
      expect(await refusal(guarded(target)), target).toBeInstanceOf(BlockedAddressError);
    }
    expect(sent).toEqual([]);
  });

  it("sends a request to a public address as it was given, without letting the transport follow redirects", async () => {
    const { sent, send } = recorder();
    const guarded = guardedFetch({ lookup: lookupTo(publicApi), send });
    const response = await guarded("https://api.northwind.test/v1/chat", {
      method: "POST",
      headers: { authorization: "Bearer sk-northwind" },
      body: "{}",
    });
    expect(await response.text()).toBe("ok");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: "https://api.northwind.test/v1/chat", method: "POST", body: "{}" });
    expect(sent[0]?.redirect).toBe("manual");
    expect(sent[0]?.headers.get("authorization")).toBe("Bearer sk-northwind");
  });

  it("follows a redirect by hand and checks every hop", async () => {
    const asked: string[] = [];
    const lookup = lookupTo(
      { ...publicApi, "files.northwind.test": ["8.8.4.4"], "inside.northwind.test": ["10.0.0.9"] },
      asked,
    );
    const followed = recorder([redirectTo("https://files.northwind.test/skill.md"), new Response("done")]);
    const response = await guardedFetch({ lookup, send: followed.send })("https://api.northwind.test/skill");
    expect(await response.text()).toBe("done");
    expect(followed.sent.map((entry) => entry.url)).toEqual([
      "https://api.northwind.test/skill",
      "https://files.northwind.test/skill.md",
    ]);
    expect(asked).toEqual(["api.northwind.test", "files.northwind.test"]);

    const inward = recorder([redirectTo("https://inside.northwind.test/admin")]);
    const inwardCause = await refusal(guardedFetch({ lookup, send: inward.send })("https://api.northwind.test/skill"));
    expect(inwardCause).toBeInstanceOf(BlockedAddressError);
    expect(inward.sent).toHaveLength(1);

    const downgrade = recorder([redirectTo("http://api.northwind.test/skill")]);
    const downgradeCause = await refusal(
      guardedFetch({ lookup, send: downgrade.send })("https://api.northwind.test/skill"),
    );
    expect(downgradeCause).toMatchObject({ reason: "insecure" });
    expect(downgrade.sent).toHaveLength(1);
  });

  it("keeps the body on a 307, drops it on a 303, and never carries credentials to another origin", async () => {
    const lookup = lookupTo({ ...publicApi, "other.northwind.test": ["8.8.4.4"] });
    const { sent, send } = recorder([
      redirectTo("https://api.northwind.test/v2/token", 307),
      redirectTo("https://other.northwind.test/done", 303),
      new Response("ok"),
    ]);
    await guardedFetch({ lookup, send })("https://api.northwind.test/v1/token", {
      method: "POST",
      headers: { authorization: "Bearer sk-northwind", cookie: "session=ada", "content-type": "application/json" },
      body: '{"grant":"code"}',
    });
    expect(sent.map((entry) => [entry.method, entry.body])).toEqual([
      ["POST", '{"grant":"code"}'],
      ["POST", '{"grant":"code"}'],
      ["GET", null],
    ]);
    expect(sent[1]?.headers.get("authorization")).toBe("Bearer sk-northwind");
    expect(sent[2]?.headers.get("authorization")).toBeNull();
    expect(sent[2]?.headers.get("cookie")).toBeNull();
    expect(sent[2]?.headers.get("content-type")).toBeNull();
  });

  it("refuses to replay a streamed body on a redirect that keeps the method", async () => {
    const { send } = recorder([redirectTo("https://api.northwind.test/again", 308)]);
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("once"));
        controller.close();
      },
    });
    const cause = await refusal(
      guardedFetch({ lookup: lookupTo(publicApi), send })("https://api.northwind.test/upload", {
        method: "POST",
        body,
        duplex: "half",
      }),
    );
    expect(cause).toMatchObject({ reason: "unreplayable_body" });
  });

  it("hands a redirect back unfollowed when the caller follows redirects itself", async () => {
    const { sent, send } = recorder([redirectTo("https://inside.northwind.test/")]);
    const response = await guardedFetch({ lookup: lookupTo(publicApi), send })("https://api.northwind.test/", {
      redirect: "manual",
    });
    expect(response.status).toBe(302);
    expect(sent).toHaveLength(1);
  });

  it("gives up after five redirects", async () => {
    const answers = Array.from({ length: 7 }, (_, index) => redirectTo(`https://api.northwind.test/${index + 1}`));
    const { sent, send } = recorder(answers);
    const cause = await refusal(guardedFetch({ lookup: lookupTo(publicApi), send })("https://api.northwind.test/0"));
    expect(cause).toBeInstanceOf(OutboundRefusal);
    expect(cause).toMatchObject({ reason: "redirect" });
    expect(sent).toHaveLength(6);
  });

  it("is only used on a server", () => {
    expect(outboundFetch("local")).toBeNull();
    const server = outboundFetch("server");
    expect(typeof server).toBe("function");
    expect(outboundFetch("server")).toBe(server);
  });
});

describe("a company host the computer reaches inside the cluster", () => {
  type Received = { url: string; method: string; headers: IncomingHttpHeaders; body: string };

  async function internalService(answer: (received: Received) => { status: number; headers?: Record<string, string> }) {
    const received: Received[] = [];
    const server = createHttpServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const entry = {
          url: request.url ?? "",
          method: request.method ?? "",
          headers: request.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        };
        received.push(entry);
        const { status, headers } = answer(entry);
        response.writeHead(status, headers).end("inside");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => server.close());
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return { received, origin: `http://127.0.0.1:${port}` };
  }

  it("sends the request to the service with the public name and https, without asking the public DNS", async () => {
    const service = await internalService(() => ({ status: 200 }));
    const asked: string[] = [];
    const guarded = guardedFetch({
      lookup: lookupTo({}, asked),
      internalHosts: InternalHostsText.parse(`wiki.northwind.test=${service.origin}`),
    });
    const response = await guarded("https://wiki.northwind.test/api/mcp?session=1", {
      method: "POST",
      headers: {
        authorization: "Bearer wiki-token",
        "content-type": "application/json",
        "x-forwarded-host": "evil.northwind.test",
        "x-forwarded-proto": "http",
      },
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("inside");
    expect(asked).toEqual([]);
    expect(service.received).toHaveLength(1);
    expect(service.received[0]).toMatchObject({ url: "/api/mcp?session=1", method: "POST", body: "{}" });
    expect(service.received[0]?.headers).toMatchObject({
      host: "wiki.northwind.test",
      "x-forwarded-host": "wiki.northwind.test",
      "x-forwarded-proto": "https",
      authorization: "Bearer wiki-token",
      "content-type": "application/json",
    });
  });

  it("checks a redirect that leaves the service like any other hop", async () => {
    const service = await internalService(() => ({
      status: 302,
      headers: { location: "https://inside.northwind.test/" },
    }));
    const guarded = guardedFetch({
      lookup: lookupTo({ "inside.northwind.test": ["10.0.0.9"] }),
      internalHosts: InternalHostsText.parse(`wiki.northwind.test=${service.origin}`),
    });
    expect(await refusal(guarded("https://wiki.northwind.test/login"))).toBeInstanceOf(BlockedAddressError);
    expect(service.received).toHaveLength(1);
  });

  it("keeps plain http, another port and every other host off the internal path", async () => {
    const service = await internalService(() => ({ status: 200 }));
    const guarded = guardedFetch({
      lookup: lookupTo({}),
      internalHosts: InternalHostsText.parse(`wiki.northwind.test=${service.origin}`),
    });
    expect(await refusal(guarded("http://wiki.northwind.test/"))).toMatchObject({ reason: "insecure" });
    expect(await refusal(guarded("https://wiki.northwind.test:8443/"))).toMatchObject({ code: "ENOTFOUND" });
    expect(await refusal(guarded("https://notes.northwind.test/"))).toMatchObject({ code: "ENOTFOUND" });
    expect(service.received).toEqual([]);
  });

  it("shares one fetch per list of hosts", () => {
    const hosts = InternalHostsText.parse("wiki.northwind.test=http://wiki.wiki.svc:3000");
    const withHosts = outboundFetch("server", hosts);
    expect(outboundFetch("server", hosts)).toBe(withHosts);
    expect(outboundFetch("server")).not.toBe(withHosts);
    expect(outboundFetch("local", hosts)).toBeNull();
  });
});

describe("the address a connection opens", () => {
  function lookupThrough(lookup: Lookup, hostname: string, options: { all?: boolean; family?: number }) {
    return new Promise<{ error: Error | null; address: string | LookupAddress[]; family?: number }>((resolve) => {
      pinnedLookup(lookup)(hostname, options, (error, address, family) =>
        resolve({ error, address, ...(family === undefined ? {} : { family }) }),
      );
    });
  }

  it("answers with the checked addresses, by family when asked", async () => {
    const lookup = lookupTo({ "api.northwind.test": ["8.8.8.8", "2001:4860:4860::8888"] });
    expect(await lookupThrough(lookup, "api.northwind.test", { all: true })).toEqual({
      error: null,
      address: [
        { address: "8.8.8.8", family: 4 },
        { address: "2001:4860:4860::8888", family: 6 },
      ],
    });
    expect(await lookupThrough(lookup, "api.northwind.test", { family: 6 })).toEqual({
      error: null,
      address: "2001:4860:4860::8888",
      family: 6,
    });
  });

  it("refuses when any answer is not public", async () => {
    const lookup = lookupTo({ "rebind.northwind.test": ["8.8.8.8", "127.0.0.1"] });
    const answer = await lookupThrough(lookup, "rebind.northwind.test", { all: true });
    expect(answer.error).toBeInstanceOf(BlockedAddressError);
  });

  it("checks again when the connection opens, so an answer that changes after the first check never connects", async () => {
    let connections = 0;
    const listener = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => listener.close());
    const address = listener.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const asked: string[] = [];
    const rebinding: Lookup = async (host) => {
      asked.push(host);
      return [{ address: asked.length === 1 ? "8.8.8.8" : "127.0.0.1", family: 4 }];
    };
    const cause = await refusal(guardedFetch({ lookup: rebinding })(`https://rebind.northwind.test:${port}/`));
    expect(cause).toBeInstanceOf(BlockedAddressError);
    expect(asked).toEqual(["rebind.northwind.test", "rebind.northwind.test"]);
    expect(connections).toBe(0);
  });
});
