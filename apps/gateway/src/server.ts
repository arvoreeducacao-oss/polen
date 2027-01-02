import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { z } from "zod";
import {
  ComputerName,
  Person,
  deriveComputerKey,
  identityHeader,
  identityHeaders,
  legacyIdentityHeader,
  requestTarget,
  signIdentity,
} from "@polen/identity";
import { deviceHeader, legacyDeviceHeader } from "@polen/identity/device";
import {
  agentCallEnginePath,
  agentCallPath,
  desktopInstallerInternalPath,
  DesktopInstallerLink,
  engineSlackPathPrefix,
  hasRequestMarker,
  phoneAppPath,
  requestMarkerHeaders,
  signInHeaders,
} from "@polen/shared";
import type { ComputerTarget, Computers } from "./computers.ts";
import type { GatewayConfig } from "./config.ts";
import {
  CookieSigner,
  cookieNames,
  legacyCookieNames,
  readCookie,
  serializeCookie,
  withoutCookies,
} from "./cookies.ts";
import { nextInState, type OidcClient } from "./oidc.ts";
import { sendLinkPage, sendPage, type PageKind } from "./pages.ts";
import { createPushRoutes } from "./push/routes.ts";
import type { PushSender } from "./push/sender.ts";
import { MemoryPersonStore, type PersonState, type PersonStore } from "./push/store.ts";
import { createLink, linkPath } from "./relay/link.ts";
import { createRelay, relayConnectPath, relayEnginePath, type DeviceSession } from "./relay/routes.ts";
import { createExecutorAdmission, executorConnectPath, executorEnginePath } from "./executor.ts";
import { browserConnectPath, browserEnginePath, createBrowsers } from "./browsers.ts";
import { createDesktopWindow, type DesktopWindowSession } from "./desktop-window.ts";
import { createAccessRoute } from "./access-route.ts";
import { createDevicesRoute } from "./devices.ts";
import { createPrincipalsRoute } from "./principals.ts";
import { createServiceCallVerifier } from "./service-calls.ts";
import { createDesktopCalls } from "./desktop-calls.ts";
import { createDesktopSignInReturn } from "./desktop-sign-in-return.ts";
import { createServiceForward, createServiceUpgrade, serviceForwardRoutes } from "./service-forward.ts";
import { appShell } from "./app-shell.ts";
import { createDirectFiles } from "./direct-files.ts";
import { createDriveAppRoutes, createDriveCalls } from "./drive-apps.ts";
import { createScheduleRoute } from "./schedule.ts";
import { createSlackTurnsRoute } from "./slack-turns.ts";
import { createAgentCalls, type OrgRinger } from "./agent-call.ts";
import { createAgentTurnsRoute } from "./agent-turns.ts";
import { createComputerVersionRoute } from "./computer-version.ts";
import { createMeetingsRoute, orgMeetingRequests } from "./meetings.ts";
import { createSessionRoutes } from "./session-routes.ts";
import { slideFrameRoute } from "./slide-frame.ts";
import { createDesktopDownloads, httpsLocation, type InstallerLookup } from "./desktop-downloads.ts";
import {
  SessionBook,
  SessionId,
  addSession,
  describeAgent,
  newSessionId,
  withoutSession,
  type WebSession,
} from "./sessions.ts";
import { brandRoute } from "./brand-route.ts";
import { isNewDevice, noDeviceNotices, type ComputerNotifier, type DeviceNotifier } from "./device-notices.ts";
import { readBody } from "./internal.ts";
import { safeNext, safePath } from "./own-path.ts";
import { fromAnotherSite } from "./request-site.ts";

export const signInPath = "/gateway/sign-in";
export const callbackPath = "/gateway/callback";
export const signOutPath = "/gateway/sign-out";
export const appSignInPath = "/gateway/app-sign-in";

const loginLifetimeSeconds = 10 * 60;
const activityIntervalMs = 60_000;

type Spent = { session?: number; open?: number; computer?: number };

function serverTiming(spent: Spent): string {
  return Object.entries(spent)
    .map(([step, ms]) => `${step};dur=${ms.toFixed(1)}`)
    .join(", ");
}

const recheckSocketsEveryMs = 10_000;
const appSignInMaxBytes = 16 * 1024;

const LoginState = z.object({
  state: z.string().min(16),
  nonce: z.string().min(16),
  verifier: z.string().min(16),
  next: z.string(),
});
const ComputerCookie = z.object({ name: ComputerName });
const SessionCookie = z.object({ person: Person, sid: SessionId });
const seenEveryMs = 60 * 60_000;
const deviceOnlyEnginePaths = new Set([relayEnginePath, executorEnginePath, browserEnginePath, agentCallEnginePath]);

function decodedPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

function serviceOnlyEnginePath(pathname: string): boolean {
  return `${decodedPath(pathname)
    .replace(/\/{2,}/g, "/")
    .toLowerCase()}/`.startsWith(engineSlackPathPrefix);
}

type WebSignIn = {
  person: Person;
  picture: string | null;
  next: string;
  clearedLogin: string[];
  status: 302 | 303;
};

export type SignedInSession = { person: Person; sid: string; computer: string };

type Closable = {
  readonly destroyed: boolean;
  destroy(): unknown;
  once(event: "close", listener: () => void): unknown;
};
type OpenConnections = { computer: string; open: Set<Closable> };

