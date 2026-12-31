import { describe, expect, it } from "vitest";
import { makeWidgetToolName, WidgetPart, type KeepPhoneWidgetBody, type MyCompany } from "@polen/shared";
import { CompanyUnavailable } from "../../company/client.ts";
import type { TurnRequest } from "../../chat/chat-service.ts";
import type { AreaContext } from "../context.ts";
import type { ConnectorCallOutcome } from "../personalize/connectors/app-access.ts";
import type { ConnectorReads, FoundTool } from "../personalize/connectors/connector-reads.ts";
import { registerWidgets } from "./index.ts";
import { widgetRoutes, type WidgetRoutesOptions } from "./routes.ts";
import { makeWidgetTool, widgetDraft, widgetInstructions } from "./tool.ts";

const context = { conversationId: "conv_1", signal: new AbortController().signal };
const now = Date.parse("2026-12-29T15:00:00Z");
const clock = async () => ({ now, timeZone: "UTC", locale: "en" });

const earlier = async () => null;

const requests = {
  count: 2,
  requests: [
    { id: 7, title: "Broken printer", stage: "doing", updatedAt: "2026-12-29T10:00:00Z" },
    { id: 9, title: "New laptop", stage: "new", updatedAt: "2026-12-28T10:00:00Z" },
  ],
};

const row = { type: "list", title: "{title}" };
const input = {
  title: "Open requests",
  note: "{count} open",
  reading: { tool: "northwind__list_requests", input: { since: "{today-7}" }, items: "requests" },
  faces: {
    small: [{ type: "number", value: "{#count}", label: "open" }],
    medium: [row],
    large: [{ ...row, detail: "{stage|word}" }],
  },
  words: { doing: "In progress", new: "New" },
};

function readsWith(options: { found?: FoundTool; outcome?: Partial<ConnectorCallOutcome> } = {}) {
  const calls: { tool: string; input: Record<string, unknown> }[] = [];
  const reads: ConnectorReads = {
    find: async () =>
      options.found ?? {
        tool: {
          place: "own",
          connectorId: "mcp_1",
          connectorName: "Northwind",
          tool: "list_requests",
          feedsWidgets: null,
        },
      },
    read: async (tool, sent) => {
      calls.push({ tool: tool.tool, input: sent });
      return { output: JSON.stringify(requests), isError: false, needsAuth: false, ...options.outcome };
    },
  };
  return { reads, calls };
}

const companyTool: FoundTool = {
  tool: {
    place: "company",
    connectorId: "address-1",
    connectorName: "Northwind",
    tool: "list_requests",
    feedsWidgets: "address-1",
  },
};

function partOf(parts: readonly unknown[] | undefined): WidgetPart {
  return WidgetPart.parse(parts?.[0]);
}

