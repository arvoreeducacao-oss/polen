import { describe, expect, it } from "vitest";
import { ToolBridge } from "./bridge.ts";

function setup() {
  const bridge = new ToolBridge();
  const calls: string[] = [];
  const session = bridge.open({
    conversationId: "chat_one",
    signal: new AbortController().signal,
    tools: [
      {
        definition: {
          name: "echo",
          description: "Echo the text.",
          inputSchema: { properties: { text: { type: "string" } } },
        },
        run: async (input) => ({ output: String((input as { text?: string }).text ?? ""), isError: false }),
      },
    ],
    onCall: (event) => calls.push(`${event.name}:${event.status}`),
    onParts: () => undefined,
  });
  const app = bridge.routes();
  const post = (body: unknown, token: string | null = session.token) =>
    app.request(`/${session.sessionId}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  return { session, post, calls };
}

describe("ToolBridge output filter", () => {
  it("hides what the filter hides before a plan's CLI reads the result", async () => {
    const value = "nw_live_7f3a9c21e5b84d06";
    const seen: (string | null)[] = [];
    const bridge = new ToolBridge({ filterOutput: (text) => text.split(value).join("[hidden secret]") });
    const session = bridge.open({
      conversationId: "chat_one",
      signal: new AbortController().signal,
      tools: [
        {
          definition: { name: "env", description: "Print the environment.", inputSchema: {} },
          run: async () => ({ output: `KEY=${value}`, isError: false }),
        },
      ],
      onCall: (event) => seen.push(event.output),
      onParts: () => undefined,
    });

    const response = await bridge.routes().request(`/${session.sessionId}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "env", arguments: {} } }),
    });

    const text = await response.text();
    expect(text).toContain("KEY=[hidden secret]");
    expect(text).not.toContain(value);
    expect(seen.join("\n")).not.toContain(value);
  });
});

describe("ToolBridge", () => {
  it("refuses a call without the session token", async () => {
    const { post } = setup();
    expect((await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null)).status).toBe(401);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "wrong")).status).toBe(401);
  });

  it("lists and runs the session tools", async () => {
    const { post, calls } = setup();
    const list = (await (await post({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((tool) => tool.name)).toEqual(["echo"]);
    const call = (await (
      await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "echo", arguments: { text: "hi" } } })
    ).json()) as { result: { content: { text: string }[]; isError: boolean } };
    expect(call.result.content[0]?.text).toBe("hi");
    expect(calls).toEqual(["echo:running", "echo:done"]);
  });

  it("hands the app of a tool result to the call", async () => {
    const bridge = new ToolBridge();
    const events: { status: string; app?: unknown }[] = [];
    const app = { id: "app_one", connectorName: "Northwind", title: "Pair", prefersBorder: false };
    const session = bridge.open({
      conversationId: "chat_one",
      signal: new AbortController().signal,
      tools: [
        {
          definition: { name: "pair", description: "Show the pairing card.", inputSchema: {} },
          run: async () => ({ output: "Scan the code.", isError: false, app }),
        },
      ],
      onCall: (event) => events.push({ status: event.status, ...(event.app ? { app: event.app } : {}) }),
      onParts: () => undefined,
    });
    await bridge.routes().request(`/${session.sessionId}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "pair", arguments: {} } }),
    });
    expect(events).toEqual([{ status: "running" }, { status: "done", app }]);
  });

  it("passes the images of a tool result to the CLI as MCP image content", async () => {
    const bridge = new ToolBridge();
    const photo = { mime: "image/jpeg", base64: "/9j/4AAQSkZJRgABAQ==" };
    const session = bridge.open({
      conversationId: "chat_one",
      signal: new AbortController().signal,
      tools: [
        {
          definition: { name: "drive_read", description: "Read a Drive item.", inputSchema: {} },
          run: async () => ({ output: "School visit", isError: false, images: [photo] }),
        },
      ],
      onCall: () => undefined,
      onParts: () => undefined,
    });
    const response = await bridge.routes().request(`/${session.sessionId}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "drive_read", arguments: {} },
      }),
    });
    expect(((await response.json()) as { result: unknown }).result).toEqual({
      content: [
        { type: "text", text: "School visit" },
        { type: "image", data: photo.base64, mimeType: "image/jpeg" },
      ],
      isError: false,
    });
  });

  it("passes the tool label to onCall and leaves the caller's tool list untouched when a tool adds another", async () => {
    const bridge = new ToolBridge();
    const seen: { name: string; label?: string; status: string }[] = [];
    const added = {
      definition: { name: "northwind__reply", description: "Reply.", inputSchema: {} },
      run: async () => ({ output: "sent", isError: false }),
    };
    const originalTools = [
      {
        definition: { name: "northwind__read", description: "Read.", inputSchema: {} },
        label: "Northwind · Read",
        run: async () => ({ output: "ok", isError: false, addTools: [added] }),
      },
    ];
    const session = bridge.open({
      conversationId: "chat_one",
      signal: new AbortController().signal,
      tools: originalTools,
      onCall: (event) =>
        seen.push({ name: event.name, ...(event.label ? { label: event.label } : {}), status: event.status }),
      onParts: () => undefined,
    });
    const post = (body: unknown) =>
      bridge.routes().request(`/${session.sessionId}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
        body: JSON.stringify(body),
      });
    await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "northwind__read", arguments: {} } });
    const list = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(seen).toEqual([
      { name: "northwind__read", label: "Northwind · Read", status: "running" },
      { name: "northwind__read", label: "Northwind · Read", status: "done" },
    ]);
    expect(list.result.tools.map((tool) => tool.name)).toEqual(["northwind__read", "northwind__reply"]);
    expect(originalTools.map((tool) => tool.definition.name)).toEqual(["northwind__read"]);
  });

  it("stops answering once the turn closes the session", async () => {
    const { session, post } = setup();
    session.close();
    expect((await post({ jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(401);
  });
});
