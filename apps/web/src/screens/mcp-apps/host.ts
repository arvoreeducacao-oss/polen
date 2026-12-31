import { z } from "zod";
import { mcpAppMaxHeight, mcpAppMinHeight, mcpAppProtocolVersion, type McpCallResult } from "@polen/shared";

export type McpAppDisplayMode = "inline" | "fullscreen";

export type McpAppHostContext = {
  theme: "light" | "dark";
  styles: { variables: Record<string, string> };
  displayMode: McpAppDisplayMode;
  availableDisplayModes: McpAppDisplayMode[];
  containerDimensions: { width: number; maxHeight?: number; height?: number };
  locale: string;
  timeZone: string;
  platform: "web" | "desktop" | "mobile";
  userAgent: string;
  deviceCapabilities: { touch: boolean; hover: boolean };
  toolInfo: {
    tool: { name: string; title: string; description?: string; inputSchema: { type: "object" } };
  };
};

export type McpAppHostOptions = {
  hostContext: () => McpAppHostContext;
  toolCall: { arguments: Record<string, unknown>; result: McpCallResult };
  post: (message: unknown) => void;
  callTool: (call: { name: string; arguments: Record<string, unknown> }) => Promise<McpCallResult>;
  readResource: (read: { uri: string }) => Promise<{ contents: Record<string, unknown>[] }>;
  openLink: (url: string) => Promise<void>;
  sendMessage: (text: string) => Promise<void>;
  requestDisplayMode: (mode: McpAppDisplayMode) => Promise<McpAppDisplayMode>;
  onSize: (height: number) => void;
};

export type McpAppHost = {
  receive: (data: unknown) => void;
  contextChanged: (changes: Partial<McpAppHostContext>) => void;
  dispose: () => void;
};

const maxPending = 8;

const RequestId = z.union([z.string().max(200), z.number()]);
const Envelope = z.object({
  jsonrpc: z.literal("2.0"),
  id: RequestId.optional(),
  method: z.string().min(1).max(200),
  params: z.record(z.string(), z.unknown()).optional(),
});
const ToolCallParams = z.object({
  name: z.string().trim().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).default({}),
});
const ResourceReadParams = z.object({ uri: z.string().trim().min(1).max(4096) });
const OpenLinkParams = z.object({
  url: z
    .string()
    .max(4096)
    .regex(/^https?:\/\//i),
});
const TextBlock = z.object({ type: z.literal("text"), text: z.string().max(20_000) });
const MessageParams = z.object({
  role: z.literal("user"),
  content: z.union([TextBlock, z.array(TextBlock).min(1).max(20)]),
});
const DisplayModeParams = z.object({ mode: z.enum(["inline", "fullscreen"]) });
const InitializeParams = z.object({
  appCapabilities: z.object({ availableDisplayModes: z.array(z.string()).optional() }).optional(),
});
const SizeParams = z.object({ height: z.number() });

export function clampAppHeight(height: number): number {
  return Math.round(Math.min(mcpAppMaxHeight, Math.max(mcpAppMinHeight, height)));
}

export function createMcpAppHost(options: McpAppHostOptions): McpAppHost {
  let initialized = false;
  let toolCallSent = false;
  let pending = 0;
  let disposed = false;
  let declaredModes: string[] | null = null;
  const send = (message: unknown) => {
    if (!disposed) options.post(message);
  };
  const notify = (method: string, params: unknown) => send({ jsonrpc: "2.0", method, params });
  const respond = (id: z.infer<typeof RequestId>, result: unknown) => send({ jsonrpc: "2.0", id, result });
  const fail = (id: z.infer<typeof RequestId>, code: number, message: string) =>
    send({ jsonrpc: "2.0", id, error: { code, message } });
  const answer = (id: z.infer<typeof RequestId>, run: () => Promise<unknown>) => {
    if (pending >= maxPending) {
      fail(id, -32000, "Too many requests in flight.");
      return;
    }
    pending += 1;
    void run().then(
      (result) => {
        pending -= 1;
        respond(id, result ?? {});
      },
      (error: unknown) => {
        pending -= 1;
        fail(id, -32000, error instanceof Error ? error.message : String(error));
      },
    );
  };
  const sendToolCall = () => {
    if (!initialized || toolCallSent) return;
    toolCallSent = true;
    notify("ui/notifications/tool-input", { arguments: options.toolCall.arguments });
    notify("ui/notifications/tool-result", options.toolCall.result);
  };

  const requests: Record<string, (id: z.infer<typeof RequestId>, params: Record<string, unknown>) => void> = {
    "ui/initialize": (id, params) => {
      const parsed = InitializeParams.safeParse(params);
      declaredModes = parsed.success ? (parsed.data.appCapabilities?.availableDisplayModes ?? null) : null;
      respond(id, {
        protocolVersion: mcpAppProtocolVersion,
        hostInfo: { name: "polen", version: "1" },
        hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {}, message: { text: {} } },
        hostContext: options.hostContext(),
      });
    },
    ping: (id) => respond(id, {}),
    "tools/call": (id, params) => {
      const parsed = ToolCallParams.safeParse(params);
      if (!parsed.success) return fail(id, -32602, "tools/call needs a tool name and object arguments.");
      answer(id, () => options.callTool(parsed.data));
    },
    "resources/read": (id, params) => {
      const parsed = ResourceReadParams.safeParse(params);
      if (!parsed.success) return fail(id, -32602, "resources/read needs a uri.");
      answer(id, () => options.readResource(parsed.data));
    },
    "ui/open-link": (id, params) => {
      const parsed = OpenLinkParams.safeParse(params);
      if (!parsed.success) return fail(id, -32602, "Only http(s) links can be opened.");
      answer(id, () => options.openLink(parsed.data.url).then(() => ({})));
    },
    "ui/message": (id, params) => {
      const parsed = MessageParams.safeParse(params);
      const blocks = parsed.success ? [parsed.data.content].flat() : [];
      const text = blocks
        .map((block) => block.text)
        .join("\n")
        .trim();
      if (!text) return fail(id, -32602, "Only text messages from the user role are supported.");
      answer(id, () => options.sendMessage(text).then(() => ({})));
    },
    "ui/request-display-mode": (id, params) => {
      const context = options.hostContext();
      const parsed = DisplayModeParams.safeParse(params);
      const mode = parsed.success ? parsed.data.mode : null;
      const allowed =
        mode !== null &&
        context.availableDisplayModes.includes(mode) &&
        (!declaredModes || declaredModes.includes(mode));
      if (!allowed || mode === context.displayMode) return respond(id, { mode: context.displayMode });
      answer(id, () => options.requestDisplayMode(mode).then((result) => ({ mode: result })));
    },
  };

  const notifications: Record<string, (params: Record<string, unknown>) => void> = {
    "ui/notifications/initialized": () => {
      if (initialized) return;
      initialized = true;
      sendToolCall();
    },
    "ui/notifications/size-changed": (params) => {
      const parsed = SizeParams.safeParse(params);
      if (parsed.success) options.onSize(clampAppHeight(parsed.data.height));
    },
  };

  return {
    receive(data) {
      if (disposed) return;
      const parsed = Envelope.safeParse(data);
      if (!parsed.success) return;
      const { id, method, params = {} } = parsed.data;
      if (id !== undefined) {
        const run = requests[method];
        if (!run) return fail(id, -32601, `Method not found: ${method}`);
        return run(id, params);
      }
      notifications[method]?.(params);
    },
    contextChanged(changes) {
      if (initialized) notify("ui/notifications/host-context-changed", changes);
    },
    dispose() {
      disposed = true;
    },
  };
}
