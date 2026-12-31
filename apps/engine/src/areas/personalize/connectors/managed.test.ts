import { describe, expect, it, vi } from "vitest";
import {
  defaultCompanyPolicies,
  type Approval,
  type ManagedConnectorLiveTool,
  type MyCompany,
  type MyManagedConnector,
  type McpCallResult,
} from "@polen/shared";
import { ApprovalService } from "../../../approvals/service.ts";
import { StreamHub } from "../../../chat/stream-hub.ts";
import { openDatabase } from "../../../db/client.ts";
import { MemoryKeyStore } from "../../../keystore/key-store.ts";
import { ProjectSettingsStore } from "../projects/store.ts";
import { ConnectorManager } from "./manager.ts";
import { ManagedConnectorTools, provisionCompanyRows } from "./managed.ts";
import { PendingSignIns } from "./oauth.ts";
import { connectorRoutes } from "./routes.ts";
import { ConnectorStore } from "./store.ts";
import { connectorContributor } from "./tools.ts";

const turnRequest = { webSearch: false, research: false };

function companyWith(managed: MyManagedConnector[]): MyCompany {
  return {
    version: "v1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
    connections: [],
    limit: {
      spentMicros: 0,
      limitMicros: null,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies: defaultCompanyPolicies,
    connectors: {
      allowed: managed.map((entry) => ({ id: entry.id, writes: "ask" as const, url: entry.url })),
      custom: "blocked",
      managed,
    },
    skills: [],
    ownSkills: true,
  };
}

const hub: MyManagedConnector = {
  id: "address-0123456789abcdef",
  name: "Northwind Hub",
  url: "http://hub.northwind.svc:8080/mcp",
  catalogId: null,
  identity: "polen",
  tools: { create_ticket: "ask", refund_invoice: "never", tag_customer: "allowed" },
};

const linear: MyManagedConnector = {
  id: "linear",
  name: "Linear",
  url: null,
  catalogId: "linear",
  identity: "person",
  tools: { create_issue: "ask" },
};

const liveTool = (name: string, readOnly: boolean, writes: ManagedConnectorLiveTool["writes"]) => ({
  name,
  title: null,
  description: `${name} in the hub.`,
  inputSchema: { type: "object", properties: {} },
  readOnly,
  destructive: false,
  writes,
});

async function setup(company: MyCompany | null, autonomous = false) {
  const { db } = await openDatabase({ memory: true });
  const keys = new MemoryKeyStore();
  const store = new ConnectorStore(db);
  const pending = new PendingSignIns();
  const manager = new ConnectorManager({ store, keys, mode: "local", pending });
  const approvals = new ApprovalService({ db, hub: new StreamHub(), autonomous: async () => autonomous });
  const calls: { id: string; tool: string; args: Record<string, unknown> }[] = [];
  let listed = 0;
  const managed = new ManagedConnectorTools({
    approvals,
    autonomous: async () => autonomous,
    gateway: {
      tools: async () => {
        listed += 1;
        return [
          liveTool("search_customers", true, "allowed"),
          liveTool("create_ticket", false, "ask"),
          liveTool("refund_invoice", false, "never"),
          liveTool("tag_customer", false, "allowed"),
          ...(autonomous
            ? [
                { ...liveTool("export_orders", false, "allowed"), reviewPending: true },
                liveTool("list_orders", true, "never"),
                liveTool("update_order", false, "ask"),
              ]
            : []),
        ];
      },
      call: async (id, tool, args) => {
        calls.push({ id, tool, args });
        return { output: `${tool} done`, isError: false };
      },
    },
  });
  const source = async () => company;
  const contributor = connectorContributor({ store, manager, approvals, company: source, managed });
  const routes = connectorRoutes({
    store,
    manager,
    projects: new ProjectSettingsStore(db),
    keys,
    pending,
    mode: "local",
    fallbackOrigin: () => "http://127.0.0.1:0",
    company: source,
  });
  return { store, manager, approvals, contributor, routes, calls, listedCount: () => listed };
}

describe("connectors the company calls for the person", () => {
  it("offers the company's tools without the ones set to never, and calls them through the company", async () => {
    const { contributor, approvals, calls, listedCount } = await setup(companyWith([hub]));
    const { tools, instructions } = await contributor("chat_1", turnRequest);
    expect(tools.map((tool) => tool.definition.name)).toEqual([
      "northwind_hub__search_customers",
      "northwind_hub__create_ticket",
      "northwind_hub__tag_customer",
    ]);
    expect(instructions.join(" ")).toContain("Northwind Hub");

    const signal = new AbortController().signal;
    const search = tools.find((tool) => tool.definition.name === "northwind_hub__search_customers")!;
    expect(await search.run({ query: "Lumen" }, { conversationId: "chat_1", signal })).toEqual({
      output: "search_customers done",
      isError: false,
    });
    expect(calls).toEqual([{ id: hub.id, tool: "search_customers", args: { query: "Lumen" } }]);

    const asked: Approval[] = [];
    approvals.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push(approval);
      setTimeout(() => void approvals.decide(approval.id, "deny"), 0);
    });
    const create = tools.find((tool) => tool.definition.name === "northwind_hub__create_ticket")!;
    expect((await create.run({}, { conversationId: "chat_1", signal })).isError).toBe(true);
    expect(asked.map((approval) => approval.title)).toEqual(["Northwind Hub · create ticket"]);
    expect(calls).toHaveLength(1);

    await contributor("chat_2", turnRequest);
    expect(listedCount()).toBe(1);
  });

  it("gives an agent only the tools that are allowed, and never waits for an approval", async () => {
    const { contributor, approvals, calls } = await setup({ ...companyWith([hub]), autonomous: true }, true);
    const { tools } = await contributor("chat_1", turnRequest);
    expect(tools.map((tool) => tool.definition.name)).toEqual([
      "northwind_hub__search_customers",
      "northwind_hub__tag_customer",
    ]);
    const asked: Approval[] = [];
    approvals.onChange((approval) => asked.push(approval));
    const signal = new AbortController().signal;
    const tag = tools.find((tool) => tool.definition.name === "northwind_hub__tag_customer")!;
    expect(await tag.run({}, { conversationId: "chat_1", signal })).toEqual({
      output: "tag_customer done",
      isError: false,
    });
    expect(calls).toEqual([{ id: hub.id, tool: "tag_customer", args: {} }]);
    expect(asked).toEqual([]);
  });

  it("denies at once any other request that would wait for a person on an agent's computer", async () => {
    const { approvals } = await setup(null, true);
    const request = {
      conversationId: "chat_1",
      messageId: null,
      kind: "tool" as const,
      title: "Do it",
      detail: "",
      source: "test",
      scopeKey: "test:do-it",
    };
    expect(await approvals.request(request)).toBe("deny");
    expect(await approvals.request({ ...request, company: "ask" })).toBe("deny");
    expect(await approvals.request({ ...request, company: "allow" })).toBe("allow_once");
    await expect(approvals.listPending()).resolves.toEqual([]);
  });

  it("adds an app the company turned on, so the person only signs in, and keeps its writes as the company set them", async () => {
    const { store, contributor, routes } = await setup(companyWith([linear]));
    const listed = (await (await routes.request("/")).json()) as {
      connectors: { id: string; name: string; status: string; companyManaged: boolean }[];
    };
    expect(listed.connectors).toHaveLength(1);
    expect(listed.connectors[0]).toMatchObject({ name: "Linear", status: "needs_auth", companyManaged: true });
    await routes.request("/");
    expect(await store.list()).toHaveLength(1);

    const row = (await store.list())[0]!;
    expect((await routes.request(`/${row.id}`, { method: "DELETE" })).status).toBe(403);
    await store.update(row.id, {
      status: "ready",
      toolsJson: JSON.stringify(
        ["list_issues", "create_issue", "delete_issue"].map((name) => ({
          name,
          title: null,
          description: "",
          inputSchema: {},
          readOnly: name === "list_issues",
          destructive: name === "delete_issue",
        })),
      ),
    });
    const { tools } = await contributor("chat_1", turnRequest);
    expect(tools.map((tool) => tool.definition.name)).toEqual([
      "linear__list_issues",
      "linear__create_issue",
      "linear__delete_issue",
    ]);
  });

  it("offers a tool that acts on an app each person signs in to and asks until the person always allows it, when the admin never named it", async () => {
    const { store, manager, contributor, routes, approvals } = await setup(companyWith([{ ...linear, tools: {} }]));
    const sent = vi.spyOn(manager, "callTool").mockResolvedValue({ output: "sent", isError: false, needsAuth: false });
    await routes.request("/");
    const row = (await store.list())[0]!;
    await store.update(row.id, {
      status: "ready",
      toolsJson: JSON.stringify(
        ["search_messages", "send_message"].map((name) => ({
          name,
          title: null,
          description: "",
          inputSchema: {},
          readOnly: name === "search_messages",
          destructive: false,
        })),
      ),
    });
    const asked: Approval[] = [];
    let answer: "deny" | "allow_always" = "allow_always";
    approvals.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push(approval);
      setTimeout(() => void approvals.decide(approval.id, answer), 0);
    });
    const signal = new AbortController().signal;
    const sendIn = async (conversationId: string) => {
      const { tools } = await contributor(conversationId, turnRequest);
      const send = tools.find((tool) => tool.definition.name === "linear__send_message")!;
      return send.run({ text: "Hi" }, { conversationId, signal });
    };

    const { tools } = await contributor("chat_1", turnRequest);
    expect(tools.map((tool) => tool.definition.name)).toEqual(["linear__search_messages", "linear__send_message"]);

    expect(await sendIn("chat_1")).toEqual({ output: "sent", isError: false });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.alwaysAllowed).toBe(true);
    expect((await store.rules(row.id)).get("send_message")).toBe("allow");

    expect(await sendIn("chat_2")).toEqual({ output: "sent", isError: false });
    expect(asked).toHaveLength(1);

    await store.askAgain(row.id, ["send_message"]);
    answer = "deny";
    expect((await sendIn("chat_3")).isError).toBe(true);
    expect(asked).toHaveLength(2);
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("shows the company's connectors in the person's list and does nothing without a company", async () => {
    const withCompany = await setup(companyWith([hub]));
    const body = (await (await withCompany.routes.request("/")).json()) as { company: unknown[] };
    expect(body.company).toEqual([
      { id: hub.id, name: "Northwind Hub", identity: "polen", catalogId: null, url: hub.url },
    ]);

    const alone = await setup(null);
    await provisionCompanyRows(alone.store, null);
    expect(await alone.store.list()).toEqual([]);
    expect((await alone.contributor("chat_1", turnRequest)).tools.map((tool) => tool.definition.name)).toEqual([]);
  });
});

