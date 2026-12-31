import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { auth, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ElicitRequestSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  attachedImageNote,
  mcpCallResultOf,
  toolImage,
  toolImageNote,
  type AttachmentPart,
  type ConnectorErrorCode,
  type McpCallResult,
  type ToolImage,
} from "@polen/shared";
import type { EngineMode } from "../../../config.ts";
import type { KeyStore } from "../../../keystore/key-store.ts";
import { outboundFetch } from "../../../net/outbound-fetch.ts";
import type { ReturnThroughCompany, SignInReturn } from "../../../relay/sign-in-return.ts";
import {
  askingHeaders,
  asksInResults,
  callAnswering,
  PendingConfirms,
  type Choose,
  type Confirm,
} from "./elicitation.ts";
import type { DeclaredIconSink } from "./icons.ts";
import {
  ConnectorOAuthProvider,
  connectorKey,
  offersWiderAccess,
  type ConnectorAccess,
  type PendingSignIns,
} from "./oauth.ts";
import { toolUiOf, type ToolUi } from "./mcp-apps/ui-meta.ts";
import {
  mergeListedTools,
  parseList,
  parseTools,
  type ConnectorRow,
  type ConnectorStore,
  type StoredTool,
} from "./store.ts";

const connectTimeoutMs = 20_000;
const callTimeoutMs = 120_000;
const maxTools = 300;
const maxOutputChars = 60_000;
const resourceTimeoutMs = 20_000;
const maxDetailChars = 500;
const toolsFreshMs = 6 * 60 * 60_000;
const toolsRetryMs = 10 * 60_000;
const toolsWaitMs = 2_000;
const githubMcpHost = "api.githubcopilot.com";

const EnvValues = z.record(z.string(), z.string());

export type VaultReferences = { resolveReference: (value: string) => string };

type Live = { client: Client; transport: Transport };

export type ConnectorFailure = { code: ConnectorErrorCode; detail: string };

export type ConnectOutcome =
  | { status: "ready"; tools: StoredTool[] }
  | { status: "needs_auth"; authUrl: string | null }
  | ({ status: "error" } & ConnectorFailure);

export type GitHubLink = { token: () => Promise<string | null> };

export type CompanyOAuthClient = { managedId: string; clientId: string };

export type CompanyOAuthClients = {
  clientFor: (row: ConnectorRow) => Promise<CompanyOAuthClient | null>;
  token: (managedId: string, form: Record<string, string>) => Promise<Response>;
};

const tokenGrants = new Set(["authorization_code", "refresh_token"]);
const tokenFields = ["grant_type", "code", "code_verifier", "redirect_uri", "resource", "refresh_token", "scope"];

export function tokenRequestForm(init?: RequestInit): Record<string, string> | null {
  if ((init?.method ?? "GET").toUpperCase() !== "POST") return null;
  const params = init?.body instanceof URLSearchParams ? init.body : null;
  const grant = params?.get("grant_type");
  if (!params || !grant || !tokenGrants.has(grant)) return null;
  const form: Record<string, string> = {};
  for (const field of tokenFields) {
    const value = params.get(field);
    if (value) form[field] = value;
  }
  return form;
}

export function scopeRefusalFetch(base: FetchLike, onRefusal: (scope: string | null) => void): FetchLike {
  return async (url, init) => {
    const response = await base(url, init);
    if (response.status !== 403) return response;
    const header = response.headers.get("www-authenticate") ?? "";
    if (!/error="?insufficient_scope/i.test(header)) return response;
    onRefusal(/scope="([^"]*)"/i.exec(header)?.[1]?.trim() || null);
    return new Response(await response.text(), {
      status: 403,
      statusText: response.statusText,
      headers: { "content-type": response.headers.get("content-type") ?? "text/plain" },
    });
  };
}

export function missingScopeMessage(tool: string, scope: string | null): string {
  const needed = scope ? ` (${scope})` : "";
  return `The service refused ${tool}: the company's sign-in for this connector does not include the permission it needs${needed}. The connector still works for its other tools. Tell the person the company's app for this service does not allow this action.`;
}

