import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import {
  deviceHeader,
  deviceHeaders,
  deviceHeaderValue,
  legacyDeviceHeader,
  type ServiceName,
} from "@polen/identity/device";
import {
  agentWhatsappSignatureHeader,
  agentWhatsappSignaturePattern,
  agentWhatsappWebhookPath,
  agentInputFilesPath,
  legacyProxyRefusalHeader,
  proxyRefusalHeader,
  companySkillPackagesPath,
  maxAgentOutputUploadBytes,
  maxAgentResponsesBodyBytes,
  maxCompanyChatUploadBytes,
  maxCompanySkillPackageRequestBytes,
  skillPublishKeyPattern,
  maxDriveBlobBytes,
  type CompanyErrorCode,
  type DriveErrorCode,
} from "@polen/shared";

export const serviceAnswerPolicy = "sandbox; default-src 'none'";
import type { DesktopCalls } from "./desktop-calls.ts";

const bodyMarginBytes = 1024 * 1024;

export type ForwardAdmission =
  | { kind: "desktop"; service: ServiceName }
  | { kind: "proxy_token" }
  | { kind: "agent_key" }
  | { kind: "skill_publish_key" }
  | { kind: "colmeia_key" }
  | { kind: "whatsapp_webhook" };

export type ForwardErrors = {
  signedOut: string;
  revoked: string;
  invalid: string;
  unavailable: string;
  notFound: string;
};

export const driveForwardErrors = {
  signedOut: "signed_out",
  revoked: "device_revoked",
  invalid: "invalid",
  unavailable: "unavailable",
  notFound: "not_found",
} satisfies Record<keyof ForwardErrors, DriveErrorCode>;

export const orgForwardErrors = {
  signedOut: "signed_out",
  revoked: "device_revoked",
  invalid: "invalid",
  unavailable: "unavailable",
  notFound: "not_found",
} satisfies Record<keyof ForwardErrors, CompanyErrorCode>;

export type ForwardRoute = {
  prefix: string;
  upstreamPrefix: string;
  upstream: string;
  admit: ForwardAdmission;
  maxBodyBytes: number;
  largeBodies?: readonly { path: string; maxBodyBytes: number }[];
  timeoutMs: number;
  bare?: boolean;
  exact?: readonly { method: string; path: string }[];
  requestHeaders: readonly string[];
  answerHeaders: readonly string[];
  errors: ForwardErrors;
};

const proxyTokenPattern = /^(?:polenp|mossp)_[A-Za-z0-9_-]{20,128}$/;
const colmeiaKeyMaxLength = 512;
const maxColmeiaDirectoryBytes = 1_000_000;
const agentKeyPattern = /^pak_[A-Za-z0-9_-]{43}$/;

function bodyLimit(route: ForwardRoute, upstreamPath: string): number {
  const large = route.largeBodies?.find(
    (entry) => upstreamPath === entry.path || upstreamPath.startsWith(`${entry.path}/`),
  );
  return large?.maxBodyBytes ?? route.maxBodyBytes;
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

export function signedByDesktop(header: string | null): boolean {
  if (!header) return false;
  const parts = header.split(".");
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as unknown;
    if (typeof claims !== "object" || claims === null) return false;
    const device = (claims as { device?: unknown }).device;
    return typeof device === "object" && device !== null && (device as { kind?: unknown }).kind === "desktop";
  } catch {
    return false;
  }
}

export function carriesProxyToken(request: IncomingMessage): boolean {
  const bearer = /^Bearer\s+(\S+)$/i.exec(single(request.headers.authorization) ?? "")?.[1];
  const apiKey = single(request.headers["x-api-key"]);
  return [bearer, apiKey].some((value) => value !== undefined && value !== null && proxyTokenPattern.test(value));
}

export function carriesAgentKey(request: IncomingMessage): boolean {
  const bearer = /^Bearer\s+(\S+)$/i.exec(single(request.headers.authorization) ?? "")?.[1];
  return bearer !== undefined && agentKeyPattern.test(bearer);
}

