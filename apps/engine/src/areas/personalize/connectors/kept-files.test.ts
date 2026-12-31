import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultCompanyPolicies, type AttachmentPart } from "@polen/shared";
import { ApprovalService } from "../../../approvals/service.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { keepResultFiles, savedFileNote, type ConnectorFileStore } from "./kept-files.ts";
import { ConnectorManager, formatToolResult } from "./manager.ts";
import { PendingSignIns } from "./oauth.ts";
import { ConnectorStore } from "./store.ts";
import { connectorContributor } from "./tools.ts";

const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const workbookBytes = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(36_000, 9)]);
const workbookBase64 = workbookBytes.toString("base64");
const download = { id: "file-northwind-q3", title: "Q3 pipeline", mimeType: xlsxMime, content: workbookBase64 };
const driveResult = {
  content: [{ type: "text" as const, text: JSON.stringify(download) }],
  structuredContent: download,
};

function fakeStore(options: { fails?: boolean } = {}) {
  const saved: { name: string; mime: string; bytes: Uint8Array; conversationId: string }[] = [];
  const store: ConnectorFileStore = {
    save: async (input) => {
      if (options.fails) throw new Error("disk full");
      saved.push(input);
      return { id: `file_${saved.length}`, name: input.name, mime: input.mime, size: input.bytes.byteLength };
    },
  };
  return { store, saved };
}

describe("keepResultFiles", () => {
  it("saves the file as an attachment and gives the model a note instead of the bytes", async () => {
    const { store, saved } = fakeStore();
    const reported: [string, AttachmentPart][] = [];
    const kept = await keepResultFiles({
      result: driveResult,
      conversationId: "chat_northwind",
      store,
      saved: async (conversationId, part) => reported.push([conversationId, part]),
    });
    const part: AttachmentPart = {
      type: "attachment",
      fileId: "file_1",
      name: "Q3 pipeline.xlsx",
      mime: xlsxMime,
      size: workbookBytes.byteLength,
      origin: "connector",
    };
    expect(kept.parts).toEqual([part]);
    expect(reported).toEqual([["chat_northwind", part]]);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: "Q3 pipeline.xlsx", mime: xlsxMime, conversationId: "chat_northwind" });
    expect(Buffer.from(saved[0]!.bytes)).toEqual(workbookBytes);

    const output = formatToolResult(kept.result).output;
    expect(output).not.toContain(workbookBase64.slice(0, 100));
    expect(JSON.stringify(kept.result)).not.toContain(workbookBase64.slice(0, 100));
    expect(JSON.parse(output)).toEqual({ ...download, content: savedFileNote(part) });
    const note = savedFileNote(part);
    expect(note).toContain('"Q3 pipeline.xlsx" (35.2 KB, application/vnd.openxmlformats');
    expect(note).toContain('import_spreadsheet with file "Q3 pipeline.xlsx" opens it as a spreadsheet');
    expect(note).toContain("input/Q3 pipeline.xlsx");
    expect(note).not.toContain("run_python");
  });

  it("shows a photo it saved to the model as an image, and only photos", async () => {
    const { store } = fakeStore();
    const photoBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4_000, 7)]);
    const photo = { id: "file-visit", title: "Visit", mimeType: "image/jpeg", content: photoBytes.toString("base64") };
    const kept = await keepResultFiles({
      result: { content: [{ type: "text", text: JSON.stringify(photo) }, ...driveResult.content] },
      conversationId: "chat_1",
      store,
    });
    expect(kept.parts.map((part) => part.name)).toEqual(["Visit.jpg", "Q3 pipeline.xlsx"]);
    expect(kept.images).toEqual([{ mime: "image/jpeg", base64: photoBytes.toString("base64") }]);
    const output = formatToolResult(kept.result).output;
    expect(output).toContain('Visit.jpg\\" (3.9 KB, image/jpeg). The image itself is attached to this result.');
    expect(output).toContain("spreadsheetml.sheet). Its bytes are not shown here.");
    expect(output).not.toContain(photoBytes.toString("base64").slice(0, 100));
  });

  it("keeps a file over the limit out of the conversation and says so", async () => {
    const { store, saved } = fakeStore();
    const kept = await keepResultFiles({ result: driveResult, conversationId: "chat_1", store, maxBytes: 10_000 });
    expect(saved).toEqual([]);
    expect(kept.parts).toEqual([]);
    const output = formatToolResult(kept.result).output;
    expect(output).toContain("over the 9.8 KB limit for attachments");
    expect(output).not.toContain(workbookBase64.slice(0, 100));
  });

  it("never passes the bytes on when saving fails", async () => {
    const { store } = fakeStore({ fails: true });
    const kept = await keepResultFiles({ result: driveResult, conversationId: "chat_1", store });
    expect(kept.parts).toEqual([]);
    const output = formatToolResult(kept.result).output;
    expect(output).toContain("could not be saved");
    expect(output).not.toContain(workbookBase64.slice(0, 100));
  });

  it("returns a result with no file as it was", async () => {
    const { store, saved } = fakeStore();
    const result = { content: [{ type: "text", text: '{"id":"a1","name":"Lumen","mimeType":"text/plain"}' }] };
    const kept = await keepResultFiles({ result, conversationId: "chat_1", store });
    expect(kept).toEqual({ result, parts: [], images: [] });
    expect(saved).toEqual([]);
  });

  it("names the tools that open each kind of file", () => {
    const csv = savedFileNote({ name: "leads.csv", mime: "text/csv", size: 2048 });
    expect(csv).toContain("import_spreadsheet");
    expect(csv).toContain("run_python reads it at /data/leads.csv");
    const pdf = savedFileNote({ name: "report.pdf", mime: "application/pdf", size: 900 });
    expect(pdf).not.toContain("import_spreadsheet");
    expect(pdf).toContain("(900 bytes, application/pdf)");
    expect(pdf).toContain("start_code_work");
  });
});

