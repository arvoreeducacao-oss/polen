import { isIP } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  attachedImageNote,
  connectorFileResultMaxChars,
  extraImagesNote,
  maxManagedConnectorTools,
  maxToolResultImages,
  mcpCallResultOf,
  toolImage,
  toolImageNote,
  toolUiOf,
  type ManagedConnectorCallResult,
  type ManagedConnectorTool,
  type ToolImage,
  type ToolUi,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { guardedFetch } from "./guarded-fetch.ts";
import { embeddedIpv4, ipv6Groups, privateAddress, type HostLookup } from "./upstream.ts";

const connectTimeoutMs = 8_000;
const listTimeoutMs = 20_000;
export const managedCallTimeoutMs = 50_000;
export const maxManagedOutputChars = 60_000;
const maxDescriptionChars = 2000;
const maxResourceChars = 8 << 20;
const clusterSuffixes = [".svc", ".svc.cluster.local", ".cluster.local"];
const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);

export class ManagedAddressRefused extends Error {
  constructor() {
    super("managed_address_refused");
  }
}

export class ManagedServerFailed extends Error {
  constructor() {
    super("managed_server_failed");
  }
}

function bareHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

function ipv4Number(address: string): number {
  return address.split(".").reduce((total, part) => total * 256 + Number(part), 0);
}

function inIpv4Range(address: string, base: string, bits: number): boolean {
  const size = 2 ** (32 - bits);
  return Math.floor(ipv4Number(address) / size) === Math.floor(ipv4Number(base) / size);
}

export function metadataAddress(address: string): boolean {
  const lower = address.toLowerCase();
  const ipv4 = isIP(lower) === 4 ? lower : embeddedIpv4(lower);
  if (ipv4) return inIpv4Range(ipv4, "169.254.0.0", 16) || ipv4 === "100.100.100.200";
  if (isIP(lower) !== 6) return false;
  const groups = ipv6Groups(lower);
  if (!groups) return true;
  const [g0 = 0, g1, g2, g3] = groups;
  const linkLocal = (g0 & 0xffc0) === 0xfe80;
  const cloudInstanceNetwork = g0 === 0xfd00 && g1 === 0x0ec2 && g2 === 0 && g3 === 0;
  return linkLocal || cloudInstanceNetwork;
}

function parsedSafe(text: string): URL | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = bareHost(url);
  return isIP(host) && metadataAddress(host) ? null : url;
}

const managedFetches = new WeakMap<HostLookup, typeof fetch>();

export function managedFetch(lookup: HostLookup): typeof fetch {
  const known = managedFetches.get(lookup);
  if (known) return known;
  const made = guardedFetch({ lookup, refused: metadataAddress });
  managedFetches.set(lookup, made);
  return made;
}

export function managedAddressSafe(text: string): boolean {
  return parsedSafe(text) !== null;
}

export function managedAddressAllowed(text: string): boolean {
  const url = parsedSafe(text);
  if (!url) return false;
  const host = bareHost(url);
  if (url.protocol === "https:") return true;
  if (localHosts.has(host) || host.endsWith(".localhost")) return true;
  if (clusterSuffixes.some((suffix) => host.endsWith(suffix))) return true;
  return isIP(host) !== 0 && privateAddress(host);
}

export async function assertManagedAddress(text: string, lookup: HostLookup): Promise<URL> {
  if (!managedAddressAllowed(text)) throw new ManagedAddressRefused();
  const url = new URL(text);
  const host = bareHost(url);
  if (isIP(host)) return url;
  if (localHosts.has(host) || host.endsWith(".localhost")) return url;
  const addresses = await lookup(host).catch(() => []);
  if (addresses.length === 0) throw new ManagedServerFailed();
  if (addresses.some(metadataAddress)) throw new ManagedAddressRefused();
  return url;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new ManagedServerFailed()), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export type ListedTool = ManagedConnectorTool & {
  description: string;
  inputSchema: Record<string, unknown>;
  ui: ToolUi | null;
};

function toListedTool(tool: {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
  _meta?: Record<string, unknown>;
}): ListedTool | null {
  if (tool.name.length === 0 || tool.name.length > 200) return null;
  return {
    name: tool.name,
    title: (tool.title ?? tool.annotations?.title ?? null)?.slice(0, 200) ?? null,
    description: (tool.description ?? "").slice(0, maxDescriptionChars),
    inputSchema: tool.inputSchema,
    readOnly: tool.annotations?.readOnlyHint === true,
    destructive: tool.annotations?.destructiveHint === true,
    ui: toolUiOf(tool._meta),
  };
}