export function carriesSkillPublishKey(request: IncomingMessage): boolean {
  const bearer = /^Bearer\s+(\S+)$/i.exec(single(request.headers.authorization) ?? "")?.[1];
  return bearer !== undefined && skillPublishKeyPattern.test(bearer);
}

export function carriesColmeiaKey(request: IncomingMessage): boolean {
  const key = single(request.headers["x-api-key"]);
  return key !== null && key.length > 0 && key.length <= colmeiaKeyMaxLength;
}

export function carriesWhatsappCall(request: IncomingMessage, url: URL): boolean {
  if (request.method === "GET") return url.searchParams.get("hub.mode") === "subscribe";
  const signature = single(request.headers[agentWhatsappSignatureHeader]);
  return signature !== null && agentWhatsappSignaturePattern.test(signature);
}

function admitted(route: ForwardRoute, request: IncomingMessage, url: URL): boolean {
  if (route.admit.kind === "desktop")
    return signedByDesktop(single(deviceHeaderValue((name) => request.headers[name])));
  if (route.admit.kind === "agent_key") return carriesAgentKey(request);
  if (route.admit.kind === "skill_publish_key") return carriesSkillPublishKey(request);
  if (route.admit.kind === "colmeia_key") return carriesColmeiaKey(request);
  if (route.admit.kind === "whatsapp_webhook") return carriesWhatsappCall(request, url);
  return carriesProxyToken(request);
}

export class BodyTooLarge extends Error {}

export function readRequestBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    request.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        request.removeAllListeners("data");
        request.resume();
        reject(new BodyTooLarge());
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

export function createServiceForward(options: {
  routes: readonly ForwardRoute[];
  desktops: DesktopCalls | null;
  json: (response: ServerResponse, status: number, body: unknown) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const { json } = options;

  return async (request, response, url) => {
    const route = options.routes.find(
      (candidate) => url.pathname === candidate.prefix.slice(0, -1) || url.pathname.startsWith(candidate.prefix),
    );
    if (!route) return false;
    const { errors } = route;
    const bare = route.bare === true && url.pathname === route.prefix.slice(0, -1);
    if (/%2f|%5c|\\/i.test(url.pathname) || (!bare && !url.pathname.startsWith(route.prefix))) {
      json(response, 404, { error: errors.notFound });
      return true;
    }
    if (route.exact && !route.exact.some((entry) => entry.method === request.method && entry.path === url.pathname)) {
      json(response, 404, { error: errors.notFound });
      request.resume();
      return true;
    }
    if (!admitted(route, request, url)) {
      json(response, 401, { error: errors.signedOut });
      return true;
    }
    const upstreamPath = bare
      ? route.upstreamPrefix.slice(0, -1)
      : `${route.upstreamPrefix}${url.pathname.slice(route.prefix.length)}`;
    const limit = bodyLimit(route, upstreamPath);
    const declared = Number(single(request.headers["content-length"]) ?? "0");
    if (Number.isFinite(declared) && declared > limit) {
      json(response, 413, { error: errors.invalid });
      request.resume();
      return true;
    }
    const target = `${upstreamPath}${url.search}`;
    const method = request.method ?? "GET";
    const headers: OutgoingHttpHeaders = {};
    let body: Buffer | null = null;
    if (route.admit.kind === "desktop") {
      if (!options.desktops) {
        json(response, 503, { error: errors.unavailable });
        return true;
      }
      try {
        body = await readRequestBody(request, limit);
      } catch (error) {
        json(response, error instanceof BodyTooLarge ? 413 : 400, { error: errors.invalid });
        return true;
      }
      let resigned: string | null;
      try {
        const checked = await options.desktops.verify({
          method,
          target,
          body,
          header: single(deviceHeaderValue((name) => request.headers[name])),
        });
        if (!checked.ok) {
          json(response, 401, { error: checked.reason === "unknown_device" ? errors.revoked : errors.signedOut });
          return true;
        }
        resigned = options.desktops.resign(route.admit.service, checked.claims, method, target);
      } catch {
        json(response, 503, { error: errors.unavailable });
        return true;
      }
      if (!resigned) {
        json(response, 503, { error: errors.unavailable });
        return true;
      }
      Object.assign(headers, deviceHeaders(resigned));
      const contentType = single(request.headers["content-type"]);
      if (contentType) headers["content-type"] = contentType;
      headers["content-length"] = String(body.length);
    } else {
      for (const name of route.requestHeaders) {
        const value = single(request.headers[name]);
        if (value !== null) headers[name] = value;
      }
    }
    const upstream = new URL(route.upstream);
    const send = upstream.protocol === "https:" ? httpsRequest : httpRequest;
    const outgoing = send({
      protocol: upstream.protocol,
      hostname: upstream.hostname,
      port: upstream.port || (upstream.protocol === "https:" ? 443 : 80),
      method,
      path: target,
      headers,
    });
    let finished = false;
    const fail = (status: number, error: string) => {
      if (finished) return;
      finished = true;
      outgoing.destroy();
      if (!response.headersSent) json(response, status, { error });
      else response.destroy();
    };
    outgoing.setTimeout(route.timeoutMs, () => fail(504, errors.unavailable));
    outgoing.on("error", () => fail(503, errors.unavailable));
    outgoing.on("response", (answer) => {
      if (finished) {
        answer.resume();
        return;
      }
      const answerHeaders: OutgoingHttpHeaders = {
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
        "content-security-policy": serviceAnswerPolicy,
      };
      for (const name of route.answerHeaders) {
        const value = answer.headers[name];
        if (value !== undefined) answerHeaders[name] = value;
      }
      response.writeHead(answer.statusCode ?? 502, answerHeaders);
      answer.pipe(response);
      answer.on("end", () => {
        finished = true;
      });
    });
    response.on("close", () => {
      if (!finished) outgoing.destroy();
    });
    if (body) {
      outgoing.end(body);
      return true;
    }
    let received = 0;
    request.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > limit) {
        request.unpipe(outgoing);
        fail(413, errors.invalid);
      }
    });
    request.pipe(outgoing);
    return true;
  };
}

