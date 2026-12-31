import { createServer, request, type IncomingHttpHeaders } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { isInternalHostname, isPublicAddress, resolveTarget, type Lookup } from "../../../net/network-guard.ts";
import { startBrowserProxy } from "./proxy.ts";

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const lookupTo =
  (table: Record<string, string[]>): Lookup =>
  async (host) => {
    const found = table[host];
    if (!found) throw new Error("ENOTFOUND");
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };

async function upstreamHttp() {
  let seen: IncomingHttpHeaders = {};
  const server = createServer((incoming, response) => {
    seen = incoming.headers;
    response.end(`hello from ${incoming.url}`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  return { port: typeof address === "object" && address ? address.port : 0, headers: () => seen };
}

async function echoServer() {
  const server = createTcpServer((socket) => socket.pipe(socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  return typeof address === "object" && address ? address.port : 0;
}

function viaProxy(proxyPort: number, url: string, authorization?: string) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const outgoing = request(
      {
        host: "127.0.0.1",
        port: proxyPort,
        path: url,
        headers: authorization ? { "proxy-authorization": authorization } : {},
      },
      (answer) => {
        let body = "";
        answer.on("data", (chunk: Buffer) => (body += chunk.toString()));
        answer.on("end", () => resolve({ status: answer.statusCode ?? 0, body }));
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

function tunnel(proxyPort: number, authority: string, authorization: string) {
  return new Promise<{ status: string; echo: string }>((resolve, reject) => {
    const socket = connect(proxyPort, "127.0.0.1", () => {
      socket.write(
        `CONNECT ${authority} HTTP/1.1\r\nhost: ${authority}\r\nproxy-authorization: ${authorization}\r\n\r\n`,
      );
    });
    let buffer = "";
    let status = "";
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      if (!status && buffer.includes("\r\n\r\n")) {
        status = buffer.split("\r\n")[0] ?? "";
        buffer = buffer.slice(buffer.indexOf("\r\n\r\n") + 4);
        if (status.includes(" 200 ")) socket.write("ping");
        else {
          socket.destroy();
          resolve({ status, echo: "" });
        }
      }
      if (status.includes(" 200 ") && buffer === "ping") {
        socket.destroy();
        resolve({ status, echo: buffer });
      }
    });
    socket.on("error", reject);
  });
}

const basic = (username: string, password: string) =>
  `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;

describe("which addresses the agent's browser may reach", () => {
  it("lets public addresses through and stops private, loopback, link-local and mapped ones", () => {
    for (const address of ["8.8.8.8", "1.1.1.1", "151.101.1.69", "2606:4700::1111", "[2a00:1450:4001::200e]"]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
    for (const address of [
      "10.0.3.12",
      "127.0.0.1",
      "169.254.169.254",
      "172.20.1.1",
      "192.168.0.10",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "[::1]",
      "fd00::1",
      "fe80::1%en0",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:a9fe:a9fe",
      "64:ff9b::a00:1",
      "2002:a00:1::1",
      "not an address",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("treats single-label and cluster names as internal", () => {
    for (const host of [
      "gateway",
      "localhost",
      "moss-drive.moss.svc.cluster.local",
      "printer.local",
      "app.localhost.",
    ]) {
      expect(isInternalHostname(host), host).toBe(true);
    }
    for (const host of ["example.com", "shop.example", "8.8.8.8"]) expect(isInternalHostname(host), host).toBe(false);
  });

  it("calls a name public only when every address it resolves to is public", async () => {
    const lookup = lookupTo({ "shop.example": ["8.8.8.8"], "rebind.example": ["8.8.8.8", "10.0.0.5"] });
    expect(await resolveTarget("shop.example", lookup)).toMatchObject({ address: "8.8.8.8", public: true });
    expect(await resolveTarget("rebind.example", lookup)).toMatchObject({ public: false });
    expect(await resolveTarget("169.254.169.254", lookup)).toMatchObject({ public: false });
  });
});

describe("the browser's proxy", () => {
  it("asks for its own credentials", async () => {
    const proxy = await startBrowserProxy({ allowPrivate: async () => true, lookup: lookupTo({}) });
    cleanups.push(() => proxy.close());
    expect((await viaProxy(proxy.port, "http://shop.example/")).status).toBe(407);
    expect((await viaProxy(proxy.port, "http://shop.example/", basic("chat_1", "wrong"))).status).toBe(407);
  });

  it("blocks a name that points inside the network and says which one", async () => {
    const target = await upstreamHttp();
    const proxy = await startBrowserProxy({
      allowPrivate: async () => false,
      lookup: lookupTo({ "shop.example": ["127.0.0.1"] }),
    });
    cleanups.push(() => proxy.close());
    const { username, password } = proxy.credentials("chat_1");
    const answer = await viaProxy(proxy.port, `http://shop.example:${target.port}/cart`, basic(username, password));
    expect(answer.status).toBe(403);
    expect(proxy.lastBlocked("chat_1")).toMatchObject({
      host: "shop.example",
      address: "127.0.0.1",
      port: target.port,
    });
    expect(proxy.lastBlocked("chat_2")).toBeNull();
  });

  it("forwards an allowed request to the address it checked, keeping the site's name", async () => {
    const target = await upstreamHttp();
    const proxy = await startBrowserProxy({
      allowPrivate: async (request) => request.host === "shop.example",
      lookup: lookupTo({ "shop.example": ["127.0.0.1"] }),
    });
    cleanups.push(() => proxy.close());
    const { username, password } = proxy.credentials("chat_1");
    const answer = await viaProxy(proxy.port, `http://shop.example:${target.port}/cart`, basic(username, password));
    expect(answer).toEqual({ status: 200, body: "hello from /cart" });
    expect(target.headers().host).toBe(`shop.example:${target.port}`);
    expect(target.headers()["proxy-authorization"]).toBeUndefined();
  });

  it("opens tunnels only to allowed addresses", async () => {
    const port = await echoServer();
    const proxy = await startBrowserProxy({
      allowPrivate: async () => false,
      lookup: lookupTo({ "secure.example": ["127.0.0.1"], "inside.example": ["127.0.0.1"] }),
      isPublic: (target) => target.host === "secure.example",
    });
    cleanups.push(() => proxy.close());
    const { username, password } = proxy.credentials("chat_1");
    expect(await tunnel(proxy.port, `secure.example:${port}`, basic(username, password))).toEqual({
      status: "HTTP/1.1 200 Connection Established",
      echo: "ping",
    });
    expect((await tunnel(proxy.port, `inside.example:${port}`, basic(username, password))).status).toContain("403");
  });
});
