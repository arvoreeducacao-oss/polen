import type { LookupFunction } from "node:net";
import type {
  Agent,
  Dispatcher,
  RequestInit as UndiciRequestInit,
  Response as UndiciResponse,
  fetch as undiciFetch,
} from "undici";
import type { EngineMode } from "../config.ts";
import { internalOrigin, noInternalHosts, type InternalHosts } from "./internal-hosts.ts";
import { publicAddresses, systemLookup, type Lookup } from "./network-guard.ts";

export type OutboundFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type OutboundSend = (url: URL, init: RequestInit) => Promise<Response>;

export type OutboundRefusalReason = "insecure" | "credentials" | "redirect" | "unreplayable_body";

export class OutboundRefusal extends Error {
  readonly code = "EOUTBOUNDREFUSED";
  readonly reason: OutboundRefusalReason;
  constructor(reason: OutboundRefusalReason) {
    super(`Outbound request refused: ${reason}`);
    this.name = "OutboundRefusal";
    this.reason = reason;
  }
}

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const nullBodyStatuses = new Set([101, 103, 204, 205, 304]);
const maxRedirects = 5;
const credentialHeaders = ["authorization", "cookie", "proxy-authorization"];
const forwardingHeaders = new Set(["host", "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto"]);
const bodyHeaders = ["content-type", "content-length", "content-encoding", "content-language", "content-location"];

function fetchFailed(cause: unknown): TypeError {
  return new TypeError("fetch failed", { cause: cause instanceof Error ? cause : new Error(String(cause)) });
}

function wantedFamily(family: number | string | undefined): 4 | 6 | null {
  if (family === 4 || family === "IPv4") return 4;
  if (family === 6 || family === "IPv6") return 6;
  return null;
}

export function pinnedLookup(lookup: Lookup): LookupFunction {
  return (hostname, options, callback) => {
    publicAddresses(hostname, lookup).then(
      (found) => {
        const family = wantedFamily(options.family);
        const usable = family ? found.filter((entry) => entry.family === family) : found;
        const [first] = usable;
        if (!first) {
          callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" }), "");
          return;
        }
        if (options.all) callback(null, usable);
        else callback(null, first.address, first.family);
      },
      (error: unknown) => callback(error instanceof Error ? error : new Error(String(error)), ""),
    );
  };
}

function toResponse(response: UndiciResponse): Response {
  const body = nullBodyStatuses.has(response.status)
    ? null
    : (response.body as unknown as ReadableStream<Uint8Array> | null);
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: [...response.headers],
  });
}

type HeaderValue = string | string[];

function headerPairs(headers: Dispatcher.DispatchOptions["headers"]): [string, HeaderValue][] {
  if (!headers) return [];
  if (Array.isArray(headers)) {
    const pairs: [string, HeaderValue][] = [];
    for (let index = 0; index + 1 < headers.length; index += 2) {
      pairs.push([String(headers[index]), String(headers[index + 1])]);
    }
    return pairs;
  }
  const entries: [string, HeaderValue | undefined][] =
    Symbol.iterator in headers
      ? [...(headers as Iterable<[string, HeaderValue | undefined]>)]
      : Object.entries(headers as Record<string, HeaderValue | undefined>);
  return entries.filter((entry): entry is [string, HeaderValue] => entry[1] !== undefined);
}

function towardsInternal(origin: string, host: string): Dispatcher.DispatcherComposeInterceptor {
  return (dispatch) => (options, handler) => {
    const headers: Record<string, HeaderValue> = {};
    for (const [name, value] of headerPairs(options.headers)) {
      if (!forwardingHeaders.has(name.toLowerCase())) headers[name] = value;
    }
    headers.host = host;
    headers["x-forwarded-host"] = host;
    headers["x-forwarded-proto"] = "https";
    return dispatch({ ...options, origin, headers }, handler);
  };
}

type Transports = { fetch: typeof undiciFetch; agent: Agent; internal: ReadonlyMap<string, Dispatcher> };

