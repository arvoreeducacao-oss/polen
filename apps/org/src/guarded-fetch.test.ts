import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AddressRefusedOnConnect, guardedFetch } from "./guarded-fetch.ts";
import { metadataAddress } from "./managed-mcp.ts";
import { assertPublicHttps, privateAddress, type HostLookup } from "./upstream.ts";

let server: Server;
let port = 0;
const seen: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push(`${request.headers.host ?? ""}${request.url ?? ""}`);
    if (request.url === "/moved") {
      response.writeHead(302, { location: "/elsewhere" }).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  seen.length = 0;
});

const answers =
  (...rounds: string[][]): HostLookup =>
  async () =>
    rounds.shift() ?? [];

async function refusal(promise: Promise<Response>): Promise<unknown> {
  const error = await promise.then(
    () => null,
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(Error);
  return error instanceof TypeError && error.cause ? error.cause : error;
}

describe("the fetch that checks the address it connects to", () => {
  it("connects to the address the lookup gave, keeping the name", async () => {
    const send = guardedFetch({ lookup: answers(["127.0.0.1"]), refused: metadataAddress });
    const response = await send(`http://tools.northwind.example.com:${port}/mcp`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(seen).toEqual([`tools.northwind.example.com:${port}/mcp`]);
  });

  it("refuses a name that resolves to a refused address when it connects", async () => {
    const send = guardedFetch({ lookup: answers(["203.0.113.10", "127.0.0.1"]), refused: privateAddress });
    expect(await refusal(send(`http://models.northwind.example.com:${port}/v1/models`))).toBeInstanceOf(
      AddressRefusedOnConnect,
    );
    expect(seen).toEqual([]);
  });

  it("checks again when it connects, after an earlier check passed", async () => {
    const lookup = answers(["203.0.113.10"], ["127.0.0.1"]);
    await expect(assertPublicHttps("https://models.northwind.example.com/v1", lookup)).resolves.toBeUndefined();
    const send = guardedFetch({ lookup, refused: privateAddress });
    expect(await refusal(send(`http://models.northwind.example.com:${port}/v1/models`))).toBeInstanceOf(
      AddressRefusedOnConnect,
    );
    expect(seen).toEqual([]);
  });

  it("refuses a refused address written in the address itself", async () => {
    const send = guardedFetch({ lookup: answers(), refused: privateAddress });
    await expect(send(`http://127.0.0.1:${port}/v1/models`)).rejects.toBeInstanceOf(AddressRefusedOnConnect);
    await expect(send(`http://[::ffff:127.0.0.1]:${port}/v1/models`)).rejects.toBeInstanceOf(AddressRefusedOnConnect);
    expect(seen).toEqual([]);
  });

  it("refuses a name with no address", async () => {
    const send = guardedFetch({ lookup: answers([]), refused: metadataAddress });
    expect(await refusal(send(`http://tools.northwind.example.com:${port}/mcp`))).toBeInstanceOf(
      AddressRefusedOnConnect,
    );
  });

  it("never follows a redirect, whatever the caller asks", async () => {
    const send = guardedFetch({ lookup: answers(["127.0.0.1"]), refused: metadataAddress });
    await expect(send(`http://tools.northwind.example.com:${port}/moved`, { redirect: "follow" })).rejects.toThrow();
    expect(seen).toEqual([`tools.northwind.example.com:${port}/moved`]);
  });
});