const hopByHop = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  identityHeader,
  legacyIdentityHeader,
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
]);

export type GatewayDeps = {
  computers: Computers;
  oidc: OidcClient;
  sessionKey: Buffer;
  identityMasterKey: Buffer;
  driveMasterKey?: Buffer | null;
  orgMasterKey?: Buffer | null;
  people?: PersonStore;
  push?: PushSender | null;
  deviceNotices?: DeviceNotifier;
  computerNotices?: ComputerNotifier;
  agentRinger?: OrgRinger;
  recheckSocketsEveryMs?: number;
};

export type Gateway = { server: Server; close: () => void; drain: (limitMs: number) => Promise<void> };

export { safeNext, safePath };

function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function signInReturningTo(returnTo: string | null): string {
  return returnTo && returnTo !== "/" ? `${signInPath}?next=${encodeURIComponent(returnTo)}` : signInPath;
}

function isTopLevelNavigation(request: IncomingMessage): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const destination = request.headers["sec-fetch-dest"];
  if (destination === "document") return true;
  if (destination && destination !== "empty") return false;
  if (request.headers["sec-fetch-mode"] === "navigate") return true;
  return (request.headers.accept ?? "").includes("text/html");
}

function clientAddress(request: IncomingMessage): string {
  return request.socket.remoteAddress ?? "";
}