describe("make_widget", () => {
  it("reads the app once and puts the three sizes in the answer", async () => {
    const { reads, calls } = readsWith();
    const result = await makeWidgetTool({ reads, clock, earlier }).run(input, context);
    expect(result.isError).toBe(false);
    expect(calls).toEqual([{ tool: "list_requests", input: { since: "2026-12-22" } }]);
    const part = partOf(result.parts);
    expect(part).toMatchObject({ status: "ready", title: "Open requests", source: "Northwind" });
    expect(part.recipe?.reading.input).toEqual({ since: "{today-7}" });
    expect(part.view?.note).toBe("2 open");
    expect(part.view?.faces.small).toEqual([{ type: "number", value: "2", label: "open" }]);
    expect(result.output).toContain("medium: Broken printer / New laptop");
    expect(result.output).toContain("large: Broken printer · In progress / New laptop · New");
  });

  it("keeps a recipe with a wrong field out of the answer and names the right ones", async () => {
    const { reads } = readsWith();
    const wrong = { ...input, faces: { ...input.faces, medium: [{ type: "list", title: "{name}" }] } };
    const result = await makeWidgetTool({ reads, clock, earlier }).run(wrong, context);
    expect(result.isError).toBe(true);
    expect(partOf(result.parts).status).toBe("dropped");
    expect(result.output).toContain('The field "name" is not in the data.');
    expect(result.output).toContain("Fields of a row: id, title, stage, updatedAt.");
  });

  it("refuses a tool that changes things, asks first or is not there, without calling it", async () => {
    for (const [refused, words] of [
      ["changes", "A widget only reads"],
      ["asks", "asks the person every time"],
      ["unknown", "not a tool of a connected app"],
    ] as const) {
      const { reads, calls } = readsWith({ found: { refused } });
      const result = await makeWidgetTool({ reads, clock, earlier }).run(input, context);
      expect(result.isError).toBe(true);
      expect(result.output).toContain(words);
      expect(calls).toEqual([]);
    }
  });

  it("says when the app failed or needs the person to sign in", async () => {
    const failed = await makeWidgetTool({
      ...readsWith({ outcome: { isError: true, output: "Too many calls." } }),
      clock,
      earlier,
    }).run(input, context);
    expect(failed.output).toContain("Too many calls.");
    const signedOut = await makeWidgetTool({
      ...readsWith({ outcome: { isError: true, needsAuth: true } }),
      clock,
      earlier,
    }).run(input, context);
    expect(signedOut.output).toContain("sign in again");
    expect(partOf(signedOut.parts).status).toBe("dropped");
  });

  it("refuses input that is not a recipe", async () => {
    const { reads, calls } = readsWith();
    const result = await makeWidgetTool({ reads, clock, earlier }).run({ title: "Only a title" }, context);
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it("offers the phone only for an app of the company", async () => {
    const own = await makeWidgetTool({ ...readsWith(), clock, earlier }).run(input, context);
    expect(partOf(own.parts).forPhone).toBe(false);
    expect(own.output).toContain("It stays in the answer");
    const shared = await makeWidgetTool({ ...readsWith({ found: companyTool }), clock, earlier }).run(input, context);
    expect(partOf(shared.parts).forPhone).toBe(true);
    expect(shared.output).toContain("The card has a button");
  });

  it("keeps a new version in the family of the one it changes", async () => {
    const { reads } = readsWith({ found: companyTool });
    const first = partOf((await makeWidgetTool({ reads, clock, earlier }).run(input, context)).parts);
    expect(first.family).toBe(first.id);
    const asked: string[][] = [];
    const tool = makeWidgetTool({
      reads,
      clock,
      earlier: async (conversationId, id) => {
        asked.push([conversationId, id]);
        return first;
      },
    });
    const second = partOf((await tool.run({ ...input, changes: first.id }, context)).parts);
    expect(asked).toEqual([["conv_1", first.id]]);
    expect(second.id).not.toBe(first.id);
    expect(second.family).toBe(first.id);
    expect(second.recipe).not.toHaveProperty("changes");
  });

  it("drafts a building widget with the title that already came", () => {
    expect(widgetDraft("text", "call_1")).toBeNull();
    expect(widgetDraft({ title: " Open requests " }, "call_1")).toMatchObject({
      type: "widget",
      id: "draft_call_1",
      status: "building",
      title: "Open requests",
    });
  });

  it("stays behind the gate, so it costs nothing until it is used", () => {
    const tool = makeWidgetTool({ ...readsWith(), clock, earlier });
    expect(tool.definition.name).toBe(makeWidgetToolName);
    expect(tool.gated).toBe(true);
    expect(JSON.stringify(tool.definition.inputSchema)).toContain("bars_by_date");
  });
});

describe("who can ask for a widget", () => {
  const request: TurnRequest = { webSearch: false, research: false };

  function area(options: { features?: string[]; kind?: string; incognito?: boolean }) {
    const company = { features: options.features ?? [] } as unknown as MyCompany;
    const conversation = { kind: options.kind ?? "chat", incognito: options.incognito ?? false };
    const part = {
      company: { me: async () => company },
      repository: { getConversation: async () => conversation },
    } as unknown as Pick<AreaContext, "company" | "repository">;
    return registerWidgets(part, {
      reads: readsWith().reads,
      person: async () => ({ timeZone: "UTC", locale: "en" }),
      now: () => now,
    });
  }

  it("offers it only to the people the company turned it on for, in a chat that is kept", async () => {
    const offered = async (options: Parameters<typeof area>[0]) => {
      const [contributor] = area(options).contributors;
      return (await contributor!("conv_1", request)).tools.map((tool) => tool.definition.name);
    };
    expect(await offered({ features: ["phone-widgets"] })).toEqual([makeWidgetToolName]);
    expect(await offered({})).toEqual([]);
    expect(await offered({ features: ["phone-widgets"], incognito: true })).toEqual([]);
    expect(await offered({ features: ["phone-widgets"], kind: "agent" })).toEqual([]);
    expect(widgetInstructions).toContain(makeWidgetToolName);
  });
});

describe("putting a widget on the phone", () => {
  type Stored = Awaited<ReturnType<WidgetRoutesOptions["repository"]["getMessage"]>>;
  const kept = {
    id: "pw_1",
    family: "wg_first",
    revision: "wg_second",
    title: "Open requests",
    state: "active" as const,
    problem: null,
    readAt: null,
  };

  async function routes(options: { features?: string[]; found?: FoundTool; refuses?: Error } = {}) {
    const { reads } = readsWith({ found: companyTool });
    const made = partOf((await makeWidgetTool({ reads, clock, earlier }).run(input, context)).parts);
    const part: WidgetPart = { ...made, id: "wg_second", family: "wg_first" };
    const sent: KeepPhoneWidgetBody[] = [];
    const message = { id: "msg_1", conversationId: "conv_1", role: "assistant", parts: [part] } as unknown as Stored;
    const app = widgetRoutes({
      repository: { getMessage: async (id) => (id === "msg_1" ? message : null) },
      company: {
        me: async () => ({ features: options.features ?? ["phone-widgets"] }) as unknown as MyCompany,
        keepPhoneWidget: async (body) => {
          if (options.refuses) throw options.refuses;
          sent.push(body);
          return kept;
        },
      },
      reads: readsWith({ found: options.found ?? companyTool }).reads,
      person: async () => ({ timeZone: "America/New_York", locale: "en" }),
    });
    const put = async (body: Record<string, unknown> = {}) =>
      app.request("/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: "conv_1", messageId: "msg_1", widgetId: "wg_second", ...body }),
      });
    return { put, sent, part };
  }

  it("sends the recipe that is in the answer, never one the page sends", async () => {
    const { put, sent, part } = await routes();
    const answer = await put();
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(kept);
    expect(sent).toEqual([
      {
        family: "wg_first",
        revision: "wg_second",
        connectorId: "address-1",
        tool: "list_requests",
        recipe: part.recipe,
        timeZone: "America/New_York",
        locale: "en",
      },
    ]);
    expect((await put({ recipe: {} })).status).toBe(400);
  });

  it("refuses without the feature, for another answer and for an app that does not fill widgets", async () => {
    expect((await (await routes({ features: [] })).put()).status).toBe(403);
    const { put } = await routes();
    expect((await put({ widgetId: "wg_other" })).status).toBe(404);
    expect((await put({ messageId: "msg_2" })).status).toBe(404);
    expect((await put({ conversationId: "conv_2" })).status).toBe(404);
    const own: FoundTool = {
      tool: {
        place: "own",
        connectorId: "mcp_1",
        connectorName: "Northwind",
        tool: "list_requests",
        feedsWidgets: null,
      },
    };
    for (const found of [own, { refused: "changes" }] as FoundTool[]) {
      const other = await routes({ found });
      expect((await other.put()).status).toBe(403);
      expect(other.sent).toEqual([]);
    }
  });

  it("passes on why the company refused, and nothing else", async () => {
    const full = await (await routes({ refuses: new CompanyUnavailable(409, "too_many_widgets") })).put();
    expect([full.status, await full.json()]).toEqual([409, { error: "too_many_widgets" }]);
    const down = await (await routes({ refuses: new CompanyUnavailable(500) })).put();
    expect([down.status, await down.json()]).toEqual([503, { error: "unavailable" }]);
  });
});
