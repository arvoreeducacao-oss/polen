import { isIP } from "node:net";
import {
  httpApiPathParams,
  type HttpApiConfig,
  type HttpApiOperation,
  type ManagedConnectorCallResult,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { guardedFetch } from "./guarded-fetch.ts";
import { capManagedOutput, maxManagedOutputChars, type ListedTool } from "./managed-mcp.ts";
import { privateAddress, type HostLookup } from "./upstream.ts";

export const httpApiTimeoutMs = 20_000;
const maxResponseBytes = maxManagedOutputChars * 4;
const maxRequestBodyChars = 100_000;
const maxQueryEntries = 50;
const maxQueryValueChars = 2_000;
const placeholder = /\{([A-Za-z_][A-Za-z0-9_]{0,39})\}/g;
const bodyMethods = new Set(["POST", "PUT", "PATCH"]);
const textTypes = ["text/", "json", "xml", "javascript", "x-www-form-urlencoded", "csv", "yaml"];

type Scalar = string | number | boolean;

const apiFetches = new WeakMap<HostLookup, typeof fetch>();

export function httpApiFetch(lookup: HostLookup): typeof fetch {
  const known = apiFetches.get(lookup);
  if (known) return known;
  const made = guardedFetch({ lookup, refused: privateAddress });
  apiFetches.set(lookup, made);
  return made;
}

function operationSchema(operation: HttpApiOperation): Record<string, unknown> {
  const params = httpApiPathParams(operation.path);
  const properties: Record<string, unknown> = Object.fromEntries(
    params.map((name) => [name, { type: "string", description: `Value for {${name}} in the path.` }]),
  );
  properties.query = {
    type: "object",
    description: "Optional query string parameters.",
    additionalProperties: { type: ["string", "number", "boolean"] },
  };
  if (bodyMethods.has(operation.method)) {
    properties.body = { type: "object", description: "Optional JSON request body." };
  }
  return { type: "object", properties, required: params, additionalProperties: false };
}

export function httpApiListedTools(config: HttpApiConfig): ListedTool[] {
  return config.operations.map((operation) => ({
    name: operation.name,
    title: null,
    description: `${operation.description} (${operation.method} ${operation.path})`.slice(0, 2000),
    inputSchema: operationSchema(operation),
    readOnly: operation.standing === "read",
    destructive: operation.method === "DELETE",
    ui: null,
  }));
}

export function httpApiHeaders(auth: HttpApiConfig["auth"], secret: string | null): Record<string, string> {
  if (auth.kind === "none" || secret === null) return {};
  return auth.kind === "bearer" ? { authorization: `Bearer ${secret}` } : { [auth.header]: secret };
}

function failure(output: string): ManagedConnectorCallResult {
  return { output, isError: true };
}

function isScalar(value: unknown): value is Scalar {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Built = { url: URL; body: string | null } | { problem: string };

function buildRequest(baseUrl: string, operation: HttpApiOperation, args: Record<string, unknown>): Built {
  const base = new URL(baseUrl);
  const invalid: string[] = [];
  const path = operation.path.replace(placeholder, (_match, name: string) => {
    const value = args[name];
    if (!isScalar(value) || String(value) === "" || String(value) === "." || String(value) === "..") {
      invalid.push(name);
      return "";
    }
    return encodeURIComponent(String(value));
  });
  const [first] = invalid;
  if (first !== undefined) return { problem: `Missing or invalid path parameter "${first}".` };
  const url = new URL(`${base.href.replace(/\/+$/, "")}${path}`);
  if (url.origin !== base.origin) return { problem: "The request would leave the API host." };
  const query = args.query;
  if (query !== undefined) {
    if (!isPlainObject(query)) return { problem: '"query" must be an object.' };
    const entries = Object.entries(query);
    if (entries.length > maxQueryEntries) return { problem: '"query" has too many entries.' };
    for (const [key, value] of entries) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (!isScalar(item) || String(item).length > maxQueryValueChars) {
          return { problem: `Query parameter "${key}" must be text, a number or a boolean.` };
        }
        url.searchParams.append(key, String(item));
      }
    }
  }
  if (args.body === undefined) return { url, body: null };
  if (!bodyMethods.has(operation.method)) return { problem: "This operation takes no body." };
  const body = JSON.stringify(args.body);
  if (body === undefined || body.length > maxRequestBodyChars) return { problem: '"body" is not valid or too large.' };
  return { url, body };
}

async function readCapped(response: Response): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), cut: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total > maxResponseBytes) {
      cut = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks)).slice(0, maxResponseBytes), cut };
}

function showsAsText(contentType: string): boolean {
  const lower = contentType.toLowerCase();
  return lower === "" || textTypes.some((type) => lower.includes(type));
}

export async function callHttpApi(input: {
  baseUrl: string;
  operation: HttpApiOperation;
  headers: Record<string, string>;
  args: Record<string, unknown>;
  fetch: typeof fetch;
}): Promise<ManagedConnectorCallResult> {
  const { operation } = input;
  const built = buildRequest(input.baseUrl, operation, input.args);
  if ("problem" in built) return failure(built.problem);
  const host = built.url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) !== 0 && privateAddress(host)) return failure("The request was refused.");
  try {
    const response = await input.fetch(built.url, {
      method: operation.method,
      redirect: "manual",
      signal: AbortSignal.timeout(httpApiTimeoutMs),
      headers: {
        accept: "application/json, text/plain;q=0.9, */*;q=0.5",
        "user-agent": brand.slug,
        ...(built.body === null ? {} : { "content-type": "application/json" }),
        ...input.headers,
      },
      ...(built.body === null ? {} : { body: built.body }),
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      return failure(`HTTP ${response.status}. The API answered with a redirect, and redirects are not followed.`);
    }
    const contentType = response.headers.get("content-type") ?? "";
    const { bytes, cut } = await readCapped(response);
    const shown = showsAsText(contentType)
      ? new TextDecoder().decode(bytes)
      : `[${contentType.split(";")[0]?.trim() || "unknown type"}, ${bytes.byteLength}${cut ? "+" : ""} bytes not shown]`;
    const output = capManagedOutput(`HTTP ${response.status}\n\n${shown || "(no body)"}${cut ? "\n[output cut]" : ""}`);
    return { output, isError: !response.ok };
  } catch {
    return failure("The request failed or timed out.");
  }
}