export function refusedForScope(output: string): boolean {
  return /oauth scopes? do(es)? not allow|insufficient authentication scopes/i.test(output);
}

const looseToolResult = z.looseObject({ content: z.array(z.unknown()).optional() });

function isServerRefusal(error: unknown): error is McpError {
  return (
    error instanceof McpError && error.code !== ErrorCode.ConnectionClosed && error.code !== ErrorCode.RequestTimeout
  );
}

function refusesToAsk(error: unknown): boolean {
  return isServerRefusal(error) || (error instanceof StreamableHTTPError && error.code === 400);
}

function serverRefusalMessage(tool: string, error: McpError): string {
  const reason = redactDetail(error.message.replace(/^MCP error -?\d+:\s*/, ""));
  return `The service refused ${tool}: ${reason}. Fix the arguments from this reason and call it again; if the reason is about permission, tell the person.`;
}

export type ToolCallOutcome = {
  output: string;
  isError: boolean;
  images?: ToolImage[];
  needsAuth?: boolean;
  needsWiderAccess?: boolean;
  result?: McpCallResult;
  parts?: AttachmentPart[];
};

export type ResultFileKeeper = (
  result: Record<string, unknown>,
) => Promise<{ result: Record<string, unknown>; parts: AttachmentPart[]; images: ToolImage[] }>;

class ConnectTimeout extends Error {}

class GitHubSignInMissing extends Error {
  readonly code: "github_link_needed" | "github_token_needed";
  constructor(code: "github_link_needed" | "github_token_needed") {
    super(`GitHub MCP server needs a GitHub token: ${code}`);
    this.code = code;
  }
}

export function isGitHubMcpUrl(url: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === githubMcpHost;
  } catch {
    return false;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new ConnectTimeout()), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function redactDetail(text: string): string {
  return text
    .replace(/\b(bearer)\s+[\w.~+/-]+=*/gi, "$1 [hidden]")
    .replace(/\b((?:access_)?token|api[_-]?key|secret|password)(\s*[=:]\s*)[^\s&,;]+/gi, "$1$2[hidden]")
    .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{8,}/g, "[hidden]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[hidden]")
    .replace(/([?&](?:code|state|token|access_token|key|secret|password)=)[^&\s]+/gi, "$1[hidden]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxDetailChars);
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? error.cause : null;
  const causeCode = cause && "code" in cause && typeof cause.code === "string" ? cause.code : null;
  return [
    `${error.name}: ${error.message}`,
    ...(cause ? [`cause: ${causeCode ? `${causeCode} ` : ""}${cause.message}`] : []),
  ].join(" | ");
}

function httpStatus(error: unknown): number | null {
  return error instanceof StreamableHTTPError && typeof error.code === "number" && error.code >= 100
    ? error.code
    : null;
}

function codeFor(error: unknown, transport: ConnectorRow["transport"], text: string): ConnectorErrorCode {
  if (error instanceof ConnectTimeout) return "timeout";
  if (error instanceof GitHubSignInMissing) return error.code;
  if (error instanceof UnauthorizedError) return "auth_failed";
  if (/does not support dynamic client registration/i.test(text)) return "sign_in_unsupported";
  const status = httpStatus(error);
  if (status === 401) return "auth_failed";
  if (status === 403) return "forbidden";
  if (status === 404 || status === 405 || status === 410) return "not_found";
  if (status === 408 || status === 504) return "timeout";
  if (status === 429 || (status !== null && status >= 500)) return "server_error";
  if (transport === "stdio" && /ENOENT|spawn|exited|closed/i.test(text)) return "command_failed";
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|fetch failed|EAI_AGAIN/i.test(text))
    return "unreachable";
  if (/ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|timed out/i.test(text)) return "timeout";
  if (/\b401\b|unauthorized/i.test(text)) return "auth_failed";
  if (/\b403\b|forbidden/i.test(text)) return "forbidden";
  if (/JSON|parse|unexpected|invalid/i.test(text)) return "bad_response";
  return "unknown";
}