export const roomsForwardPrefix = "/gateway/drive/rooms/api/";

const maxRoomSeedRequestBytes = 48 * 1024 * 1024;

export function serviceForwardRoutes(services: {
  drive: string | null;
  org: string | null;
  rooms?: string | null;
}): ForwardRoute[] {
  const routes: ForwardRoute[] = [];
  if (services.drive && services.rooms) {
    routes.push({
      prefix: roomsForwardPrefix,
      upstreamPrefix: "/drive/rooms/api/",
      upstream: services.rooms,
      admit: { kind: "desktop", service: "drive" },
      maxBodyBytes: maxRoomSeedRequestBytes,
      timeoutMs: 60_000,
      requestHeaders: [deviceHeader, legacyDeviceHeader, "content-type", "content-length"],
      answerHeaders: ["content-type", "content-length"],
      errors: driveForwardErrors,
    });
  }
  if (services.drive) {
    routes.push({
      prefix: "/gateway/drive/api/",
      upstreamPrefix: "/drive/api/",
      upstream: services.drive,
      admit: { kind: "desktop", service: "drive" },
      maxBodyBytes: maxDriveBlobBytes + bodyMarginBytes,
      timeoutMs: 5 * 60_000,
      requestHeaders: [deviceHeader, legacyDeviceHeader, "content-type", "content-length"],
      answerHeaders: ["content-type", "content-length", "content-disposition"],
      errors: driveForwardErrors,
    });
  }
  if (services.org) {
    routes.push(
      {
        prefix: "/gateway/org/api/",
        upstreamPrefix: "/org/api/",
        upstream: services.org,
        admit: { kind: "desktop", service: "org" },
        maxBodyBytes: maxCompanyChatUploadBytes + bodyMarginBytes,
        largeBodies: [
          {
            path: `/org/api${companySkillPackagesPath}`,
            maxBodyBytes: maxCompanySkillPackageRequestBytes + bodyMarginBytes,
          },
          {
            path: `/org/api${agentInputFilesPath}`,
            maxBodyBytes: maxAgentOutputUploadBytes + bodyMarginBytes,
          },
        ],
        timeoutMs: 60_000,
        requestHeaders: [deviceHeader, legacyDeviceHeader, "content-type", "content-length"],
        answerHeaders: ["content-type", "content-length", "content-disposition"],
        errors: orgForwardErrors,
      },
      {
        prefix: "/gateway/org/v1/responses/",
        upstreamPrefix: "/org/responses/",
        upstream: services.org,
        admit: { kind: "agent_key" },
        bare: true,
        maxBodyBytes: maxAgentResponsesBodyBytes + bodyMarginBytes,
        timeoutMs: 100_000,
        requestHeaders: ["authorization", "content-type", "content-length", "idempotency-key"],
        answerHeaders: ["content-type"],
        errors: orgForwardErrors,
      },
      {
        prefix: "/gateway/org/v1/",
        upstreamPrefix: "/org/v1/",
        upstream: services.org,
        admit: { kind: "proxy_token" },
        maxBodyBytes: 32 * 1024 * 1024,
        timeoutMs: 10 * 60_000,
        requestHeaders: [
          "authorization",
          "x-api-key",
          "content-type",
          "content-length",
          "accept",
          "anthropic-version",
          "anthropic-beta",
          "openai-beta",
        ],
        answerHeaders: ["content-type", proxyRefusalHeader, legacyProxyRefusalHeader],
        errors: orgForwardErrors,
      },
      {
        prefix: "/gateway/org/agents/",
        upstreamPrefix: "/org/agents/",
        upstream: services.org,
        admit: { kind: "agent_key" },
        maxBodyBytes: 64 * 1024,
        timeoutMs: 30_000,
        requestHeaders: ["authorization", "content-type", "content-length", "idempotency-key"],
        answerHeaders: ["content-type"],
        errors: orgForwardErrors,
      },
      {
        prefix: "/gateway/org/skill-publish/",
        upstreamPrefix: "/org/skill-publish/",
        upstream: services.org,
        admit: { kind: "skill_publish_key" },
        maxBodyBytes: maxCompanySkillPackageRequestBytes + bodyMarginBytes,
        timeoutMs: 60_000,
        requestHeaders: ["authorization", "content-type", "content-length"],
        answerHeaders: ["content-type"],
        errors: orgForwardErrors,
      },
      {
        prefix: "/gateway/internal/colmeia/",
        upstreamPrefix: "/org/internal/colmeia/",
        upstream: services.org,
        admit: { kind: "colmeia_key" },
        maxBodyBytes: 0,
        largeBodies: [{ path: "/org/internal/colmeia/directory", maxBodyBytes: maxColmeiaDirectoryBytes }],
        timeoutMs: 15_000,
        exact: [
          { method: "GET", path: "/gateway/internal/colmeia/users" },
          { method: "PUT", path: "/gateway/internal/colmeia/directory" },
        ],
        requestHeaders: ["x-api-key", "content-type", "content-length"],
        answerHeaders: ["content-type"],
        errors: orgForwardErrors,
      },
      {
        prefix: "/gateway/whatsapp/",
        upstreamPrefix: "/org/whatsapp/",
        upstream: services.org,
        admit: { kind: "whatsapp_webhook" },
        maxBodyBytes: 128 * 1024,
        timeoutMs: 15_000,
        exact: [
          { method: "GET", path: agentWhatsappWebhookPath },
          { method: "POST", path: agentWhatsappWebhookPath },
        ],
        requestHeaders: [agentWhatsappSignatureHeader, "content-type", "content-length"],
        answerHeaders: ["content-type"],
        errors: orgForwardErrors,
      },
    );
  }
  return routes;
}