describe("the rules for a tool the company calls for the person", () => {
  async function setupRules(asksBeforeWrites: boolean) {
    const { db } = await openDatabase({ memory: true });
    const kept = new Map<string, { label: string; kind: string; conversationId: string }>();
    const approvals = new ApprovalService({
      db,
      hub: new StreamHub(),
      policies: async () => ({
        ...defaultCompanyPolicies,
        alwaysAsk: { ...defaultCompanyPolicies.alwaysAsk, sendMessages: asksBeforeWrites },
      }),
      standing: {
        has: async (subject) => kept.has(subject),
        remember: async (subject, label, kind, conversationId) =>
          void kept.set(subject, { label, kind, conversationId }),
      },
    });
    const managed = new ManagedConnectorTools({
      approvals,
      gateway: {
        tools: async () => [
          { ...liveTool("memory_search", false, "ask"), title: "Search memory", reviewPending: true },
          liveTool("create_ticket", false, "ask"),
          liveTool("tag_customer", false, "allowed"),
          liveTool("search_customers", true, "allowed"),
        ],
        call: async (_id, tool) => ({ output: `${tool} done`, isError: false }),
      },
    });
    const offered: [string, boolean, boolean][] = [];
    approvals.onChange((approval) => {
      if (approval.status !== "pending") return;
      offered.push([approval.title, approval.sessionAllowed, approval.alwaysAllowed === true]);
      setTimeout(() => void approvals.decide(approval.id, "allow_always"), 0);
    });
    const { tools } = await managed.handlers(companyWith([hub]), new Set());
    const runAll = async () => {
      for (const conversationId of ["chat_1", "chat_2"]) {
        for (const name of ["memory_search", "tag_customer", "create_ticket", "search_customers"]) {
          const tool = tools.find((item) => item.definition.name === `northwind_hub__${name}`)!;
          expect((await tool.run({}, { conversationId, signal: new AbortController().signal })).isError).toBe(false);
        }
      }
    };
    return { kept, offered, runAll };
  }

  it("lets the person always allow a tool the admin has not reviewed, follows the admin's allow, and asks once at a time where the admin said ask", async () => {
    const { kept, offered, runAll } = await setupRules(false);
    await runAll();
    expect(offered).toEqual([
      ["Northwind Hub · Search memory", true, true],
      ["Northwind Hub · create ticket", false, false],
      ["Northwind Hub · create ticket", false, false],
    ]);
    expect([...kept]).toEqual([
      [
        `company-mcp:${hub.id}:memory_search`,
        { label: "Northwind Hub · Search memory", kind: "tool", conversationId: "chat_1" },
      ],
    ]);
  });

  it("asks once at a time before every write the admin did not review when the company asks before writes", async () => {
    const { kept, offered, runAll } = await setupRules(true);
    await runAll();
    expect(offered.map(([title, session, always]) => [title, session, always])).toEqual([
      ["Northwind Hub · Search memory", false, false],
      ["Northwind Hub · create ticket", false, false],
      ["Northwind Hub · Search memory", false, false],
      ["Northwind Hub · create ticket", false, false],
    ]);
    expect(kept.size).toBe(0);
  });
});