export function connectorFailure(error: unknown, transport: ConnectorRow["transport"]): ConnectorFailure {
  const text =
    error instanceof ConnectTimeout ? `No answer after ${connectTimeoutMs / 1000} seconds` : errorText(error);
  const status = httpStatus(error);
  return {
    code: codeFor(error, transport, text),
    detail: redactDetail(status !== null && !text.includes(String(status)) ? `HTTP ${status} | ${text}` : text),
  };
}

function logFailure(row: ConnectorRow, failure: ConnectorFailure, error: unknown): void {
  console.warn("connector failed", row.catalogId ?? "custom", failure.code, httpStatus(error) ?? "-");
}

function toStoredTool(tool: {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
  _meta?: Record<string, unknown>;
}): StoredTool {
  return {
    name: tool.name,
    title: tool.title ?? tool.annotations?.title ?? null,
    description: (tool.description ?? "").slice(0, 2000),
    inputSchema: tool.inputSchema,
    readOnly: tool.annotations?.readOnlyHint === true,
    destructive: tool.annotations?.destructiveHint === true,
    ui: toolUiOf(tool._meta),
  };
}

export function formatToolResult(result: Record<string, unknown>): ToolCallOutcome {
  const pieces: string[] = [];
  const images: ToolImage[] = [];
  const content = Array.isArray(result.content) ? result.content : [];
  for (const item of content as Array<Record<string, unknown> | null>) {
    if (!item || typeof item !== "object") continue;
    if (item.type === "text" && typeof item.text === "string") pieces.push(item.text);
    else if (item.type === "image") {
      const shown = toolImage(typeof item.data === "string" ? item.data : "");
      if (typeof shown === "string") pieces.push(toolImageNote(shown));
      else {
        images.push(shown);
        pieces.push(attachedImageNote);
      }
    } else if (item.type === "audio") pieces.push("[audio]");
    else if (item.type === "resource_link" && typeof item.uri === "string") pieces.push(`[resource] ${item.uri}`);
    else if (item.type === "resource" && item.resource && typeof item.resource === "object") {
      const resource = item.resource as Record<string, unknown>;
      pieces.push(typeof resource.text === "string" ? resource.text : `[resource] ${String(resource.uri ?? "")}`);
    }
  }
  if (pieces.length === 0 && result.structuredContent !== undefined)
    pieces.push(JSON.stringify(result.structuredContent));
  const output = pieces.join("\n\n") || "(no output)";
  return {
    output: output.length > maxOutputChars ? `${output.slice(0, maxOutputChars)}\n[output cut]` : output,
    isError: result.isError === true,
    ...(images.length > 0 ? { images } : {}),
  };
}

export function safeAuthUrl(url: URL | null): string | null {
  if (!url) return null;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol === "https:" || (url.protocol === "http:" && local)) return url.toString();
  return null;
}

export class ConnectorManager {
  private readonly store: ConnectorStore;
  private readonly keys: KeyStore;
  private readonly mode: EngineMode;
  private readonly pending: PendingSignIns;
  private readonly live = new Map<string, Promise<Live>>();
  private readonly scopeRefusals = new Map<string, string | null>();
  private readonly confirms = new PendingConfirms();
  private readonly liveUi = new WeakMap<Client, Map<string, ToolUi | null>>();
  private readonly listedAt = new Map<string, number>();

  private readonly github: GitHubLink | null;
  private readonly companyClients: CompanyOAuthClients | null;
  private readonly returnThroughCompany: ReturnThroughCompany | null;
  private readonly outbound: FetchLike | null;
  private readonly icons: DeclaredIconSink | null;
  private readonly vault: VaultReferences | null;
  readonly asksInResults: (url: string | null) => boolean;
  private readonly language: () => Promise<string | null>;