function refuseUpgrade(socket: Duplex, status: number): void {
  socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

const upgradeTimeoutMs = 10_000;

export function bridgeServiceSocket(options: {
  upstream: string;
  target: string;
  headers: OutgoingHttpHeaders;
  request: IncomingMessage;
  socket: Duplex;
  head: Buffer;
  refused: (status: number) => void;
}): void {
  const { request, socket, head } = options;
  const upstream = new URL(options.upstream);
  const send = upstream.protocol === "https:" ? httpsRequest : httpRequest;
  const outgoing = send({
    protocol: upstream.protocol,
    hostname: upstream.hostname,
    port: upstream.port || (upstream.protocol === "https:" ? 443 : 80),
    method: "GET",
    path: options.target,
    headers: {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-key": single(request.headers["sec-websocket-key"]) ?? "",
      "sec-websocket-version": single(request.headers["sec-websocket-version"]) ?? "13",
      ...options.headers,
    },
  });
  let settled = false;
  const refuse = (status: number) => {
    if (settled) return;
    settled = true;
    outgoing.destroy();
    if (!socket.destroyed) options.refused(status);
  };
  outgoing.setTimeout(upgradeTimeoutMs, () => refuse(504));
  outgoing.on("upgrade", (answer, upstreamSocket, upstreamHead) => {
    settled = true;
    upstreamSocket.setTimeout(0);
    if (socket.destroyed) {
      upstreamSocket.destroy();
      return;
    }
    const lines = [`HTTP/1.1 101 ${answer.statusMessage ?? "Switching Protocols"}`];
    for (let index = 0; index + 1 < answer.rawHeaders.length; index += 2) {
      lines.push(`${answer.rawHeaders[index]}: ${answer.rawHeaders[index + 1]}`);
    }
    socket.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (upstreamHead.length > 0) socket.write(upstreamHead);
    if (head.length > 0) upstreamSocket.write(head);
    upstreamSocket.on("error", () => socket.destroy());
    upstreamSocket.on("close", () => socket.destroy());
    socket.on("close", () => upstreamSocket.destroy());
    upstreamSocket.pipe(socket);
    socket.pipe(upstreamSocket);
  });
  outgoing.on("response", (answer) => {
    answer.resume();
    refuse(answer.statusCode ?? 502);
  });
  outgoing.on("error", () => refuse(502));
  outgoing.end();
}

export function createServiceUpgrade(options: {
  routes: readonly ForwardRoute[];
  desktops: DesktopCalls | null;
}): (request: IncomingMessage, socket: Duplex, head: Buffer, url: URL) => Promise<boolean> {
  return async (request, socket, head, url) => {
    const route = options.routes.find(
      (candidate) => candidate.prefix === roomsForwardPrefix && url.pathname.startsWith(candidate.prefix),
    );
    if (!route || route.admit.kind !== "desktop") return false;
    if (/%2f|%5c|\\/i.test(url.pathname) || request.method !== "GET") {
      refuseUpgrade(socket, 404);
      return true;
    }
    const header = single(deviceHeaderValue((name) => request.headers[name]));
    if (!options.desktops || !signedByDesktop(header)) {
      refuseUpgrade(socket, options.desktops ? 401 : 503);
      return true;
    }
    const target = `${route.upstreamPrefix}${url.pathname.slice(route.prefix.length)}${url.search}`;
    let resigned: string | null;
    try {
      const checked = await options.desktops.verify({ method: "GET", target, body: new Uint8Array(), header });
      if (!checked.ok) {
        refuseUpgrade(socket, 401);
        return true;
      }
      resigned = options.desktops.resign(route.admit.service, checked.claims, "GET", target);
    } catch {
      refuseUpgrade(socket, 503);
      return true;
    }
    if (!resigned) {
      refuseUpgrade(socket, 503);
      return true;
    }
    bridgeServiceSocket({
      upstream: route.upstream,
      target,
      headers: deviceHeaders(resigned),
      request,
      socket,
      head,
      refused: (status) => refuseUpgrade(socket, status),
    });
    return true;
  };
}
