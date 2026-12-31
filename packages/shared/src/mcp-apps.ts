import { z } from "zod";
import { Approval } from "./approvals.ts";
import { ArtifactPreviewTheme } from "./work.ts";

export const mcpAppProtocolVersion = "2026-01-26";
export const mcpAppMinHeight = 80;
export const mcpAppMaxHeight = 2000;
export const mcpAppDefaultHeight = 320;

export const ToolUi = z.object({
  resourceUri: z.string().max(4096).nullable(),
  visibility: z.array(z.enum(["model", "app"])).nullable(),
});
export type ToolUi = z.infer<typeof ToolUi>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const appResourceScheme = "ui://";

export const isAppResourceUri = (uri: string): boolean => uri.startsWith(appResourceScheme) && uri.length <= 4096;

function resourceUriOf(value: unknown): string | null {
  return typeof value === "string" && isAppResourceUri(value) ? value : null;
}

function visibilityOf(value: unknown): ToolUi["visibility"] {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.filter((entry): entry is "model" | "app" => entry === "model" || entry === "app"))];
}

export function toolUiOf(meta: unknown): ToolUi | null {
  if (!isRecord(meta)) return null;
  const ui = isRecord(meta.ui) ? meta.ui : null;
  const resourceUri = resourceUriOf(ui?.resourceUri) ?? resourceUriOf(meta["ui/resourceUri"]);
  const visibility = visibilityOf(ui?.visibility);
  if (!resourceUri && !visibility) return null;
  return { resourceUri, visibility };
}

export const modelSeesTool = (ui: ToolUi | null | undefined): boolean =>
  !ui?.visibility || ui.visibility.includes("model");

export const appMayCallTool = (ui: ToolUi | null | undefined): boolean =>
  !ui?.visibility || ui.visibility.includes("app");

export const McpAppRef = z.object({
  id: z.string().min(1).max(100),
  connectorName: z.string().max(200),
  title: z.string().max(200),
  prefersBorder: z.boolean(),
});
export type McpAppRef = z.infer<typeof McpAppRef>;

export const McpAppDomains = z.array(z.string().max(256)).max(32);

export const McpAppCsp = z.object({
  connectDomains: McpAppDomains.optional(),
  resourceDomains: McpAppDomains.optional(),
});
export type McpAppCsp = z.infer<typeof McpAppCsp>;

export const McpAppPermission = z.enum(["camera", "microphone", "geolocation", "clipboardWrite"]);
export type McpAppPermission = z.infer<typeof McpAppPermission>;

export const McpCallResult = z.object({
  content: z.array(z.record(z.string(), z.unknown())),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  isError: z.boolean().optional(),
});
export type McpCallResult = z.infer<typeof McpCallResult>;

export const mcpAppResultMaxChars = 2_000_000;
export const connectorFileResultMaxChars = 30_000_000;

export function mcpCallResultOf(result: Record<string, unknown>, maxChars = mcpAppResultMaxChars): McpCallResult {
  const content = Array.isArray(result.content)
    ? (result.content as unknown[]).filter((item): item is Record<string, unknown> => isRecord(item))
    : [];
  const structured = isRecord(result.structuredContent) ? result.structuredContent : undefined;
  const kept: McpCallResult = {
    content,
    ...(structured ? { structuredContent: structured } : {}),
    ...(result.isError === true ? { isError: true } : {}),
  };
  if (JSON.stringify(kept).length <= maxChars) return kept;
  return { content: [{ type: "text", text: "The result was too big to keep for the app." }], isError: true };
}

export const McpAppDetail = z.object({
  id: z.string(),
  conversationId: z.string(),
  connectorId: z.string(),
  connectorName: z.string(),
  tool: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  prefersBorder: z.boolean(),
  permissions: z.array(McpAppPermission),
  input: z.record(z.string(), z.unknown()),
  result: McpCallResult,
  previewUrl: z.string(),
});
export type McpAppDetail = z.infer<typeof McpAppDetail>;

export const McpAppDetailQuery = z.object({ theme: ArtifactPreviewTheme.default("light") });

export const McpAppToolCallBody = z.object({
  name: z.string().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).default({}),
  approvalId: z.string().min(1).max(100).optional(),
});
export type McpAppToolCallBody = z.infer<typeof McpAppToolCallBody>;

export const McpAppDenial = z.enum(["not_app_tool", "not_connected", "signed_out", "blocked", "person_denied"]);
export type McpAppDenial = z.infer<typeof McpAppDenial>;

export const McpAppToolCallResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), result: McpCallResult }),
  z.object({ status: z.literal("needs_approval"), approval: Approval }),
  z.object({ status: z.literal("denied"), reason: McpAppDenial }),
]);
export type McpAppToolCallResult = z.infer<typeof McpAppToolCallResult>;

export const McpAppResourceReadBody = z.object({ uri: z.string().min(1).max(4096) });
export type McpAppResourceReadBody = z.infer<typeof McpAppResourceReadBody>;

export const McpAppResourceReadResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), contents: z.array(z.record(z.string(), z.unknown())) }),
  z.object({ status: z.literal("denied"), reason: McpAppDenial }),
]);
export type McpAppResourceReadResult = z.infer<typeof McpAppResourceReadResult>;
