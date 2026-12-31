import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { McpAppDetail, McpAppRef } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { createMcpAppHost, type McpAppHostContext, type McpAppHostOptions } from "./host.ts";
import { McpAppCard, appThemeVariables } from "./mcp-app-card.tsx";

const context: McpAppHostContext = {
  theme: "dark",
  styles: { variables: { "--color-text-primary": "#e7ece9" } },
  displayMode: "inline",
  availableDisplayModes: ["inline", "fullscreen"],
  containerDimensions: { width: 640, maxHeight: 2000 },
  locale: "en",
  timeZone: "America/Sao_Paulo",
  platform: "web",
  userAgent: "polen",
  deviceCapabilities: { touch: false, hover: true },
  toolInfo: {
    tool: { name: "search_screens", title: "Search screens", inputSchema: { type: "object" } },
  },
};

const settle = async () => {
  for (let hop = 0; hop < 4; hop += 1) await new Promise((done) => setTimeout(done, 0));
};

type Posted = {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

function hostFor(overrides: Partial<McpAppHostOptions> = {}) {
  const posted: Posted[] = [];
  const options: McpAppHostOptions = {
    hostContext: () => context,
    toolCall: { arguments: { query: "onboarding" }, result: { content: [], structuredContent: { screens: [1] } } },
    post: (message) => posted.push(message as Posted),
    callTool: async () => ({ content: [{ type: "text", text: "saved" }] }),
    readResource: async () => ({ contents: [] }),
    openLink: async () => undefined,
    sendMessage: async () => undefined,
    requestDisplayMode: async (mode) => mode,
    onSize: () => undefined,
    ...overrides,
  };
  return { host: createMcpAppHost(options), posted };
}

describe("mcp app host", () => {
  it("answers initialize with a whole tool in the context, then hands over the input and result once the app is ready", () => {
    const { host, posted } = hostFor();
    host.receive({ jsonrpc: "2.0", id: 1, method: "ui/initialize", params: { appCapabilities: {} } });
    expect(posted[0]).toMatchObject({ id: 1, result: { protocolVersion: "2026-01-26", hostInfo: { name: "polen" } } });
    expect(posted[0]).toMatchObject({
      result: { hostContext: { toolInfo: { tool: { name: "search_screens", inputSchema: { type: "object" } } } } },
    });
    expect(posted).toHaveLength(1);
    host.receive({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    host.receive({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    expect(posted.slice(1).map((message) => message.method)).toEqual([
      "ui/notifications/tool-input",
      "ui/notifications/tool-result",
    ]);
    expect(posted[1]?.params).toEqual({ arguments: { query: "onboarding" } });
    expect(posted[2]?.params?.structuredContent).toEqual({ screens: [1] });
  });

  it("refuses what the protocol does not allow and what it does not know", () => {
    const { host, posted } = hostFor();
    host.receive({ jsonrpc: "2.0", id: 2, method: "ui/update-model-context", params: {} });
    host.receive({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "", arguments: {} } });
    host.receive({ jsonrpc: "2.0", id: 4, method: "ui/open-link", params: { url: "javascript:alert(1)" } });
    host.receive({
      jsonrpc: "2.0",
      id: 5,
      method: "ui/message",
      params: { role: "assistant", content: [{ type: "text", text: "hi" }] },
    });
    host.receive({ jsonrpc: "2.0", id: 6, method: "ui/open-link", params: { url: "file:///etc/hosts" } });
    host.receive({ jsonrpc: "1.0", id: 7, method: "ping" });
    expect(posted.map((message) => [message.id, message.error?.code])).toEqual([
      [2, -32601],
      [3, -32602],
      [4, -32602],
      [5, -32602],
      [6, -32602],
    ]);
  });

  it("runs the app's tool calls and messages through the host, and returns a failure as an error of the same request", async () => {
    const callTool = vi.fn(async () => ({ content: [{ type: "text", text: "saved" }] }));
    const sendMessage = vi.fn(async () => undefined);
    const { host, posted } = hostFor({ callTool, sendMessage });
    host.receive({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "save_screen", arguments: { id: "S-1" } },
    });
    host.receive({
      jsonrpc: "2.0",
      id: 9,
      method: "ui/message",
      params: { role: "user", content: [{ type: "text", text: "Compare these screens" }] },
    });
    await settle();
    expect(callTool).toHaveBeenCalledWith({ name: "save_screen", arguments: { id: "S-1" } });
    expect(sendMessage).toHaveBeenCalledWith("Compare these screens");
    expect(posted).toEqual([
      { jsonrpc: "2.0", id: 8, result: { content: [{ type: "text", text: "saved" }] } },
      { jsonrpc: "2.0", id: 9, result: {} },
    ]);
    const refused = hostFor({
      callTool: async () => {
        throw new Error("The call was refused: person_denied.");
      },
    });
    refused.host.receive({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "save_screen" } });
    await settle();
    expect(refused.posted).toEqual([
      { jsonrpc: "2.0", id: 10, error: { code: -32000, message: "The call was refused: person_denied." } },
    ]);
  });

  it("changes the display mode only to one both sides declared, and holds the reported height between 80 and 2000", async () => {
    const requestDisplayMode = vi.fn(async (mode: "inline" | "fullscreen") => mode);
    const onSize = vi.fn();
    const { host, posted } = hostFor({ requestDisplayMode, onSize });
    host.receive({
      jsonrpc: "2.0",
      id: 1,
      method: "ui/initialize",
      params: { appCapabilities: { availableDisplayModes: ["inline"] } },
    });
    host.receive({ jsonrpc: "2.0", id: 2, method: "ui/request-display-mode", params: { mode: "fullscreen" } });
    expect(posted[1]).toEqual({ jsonrpc: "2.0", id: 2, result: { mode: "inline" } });
    expect(requestDisplayMode).not.toHaveBeenCalled();
    host.receive({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 412 } });
    host.receive({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 99_999 } });
    host.receive({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 3 } });
    expect(onSize.mock.calls.map(([height]) => height)).toEqual([412, 2000, 80]);
  });

  it("goes quiet once disposed", () => {
    const { host, posted } = hostFor();
    host.dispose();
    host.receive({ jsonrpc: "2.0", id: 1, method: "ping" });
    expect(posted).toEqual([]);
  });
});