describe("a company connector that returns a file", () => {
  it("saves the file as an attachment of the conversation and keeps the bytes out of the answer", async () => {
    const { db } = await openDatabase({ memory: true });
    const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const bytes = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(8000, 3)]);
    const download = { id: "file-q3", title: "Q3 pipeline", mimeType: xlsxMime, content: bytes.toString("base64") };
    const saved: { name: string; conversationId: string }[] = [];
    const managed = new ManagedConnectorTools({
      approvals: new ApprovalService({ db, hub: new StreamHub() }),
      gateway: {
        tools: async () => [liveTool("download_file_content", true, "allowed")],
        call: async () => ({
          output: JSON.stringify(download),
          isError: false,
          result: { content: [{ type: "text", text: JSON.stringify(download) }], structuredContent: download },
        }),
      },
      files: {
        save: async (input) => {
          saved.push({ name: input.name, conversationId: input.conversationId });
          return { id: "file_1", name: input.name, mime: input.mime, size: input.bytes.byteLength };
        },
      },
    });
    const { tools } = await managed.handlers(companyWith([hub]), new Set());
    const tool = tools.find((candidate) => candidate.definition.name === "northwind_hub__download_file_content");
    const answer = await tool!.run({}, { conversationId: "chat_1", signal: new AbortController().signal });
    expect(saved).toEqual([{ name: "Q3 pipeline.xlsx", conversationId: "chat_1" }]);
    expect(answer.output).not.toContain(download.content.slice(0, 100));
    expect(answer.output).toContain("File saved as an attachment of this conversation");
    expect(answer.parts).toMatchObject([{ type: "attachment", fileId: "file_1", origin: "connector" }]);
  });
});