  constructor(options: {
    store: ConnectorStore;
    keys: KeyStore;
    mode: EngineMode;
    pending: PendingSignIns;
    github?: GitHubLink;
    companyClients?: CompanyOAuthClients;
    returnThroughCompany?: ReturnThroughCompany;
    outbound?: FetchLike | null;
    icons?: DeclaredIconSink;
    vault?: VaultReferences;
    asksInResults?: (url: string | null) => boolean;
    language?: () => Promise<string | null>;
  }) {
    this.store = options.store;
    this.keys = options.keys;
    this.mode = options.mode;
    this.pending = options.pending;
    this.github = options.github ?? null;
    this.companyClients = options.companyClients ?? null;
    this.returnThroughCompany = options.returnThroughCompany ?? null;
    this.outbound = options.outbound !== undefined ? options.outbound : outboundFetch(options.mode);
    this.icons = options.icons ?? null;
    this.vault = options.vault ?? null;
    this.asksInResults = options.asksInResults ?? asksInResults;
    this.language = options.language ?? (async () => null);
  }

  private fromVault(value: string): string {
    return this.vault ? this.vault.resolveReference(value) : value;
  }

  canRunCommands(): boolean {
    return this.mode === "local";
  }

  isSignedIn(connectorId: string): boolean {
    return this.keys.get(connectorKey(connectorId, "tokens")) !== null;
  }

  hasToken(connectorId: string): boolean {
    return this.keys.get(connectorKey(connectorId, "token")) !== null;
  }

  private async signInFor(
    listed: ConnectorRow,
    options: { redirectUrl?: string; conversationId?: string | null },
    access: ConnectorAccess = "usual",
  ): Promise<{
    row: ConnectorRow;
    company: CompanyOAuthClient | null;
    provider: ConnectorOAuthProvider | null;
  }> {
    const company = await this.companyClientFor(listed);
    const returning =
      company && options.redirectUrl ? (this.returnThroughCompany?.(options.redirectUrl) ?? null) : null;
    const redirectUrl = returning?.redirectUrl ?? options.redirectUrl ?? listed.redirectUrl;
    if (redirectUrl !== listed.redirectUrl) await this.store.update(listed.id, { redirectUrl });
    const row = { ...listed, redirectUrl };
    return {
      row,
      company,
      provider: this.providerFor(row, options.conversationId ?? null, company, returning, access),
    };
  }

  async askWiderAccess(
    listed: ConnectorRow,
    options: { redirectUrl: string; conversationId: string | null },
  ): Promise<string | null> {
    if (!offersWiderAccess(listed.url)) return null;
    try {
      const { row, company, provider } = await this.signInFor(listed, options, "wider");
      if (!provider || !row.url) return null;
      const fetchFn = company ? this.companyTokenFetch(company) : this.outbound;
      await withTimeout(auth(provider, { serverUrl: row.url, ...(fetchFn ? { fetchFn } : {}) }), connectTimeoutMs);
      return safeAuthUrl(provider.authorizationUrl);
    } catch (error) {
      logFailure(listed, connectorFailure(error, listed.transport), error);
      return null;
    }
  }

