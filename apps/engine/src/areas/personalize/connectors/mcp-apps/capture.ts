import type { McpAppRef, McpCallResult, ToolUi } from "@polen/shared";
import type { ConnectorManager } from "../manager.ts";
import type { ConnectorRow } from "../store.ts";
import type { McpAppSourceKind, McpAppStore } from "./store.ts";
import { appDocumentOf } from "./ui-meta.ts";

const captureTimeoutMs = 20_000;
const maxInputChars = 200_000;
const maxDescriptionChars = 4000;

export type McpAppSource = {
  kind: McpAppSourceKind;
  connectorId: string;
  connectorName: string;
  readResource: (uri: string, signal: AbortSignal) => Promise<unknown[] | null>;
  liveUi: (tool: string) => Promise<ToolUi | null>;
};

export type McpAppTool = { name: string; title: string | null; description: string; ui?: ToolUi | null };

export type McpAppCaptureInput = {
  source: McpAppSource;
  tool: McpAppTool;
  conversationId: string;
  input: unknown;
  result: McpCallResult;
  signal: AbortSignal;
};

export type McpAppCapture = (input: McpAppCaptureInput) => Promise<McpAppRef | null>;

export function localAppSource(
  row: ConnectorRow,
  manager: Pick<ConnectorManager, "readResource" | "liveToolUi">,
): McpAppSource {
  return {
    kind: "local",
    connectorId: row.id,
    connectorName: row.name,
    readResource: (uri, signal) => manager.readResource(row, uri, signal),
    liveUi: (tool) => manager.liveToolUi(row, tool),
  };
}

function boundedInput(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return JSON.stringify(input).length <= maxInputChars ? (input as Record<string, unknown>) : {};
}

export function mcpAppCapture(options: { store: McpAppStore; log?: (message: string) => void }): McpAppCapture {
  const { store } = options;
  const log = options.log ?? ((message: string) => console.warn(message));
  return async ({ source, tool, conversationId, input, result, signal }) => {
    if (tool.ui === null) return null;
    const both = AbortSignal.any([signal, AbortSignal.timeout(captureTimeoutMs)]);
    try {
      const ui = tool.ui ?? (await source.liveUi(tool.name));
      if (!ui?.resourceUri || both.aborted) return null;
      const document = appDocumentOf(await source.readResource(ui.resourceUri, both));
      if (!document) return null;
      const title = (tool.title || tool.name).slice(0, 200);
      const stored = await store.add({
        source: source.kind,
        conversationId,
        connectorId: source.connectorId,
        connectorName: source.connectorName,
        tool: tool.name,
        title,
        description: tool.description ? tool.description.slice(0, maxDescriptionChars) : null,
        resourceUri: ui.resourceUri,
        input: boundedInput(input),
        result,
        document,
      });
      return { id: stored.id, connectorName: source.connectorName, title, prefersBorder: document.prefersBorder };
    } catch (error) {
      if (!signal.aborted) {
        log(`mcp app of ${source.connectorName}/${tool.name} was not shown: ${String(error).slice(0, 200)}`);
      }
      return null;
    }
  };
}