export function knownTool(tool: ListedTool): ManagedConnectorTool {
  return { name: tool.name, title: tool.title, readOnly: tool.readOnly, destructive: tool.destructive };
}

function managedImage(item: Record<string, unknown>, images: ToolImage[]): string {
  const shown = toolImage(typeof item.data === "string" ? item.data : "");
  if (typeof shown === "string") return toolImageNote(shown);
  images.push(shown);
  return attachedImageNote;
}

export function capManagedOutput(output: string): string {
  return output.length > maxManagedOutputChars ? `${output.slice(0, maxManagedOutputChars)}\n[output cut]` : output;
}

export function formatManagedResult(result: Record<string, unknown>): ManagedConnectorCallResult {
  const pieces: string[] = [];
  const images: ToolImage[] = [];
  const content = Array.isArray(result.content) ? result.content : [];
  for (const item of content as Array<Record<string, unknown>>) {
    if (item.type === "text" && typeof item.text === "string") pieces.push(item.text);
    else if (item.type === "image") pieces.push(managedImage(item, images));
    else if (item.type === "audio") pieces.push("[audio]");
    else if (item.type === "resource_link" && typeof item.uri === "string") pieces.push(`[resource] ${item.uri}`);
    else if (item.type === "resource" && item.resource && typeof item.resource === "object") {
      const resource = item.resource as Record<string, unknown>;
      pieces.push(typeof resource.text === "string" ? resource.text : `[resource] ${String(resource.uri ?? "")}`);
    }
  }
  if (pieces.length === 0 && result.structuredContent !== undefined)
    pieces.push(JSON.stringify(result.structuredContent));
  if (images.length > maxToolResultImages) pieces.push(extraImagesNote(images.length - maxToolResultImages));
  const output = pieces.join("\n\n") || "(no output)";
  return {
    output: capManagedOutput(output),
    isError: result.isError === true,
    ...(images.length > 0 ? { images: images.slice(0, maxToolResultImages) } : {}),
  };
}

export type ManagedServer = { url: URL; bearer: string; serviceKey?: string; fetch: typeof fetch };

export const serviceKeyHeader = "X-Connector-Key";

export function managedServerHeaders(server: ManagedServer): Record<string, string> {
  return {
    Authorization: `Bearer ${server.bearer}`,
    ...(server.serviceKey ? { [serviceKeyHeader]: server.serviceKey } : {}),
  };
}

async function withClient<T>(server: ManagedServer, work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: brand.slug, version: "0.1.0" }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(server.url, {
    requestInit: { headers: managedServerHeaders(server), redirect: "error" },
    fetch: server.fetch,
  });
  try {
    await withTimeout(client.connect(transport), connectTimeoutMs);
    return await work(client);
  } catch (error) {
    if (error instanceof ManagedServerFailed) throw error;
    throw new ManagedServerFailed();
  } finally {
    await client.close().catch(() => undefined);
  }
}

export async function listManagedTools(server: ManagedServer): Promise<ListedTool[]> {
  return withClient(server, async (client) => {
    const tools: ListedTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await withTimeout(client.listTools(cursor ? { cursor } : undefined), listTimeoutMs);
      for (const tool of page.tools) {
        const listed = toListedTool(tool);
        if (listed && !tools.some((item) => item.name === listed.name)) tools.push(listed);
      }
      cursor = page.nextCursor;
    } while (cursor && tools.length < maxManagedConnectorTools);
    return tools.slice(0, maxManagedConnectorTools);
  });
}

export async function callManagedTool(
  server: ManagedServer,
  name: string,
  args: Record<string, unknown>,
): Promise<ManagedConnectorCallResult> {
  return withClient(server, async (client) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: managedCallTimeoutMs });
    return { ...formatManagedResult(result), result: mcpCallResultOf(result, connectorFileResultMaxChars) };
  });
}

export async function readManagedResource(server: ManagedServer, uri: string): Promise<Record<string, unknown>[]> {
  return withClient(server, async (client) => {
    const read = await withTimeout(client.readResource({ uri }), listTimeoutMs);
    const contents = Array.isArray(read.contents) ? (read.contents as unknown[]) : [];
    const kept = contents.filter(
      (entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry),
    );
    if (JSON.stringify(kept).length > maxResourceChars) throw new ManagedServerFailed();
    return kept;
  });
}
