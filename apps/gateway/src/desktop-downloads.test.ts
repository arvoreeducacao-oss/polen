import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createDesktopDownloads, httpsLocation, type InstallerLookup } from "./desktop-downloads.ts";

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const signedUrl = "https://storage.northwind.example.com/desktop-releases/polen-win-x64.exe?signature=abc";

type Options = {
  storedInstaller?: (file: string) => Promise<InstallerLookup>;
  signedIn?: boolean;
};

async function serve(options: Options = {}) {
  const asked: string[] = [];
  const stored = options.storedInstaller;
  const route = createDesktopDownloads({
    storedInstaller: stored
      ? (file) => {
          asked.push(file);
          return stored(file);
        }
      : null,
    signedIn: async () => options.signedIn ?? true,
    signInRedirect: (_request, response, next) => {
      response.writeHead(303, { location: `/gateway/sign-in?next=${encodeURIComponent(next)}` });
      response.end();
    },
    unavailable: (_request, response, status) => {
      response.writeHead(status, { "content-type": "text/html" });
      response.end("unavailable");
    },
    securityHeaders: () => ({}),
    json: (response, status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    },
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    void route(request, response, url).then((handled) => {
      if (handled) return;
      response.writeHead(418);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, method = "GET") =>
    new Promise<{ status: number; headers: IncomingHttpHeaders }>((resolve, reject) => {
      const outgoing = httpRequest(`${origin}${path}`, { method }, (incoming) => {
        incoming.resume();
        incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers }));
      });
      outgoing.on("error", reject);
      outgoing.end();
    });
  return { get, asked };
}

const found = async (): Promise<InstallerLookup> => ({ kind: "found", location: signedUrl });

describe("downloading the desktop app through the gateway", () => {
  it("sends the person to the signed link of the installer the company keeps", async () => {
    const { get, asked } = await serve({ storedInstaller: found });

    const answer = await get("/gateway/desktop/download/polen-win-x64.exe");

    expect(answer.status).toBe(302);
    expect(answer.headers.location).toBe(signedUrl);
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(answer.headers["referrer-policy"]).toBe("no-referrer");
    expect(asked).toEqual(["polen-win-x64.exe"]);
  });

  it("without a company copy sends the person to the public release address", async () => {
    const { get } = await serve();

    const answer = await get("/gateway/desktop/download/polen-mac-arm64.dmg");

    expect(answer.status).toBe(302);
    expect(answer.headers.location).toBe(
      "https://github.com/arvoreeducacao-oss/polen/releases/latest/download/polen-mac-arm64.dmg",
    );
  });

  it("asks a person who is not signed in to sign in first, and looks nothing up", async () => {
    const { get, asked } = await serve({ storedInstaller: found, signedIn: false });

    const answer = await get("/gateway/desktop/download/polen-win-x64.exe");

    expect(answer.status).toBe(303);
    expect(answer.headers.location).toBe(
      `/gateway/sign-in?next=${encodeURIComponent("/gateway/desktop/download/polen-win-x64.exe")}`,
    );
    expect(asked).toEqual([]);
  });

  it("serves only the known installers, with GET or HEAD", async () => {
    const { get, asked } = await serve({ storedInstaller: found });

    expect((await get("/gateway/desktop/download/release.json")).status).toBe(404);
    expect((await get("/gateway/desktop/download/..%2F..%2Fetc%2Fpasswd")).status).toBe(404);
    expect((await get("/gateway/desktop/download/%E0%A4%A")).status).toBe(404);
    expect((await get("/gateway/desktop/download/polen-win-x64.exe", "POST")).status).toBe(405);
    expect((await get("/gateway/desktop/other")).status).toBe(418);
    expect(asked).toEqual([]);
  });

  it("shows the unavailable page when the installer is missing or the lookup fails", async () => {
    const missing = await serve({ storedInstaller: async () => ({ kind: "missing" }) });
    expect((await missing.get("/gateway/desktop/download/polen-win-x64.exe")).status).toBe(404);

    const failed = await serve({ storedInstaller: async () => ({ kind: "failed" }) });
    expect((await failed.get("/gateway/desktop/download/polen-win-x64.exe")).status).toBe(502);

    const thrown = await serve({ storedInstaller: () => Promise.reject(new Error("down")) });
    expect((await thrown.get("/gateway/desktop/download/polen-win-x64.exe")).status).toBe(502);
  });

  it("accepts only https links", () => {
    expect(httpsLocation(signedUrl)).toBe(signedUrl);
    expect(httpsLocation("http://storage.northwind.example.com/file")).toBeNull();
    expect(httpsLocation("javascript:alert(1)")).toBeNull();
    expect(httpsLocation(null)).toBeNull();
  });
});
