import { describe, expect, it } from "vitest";
import type { ManagedConnectorLiveTool, MyCompany, MyManagedConnector } from "@polen/shared";
import { openDatabase } from "../../../db/client.ts";
import { connectorAccess } from "./app-access.ts";
import { connectorReads } from "./connector-reads.ts";
import { ConnectorStore, type StoredTool } from "./store.ts";

const stored = (name: string, readOnly: boolean): StoredTool => ({
  name,
  title: null,
  description: "",
  inputSchema: {},
  readOnly,
  destructive: false,
});

const companyTool = (name: string, readOnly: boolean): ManagedConnectorLiveTool => ({
  name,
  title: null,
  description: "",
  inputSchema: {},
  readOnly,
  destructive: false,
  writes: "ask",
});

const signal = new AbortController().signal;

async function setup(
  chosen: string[] | null = null,
  more: Partial<MyManagedConnector>[] = [],
  widgetToolReads: (id: string, tool: string) => Promise<boolean> = async () => false,
) {
  const { db } = await openDatabase({ memory: true });
  const store = new ConnectorStore(db);
  const called: string[] = [];
  const add = async (name: string) => {
    const row = await store.create({
      name,
      transport: "http",
      url: "https://mcp.northwind.example/mcp",
      command: null,
      args: [],
      envNames: [],
      catalogId: null,
    });
    await store.update(row.id, {
      status: "ready",
      toolsJson: JSON.stringify([stored("list_tasks", true), stored("add_task", false)]),
    });
    return row;
  };
  const company = {
    connectors: {
      managed: [
        { id: "con_hub1", name: "Company Hub", url: null, catalogId: null, identity: "shared", tools: {} },
        ...more,
      ],
    },
  } as unknown as MyCompany;
  const reads = connectorReads({
    store,
    access: connectorAccess({
      store,
      manager: {
        callTool: async (row, tool) => {
          called.push(`${row.id}:${tool}`);
          return { output: "own", isError: false };
        },
      },
      approvals: { companyRequires: async () => false },
    }),
    managed: {
      listed: async () => [companyTool("search_customers", true), companyTool("create_ticket", false)],
      call: async (id, tool) => {
        called.push(`${id}:${tool}`);
        return { output: "company", isError: false };
      },
    },
    company: async () => company,
    widgetToolReads,
    chosenIn: async () => chosen,
  });
  return { store, add, reads, called };
}

describe("connector reads", () => {
  it("find the person's connector by the name the model sees and read through it", async () => {
    const { add, reads, called } = await setup();
    const row = await add("Northwind Tasks");
    const found = await reads.find("conv_1", "northwind_tasks__list_tasks");
    expect(found).toEqual({
      tool: {
        place: "own",
        connectorId: row.id,
        connectorName: "Northwind Tasks",
        tool: "list_tasks",
        feedsWidgets: null,
      },
    });
    if (!("tool" in found)) throw new Error("not found");
    expect(await reads.read(found.tool, {}, signal)).toEqual({ output: "own", isError: false, needsAuth: false });
    expect(called).toEqual([`${row.id}:list_tasks`]);
  });

  it("say which company connector fills a widget with what the person reads after signing in", async () => {
    const tasks: Partial<MyManagedConnector> = {
      id: "con_tasks",
      name: "Tasks",
      url: "https://mcp.northwind.example/mcp",
      catalogId: null,
      identity: "person",
      tools: {},
    };
    for (const feedsWidgets of [true, false]) {
      const { add, reads } = await setup(null, [{ ...tasks, feedsWidgets }]);
      await add("Tasks");
      expect(await reads.find("conv_1", "tasks__list_tasks")).toMatchObject({
        tool: { place: "own", feedsWidgets: feedsWidgets ? "con_tasks" : null },
      });
    }
  });

  it("trust the company on a tool that was kept as one that changes things before the app marked it as a read", async () => {
    const tasks: Partial<MyManagedConnector> = {
      id: "con_tasks",
      name: "Tasks",
      url: "https://mcp.northwind.example/mcp",
      catalogId: null,
      identity: "person",
      tools: {},
    };
    const asked: string[] = [];
    const answers = (reads: boolean) => async (id: string, tool: string) => {
      asked.push(`${id}:${tool}`);
      return reads;
    };
    const feeding = await setup(null, [{ ...tasks, feedsWidgets: true }], answers(true));
    const row = await feeding.add("Tasks");
    expect(await feeding.reads.find("conv_1", "tasks__add_task")).toMatchObject({
      tool: { place: "own", tool: "add_task", feedsWidgets: "con_tasks" },
    });
    expect(asked).toEqual(["con_tasks:add_task"]);
    await feeding.store.setRule(row.id, "add_task", "ask");
    expect(await feeding.reads.find("conv_1", "tasks__add_task")).toEqual({ refused: "asks" });
    await feeding.store.setRule(row.id, "add_task", "never");
    expect(await feeding.reads.find("conv_1", "tasks__add_task")).toEqual({ refused: "unknown" });

    for (const other of [
      await setup(null, [{ ...tasks, feedsWidgets: true }], answers(false)),
      await setup(null, [{ ...tasks, feedsWidgets: true }], async () => Promise.reject(new Error("offline"))),
      await setup(null, [tasks], answers(true)),
    ]) {
      await other.add("Tasks");
      expect(await other.reads.find("conv_1", "tasks__add_task")).toEqual({ refused: "changes" });
    }
  });

  it("find a second connector with the same name by its longer prefix", async () => {
    const { add, reads } = await setup();
    await add("Tasks");
    const second = await add("Tasks");
    expect(await reads.find("conv_1", `tasks_${second.id.slice(-4)}__list_tasks`)).toMatchObject({
      tool: { connectorId: second.id },
    });
  });

  it("refuse tools that change things, that ask the person or that are off", async () => {
    const { add, store, reads } = await setup();
    const row = await add("Tasks");
    expect(await reads.find("conv_1", "tasks__add_task")).toEqual({ refused: "changes" });
    await store.setRule(row.id, "list_tasks", "ask");
    expect(await reads.find("conv_1", "tasks__list_tasks")).toEqual({ refused: "asks" });
    await store.setRule(row.id, "list_tasks", "never");
    expect(await reads.find("conv_1", "tasks__list_tasks")).toEqual({ refused: "unknown" });
  });

  it("read the connectors the company calls for the person", async () => {
    const { reads, called } = await setup();
    const found = await reads.find("conv_1", "company_hub__search_customers");
    expect(found).toMatchObject({
      tool: { place: "company", connectorId: "con_hub1", tool: "search_customers", feedsWidgets: "con_hub1" },
    });
    if (!("tool" in found)) throw new Error("not found");
    expect((await reads.read(found.tool, {}, signal)).output).toBe("company");
    expect(called).toEqual(["con_hub1:search_customers"]);
    expect(await reads.find("conv_1", "company_hub__create_ticket")).toEqual({ refused: "changes" });
  });

  it("keep to the connectors the project chose", async () => {
    const { add, reads } = await setup([]);
    await add("Tasks");
    expect(await reads.find("conv_1", "tasks__list_tasks")).toEqual({ refused: "unknown" });
    expect(await reads.find("conv_1", "company_hub__search_customers")).toEqual({ refused: "unknown" });
  });
});
