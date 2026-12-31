import type { McpAppCsp, McpAppPermission } from "@polen/shared";

export const appDocumentMaxBytes = 5 << 20;
const domainsMax = 32;
const domainPattern = /^(?:https|wss):\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/i;
const permissionNames: McpAppPermission[] = ["camera", "microphone", "geolocation", "clipboardWrite"];

export type AppDocument = {
  html: string;
  csp: McpAppCsp;
  permissions: McpAppPermission[];
  prefersBorder: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

export { toolUiOf, ToolUi } from "@polen/shared";
export { modelSeesTool as modelSees, appMayCallTool as appMayCall } from "@polen/shared";

function domainsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const domains = value
    .filter((entry): entry is string => typeof entry === "string" && entry.length <= 256 && domainPattern.test(entry))
    .slice(0, domainsMax);
  return domains.length > 0 ? domains : undefined;
}

export function appCspOf(value: unknown): McpAppCsp {
  if (!isRecord(value)) return {};
  const connectDomains = domainsOf(value.connectDomains);
  const resourceDomains = domainsOf(value.resourceDomains);
  return { ...(connectDomains ? { connectDomains } : {}), ...(resourceDomains ? { resourceDomains } : {}) };
}

export function appPermissionsOf(value: unknown): McpAppPermission[] {
  if (!isRecord(value)) return [];
  return permissionNames.filter((name) => isRecord(value[name]));
}

export function appDocumentOf(contents: unknown): AppDocument | null {
  const list = Array.isArray(contents) ? contents : [];
  const html = list.find(
    (entry): entry is Record<string, unknown> =>
      isRecord(entry) && typeof entry.mimeType === "string" && /^text\/html/i.test(entry.mimeType),
  );
  if (!html) return null;
  const text =
    typeof html.text === "string"
      ? html.text
      : typeof html.blob === "string"
        ? Buffer.from(html.blob, "base64").toString("utf8")
        : "";
  if (!text.trim() || Buffer.byteLength(text, "utf8") > appDocumentMaxBytes) return null;
  const meta = isRecord(html._meta) && isRecord(html._meta.ui) ? html._meta.ui : {};
  return {
    html: text,
    csp: appCspOf(meta.csp),
    permissions: appPermissionsOf(meta.permissions),
    prefersBorder: meta.prefersBorder === true,
  };
}

export function appSecurityPolicy(csp: McpAppCsp): string {
  const resources = (csp.resourceDomains ?? []).join(" ");
  const connect = (csp.connectDomains ?? []).join(" ") || "'none'";
  const withResources = (rule: string) => (resources ? `${rule} ${resources}` : rule);
  return [
    "default-src 'none'",
    withResources("script-src 'unsafe-inline' 'unsafe-eval' data: blob:"),
    withResources("style-src 'unsafe-inline' data:"),
    withResources("img-src data: blob:"),
    withResources("font-src data:"),
    withResources("media-src data: blob:"),
    `connect-src ${connect}`,
    "worker-src blob: data:",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "sandbox allow-scripts allow-forms",
  ].join("; ");
}