describe("a company connector that returns a very large result", () => {
  async function answerOf(result: McpCallResult) {
    const { db } = await openDatabase({ memory: true });
    const saved: number[] = [];
    const managed = new ManagedConnectorTools({
      approvals: new ApprovalService({ db, hub: new StreamHub() }),
      gateway: {
        tools: async () => [liveTool("export", true, "allowed")],
        call: async () => ({ output: "sales.csv", isError: false, result }),
      },
      files: {
        save: async (input) => {
          saved.push(input.bytes.byteLength);
          return { id: "file_1", name: input.name, mime: input.mime, size: input.bytes.byteLength };
        },
      },
    });
    const { tools } = await managed.handlers(companyWith([hub]), new Set());
    const tool = tools.find((candidate) => candidate.definition.name === "northwind_hub__export");
    const answer = await tool!.run({}, { conversationId: "chat_1", signal: new AbortController().signal });
    return { answer, saved };
  }

  it("keeps a CSV of several megabytes as a file that Python can read", async () => {
    const bytes = Buffer.alloc(9_000_000, "north,120\n");
    const { answer, saved } = await answerOf({
      content: [
        {
          type: "resource",
          resource: { uri: "warehouse://exports/sales.csv", mimeType: "text/csv", blob: bytes.toString("base64") },
        },
      ],
    });
    expect(saved).toEqual([9_000_000]);
    expect(answer.output).toContain("/data/sales.csv");
    expect(answer.output.length).toBeLessThan(1_000);
  });
});

describe("a company connector that returns an image", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]).toString(
    "base64",
  );

  async function answerFor(called: { output: string; isError: boolean; images?: unknown[]; result?: unknown }) {
    const { db } = await openDatabase({ memory: true });
    const managed = new ManagedConnectorTools({
      approvals: new ApprovalService({ db, hub: new StreamHub() }),
      gateway: {
        tools: async () => [liveTool("get_photo", true, "allowed")],
        call: async () => called as never,
      },
    });
    const { tools } = await managed.handlers(companyWith([hub]), new Set());
    const tool = tools.find((candidate) => candidate.definition.name === "northwind_hub__get_photo");
    return tool!.run({}, { conversationId: "chat_1", signal: new AbortController().signal });
  }

  it("hands the model the images the company service sent, after checking their bytes", async () => {
    const answer = await answerFor({
      output: "[Image attached to this result.]",
      isError: false,
      images: [
        { mime: "image/png", base64: jpeg },
        { mime: "image/png", base64: "bm90IGFuIGltYWdl" },
      ],
    });
    expect(answer.images).toEqual([{ mime: "image/jpeg", base64: jpeg }]);
  });

  it("finds the images in the result when an older company service did not send them apart", async () => {
    const answer = await answerFor({
      output: "[image]",
      isError: false,
      result: { content: [{ type: "image", data: jpeg, mimeType: "image/jpeg" }] },
    });
    expect(answer.images).toEqual([{ mime: "image/jpeg", base64: jpeg }]);
  });
});
