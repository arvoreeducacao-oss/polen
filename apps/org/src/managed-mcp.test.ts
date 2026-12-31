import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { describe, expect, it, onTestFinished } from "vitest";
import { callManagedTool, formatManagedResult, managedServerHeaders } from "./managed-mcp.ts";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]).toString("base64");

describe("results of a company connector", () => {
  it("send the images the connector returned, checked by their bytes, next to the text", () => {
    expect(
      formatManagedResult({
        content: [
          { type: "text", text: "Two photos of the visit." },
          { type: "image", data: jpeg, mimeType: "image/png" },
          { type: "image", data: "bm90IGFuIGltYWdlIGF0IGFsbA==", mimeType: "image/png" },
        ],
      }),
    ).toEqual({
      output:
        "Two photos of the visit.\n\n[Image attached to this result.]\n\n[An image in a format the model cannot see.]",
      isError: false,
      images: [{ mime: "image/jpeg", base64: jpeg }],
    });
  });

  it("send at most five images and say how many were left out", () => {
    const result = formatManagedResult({
      content: Array.from({ length: 7 }, () => ({ type: "image", data: jpeg, mimeType: "image/jpeg" })),
    });
    expect(result.images).toHaveLength(5);
    expect(result.output.endsWith("[2 more images were left out: a tool result shows up to 5.]")).toBe(true);
  });
});

describe("a file returned by a company connector", () => {
  async function callExport(bytes: Buffer) {
    const http = createServer(async (request, response) => {
      const mcp = new McpServer({ name: "warehouse", version: "1.0.0" });
      mcp.registerTool("export", {}, () => ({
        content: [
          { type: "text", text: "sales.csv" },
          {
            type: "resource",
            resource: { uri: "warehouse://exports/sales.csv", mimeType: "text/csv", blob: bytes.toString("base64") },
          },
        ],
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await mcp.connect(transport);
      await transport.handleRequest(request, response);
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => {
      http.closeAllConnections();
      http.close();
    });
    const { port } = http.address() as AddressInfo;
    return callManagedTool({ url: new URL(`http://127.0.0.1:${port}/mcp`), bearer: "token", fetch }, "export", {});
  }

  it("reaches the person's computer whole when it is larger than what an app may keep", async () => {
    const bytes = Buffer.alloc(9_000_000, "north,120\n");
    const answer = await callExport(bytes);
    expect(answer.isError).toBe(false);
    expect(answer.output).toBe("sales.csv\n\n[resource] warehouse://exports/sales.csv");
    const file = answer.result?.content[1] as { resource: { blob: string } };
    expect(file.resource.blob.length).toBe(Math.ceil(bytes.length / 3) * 4);
  });

  it("is refused when it passes the limit for connector files", async () => {
    const answer = await callExport(Buffer.alloc(23_000_000, "north,120\n"));
    expect(answer.result?.isError).toBe(true);
  });
});

describe("headers sent to a company connector", () => {
  const server = { url: new URL("http://tools.internal/mcp"), bearer: "token", fetch };

  it("send only the bearer when the connector has no service key", () => {
    expect(managedServerHeaders(server)).toEqual({ Authorization: "Bearer token" });
  });

  it("send the service key next to the Pólen identity when the connector has one", () => {
    expect(managedServerHeaders({ ...server, serviceKey: "key" })).toEqual({
      Authorization: "Bearer token",
      "X-Connector-Key": "key",
    });
  });
});
