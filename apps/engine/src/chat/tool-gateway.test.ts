import { describe, expect, it } from "vitest";
import { ToolBridge } from "../tools/bridge.ts";
import { callToolName, describeToolsName, shownCall, withToolGateway } from "./tool-gateway.ts";
import type { ToolHandler } from "./turn-runner.ts";

const context = { conversationId: "chat_one", signal: new AbortController().signal };

function connectorTool(name: string, ran: string[] = []): ToolHandler {
  return {
    definition: {
      name,
      description: `[Mail] ${name} does one thing.`,
      inputSchema: { properties: { query: { type: "string" } }, required: ["query"] },
    },
    label: `Mail · ${name}`,
    gated: true,
    run: async (input) => {
      ran.push(`${name}:${JSON.stringify(input)}`);
      return { output: `ran ${name}`, isError: false };
    },
  };
}

const ownTool: ToolHandler = {
  definition: { name: "remember", description: "Save a memory.", inputSchema: {} },
  run: async () => ({ output: "saved", isError: false }),
};

describe("withToolGateway", () => {
  it("keeps the list as it is when no tool is gated", () => {
    expect(withToolGateway([ownTool], () => [ownTool])).toEqual([ownTool]);
  });

  it("swaps gated tools for describe_tools and call_tool, with the names in call_tool's schema", () => {
    const tools = [ownTool, connectorTool("mail__search"), connectorTool("mail__send")];
    const offered = withToolGateway(tools, () => tools);
    expect(offered.map((tool) => tool.definition.name)).toEqual(["remember", describeToolsName, callToolName]);
    const call = offered.find((tool) => tool.definition.name === callToolName);
    const properties = call?.definition.inputSchema.properties as { name: { enum: string[] } };
    expect(properties.name.enum).toEqual(["mail__search", "mail__send"]);
  });

  it("describes a tool with its schema and an app prefix with one line per tool", async () => {
    const tools = [connectorTool("mail__search"), connectorTool("mail__send")];
    const describe = withToolGateway(tools, () => tools).find((tool) => tool.definition.name === describeToolsName);
    expect(describe?.quiet).toBe(true);
    const one = await describe?.run({ names: ["mail__search"] }, context);
    expect(one?.output).toContain('"required":["query"]');
    const app = await describe?.run({ names: ["mail__"] }, context);
    expect(app?.output.split("\n")).toHaveLength(2);
    const unknown = await describe?.run({ names: ["drive__read"] }, context);
    expect(unknown?.output).toContain("unknown tool");
  });

  it("runs the named tool with its arguments, including tools added after the list was built", async () => {
    const ran: string[] = [];
    const tools = [connectorTool("mail__search", ran)];
    const call = withToolGateway(tools, () => tools).find((tool) => tool.definition.name === callToolName);
    tools.push(connectorTool("drive__read", ran));
    expect((await call?.run({ name: "mail__search", arguments: { query: "invoice" } }, context))?.output).toBe(
      "ran mail__search",
    );
    expect((await call?.run({ name: "drive__read", arguments: { query: "plan" } }, context))?.output).toBe(
      "ran drive__read",
    );
    const missing = await call?.run({ name: "mail__delete" }, context);
    expect(missing?.isError).toBe(true);
    expect(ran).toEqual(['mail__search:{"query":"invoice"}', 'drive__read:{"query":"plan"}']);
  });

  it("shows a call_tool call as the tool it ran", () => {
    const tools = [connectorTool("mail__search")];
    expect(shownCall(tools, callToolName, { name: "mail__search", arguments: { query: "x" } })).toEqual({
      name: "mail__search",
      label: "Mail · mail__search",
      input: { query: "x" },
    });
    expect(shownCall(tools, "remember", { a: 1 })).toEqual({ name: "remember", input: { a: 1 } });
  });
});

describe("ToolBridge with gated tools", () => {
  it("lists the gateway to the plan's CLI and reports the real tool, never describe_tools", async () => {
    const bridge = new ToolBridge();
    const calls: string[] = [];
    const tools = [ownTool, connectorTool("mail__search")];
    const session = bridge.open({
      conversationId: "chat_one",
      signal: new AbortController().signal,
      tools,
      onCall: (event) =>
        calls.push(`${event.name}:${event.label ?? ""}:${JSON.stringify(event.input)}:${event.status}`),
      onParts: () => undefined,
    });
    const post = async (body: unknown) =>
      (await (
        await bridge.routes().request(`/${session.sessionId}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
          body: JSON.stringify(body),
        })
      ).json()) as { result: { tools?: { name: string }[]; content?: { text: string }[] } };

    const list = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(list.result.tools?.map((tool) => tool.name)).toEqual(["remember", describeToolsName, callToolName]);
    await post({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: describeToolsName, arguments: { names: ["mail__search"] } },
    });
    const ran = await post({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: callToolName, arguments: { name: "mail__search", arguments: { query: "q" } } },
    });
    expect(ran.result.content?.[0]?.text).toBe("ran mail__search");
    expect(calls).toEqual([
      'mail__search:Mail · mail__search:{"query":"q"}:running',
      'mail__search:Mail · mail__search:{"query":"q"}:done',
    ]);
  });
});

describe("ToolBridge with deferred tools", () => {
  it("keeps deferred tools out of the plan CLI's list and runs them through call_tool", async () => {
    const bridge = new ToolBridge();
    const ran: string[] = [];
    const drawing: ToolHandler = {
      definition: { name: "screens_write", description: "Write a screen.", inputSchema: {} },
      deferred: true,
      run: async () => {
        ran.push("screens_write");
        return { output: "written", isError: false };
      },
    };
    const session = bridge.open({
      conversationId: "chat_one",
      signal: new AbortController().signal,
      tools: [ownTool, drawing],
      onCall: () => undefined,
      onParts: () => undefined,
    });
    const post = async (body: unknown) =>
      (await (
        await bridge.routes().request(`/${session.sessionId}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
          body: JSON.stringify(body),
        })
      ).json()) as { result: { tools?: { name: string; inputSchema: unknown }[]; content?: { text: string }[] } };

    const list = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(list.result.tools?.map((tool) => tool.name)).toEqual(["remember", describeToolsName, callToolName]);
    expect(JSON.stringify(list.result.tools)).toContain('"enum":["screens_write"]');
    const direct = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "screens_write" } });
    expect(direct.result.content?.[0]?.text).toBe("Unknown tool");
    const through = await post({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: callToolName, arguments: { name: "screens_write", arguments: {} } },
    });
    expect(through.result.content?.[0]?.text).toBe("written");
    expect(ran).toEqual(["screens_write"]);
  });
});
