import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { readReceivePackHead, readReportStatus, type ReceivePackHead } from "./pkt-line.ts";
import type { PushTickets, ReadTickets } from "./tickets.ts";

const pushRoute =
  /^\/t\/([A-Za-z0-9_-]{43})\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\.git\/(info\/refs|git-receive-pack)$/;
const readRoute =
  /^\/r\/([A-Za-z0-9_-]{43})\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})\.git\/(info\/refs|git-upload-pack)$/;

const maxReportBytes = 1024 * 1024;
const defaultMaxReadRequestBytes = 32 * 1024 * 1024;

export type GitProxyOptions = {
  tickets: PushTickets;
  readTickets?: ReadTickets;
  token: () => string | null | Promise<string | null>;
  upstream?: string;
  maxPushBytes?: number;
  maxReadRequestBytes?: number;
  pushTimeoutMs?: number;
  readTimeoutMs?: number;
  advertiseTimeoutMs?: number;
};

type Target =
  | { mode: "push"; ticket: string; repository: string; tail: "info/refs" | "git-receive-pack" }
  | { mode: "read"; ticket: string; repository: string; tail: "info/refs" | "git-upload-pack" };

type Plan = { search: string; head: Buffer | null; onReport?: (body: Buffer) => void };

function parseTarget(url: URL): Target | null {
  const push = pushRoute.exec(url.pathname);
  if (push?.[1] && push[2] && push[3] && push[4]) {
    if (push[3] === "." || push[3] === "..") return null;
    return {
      mode: "push",
      ticket: push[1],
      repository: `${push[2]}/${push[3]}`,
      tail: push[4] === "info/refs" ? "info/refs" : "git-receive-pack",
    };
  }
  const read = readRoute.exec(url.pathname);
  if (read?.[1] && read[2] && read[3] && read[4]) {
    if (read[3] === "." || read[3] === "..") return null;
    return {
      mode: "read",
      ticket: read[1],
      repository: `${read[2]}/${read[3]}`,
      tail: read[4] === "info/refs" ? "info/refs" : "git-upload-pack",
    };
  }
  return null;
}

function refuse(response: ServerResponse, status: number): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  response.end(status === 404 ? "not found\n" : "refused\n");
}

function readHead(request: IncomingMessage): Promise<{ head: ReceivePackHead; buffered: Buffer } | null> {
  return new Promise((resolve) => {
    let buffered = Buffer.alloc(0);
    let done = false;
    const finish = (value: { head: ReceivePackHead; buffered: Buffer } | null) => {
      if (done) return;
      done = true;
      request.off("data", onData);
      request.off("end", onEnd);
      request.pause();
      resolve(value);
    };
    const settle = (ended: boolean) => {
      const head = readReceivePackHead(buffered);
      if (head === "invalid") return finish(null);
      if (head === "incomplete") return ended ? finish(null) : undefined;
      return finish({ head, buffered });
    };
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      settle(false);
    };
    const onEnd = () => settle(true);
    request.on("data", onData);
    request.on("end", onEnd);
    request.on("error", () => finish(null));
  });
}

function upstreamHeaders(request: IncomingMessage, token: string, target: Target): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
    "user-agent": "git/polen",
    accept: typeof request.headers.accept === "string" ? request.headers.accept : "*/*",
  };
  const protocol = request.headers["git-protocol"];
  if (typeof protocol === "string" && /^[A-Za-z0-9=:._-]{1,64}$/.test(protocol)) headers["git-protocol"] = protocol;
  if (request.method === "POST") {
    headers["content-type"] =
      target.mode === "read" ? "application/x-git-upload-pack-request" : "application/x-git-receive-pack-request";
    if (target.mode === "read" && request.headers["content-encoding"] === "gzip") {
      headers["content-encoding"] = "gzip";
    }
    const length = request.headers["content-length"];
    if (typeof length === "string" && /^\d+$/.test(length)) headers["content-length"] = length;
    else headers["transfer-encoding"] = "chunked";
  }
  return headers;
}

function forward(
  options: GitProxyOptions,
  request: IncomingMessage,
  response: ServerResponse,
  target: Target,
  plan: Plan,
): void {
  void Promise.resolve(options.token())
    .catch(() => null)
    .then((token) => {
      if (!token) return refuse(response, 403);
      return forwardWith(token, options, request, response, target, plan);
    });
}