function pinnedSend(lookup: Lookup, internalHosts: InternalHosts): OutboundSend {
  let loaded: Promise<Transports> | null = null;
  return async (url, init) => {
    loaded ??= import("undici").then((undici) => {
      const direct = new undici.Agent();
      return {
        fetch: undici.fetch,
        agent: new undici.Agent({ connect: { lookup: pinnedLookup(lookup) } }),
        internal: new Map(
          [...internalHosts].map(([host, origin]): [string, Dispatcher] => [
            host,
            direct.compose(towardsInternal(origin, host)),
          ]),
        ),
      };
    });
    const { fetch, agent, internal } = await loaded;
    const dispatcher = (internalOrigin(url, internalHosts) ? internal.get(url.hostname) : undefined) ?? agent;
    const options = { ...init, redirect: "manual", duplex: "half", dispatcher } as unknown as UndiciRequestInit;
    return toResponse(await fetch(url, options));
  };
}

async function checkOutbound(url: URL, lookup: Lookup, internalHosts: InternalHosts): Promise<void> {
  if (url.protocol !== "https:") throw fetchFailed(new OutboundRefusal("insecure"));
  if (url.username || url.password) throw fetchFailed(new OutboundRefusal("credentials"));
  if (internalOrigin(url, internalHosts)) return;
  await publicAddresses(url.hostname, lookup).catch((error: unknown) => {
    throw fetchFailed(error);
  });
}

function redirectedInit(init: RequestInit, status: number, from: URL, to: URL): RequestInit {
  const method = (init.method ?? "GET").toUpperCase();
  const becomesGet = status === 303 ? method !== "HEAD" : (status === 301 || status === 302) && method === "POST";
  const headers = new Headers(init.headers);
  if (from.origin !== to.origin) for (const name of credentialHeaders) headers.delete(name);
  if (becomesGet) {
    for (const name of bodyHeaders) headers.delete(name);
    return { ...init, method: "GET", body: null, headers };
  }
  if (init.body instanceof ReadableStream) throw fetchFailed(new OutboundRefusal("unreplayable_body"));
  return { ...init, headers };
}

function requestOf(input: string | URL | Request, init: RequestInit | undefined): { url: URL; init: RequestInit } {
  if (!(input instanceof Request)) return { url: new URL(input), init: init ?? {} };
  return {
    url: new URL(input.url),
    init: {
      method: input.method,
      headers: input.headers,
      body: input.body,
      signal: input.signal,
      redirect: input.redirect,
      ...init,
    },
  };
}

export function guardedFetch(
  options: { lookup?: Lookup; send?: OutboundSend; internalHosts?: InternalHosts } = {},
): OutboundFetch {
  const lookup = options.lookup ?? systemLookup;
  const internalHosts = options.internalHosts ?? noInternalHosts;
  const send = options.send ?? pinnedSend(lookup, internalHosts);
  return async (input, init) => {
    const request = requestOf(input, init);
    const redirect = request.init.redirect ?? "follow";
    let url = request.url;
    let current: RequestInit = { ...request.init, redirect: "manual" };
    for (let hop = 0; ; hop += 1) {
      await checkOutbound(url, lookup, internalHosts);
      const response = await send(url, current);
      const location = redirectStatuses.has(response.status) ? response.headers.get("location") : null;
      if (redirect === "manual" || location === null) return response;
      await response.body?.cancel();
      if (redirect === "error" || hop >= maxRedirects) throw fetchFailed(new OutboundRefusal("redirect"));
      let next: URL;
      try {
        next = new URL(location, url);
      } catch (error) {
        throw fetchFailed(error);
      }
      current = redirectedInit(current, response.status, url, next);
      url = next;
    }
  };
}

const shared = new WeakMap<InternalHosts, OutboundFetch>();

export function outboundFetch(mode: EngineMode, internalHosts: InternalHosts = noInternalHosts): OutboundFetch | null {
  if (mode !== "server") return null;
  const known = shared.get(internalHosts);
  if (known) return known;
  const made = guardedFetch({ internalHosts });
  shared.set(internalHosts, made);
  return made;
}
