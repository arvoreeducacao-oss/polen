import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { drainServer } from "./drain.ts";

const servers: Server[] = [];

async function listening() {
  const open: ServerResponse[] = [];
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    if (request.url === "/quick") {
      response.end("done");
      return;
    }
    response.write("data: one\n\n");
    open.push(response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, open, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.close();
    server.closeAllConnections();
  }
});

describe("drainServer", () => {
  it("lets an answer that is still being written reach its end, and takes no new request", async () => {
    const { server, open, url } = await listening();
    const answer = await fetch(url);
    let drained = false;
    const drain = drainServer(server, 5_000).then(() => {
      drained = true;
    });

    await expect(fetch(url, { headers: { connection: "close" } })).rejects.toThrow();
    expect(drained).toBe(false);

    open[0]?.end("data: two\n\n");
    expect(await answer.text()).toBe("data: one\n\ndata: two\n\n");
    await drain;
    expect(drained).toBe(true);
  });

  it("stops at once when only an idle connection is left", async () => {
    const { server, url } = await listening();
    await (await fetch(`${url}/quick`)).text();
    const started = Date.now();
    await drainServer(server, 5_000);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it("cuts an answer that never ends once the limit passes", async () => {
    const { server, url } = await listening();
    const answer = await fetch(url);
    await drainServer(server, 200);
    await expect(answer.text()).rejects.toThrow();
  });
});