describe("mcp app card", () => {
  const app: McpAppRef = { id: "mapp_1", connectorName: "Gallery", title: "Search screens", prefersBorder: true };
  const detail: McpAppDetail = {
    id: "mapp_1",
    conversationId: "conv_1",
    connectorId: "mcp_gallery",
    connectorName: "Gallery",
    tool: "search_screens",
    title: "Search screens",
    description: null,
    prefersBorder: true,
    permissions: ["clipboardWrite"],
    input: {},
    result: { content: [] },
    previewUrl: "/api/mcp-app-preview/mapp_1?exp=1&sig=s&theme=light",
  };

  function render(seed?: McpAppDetail, locale: "en" | "pt-BR" = "en") {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    if (seed) client.setQueryData(["mcp-apps", app.id, "light"], seed);
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <I18nProvider locale={locale}>
          <McpAppCard app={app} conversationId="conv_1" />
        </I18nProvider>
      </QueryClientProvider>,
    );
  }

  it("says it is opening the app while the detail loads", () => {
    const html = render();
    expect(html).toContain("Opening the app");
    expect(html).toContain("Gallery app");
  });

  it("frames the app in a sandbox without the host's origin, under the signed page link", () => {
    const html = render(detail, "pt-BR");
    expect(html).toContain('sandbox="allow-scripts allow-forms"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).toContain('src="/api/mcp-app-preview/mapp_1?exp=1&amp;sig=s&amp;theme=light"');
    expect(html).toContain('allow="clipboard-write"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain("App do Gallery");
    expect(html).toContain('aria-label="Abrir em tela cheia"');
  });

  it("hands the app the theme under the names the MCP Apps standard uses", () => {
    const tokens: Record<string, string> = { "--surface": " #fcfcfb", "--text": "#16191a", "--font": "Geist" };
    expect(appThemeVariables((name) => tokens[name] ?? "")).toEqual({
      "--color-background-primary": "#fcfcfb",
      "--color-text-inverse": "#fcfcfb",
      "--color-background-inverse": "#16191a",
      "--color-text-primary": "#16191a",
      "--font-sans": "Geist",
    });
  });
});