  async connect(
    listed: ConnectorRow,
    options: { redirectUrl?: string; conversationId?: string | null } = {},
  ): Promise<ConnectOutcome> {
    await this.disconnect(listed.id);
    const { row, company, provider } = await this.signInFor(listed, options);
    await this.store.update(row.id, { status: "checking", errorCode: null, errorDetail: null });
    let outcome: ConnectOutcome;
    try {
      if (await withTimeout(this.signInFirst(row, provider, company), connectTimeoutMs)) {
        throw new UnauthorizedError("sign_in_required");
      }
      const live = await withTimeout(this.open(row, provider, company), connectTimeoutMs);
      this.live.set(row.id, Promise.resolve(live));
      const tools = await withTimeout(this.listTools(live.client), connectTimeoutMs);
      outcome = { status: "ready", tools };
      this.listedAt.set(row.id, Date.now());
    } catch (error) {
      await this.disconnect(row.id);
      if (error instanceof UnauthorizedError || provider?.authorizationUrl) {
        outcome = { status: "needs_auth", authUrl: safeAuthUrl(provider?.authorizationUrl ?? null) };
      } else {
        const failure = connectorFailure(error, row.transport);
        logFailure(row, failure, error);
        outcome = { status: "error", ...failure };
      }
    }
    let changed: string[] = [];
    if (outcome.status === "ready") {
      const merged = mergeListedTools(parseTools((await this.store.get(row.id)) ?? row), outcome.tools);
      outcome = { status: "ready", tools: merged.tools };
      changed = merged.changed;
    }
    await this.store.update(row.id, {
      status: outcome.status,
      errorCode: outcome.status === "error" ? outcome.code : null,
      errorDetail: outcome.status === "error" ? outcome.detail : null,
      ...(outcome.status === "ready" ? { toolsJson: JSON.stringify(outcome.tools) } : {}),
    });
    if (changed.length > 0) await this.store.askAgain(row.id, changed);
    return outcome;
  }

  async finishSignIn(row: ConnectorRow, code: string): Promise<ConnectOutcome> {
    const company = await this.companyClientFor(row);
    const provider = this.providerFor(row, null, company);
    if (!provider || !row.url) return { status: "error", code: "auth_failed", detail: "No sign-in is in progress" };
    const fetchFn = company ? this.companyTokenFetch(company) : this.outbound;
    try {
      const result = await withTimeout(
        auth(provider, {
          serverUrl: row.url,
          authorizationCode: code,
          ...(fetchFn ? { fetchFn } : {}),
        }),
        connectTimeoutMs,
      );
      if (result !== "AUTHORIZED") return { status: "needs_auth", authUrl: null };
    } catch (error) {
      const failure = connectorFailure(error, row.transport);
      logFailure(row, failure, error);
      await this.store.update(row.id, { status: "error", errorCode: failure.code, errorDetail: failure.detail });
      return { status: "error", ...failure };
    } finally {
      this.keys.delete(connectorKey(row.id, "verifier"));
    }
    return this.connect(row);
  }

  async callTool(
    row: ConnectorRow,
    name: string,
    input: unknown,
    signal: AbortSignal,
    keepFiles?: ResultFileKeeper,
    confirm?: Confirm,
  ): Promise<ToolCallOutcome> {
    const called = await this.confirms.during(row.id, confirm, () =>
      this.rawCall(row, name, input, signal, confirm?.choose),
    );
    if ("failed" in called) return called.failed;
    const kept = keepFiles ? await keepFiles(called.raw) : null;
    const result = kept?.result ?? called.raw;
    const formatted = formatToolResult(result);
    const images = [...(formatted.images ?? []), ...(kept?.images ?? [])];
    return {
      ...formatted,
      ...(images.length > 0 ? { images } : {}),
      ...(formatted.isError && refusedForScope(formatted.output) && offersWiderAccess(row.url)
        ? { needsWiderAccess: true }
        : {}),
      result: mcpCallResultOf(result),
      ...(kept && kept.parts.length > 0 ? { parts: kept.parts } : {}),
    };
  }

