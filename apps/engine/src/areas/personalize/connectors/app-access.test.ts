import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../db/client.ts";
import { connectorAccess } from "./app-access.ts";
import { ConnectorStore, type StoredTool } from "./store.ts";

const tools: StoredTool[] = [
  {
    name: "list_requests",
    title: "List requests",
    description: "",
    inputSchema: {},
    readOnly: true,
    destructive: false,
  },
  { name: "assign_request", title: null, description: "", inputSchema: {}, readOnly: false, destructive: false },
  { name: "close_all", title: null, description: "", inputSchema: {}, readOnly: false, destructive: true },
];

async function setup(options: { sendMessages?: boolean } = {}) {
  const { db } = await openDatabase({ memory: true });
  const store = new ConnectorStore(db);
  const add = async (name: string, catalogId: string | null = null) => {
    const row = await store.create({
      name,
      transport: "http",
      url: "https://mcp.northwind.example/mcp",
      command: null,
      args: [],
      envNames: [],
      catalogId,
    });
    await store.update(row.id, { status: "ready", toolsJson: JSON.stringify(tools) });
    return row;
  };
  const called: { connectorId: string; tool: string }[] = [];
  const access = connectorAccess({
    store,
    manager: {
      callTool: async (row, tool) => {
        called.push({ connectorId: row.id, tool });
        return { output: "ok", isError: false };
      },
    },
    approvals: { companyRequires: async () => options.sendMessages === true },
  });
  return { store, add, access, called };
}

describe("connector access for apps", () => {
  it("find a connector by id, catalog id or the prefix the model sees", async () => {
    const { add, access } = await setup();
    const row = await add("Northwind Requests", "requests");
    expect((await access.resolve(row.id, "list_requests"))?.connectorId).toBe(row.id);
    expect((await access.resolve("requests", "list_requests"))?.connectorId).toBe(row.id);
    expect((await access.resolve("northwind_requests", "list_requests"))?.connectorId).toBe(row.id);
    expect(await access.resolve("northwind_requests", "missing_tool")).toBeNull();
    expect(await access.resolve("other", "list_requests")).toBeNull();
  });

  it("refuse a name two connectors share and connectors that are off", async () => {
    const { add, store, access } = await setup();
    await add("Requests");
    const second = await add("Requests");
    expect(await access.resolve("requests", "list_requests")).toBeNull();
    await store.update(second.id, { enabled: false });
    expect(await access.resolve(second.id, "list_requests")).toBeNull();
  });

  it("report reads, writes, the person's rules and the company's ask", async () => {
    const { add, store, access } = await setup();
    const row = await add("Requests");
    expect(await access.resolve(row.id, "list_requests")).toMatchObject({
      label: "Requests · List requests",
      reads: true,
      blocked: false,
      asks: false,
      company: null,
      person: null,
    });
    expect(await access.resolve(row.id, "assign_request")).toMatchObject({ reads: false, asks: true, person: null });
    expect(await access.resolve(row.id, "close_all")).toMatchObject({ destructive: true });
    await store.setRule(row.id, "assign_request", "allow");
    expect(await access.resolve(row.id, "assign_request")).toMatchObject({
      reads: false,
      asks: false,
      person: "allow",
    });
    await store.setRule(row.id, "list_requests", "never");
    expect(await access.resolve(row.id, "list_requests")).toMatchObject({ blocked: true });
    const strict = await setup({ sendMessages: true });
    const strictRow = await strict.add("Requests");
    expect(await strict.access.resolve(strictRow.id, "assign_request")).toMatchObject({ asks: true, company: "ask" });
    expect(await strict.access.resolve(strictRow.id, "list_requests")).toMatchObject({ asks: false, company: null });
    await strict.store.setRule(strictRow.id, "assign_request", "allow");
    expect(await strict.access.resolve(strictRow.id, "assign_request")).toMatchObject({
      asks: true,
      company: "ask",
      person: "allow",
    });
  });

  it("call the tool on the resolved connector", async () => {
    const { add, access, called } = await setup();
    const row = await add("Requests");
    const outcome = await access.call(row.id, "list_requests", {}, new AbortController().signal);
    expect(outcome).toEqual({ output: "ok", isError: false, needsAuth: false });
    expect(called).toEqual([{ connectorId: row.id, tool: "list_requests" }]);
    expect((await access.call("mcp_missing", "list_requests", {}, new AbortController().signal)).isError).toBe(true);
  });
});