describe("a connector tool that returns a file", () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    server = createServer(async (request, response) => {
      const mcp = new McpServer({ name: "northwind-drive", version: "1.0.0" });
      mcp.registerTool(
        "download_file_content",
        { description: "Download a file.", annotations: { readOnlyHint: true } },
        async () => driveResult,
      );
      mcp.registerTool(
        "export_report",
        { description: "Export the report as PDF.", annotations: { readOnlyHint: true } },
        async () => ({
          content: [
            {
              type: "resource",
              resource: { uri: "northwind://reports/q3.pdf", mimeType: "application/pdf", blob: "JVBERi0xLjcK" },
            },
          ],
        }),
      );
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      response.on("close", () => void transport.close());
      await mcp.connect(transport);
      let body = "";
      for await (const chunk of request) body += chunk;
      await transport.handleRequest(request, response, body ? JSON.parse(body) : undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });

  afterAll(() => {
    server.close();
  });

  it("becomes an attachment of the conversation and the model and the step never see the bytes", async () => {
    const { db } = await openDatabase({ memory: true });
    const store = new ConnectorStore(db);
    const manager = new ConnectorManager({
      store,
      keys: new MemoryKeyStore(),
      mode: "local",
      pending: new PendingSignIns(),
    });
    const approvals = new ApprovalService({ db, hub: new StreamHub(), policies: async () => defaultCompanyPolicies });
    const files = fakeStore();
    const contributor = connectorContributor({
      store,
      manager,
      approvals,
      company: async () => null,
      files: files.store,
    });
    const row = await store.create({
      name: "Northwind Drive",
      transport: "http",
      url,
      command: null,
      args: [],
      envNames: [],
      catalogId: null,
    });
    expect((await manager.connect(row)).status).toBe("ready");
    const { tools } = await contributor("chat_1", { webSearch: false, research: false });
    const signal = new AbortController().signal;

    const downloadTool = tools.find((tool) => tool.definition.name === "northwind_drive__download_file_content");
    const downloaded = await downloadTool!.run({ fileId: "file-northwind-q3" }, { conversationId: "chat_1", signal });
    expect(downloaded.isError).toBe(false);
    expect(downloaded.output).not.toContain(workbookBase64.slice(0, 100));
    expect(downloaded.output).toContain("File saved as an attachment of this conversation");
    expect(downloaded.parts).toEqual([
      {
        type: "attachment",
        fileId: "file_1",
        name: "Q3 pipeline.xlsx",
        mime: xlsxMime,
        size: workbookBytes.byteLength,
        origin: "connector",
      },
    ]);

    const exportTool = tools.find((tool) => tool.definition.name === "northwind_drive__export_report");
    const exported = await exportTool!.run({}, { conversationId: "chat_1", signal });
    expect(exported.output).toContain('"q3.pdf" (9 bytes, application/pdf)');
    expect(exported.parts).toMatchObject([{ fileId: "file_2", name: "q3.pdf", origin: "connector" }]);
    expect(Buffer.from(files.saved[1]!.bytes).toString()).toBe("%PDF-1.7\n");
    await manager.closeAll();
  });
});