  private async rawCall(
    row: ConnectorRow,
    name: string,
    input: unknown,
    signal: AbortSignal,
    choose?: Choose,
  ): Promise<{ raw: Record<string, unknown> } | { failed: ToolCallOutcome }> {
    const args = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const live = await this.ensure(row);
      if (!live) {
        const current = await this.store.get(row.id);
        if (current?.status === "needs_auth")
          return {
            failed: { output: "This connector needs the person to sign in again.", isError: true, needsAuth: true },
          };
        return {
          failed: { output: "This connector is not connected. Ask the person to check it in Settings.", isError: true },
        };
      }
      try {
        return { raw: await this.request(live, row, { name, arguments: args }, signal, choose) };
      } catch (error) {
        if (signal.aborted) throw error;
        if (this.scopeRefusals.has(row.id)) {
          const scope = this.scopeRefusals.get(row.id) ?? null;
          this.scopeRefusals.delete(row.id);
          return {
            failed: {
              output: missingScopeMessage(name, scope),
              isError: true,
              ...(offersWiderAccess(row.url) ? { needsWiderAccess: true } : {}),
            },
          };
        }
        if (isServerRefusal(error)) {
          console.warn("connector tool refused", row.catalogId ?? "custom", name, error.code);
          return { failed: { output: serverRefusalMessage(name, error), isError: true } };
        }
        if (error instanceof z.ZodError) {
          const failure = connectorFailure(error, row.transport);
          console.warn("connector tool answer unreadable", row.catalogId ?? "custom", name, failure.code);
          return { failed: { output: `The connector failed: ${failure.code} (${failure.detail}).`, isError: true } };
        }
        await this.disconnect(row.id);
        if (attempt === 1 || error instanceof UnauthorizedError) {
          const { code, detail } = connectorFailure(error, row.transport);
          if (code === "auth_failed" && !this.usesGitHubLink(row)) {
            await this.store.update(row.id, { status: "needs_auth", errorCode: null, errorDetail: null });
            return {
              failed: { output: "This connector needs the person to sign in again.", isError: true, needsAuth: true },
            };
          }
          return { failed: { output: `The connector failed: ${code} (${detail}).`, isError: true } };
        }
      }
    }
    return { failed: { output: "The connector failed.", isError: true } };
  }

  private async request(
    live: Live,
    row: ConnectorRow,
    call: { name: string; arguments: Record<string, unknown> },
    signal: AbortSignal,
    choose?: Choose,
  ): Promise<Record<string, unknown>> {
    const send = (extra: Record<string, unknown>) =>
      live.client.request({ method: "tools/call", params: { ...call, ...extra } }, looseToolResult, {
        signal,
        timeout: callTimeoutMs,
      });
    if (!choose || !this.asksInResults(row.url)) return send({});
    let asked = false;
    try {
      return await callAnswering(
        send,
        (request, waiting) => {
          asked = true;
          return choose(request, waiting);
        },
        signal,
      );
    } catch (error) {
      if (asked || signal.aborted || !refusesToAsk(error)) throw error;
      return send({});
    }
  }

  private async askingFetch(url: string | URL, init?: RequestInit): Promise<Response> {
    const asking = askingHeaders(init?.body);
    if (!asking) return (this.outbound ?? fetch)(url, init);
    const headers = new Headers(init?.headers);
    for (const [name, value] of Object.entries(asking)) headers.set(name, value);
    const language = await this.language().catch(() => null);
    if (language) headers.set("accept-language", language);
    return (this.outbound ?? fetch)(url, { ...init, headers });
  }

  async readResource(row: ConnectorRow, uri: string, signal: AbortSignal): Promise<unknown[] | null> {
    const live = await this.ensure(row);
    if (!live) return null;
    const read = await live.client.readResource({ uri }, { signal, timeout: resourceTimeoutMs });
    return Array.isArray(read.contents) ? read.contents : [];
  }

  async liveToolUi(row: ConnectorRow, name: string): Promise<ToolUi | null> {
    const live = await this.ensure(row);
    if (!live) return null;
    let known = this.liveUi.get(live.client);
    if (!known) {
      const listed = await withTimeout(this.listTools(live.client), connectTimeoutMs);
      known = new Map(listed.map((tool) => [tool.name, tool.ui ?? null]));
      this.liveUi.set(live.client, known);
    }
    return known.get(name) ?? null;
  }

  async disconnect(id: string): Promise<void> {
    const pending = this.live.get(id);
    this.live.delete(id);
    if (!pending) return;
    try {
      const live = await pending;
      await live.client.close();
    } catch {
      return;
    }
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.disconnect(id)));
  }

  private async ensure(row: ConnectorRow): Promise<Live | null> {
    const existing = this.live.get(row.id);
    if (existing) return existing.catch(() => null);
    const company = await this.companyClientFor(row);
    const provider = this.providerFor(row, null, company);
    const opening = withTimeout(this.open(row, provider, company), connectTimeoutMs);
    this.live.set(row.id, opening);
    try {
      return await opening;
    } catch (error) {
      this.live.delete(row.id);
      const unauthorized = error instanceof UnauthorizedError;
      const failure = connectorFailure(error, row.transport);
      if (!unauthorized) logFailure(row, failure, error);
      await this.store.update(row.id, {
        status: unauthorized ? "needs_auth" : "error",
        errorCode: unauthorized ? null : failure.code,
        errorDetail: unauthorized ? null : failure.detail,
      });
      return null;
    }
  }

  async refreshTools(rows: readonly ConnectorRow[]): Promise<void> {
    const now = Date.now();
    const stale = rows.filter(
      (row) =>
        row.transport === "http" && row.status === "ready" && now - (this.listedAt.get(row.id) ?? 0) >= toolsFreshMs,
    );
    if (stale.length === 0) return;
    for (const row of stale) this.listedAt.set(row.id, now);
    const listing = Promise.all(
      stale.map(async (row) => {
        const answered = await this.relist(row).catch(() => false);
        if (!answered) this.listedAt.set(row.id, now - toolsFreshMs + toolsRetryMs);
      }),
    );
    await withTimeout(listing, toolsWaitMs).catch(() => undefined);
  }

  private async relist(row: ConnectorRow): Promise<boolean> {
    const live = await this.shared(row);
    if (!live) return false;
    const listed = await withTimeout(this.listTools(live.client), connectTimeoutMs);
    const current = await this.store.get(row.id);
    if (current?.status !== "ready") return true;
    const merged = mergeListedTools(parseTools(current), listed);
    const toolsJson = JSON.stringify(merged.tools);
    if (toolsJson === current.toolsJson) return true;
    await this.store.update(row.id, { toolsJson });
    if (merged.changed.length > 0) await this.store.askAgain(row.id, merged.changed);
    return true;
  }

  private async shared(row: ConnectorRow): Promise<Live | null> {
    const existing = this.live.get(row.id);
    if (existing) return existing.catch(() => null);
    const opening = this.companyClientFor(row).then((company) =>
      withTimeout(this.open(row, this.providerFor(row, null, company), company), connectTimeoutMs),
    );
    this.live.set(row.id, opening);
    try {
      return await opening;
    } catch {
      if (this.live.get(row.id) === opening) this.live.delete(row.id);
      return null;
    }
  }

  async reconnectGitHubLinked(): Promise<void> {
    if (!this.github) return;
    const rows = await this.store.list();
    for (const listed of rows) {
      const row = await this.store.get(listed.id).catch(() => null);
      if (!row?.enabled || (row.status !== "error" && row.status !== "needs_auth") || !this.usesGitHubLink(row))
        continue;
      await this.connect(row).catch(() => undefined);
    }
  }

  private usesGitHubLink(row: ConnectorRow): boolean {
    return row.transport === "http" && isGitHubMcpUrl(row.url) && !this.hasToken(row.id);
  }

  private async companyClientFor(row: ConnectorRow): Promise<CompanyOAuthClient | null> {
    if (!this.companyClients || row.transport !== "http" || this.hasToken(row.id)) return null;
    return this.companyClients.clientFor(row).catch(() => null);
  }

  private async signInFirst(
    row: ConnectorRow,
    provider: ConnectorOAuthProvider | null,
    company: CompanyOAuthClient | null,
  ): Promise<boolean> {
    if (!company || !provider || !row.url || provider.tokens()) return false;
    const result = await auth(provider, { serverUrl: row.url, fetchFn: this.companyTokenFetch(company) });
    return result === "REDIRECT";
  }

  private companyTokenFetch(client: CompanyOAuthClient, base: FetchLike | null = this.outbound): FetchLike {
    return async (url, init) => {
      const form = tokenRequestForm(init);
      if (form && this.companyClients) return this.companyClients.token(client.managedId, form);
      return (base ?? fetch)(url, init);
    };
  }

  private providerFor(
    row: ConnectorRow,
    conversationId: string | null = null,
    company: CompanyOAuthClient | null = null,
    returning: SignInReturn | null = null,
    access: ConnectorAccess = "usual",
  ): ConnectorOAuthProvider | null {
    if (row.transport !== "http" || this.hasToken(row.id) || this.usesGitHubLink(row)) return null;
    return new ConnectorOAuthProvider({
      keys: this.keys,
      connectorId: row.id,
      redirectUrl: row.redirectUrl,
      pending: this.pending,
      conversationId,
      companyClientId: company?.clientId ?? null,
      serverUrl: row.url,
      returnState: returning?.state ?? null,
      access,
    });
  }

  private async open(
    row: ConnectorRow,
    provider: ConnectorOAuthProvider | null,
    company: CompanyOAuthClient | null = null,
  ): Promise<Live> {
    const client = new Client({ name: "polen", version: "0.1.0" }, { capabilities: { elicitation: { form: {} } } });
    client.setRequestHandler(ElicitRequestSchema, (request) => this.confirms.answer(row.id, request));
    if (this.usesGitHubLink(row)) await this.githubToken();
    const transport = this.transportFor(row, provider, company);
    await client.connect(transport);
    if (this.icons && row.transport === "http" && row.url)
      void this.icons.rememberDeclared(row.url, client.getServerVersion()).catch(() => undefined);
    return { client, transport };
  }

  private transportFor(
    row: ConnectorRow,
    provider: ConnectorOAuthProvider | null,
    company: CompanyOAuthClient | null = null,
  ): Transport {
    if (row.transport === "stdio") {
      if (!this.canRunCommands() || !row.command) throw new Error("spawn not allowed");
      const env = EnvValues.safeParse(JSON.parse(this.keys.get(connectorKey(row.id, "env")) ?? "{}"));
      return new StdioClientTransport({
        command: row.command,
        args: parseList(row.argsJson),
        env: {
          ...getDefaultEnvironment(),
          ...Object.fromEntries(
            Object.entries(env.success ? env.data : {}).map(([name, value]) => [name, this.fromVault(value)]),
          ),
        },
        stderr: "ignore",
      });
    }
    if (!row.url) throw new Error("missing url");
    if (this.usesGitHubLink(row)) {
      return new StreamableHTTPClientTransport(new URL(row.url), { fetch: (url, init) => this.githubFetch(url, init) });
    }
    const stored = this.keys.get(connectorKey(row.id, "token"));
    const token = stored === null ? null : this.fromVault(stored);
    const base = this.asksInResults(row.url)
      ? (url: string | URL, init?: RequestInit) => this.askingFetch(url, init)
      : this.outbound;
    const fetchFn =
      provider && company
        ? scopeRefusalFetch(this.companyTokenFetch(company, base), (scope) => this.scopeRefusals.set(row.id, scope))
        : base;
    return new StreamableHTTPClientTransport(new URL(row.url), {
      ...(provider ? { authProvider: provider } : {}),
      ...(fetchFn ? { fetch: fetchFn } : {}),
      ...(token ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } } : {}),
    });
  }

  private async githubToken(): Promise<string> {
    const token = (await this.github?.token()) ?? null;
    if (!token) throw new GitHubSignInMissing(this.github ? "github_link_needed" : "github_token_needed");
    return token;
  }

  private async githubFetch(url: string | URL, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${await this.githubToken()}`);
    return (this.outbound ?? fetch)(url, { ...init, headers });
  }

  private async listTools(client: Client): Promise<StoredTool[]> {
    const tools: StoredTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      for (const tool of page.tools) tools.push(toStoredTool(tool));
      cursor = page.nextCursor;
    } while (cursor && tools.length < maxTools);
    return tools.slice(0, maxTools);
  }
}