function forwardWith(
  token: string,
  options: GitProxyOptions,
  request: IncomingMessage,
  response: ServerResponse,
  target: Target,
  plan: Plan,
): void {
  const posting = request.method === "POST";
  const limit =
    target.mode === "read"
      ? (options.maxReadRequestBytes ?? defaultMaxReadRequestBytes)
      : (options.maxPushBytes ?? 2 * 1024 * 1024 * 1024);
  if (posting) {
    const declared = request.headers["content-length"];
    if (typeof declared === "string" && /^\d+$/.test(declared) && Number(declared) > limit) {
      return refuse(response, 413);
    }
    if ((plan.head?.length ?? 0) > limit) return refuse(response, 413);
  }
  const base = options.upstream ?? "https://github.com";
  const upstream = new URL(`${base}/${target.repository}.git/${target.tail}${plan.search}`);
  const send = upstream.protocol === "https:" ? httpsRequest : httpRequest;
  const outgoing = send(
    upstream,
    { method: request.method, headers: upstreamHeaders(request, token, target) },
    (reply) => {
      const status = reply.statusCode ?? 502;
      if (status >= 300 && status < 400) {
        reply.resume();
        return refuse(response, 502);
      }
      const passed: Record<string, string> = { "cache-control": "no-store" };
      const type = reply.headers["content-type"];
      if (typeof type === "string") passed["content-type"] = type;
      response.writeHead(status, passed);
      const onReport = plan.onReport;
      if (onReport && status === 200) {
        const chunks: Buffer[] = [];
        let size = 0;
        reply.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size <= maxReportBytes) chunks.push(chunk);
        });
        reply.on("end", () => onReport(size <= maxReportBytes ? Buffer.concat(chunks) : Buffer.alloc(0)));
      }
      reply.pipe(response);
    },
  );
  const timeoutMs = !posting
    ? (options.advertiseTimeoutMs ?? 60_000)
    : target.mode === "read"
      ? (options.readTimeoutMs ?? 600_000)
      : (options.pushTimeoutMs ?? 600_000);
  const timer = setTimeout(() => {
    outgoing.destroy();
    request.destroy();
    response.destroy();
  }, timeoutMs);
  response.on("close", () => {
    clearTimeout(timer);
    if (!response.writableEnded) outgoing.destroy();
  });
  outgoing.on("error", () => refuse(response, 502));
  if (!posting) {
    outgoing.end();
    return;
  }
  let sent = plan.head?.length ?? 0;
  if (plan.head) outgoing.write(plan.head);
  if (request.readableEnded) {
    outgoing.end();
    return;
  }
  request.on("data", (chunk: Buffer) => {
    sent += chunk.length;
    if (sent <= limit) return;
    request.unpipe(outgoing);
    outgoing.destroy();
    refuse(response, 413);
    request.destroy();
  });
  request.pipe(outgoing);
  request.resume();
}

export function gitProxyHandler(options: GitProxyOptions) {
  return (request: IncomingMessage, response: ServerResponse): void => {
    const url = new URL(request.url ?? "/", "http://proxy.invalid");
    const target = parseTarget(url);
    if (!target) return refuse(response, 404);
    if (target.mode === "read") {
      if (!options.readTickets) return refuse(response, 404);
      if (target.tail === "info/refs") {
        if (request.method !== "GET" || url.search !== "?service=git-upload-pack") return refuse(response, 404);
        if (!options.readTickets.use(target.ticket, target.repository, "advertise")) return refuse(response, 403);
        return forward(options, request, response, target, { search: url.search, head: null });
      }
      if (request.method !== "POST" || url.search) return refuse(response, 404);
      if (!options.readTickets.use(target.ticket, target.repository, "upload")) return refuse(response, 403);
      const mediaType = (request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
      if (mediaType !== "application/x-git-upload-pack-request") {
        options.readTickets.burn(target.ticket);
        return refuse(response, 415);
      }
      const encoding = request.headers["content-encoding"];
      if (encoding && encoding !== "identity" && encoding !== "gzip") {
        options.readTickets.burn(target.ticket);
        return refuse(response, 415);
      }
      return forward(options, request, response, target, { search: "", head: null });
    }
    if (target.tail === "info/refs") {
      if (request.method !== "GET") return refuse(response, 404);
      if (url.search !== "?service=git-receive-pack") return refuse(response, 404);
      if (!options.tickets.use(target.ticket, target.repository, "advertise")) return refuse(response, 403);
      return forward(options, request, response, target, { search: url.search, head: null });
    }
    if (request.method !== "POST" || url.search) return refuse(response, 404);
    const encoding = request.headers["content-encoding"];
    if (encoding && encoding !== "identity") {
      options.tickets.burn(target.ticket);
      return refuse(response, 415);
    }
    void readHead(request).then((read) => {
      if (!read) {
        options.tickets.burn(target.ticket);
        return refuse(response, 403);
      }
      const { updates } = read.head;
      if (updates.length === 0) {
        if (!options.tickets.use(target.ticket, target.repository, "probe")) return refuse(response, 403);
        return forward(options, request, response, target, { search: "", head: read.buffered });
      }
      const grant = options.tickets.use(target.ticket, target.repository, "push");
      if (!grant) return refuse(response, 403);
      const [update] = updates;
      if (
        updates.length !== 1 ||
        !update ||
        update.ref !== grant.ref ||
        update.newId !== grant.commit ||
        update.oldId !== grant.previous
      ) {
        return refuse(response, 403);
      }
      return forward(options, request, response, target, {
        search: "",
        head: read.buffered,
        onReport: (body) => {
          const report = readReportStatus(body);
          options.tickets.settle(target.ticket, Boolean(report?.unpacked && report.refs.get(grant.ref) === true));
        },
      });
    });
  };
}

export async function startGitProxy(
  options: GitProxyOptions & { port: number; host?: string },
): Promise<{ server: Server; origin: string }> {
  const server = createServer(gitProxyHandler(options));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host ?? "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${address.port}` };
}