export function createGateway(config: GatewayConfig, deps: GatewayDeps): Gateway {
  const signer = new CookieSigner(deps.sessionKey);
  const names = cookieNames(config.secure);
  const legacyNames = legacyCookieNames(config.secure);
  const gatewayCookies = [
    names.session,
    names.computer,
    names.login,
    legacyNames.session,
    legacyNames.computer,
    legacyNames.login,
  ];
  const publicHost = new URL(config.publicOrigin).host;
  const keys = new Map<string, Buffer>();

  const keyFor = (computer: string) => {
    let key = keys.get(computer);
    if (!key) {
      key = deriveComputerKey(deps.identityMasterKey, computer);
      keys.set(computer, key);
    }
    return key;
  };

  const securityHeaders = (): OutgoingHttpHeaders =>
    config.secure ? { "strict-transport-security": "max-age=31536000; includeSubDomains" } : {};

  const serveBrand = brandRoute(securityHeaders);
  const serveSlideFrame = slideFrameRoute(securityHeaders);
  const serveAppShell = appShell(config.webDir ?? null, securityHeaders);

  const cookie = (name: string, value: string, maxAgeSeconds: number, sameSite: "Lax" | "None" = "Lax") =>
    serializeCookie(name, value, { secure: config.secure, maxAgeSeconds, sameSite });

  const people = deps.people ?? new MemoryPersonStore();
  const sessions = new SessionBook({ store: people });
  const notifyDevice = deps.deviceNotices ?? noDeviceNotices;
  const seenWritten = new Map<string, number>();
  const sessionSockets = new Map<string, OpenConnections>();
  const relaySockets = new Map<string, OpenConnections>();
  const rungSockets = new Map<string, OpenConnections>();

  const track = (book: Map<string, OpenConnections>, key: string, computer: string, connection: Closable) => {
    if (connection.destroyed) return;
    const entry = book.get(key) ?? { computer, open: new Set<Closable>() };
    entry.open.add(connection);
    book.set(key, entry);
    connection.once("close", () => {
      entry.open.delete(connection);
      if (entry.open.size === 0 && book.get(key) === entry) book.delete(key);
    });
  };

  const drop = (book: Map<string, OpenConnections>, key: string) => {
    const entry = book.get(key);
    book.delete(key);
    for (const connection of entry?.open ?? []) connection.destroy();
  };

  const rememberSeen = (computer: string, sid: string) => {
    const at = Date.now();
    if (at - (seenWritten.get(sid) ?? 0) < seenEveryMs) return;
    seenWritten.set(sid, at);
    if (seenWritten.size > 10_000) seenWritten.clear();
    void people
      .update(computer, (state) => ({
        ...state,
        sessions: state.sessions.map((item) =>
          item.id === sid ? { ...item, lastSeenAt: new Date(at).toISOString() } : item,
        ),
      }))
      .catch(() => undefined);
  };

  const sessionOf = async (request: IncomingMessage): Promise<SignedInSession | null> => {
    const sealed = signer.open("session", readCookie(request, names, legacyNames, "session"), SessionCookie);
    if (!sealed) return null;
    const domain = sealed.person.email.slice(sealed.person.email.lastIndexOf("@") + 1);
    if (!config.allowedDomains.includes(domain)) return null;
    const computer = deps.computers.nameFor(sealed.person);
    if (!(await sessions.valid(computer, sealed.sid))) return null;
    rememberSeen(computer, sealed.sid);
    return { person: sealed.person, sid: sealed.sid, computer };
  };

  const personOf = async (request: IncomingMessage): Promise<Person | null> =>
    (await sessionOf(request))?.person ?? null;

  const disconnectSession = (sid: string) => drop(sessionSockets, sid);

  const page = (
    request: IncomingMessage,
    response: ServerResponse,
    status: number,
    kind: PageKind,
    extra: OutgoingHttpHeaders = {},
    returnTo: string | null = null,
  ) => {
    for (const [name, value] of Object.entries({ ...securityHeaders(), ...extra })) {
      if (value !== undefined) response.setHeader(name, value);
    }
    const signInAgain = signInReturningTo(returnTo);
    sendPage(request, response, status, {
      kind,
      domains: config.allowedDomains,
      retryHref:
        returnTo === null && (kind === "starting" || kind === "unavailable" || kind === "download")
          ? safePath(request.url)
          : signInAgain,
      signInHref: signInAgain,
    });
  };

  const json = (response: ServerResponse, status: number, body: unknown, extra: OutgoingHttpHeaders = {}) => {
    response.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...securityHeaders(),
      ...extra,
    });
    response.end(JSON.stringify(body));
  };

  const upstreamHeaders = (
    request: IncomingMessage,
    target: string,
    computer: ComputerTarget,
    person: Person | null,
    upgrade: boolean,
  ): OutgoingHttpHeaders => {
    const headers: OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(request.headers as IncomingHttpHeaders)) {
      if (value === undefined || hopByHop.has(name)) continue;
      if (name === "cookie") {
        const kept = withoutCookies(Array.isArray(value) ? value.join("; ") : value, gatewayCookies);
        if (kept) headers.cookie = kept;
        continue;
      }
      headers[name] = value;
    }
    if (upgrade) {
      headers.connection = "Upgrade";
      headers.upgrade = request.headers.upgrade ?? "websocket";
    }
    headers.host = computer.url.host;
    headers["x-forwarded-host"] = publicHost;
    headers["x-forwarded-proto"] = config.secure ? "https" : "http";
    headers["x-forwarded-for"] = clientAddress(request);
    Object.assign(
      headers,
      identityHeaders(
        signIdentity({
          key: keyFor(computer.name),
          method: request.method ?? "GET",
          target,
          person,
          computer: computer.name,
        }),
      ),
    );
    if (hasRequestMarker((name) => request.headers[name])) Object.assign(headers, requestMarkerHeaders());
    return headers;
  };

  const openUpstream = (computer: ComputerTarget, method: string, target: string, headers: OutgoingHttpHeaders) => {
    const send = computer.url.protocol === "https:" ? httpsRequest : httpRequest;
    return send({
      protocol: computer.url.protocol,
      hostname: computer.url.hostname,
      port: computer.url.port || (computer.url.protocol === "https:" ? 443 : 80),
      method,
      path: target,
      headers,
    });
  };

  const keepActive = (name: string) => {
    deps.computers.touch(name);
    const timer = setInterval(() => deps.computers.touch(name), activityIntervalMs);
    timer.unref();
    return () => clearInterval(timer);
  };

  const forward = (
    request: IncomingMessage,
    response: ServerResponse,
    computer: ComputerTarget,
    session: SignedInSession | null,
    setCookies: string[],
    spent: Spent = {},
  ) => {
    const person = session?.person ?? null;
    const sentAt = performance.now();
    const target = requestTarget(request.url ?? "/");
    const upstream = openUpstream(
      computer,
      request.method ?? "GET",
      target,
      upstreamHeaders(request, target, computer, person, false),
    );
    const stop = keepActive(computer.name);
    upstream.on("response", (answer) => {
      const headers: OutgoingHttpHeaders = { ...securityHeaders() };
      for (const [name, value] of Object.entries(answer.headers)) {
        if (value !== undefined && !hopByHop.has(name)) headers[name] = value;
      }
      headers["server-timing"] = serverTiming({ ...spent, computer: performance.now() - sentAt });
      if (!person && answer.statusCode === 401) Object.assign(headers, signInHeaders(signInPath));
      if (setCookies.length > 0) {
        const existing = headers["set-cookie"];
        headers["set-cookie"] = [
          ...(Array.isArray(existing) ? existing : existing ? [String(existing)] : []),
          ...setCookies,
        ];
      }
      response.writeHead(answer.statusCode ?? 502, headers);
      if (String(answer.headers["content-type"] ?? "").startsWith("text/event-stream")) {
        if (session) track(sessionSockets, session.sid, session.computer, response);
        response.flushHeaders();
        request.socket.setNoDelay(true);
      }
      answer.pipe(response);
    });
    upstream.on("error", () => {
      stop();
      if (!response.destroyed) deps.computers.lost?.(computer.name);
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (isTopLevelNavigation(request)) page(request, response, 502, "unavailable");
      else json(response, 502, { error: "computer_unavailable" });
    });
    response.on("close", () => {
      stop();
      if (!upstream.destroyed) upstream.destroy();
    });
    request.pipe(upstream);
  };

  const signIn = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    try {
      const next = safeNext(url.searchParams.get("next"));
      const login = await deps.oidc.start(next);
      const state = signer.seal(
        "login",
        {
          state: login.state,
          nonce: login.nonce,
          verifier: login.verifier,
          next,
        },
        loginLifetimeSeconds,
      );
      response.writeHead(302, {
        location: login.url,
        "set-cookie": cookie(names.login, state, loginLifetimeSeconds),
        "cache-control": "no-store",
        ...securityHeaders(),
      });
      response.end();
    } catch {
      page(request, response, 502, "failed");
    }
  };

  const startWebSession = async (
    request: IncomingMessage,
    response: ServerResponse,
    { person, picture, next, clearedLogin, status }: WebSignIn,
  ) => {
    const computer = deps.computers.nameFor(person);
    const moment = new Date().toISOString();
    const session = {
      id: newSessionId(),
      createdAt: moment,
      lastSeenAt: moment,
      ...describeAgent(request.headers["user-agent"]),
    };
    let saved: PersonState;
    let earlier: WebSession[] = [];
    try {
      saved = await people.update(computer, (current) => {
        earlier = current.sessions;
        return current.blocked ? current : { ...addSession(current, session), picture };
      });
    } catch {
      page(request, response, 503, "unavailable", { "set-cookie": clearedLogin }, next);
      return;
    }
    sessions.remember(computer, saved);
    if (saved.blocked) {
      page(request, response, 403, "refused", { "set-cookie": clearedLogin }, next);
      return;
    }
    if (isNewDevice(earlier, session)) {
      notifyDevice({
        email: person.email,
        device: { id: `session:${session.id}`, kind: session.mobile ? "phone" : "desktop", name: session.agent },
        at: new Date(moment),
      });
    }
    response.writeHead(status, {
      location: next,
      "set-cookie": [
        ...clearedLogin,
        cookie(
          names.session,
          signer.seal("session", { person, sid: session.id }, config.sessionSeconds),
          config.sessionSeconds,
        ),
        cookie(legacyNames.session, "", 0),
      ],
      "cache-control": "no-store",
      ...securityHeaders(),
    });
    response.end();
  };

  const callback = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const clearLogin = [cookie(names.login, "", 0), cookie(legacyNames.login, "", 0)];
    const login = signer.open("login", readCookie(request, names, legacyNames, "login"), LoginState);
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code") ?? "";
    const returnTo = login?.next ?? safeNext(nextInState(state));
    if (!login || !code || !sameToken(state, login.state)) {
      page(request, response, 400, "failed", { "set-cookie": clearLogin }, returnTo);
      return;
    }
    const result = await deps.oidc.finish({ code, verifier: login.verifier, nonce: login.nonce });
    if (!result.ok) {
      page(
        request,
        response,
        result.reason === "refused" ? 403 : 400,
        result.reason,
        { "set-cookie": clearLogin },
        returnTo,
      );
      return;
    }
    await startWebSession(request, response, { ...result, next: login.next, clearedLogin: clearLogin, status: 302 });
  };

  const appSignIn = async (request: IncomingMessage, response: ServerResponse) => {
    if (!deps.oidc.appSignInOn) {
      json(response, 404, { error: "not_found" });
      return;
    }
    if (fromAnotherSite(request, config.publicOrigin)) {
      json(response, 403, { error: "forbidden" });
      return;
    }
    const body = await readBody(request, appSignInMaxBytes);
    if (body === null) {
      json(response, 413, { error: "too_large" });
      return;
    }
    const form = new URLSearchParams(body);
    const next = safeNext(form.get("next"));
    const result = await deps.oidc.acceptAppCredential(form.get("credential") ?? "");
    if (!result.ok) {
      page(request, response, result.reason === "refused" ? 403 : 400, result.reason, {}, next);
      return;
    }
    await startWebSession(request, response, { ...result, next, clearedLogin: [], status: 303 });
  };

  const clearedSessionCookies = () => [
    cookie(names.session, "", 0),
    cookie(names.computer, "", 0, "None"),
    cookie(legacyNames.session, "", 0),
    cookie(legacyNames.computer, "", 0, "None"),
  ];

  const signOut = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.method !== "POST" || request.headers.origin !== config.publicOrigin) {
      json(response, 403, { error: "forbidden" });
      return;
    }
    const current = await sessionOf(request).catch(() => null);
    if (current) {
      sessions.remember(
        current.computer,
        await people.update(current.computer, (state) => withoutSession(state, current.sid)),
      );
      disconnectSession(current.sid);
    }
    response.writeHead(303, {
      location: "/",
      "set-cookie": clearedSessionCookies(),
      "cache-control": "no-store",
      ...securityHeaders(),
    });
    response.end();
  };

  const disconnectDevice = (deviceId: string) => drop(relaySockets, deviceId);
  const relay = createRelay({
    publicOrigin: config.publicOrigin,
    store: people,
    computers: deps.computers,
    disconnect: disconnectDevice,
    forgetAccess: (computer, before, after) => forgetAccess(computer, before, after),
    notifyDevice,
    personOf,
    json: (response, status, body) => json(response, status, body),
  });
  const admitExecutor = createExecutorAdmission({ deviceOf: relay.deviceOf });
  const browserSockets = new Map<string, OpenConnections>();
  const revokedBrowsers = new WebSocketServer({ noServer: true });
  const browsers = createBrowsers({
    publicOrigin: config.publicOrigin,
    store: people,
    computers: deps.computers,
    disconnect: (id) => drop(browserSockets, id),
    notifyDevice,
    personOf,
    json: (response, status, body) => json(response, status, body),
  });
  const startDesktopSession: DesktopWindowSession = async (request, response, { computer, person, device, next }) => {
    if (deps.computers.nameFor(person) !== computer) {
      page(request, response, 400, "failed");
      return;
    }
    const moment = new Date().toISOString();
    const session: WebSession = {
      id: newSessionId(),
      createdAt: moment,
      lastSeenAt: moment,
      ...describeAgent(request.headers["user-agent"]),
      agent: device.name.slice(0, 80),
      mobile: false,
      device: device.id,
    };
    let saved: PersonState;
    try {
      saved = await people.update(computer, (current) => (current.blocked ? current : addSession(current, session)));
    } catch {
      page(request, response, 503, "unavailable");
      return;
    }
    sessions.remember(computer, saved);
    if (saved.blocked) {
      page(request, response, 403, "refused");
      return;
    }
    response.writeHead(302, {
      location: next,
      "set-cookie": [
        cookie(
          names.session,
          signer.seal("session", { person, sid: session.id }, config.sessionSeconds),
          config.sessionSeconds,
        ),
        cookie(legacyNames.session, "", 0),
      ],
      "cache-control": "no-store",
      ...securityHeaders(),
    });
    response.end();
  };
  const desktopWindow = createDesktopWindow({
    publicOrigin: config.publicOrigin,
    store: people,
    admit: admitExecutor,
    signedInComputer: async (request) => (await sessionOf(request))?.computer ?? null,
    startSession: startDesktopSession,
    refuse: (request, response) => page(request, response, 400, "failed"),
    json: (response, status, body) => json(response, status, body),
  });
  const pushRoute = createPushRoutes({
    publicOrigin: config.publicOrigin,
    store: people,
    sender: deps.push ?? null,
    identityMasterKey: deps.identityMasterKey,
    personOf,
    sessionIdOf: async (request) => (await sessionOf(request))?.sid ?? null,
    nameFor: (person) => deps.computers.nameFor(person),
    json: (response, status, body) => json(response, status, body),
    ...(deps.computerNotices ? { onMessage: deps.computerNotices } : {}),
  });

  const scheduleRoute = createScheduleRoute({
    identityMasterKey: deps.identityMasterKey,
    computers: deps.computers,
    json: (response, status, body) => json(response, status, body),
  });

  const serviceCalls = createServiceCallVerifier({
    driveMasterKey: deps.driveMasterKey ?? null,
    orgMasterKey: deps.orgMasterKey ?? null,
  });
  const principalsRoute = createPrincipalsRoute({
    verify: serviceCalls,
    computers: deps.computers,
    store: people,
    json: (response, status, body) => json(response, status, body),
  });
  const forgetAccess = (computer: string, before: PersonState, after: PersonState) => {
    sessions.remember(computer, after);
    for (const session of before.sessions) {
      if (!after.sessions.some((item) => item.id === session.id)) disconnectSession(session.id);
    }
    for (const device of before.devices) {
      if (!after.devices.some((item) => item.id === device.id)) disconnectDevice(device.id);
    }
  };
  const sessionRoutes = createSessionRoutes({
    publicOrigin: config.publicOrigin,
    store: people,
    sessionOf,
    forgetAccess,
    clearedCookies: clearedSessionCookies,
    json: (response, status, body, headers) => json(response, status, body, headers ?? {}),
  });
  const agentCalls = createAgentCalls({
    publicOrigin: config.publicOrigin,
    signer,
    identityMasterKey: deps.identityMasterKey,
    sessionOf,
    isSignedIn: (computer, sid) => sessions.valid(computer, sid),
    isBlocked: async (computer) => (await people.read(computer)).blocked,
    ownerOf: (computer) => deps.computers.ownerOf(computer),
    org: deps.agentRinger ?? null,
    json: (response, status, body) => json(response, status, body),
  });
  const computerVersionRoute = createComputerVersionRoute({
    publicOrigin: config.publicOrigin,
    computers: deps.computers,
    sessionOf,
    json: (response, status, body) => json(response, status, body),
  });
  const devicesRoute = createDevicesRoute({
    verify: serviceCalls,
    computers: deps.computers,
    store: people,
    forgetAccess,
    json: (response, status, body) => json(response, status, body),
  });
  const accessRoute = createAccessRoute({
    verify: serviceCalls,
    store: people,
    nameFor: (person) => deps.computers.nameFor(person),
    forgetAccess,
    json: (response, status, body) => json(response, status, body),
  });

  const slackTurnsRoute = createSlackTurnsRoute({
    verify: serviceCalls,
    computers: deps.computers,
    store: people,
    keyFor,
    json: (response, status, body, headers) => json(response, status, body, headers ?? {}),
  });

  const agentTurnsRoute = createAgentTurnsRoute({
    verify: serviceCalls,
    computers: deps.computers,
    store: people,
    keyFor,
    json: (response, status, body, headers) => json(response, status, body, headers ?? {}),
  });

  const meetingsRoute = createMeetingsRoute({
    extensions: config.extensionIds ?? [],
    org: orgMeetingRequests({ orgUrl: config.services?.org ?? null, orgMasterKey: deps.orgMasterKey ?? null }),
    personOf,
    json: (response, status, body, headers) => json(response, status, body, headers ?? {}),
  });

  const forwardRoutes = serviceForwardRoutes(config.services ?? { drive: null, org: null });
  const desktopCalls = createDesktopCalls({
    store: people,
    computers: deps.computers,
    driveMasterKey: deps.driveMasterKey ?? null,
    orgMasterKey: deps.orgMasterKey ?? null,
  });
  const serviceForward = createServiceForward({
    routes: forwardRoutes,
    desktops: desktopCalls,
    json: (response, status, body) => json(response, status, body),
  });
  const serviceUpgrade = createServiceUpgrade({ routes: forwardRoutes, desktops: desktopCalls });
  const desktopSignInReturn = createDesktopSignInReturn({
    desktops: desktopCalls,
    securityHeaders,
    refuse: (request, response) => page(request, response, 400, "failed"),
  });

  const driveAppRoute = createDriveAppRoutes({
    publicOrigin: config.publicOrigin,
    driveUrl: config.services?.drive ?? null,
    driveMasterKey: deps.driveMasterKey ?? null,
    signer,
    sessionOf: (request) => sessionOf(request).catch(() => null),
    signInRedirect: (_request, response, next) => {
      response.writeHead(303, {
        location: `${signInPath}?next=${encodeURIComponent(next)}`,
        "cache-control": "no-store",
        ...securityHeaders(),
      });
      response.end();
    },
    securityHeaders,
    json: (response, status, body, headers) => json(response, status, body, headers ?? {}),
  });

  const linkRoute = createLink({
    publicOrigin: config.publicOrigin,
    store: people,
    computers: deps.computers,
    notifyDevice,
    personOf,
    signInRedirect: (request, response) => {
      response.writeHead(303, {
        location: `${signInPath}?next=${encodeURIComponent(requestTarget(request.url ?? "/"))}`,
        "cache-control": "no-store",
        ...securityHeaders(),
      });
      response.end();
    },
    page: (request, response, status, input) => {
      for (const [name, value] of Object.entries(securityHeaders())) {
        if (value !== undefined) response.setHeader(name, value);
      }
      sendLinkPage(request, response, status, { ...input, formAction: linkPath });
    },
    json: (response, status, body) => json(response, status, body),
  });

  const driveCalls = createDriveCalls({
    driveUrl: config.services?.drive ?? null,
    driveMasterKey: deps.driveMasterKey ?? null,
  });
  const storedInstaller = async (file: string): Promise<InstallerLookup> => {
    const answer = await driveCalls.internalCall(desktopInstallerInternalPath, { file }, DesktopInstallerLink);
    if (!answer) return { kind: "failed" };
    if (answer.url === null) return { kind: "missing" };
    const location = httpsLocation(answer.url);
    return location ? { kind: "found", location } : { kind: "failed" };
  };

  const desktopDownloads = createDesktopDownloads({
    storedInstaller: config.services?.drive && deps.driveMasterKey ? storedInstaller : null,
    signedIn: async (request) => (await sessionOf(request).catch(() => null)) !== null,
    signInRedirect: (_request, response, next) => {
      response.writeHead(303, {
        location: `${signInPath}?next=${encodeURIComponent(next)}`,
        "cache-control": "no-store",
        ...securityHeaders(),
      });
      response.end();
    },
    unavailable: (request, response, status) => page(request, response, status, "download"),
    securityHeaders,
    json: (response, status, body) => json(response, status, body),
  });

  const keepOnComputer = async (request: IncomingMessage, session: SignedInSession, target: string) => {
    const computer = await deps.computers.running(session.computer);
    if (!computer) return;
    const upstream = openUpstream(
      computer,
      "GET",
      target,
      upstreamHeaders(request, target, computer, session.person, false),
    );
    upstream.setTimeout(activityIntervalMs, () => upstream.destroy());
    upstream.on("response", (answer) => answer.resume());
    upstream.on("error", () => undefined);
    upstream.end();
  };

  const directFiles =
    config.services?.drive && deps.driveMasterKey && config.directFiles !== false
      ? createDirectFiles({
          publicOrigin: config.publicOrigin,
          driveUrl: config.services.drive,
          roomsUrl: config.services.rooms ?? null,
          driveMasterKey: deps.driveMasterKey,
          sessionKey: deps.sessionKey,
          securityHeaders,
          keepOnComputer: (request, session, target = requestTarget(request.url ?? "/")) =>
            void keepOnComputer(request, session, target).catch(() => undefined),
          track: (session, socket) => track(sessionSockets, session.sid, session.computer, socket),
        })
      : null;

  const gatewayRoute = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    if (url.pathname === signInPath && request.method === "GET") return signIn(request, response, url);
    if (url.pathname === callbackPath && request.method === "GET") return callback(request, response, url);
    if (url.pathname === signOutPath) return signOut(request, response);
    if (url.pathname === appSignInPath && request.method === "POST") return appSignIn(request, response);
    if (url.pathname === phoneAppPath && request.method === "GET") {
      const marker = config.phoneAppUserAgent;
      return json(response, 200, { phoneApp: Boolean(marker && request.headers["user-agent"]?.includes(marker)) });
    }
    if (url.pathname === "/gateway/health") {
      response.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" });
      response.end("ok");
      return;
    }
    if (await desktopDownloads(request, response, url)) return;
    if (await serviceForward(request, response, url)) return;
    if (await sessionRoutes(request, response, url)) return;
    if (await agentCalls.route(request, response, url)) return;
    if (await computerVersionRoute(request, response, url)) return;
    if (await linkRoute(request, response, url)) return;
    if (await pushRoute(request, response, url)) return;
    if (await scheduleRoute(request, response, url)) return;
    if (await principalsRoute(request, response, url)) return;
    if (await devicesRoute(request, response, url)) return;
    if (await accessRoute(request, response, url)) return;
    if (await slackTurnsRoute(request, response, url)) return;
    if (await agentTurnsRoute(request, response, url)) return;
    if (await meetingsRoute(request, response, url)) return;
    if (await desktopWindow(request, response, url)) return;
    if (await browsers.route(request, response, url)) return;
    if (await relay.route(request, response, url)) return;
    json(response, 404, { error: "not_found" });
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(requestTarget(request.url ?? "/"), config.publicOrigin);
    if (await driveAppRoute(request, response, url)) return;
    if (url.pathname.startsWith("/gateway/")) return gatewayRoute(request, response, url);
    if (serveBrand(request, response, url)) return;
    if (serveSlideFrame(request, response, url)) return;
    if (await desktopSignInReturn(request, response, url)) return;
    if (deviceOnlyEnginePaths.has(url.pathname) || serviceOnlyEnginePath(url.pathname)) {
      return json(response, 404, { error: "not_found" });
    }
    const arrivedAt = performance.now();
    const current = await sessionOf(request);
    if (current) {
      if (await directFiles?.answer(request, response, url, current)) return;
      const signedInAt = performance.now();
      const opened = await deps.computers.open(current.person, undefined, { renewBehind: true });
      const spent = { session: signedInAt - arrivedAt, open: performance.now() - signedInAt };
      if (opened.state !== "ready") {
        const starting = opened.state === "starting";
        const navigation = isTopLevelNavigation(request);
        if (starting && (await serveAppShell(request, response, url, navigation))) return;
        if (navigation) page(request, response, 503, starting ? "starting" : "unavailable");
        else
          json(
            response,
            503,
            { error: starting ? "computer_starting" : "computer_unavailable" },
            { "retry-after": "3" },
          );
        return;
      }
      const remembered = signer.open("computer", readCookie(request, names, legacyNames, "computer"), ComputerCookie);
      const setCookies =
        remembered?.name === opened.target.name
          ? []
          : [
              cookie(
                names.computer,
                signer.seal("computer", { name: opened.target.name }, config.sessionSeconds),
                config.sessionSeconds,
                "None",
              ),
            ];
      forward(request, response, opened.target, current, setCookies, spent);
      return;
    }
    if (!isTopLevelNavigation(request)) {
      const routed = signer.open("computer", readCookie(request, names, legacyNames, "computer"), ComputerCookie);
      const target = routed ? await deps.computers.running(routed.name) : null;
      if (target) {
        forward(request, response, target, null, []);
        return;
      }
      json(response, 401, { error: "signed_out" }, signInHeaders(signInPath));
      return;
    }
    response.writeHead(302, {
      location: `${signInPath}?next=${encodeURIComponent(requestTarget(request.url ?? "/"))}`,
      "cache-control": "no-store",
      ...securityHeaders(),
    });
    response.end();
  };

  const refuseUpgrade = (socket: Duplex, status: number, reason: string) => {
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  const bridgeUpgrade = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    computer: ComputerTarget,
    person: Person,
    target: string,
    activity: boolean,
  ) => {
    const headers = upstreamHeaders(request, target, computer, person, true);
    delete headers.authorization;
    delete headers[deviceHeader];
    delete headers[legacyDeviceHeader];
    const upstream = openUpstream(computer, "GET", target, headers);
    upstream.on("upgrade", (answer, upstreamSocket, upstreamHead) => {
      const lines = [`HTTP/1.1 101 ${answer.statusMessage ?? "Switching Protocols"}`];
      for (let index = 0; index + 1 < answer.rawHeaders.length; index += 2) {
        lines.push(`${answer.rawHeaders[index]}: ${answer.rawHeaders[index + 1]}`);
      }
      socket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (upstreamHead.length > 0) socket.write(upstreamHead);
      if (head.length > 0) upstreamSocket.write(head);
      const stop = activity ? keepActive(computer.name) : () => undefined;
      upstreamSocket.on("error", () => socket.destroy());
      upstreamSocket.on("close", () => {
        stop();
        socket.destroy();
      });
      socket.on("close", () => {
        stop();
        upstreamSocket.destroy();
      });
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
    });
    upstream.on("response", (answer) => {
      refuseUpgrade(socket, answer.statusCode ?? 502, answer.statusMessage ?? "Bad Gateway");
      answer.resume();
    });
    upstream.on("error", () => refuseUpgrade(socket, 502, "Bad Gateway"));
    upstream.end();
  };

  const deviceTarget = (path: string, session: DeviceSession) =>
    `${path}?${new URLSearchParams({ device: session.device.id, name: session.device.name }).toString()}`;

  const relayUpgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const session = await relay.deviceOf(request);
    if (!session) return refuseUpgrade(socket, 401, "Unauthorized");
    const computer = await deps.computers.running(session.computer);
    if (!computer) return refuseUpgrade(socket, 503, "Service Unavailable");
    track(relaySockets, session.device.id, session.computer, socket);
    bridgeUpgrade(
      request,
      socket,
      head,
      computer,
      session.device.person,
      deviceTarget(relayEnginePath, session),
      false,
    );
  };

  const executorUpgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const admission = await admitExecutor(request);
    if (!admission.ok) {
      return refuseUpgrade(socket, admission.status, admission.status === 401 ? "Unauthorized" : "Forbidden");
    }
    const { session } = admission;
    const computer = await deps.computers.running(session.computer);
    if (!computer) return refuseUpgrade(socket, 503, "Service Unavailable");
    track(relaySockets, session.device.id, session.computer, socket);
    bridgeUpgrade(
      request,
      socket,
      head,
      computer,
      session.device.person,
      deviceTarget(executorEnginePath, session),
      false,
    );
  };

  const browserUpgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const admission = await browsers.admit(request);
    if (admission.kind === "revoked") {
      revokedBrowsers.handleUpgrade(request, socket, head, (client) => client.close(admission.code, "revoked"));
      return;
    }
    if (admission.kind === "refused") return refuseUpgrade(socket, 401, "Unauthorized");
    const computer = await deps.computers.running(admission.computer);
    if (!computer) return refuseUpgrade(socket, 503, "Service Unavailable");
    track(browserSockets, admission.browser.id, admission.computer, socket);
    delete request.headers.origin;
    const target = `${browserEnginePath}?${new URLSearchParams({ device: admission.browser.id, name: admission.browser.name }).toString()}`;
    bridgeUpgrade(request, socket, head, computer, admission.browser.person, target, false);
  };

  const agentCallUpgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const caller = await agentCalls.admit(request);
    if (!caller) return refuseUpgrade(socket, 401, "Unauthorized");
    const opened = await deps.computers.open(caller.person);
    if (opened.state !== "ready") return refuseUpgrade(socket, 503, "Service Unavailable");
    if (caller.sid === null) track(rungSockets, caller.call, caller.computer, socket);
    else track(sessionSockets, caller.sid, caller.computer, socket);
    delete request.headers.origin;
    bridgeUpgrade(request, socket, head, opened.target, caller.person, caller.target, true);
  };

  const upgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const pathname = new URL(requestTarget(request.url ?? "/"), config.publicOrigin).pathname;
    if (pathname === relayConnectPath) return relayUpgrade(request, socket, head);
    if (await serviceUpgrade(request, socket, head, new URL(requestTarget(request.url ?? "/"), config.publicOrigin))) {
      return;
    }
    if (pathname === executorConnectPath) return executorUpgrade(request, socket, head);
    if (pathname === browserConnectPath) return browserUpgrade(request, socket, head);
    if (pathname === agentCallPath) return agentCallUpgrade(request, socket, head);
    if (deviceOnlyEnginePaths.has(pathname) || serviceOnlyEnginePath(pathname)) {
      return refuseUpgrade(socket, 404, "Not Found");
    }
    const current = await sessionOf(request);
    if (!current) return refuseUpgrade(socket, 401, "Unauthorized");
    if (request.headers.origin !== config.publicOrigin) return refuseUpgrade(socket, 403, "Forbidden");
    const url = new URL(requestTarget(request.url ?? "/"), config.publicOrigin);
    if (directFiles?.join(request, socket, head, url, current)) return;
    const opened = await deps.computers.open(current.person);
    if (opened.state !== "ready") return refuseUpgrade(socket, 503, "Service Unavailable");
    track(sessionSockets, current.sid, current.computer, socket);
    bridgeUpgrade(request, socket, head, opened.target, current.person, requestTarget(request.url ?? "/"), true);
  };

  const inFlight = new Set<ServerResponse>();
  let whenIdle: (() => void) | null = null;
  const server = createServer((request, response) => {
    inFlight.add(response);
    response.on("close", () => {
      inFlight.delete(response);
      if (inFlight.size === 0) whenIdle?.();
    });
    handle(request, response).catch(() => {
      if (!response.headersSent) json(response, 500, { error: "internal" });
      else response.destroy();
    });
  });
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    upgrade(request, socket, head).catch(() => socket.destroy());
  });
  server.headersTimeout = 30_000;

  const recheckSockets = async () => {
    const states = new Map<string, Promise<PersonState | null>>();
    const freshState = (computer: string) => {
      let pending = states.get(computer);
      if (!pending) {
        pending = people.read(computer).then(
          (state) => {
            sessions.remember(computer, state);
            return state;
          },
          () => null,
        );
        states.set(computer, pending);
      }
      return pending;
    };
    for (const [sid, entry] of [...sessionSockets]) {
      await freshState(entry.computer);
      if (!(await sessions.valid(entry.computer, sid))) disconnectSession(sid);
    }
    for (const [call, entry] of [...rungSockets]) {
      if ((await freshState(entry.computer))?.blocked) drop(rungSockets, call);
    }
    for (const [deviceId, entry] of [...relaySockets]) {
      const state = await freshState(entry.computer);
      if (state && (state.blocked || !state.devices.some((device) => device.id === deviceId))) {
        disconnectDevice(deviceId);
      }
    }
  };
  let rechecking = false;
  const recheckTimer = setInterval(() => {
    if (rechecking) return;
    rechecking = true;
    recheckSockets()
      .catch(() => undefined)
      .finally(() => {
        rechecking = false;
      });
  }, deps.recheckSocketsEveryMs ?? recheckSocketsEveryMs);
  recheckTimer.unref();

  const close = () => {
    clearInterval(recheckTimer);
    deps.computers.close();
    server.close();
    server.closeAllConnections();
  };

  let draining: Promise<void> | null = null;
  const drain = (limitMs: number) => {
    draining ??= new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(limit);
        whenIdle = null;
        close();
        resolve();
      };
      const limit = setTimeout(finish, limitMs);
      whenIdle = finish;
      server.close();
      server.closeIdleConnections();
      if (inFlight.size === 0) finish();
    });
    return draining;
  };

  return { server, close, drain };
}
