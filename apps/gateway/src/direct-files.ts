import type { IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { pipeline, type Duplex, type Readable } from "node:stream";
import { WebSocketServer } from "ws";
import { deriveDriveKey, type Person } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  answeredByGateway,
  answeredByHeader,
  DocumentRoomStatus,
  DocumentRoomTicketRequest,
  documentRoomSocketPath,
  DriveCommentImageType,
  DriveError,
  DriveMe,
  DriveVersion,
  hasRequestMarker,
  type DocumentRoomEntry,
  type DocumentRoomTicket,
  type DriveStatus,
} from "@polen/shared";
import {
  driveFrameHeaders,
  driveHtmlDocument,
  driveHtmlFrame,
  drivePreviewPath,
  parsePageEntry,
} from "@polen/shared/frames";
import { createDriveCalls, type DriveCalls } from "./drive-apps.ts";
import { FrameSeals } from "./frame-seals.ts";
import { BodyTooLarge, bridgeServiceSocket, readRequestBody, serviceAnswerPolicy } from "./service-forward.ts";
import { RoomTickets } from "./room-tickets.ts";

const browserPrefix = "/api/drive";
const drivePrefix = "/drive/api";
const roomsPrefix = "/drive/rooms/api";

const maxBodyBytes = 1_000_000;
const maxRoomSeedBytes = 48 * 1024 * 1024;
const maxSmallAnswerBytes = 64 * 1024;
const maxVersionBytes = 4 * 1024 * 1024;
const maxFrameBytes = 8 * 1024 * 1024;
const answerTimeoutMs = 10_000;
const contentTimeoutMs = 60_000;

const passedFailures = new Set([400, 403, 404, 409, 413]);
const lostAccess = new Set(["device_revoked", "signed_out"]);

const segments: Record<string, string> = {
  id: "[A-Za-z0-9_-]{8,64}",
  number: "[1-9][0-9]{0,8}",
  sha256: "[a-f0-9]{64}",
  frame: "f_[0-9a-z]{4,32}",
  position: "[0-9]{1,2}",
  key: "(?:[A-Za-z0-9._:-]|%3[Aa]){1,384}",
  alias: "[a-z][a-z0-9-]*(?::|%3[Aa])[A-Za-z0-9._~-]{1,200}",
};

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type Content =
  { kind: "json" } | { kind: "attachment" } | { kind: "picture"; types: readonly string[]; cacheControl: string };

type DriveRoute = {
  method: Method;
  path: RegExp;
  content: Content;
  keptByComputer: boolean;
  renamedErrors: Readonly<Record<string, string>>;
};

function pathPattern(template: string): RegExp {
  return new RegExp(`^${template.replace(/:([a-z0-9]+)/g, (_match, name: string) => segments[name] ?? "(?!)")}$`);
}

function driveRoute(method: Method, template: string, options: Partial<DriveRoute> = {}): DriveRoute {
  return {
    method,
    path: pathPattern(template),
    content: { kind: "json" },
    keptByComputer: false,
    renamedErrors: {},
    ...options,
  };
}

const driveRoutes: readonly DriveRoute[] = [
  driveRoute("GET", "/mine"),
  driveRoute("GET", "/shared"),
  driveRoute("GET", "/team-folders"),
  driveRoute("GET", "/folders/:id/children"),
  driveRoute("POST", "/folders"),
  driveRoute("GET", "/items/:id", { keptByComputer: true }),
  driveRoute("PATCH", "/items/:id"),
  driveRoute("GET", "/items/:id/versions"),
  driveRoute("GET", "/items/:id/versions/:number", { keptByComputer: true }),
  driveRoute("POST", "/items/:id/versions/:number/restore"),
  driveRoute("GET", "/items/:id/blobs/:sha256", { content: { kind: "attachment" }, keptByComputer: true }),
  driveRoute("GET", "/items/:id/room-files"),
  driveRoute("GET", "/items/:id/shared-data"),
  driveRoute("GET", "/items/:id/shared-data/:key"),
  driveRoute("PUT", "/items/:id/shared-data/:key"),
  driveRoute("DELETE", "/items/:id/shared-data/:key"),
  driveRoute("GET", "/items/:id/design-pictures/:frame", {
    content: { kind: "picture", types: ["image/webp"], cacheControl: "private, max-age=3600" },
  }),
  driveRoute("GET", "/items/:id/status"),
  driveRoute("PUT", "/items/:id/status"),
  driveRoute("GET", "/items/:id/comments"),
  driveRoute("POST", "/items/:id/comments"),
  driveRoute("POST", "/items/:id/comments/cell-shifts"),
  driveRoute("PATCH", "/items/:id/comments/:id"),
  driveRoute("DELETE", "/items/:id/comments/:id"),
  driveRoute("POST", "/items/:id/comments/:id/resolve"),
  driveRoute("GET", "/items/:id/comments/:id/images/:position", {
    content: {
      kind: "picture",
      types: DriveCommentImageType.options,
      cacheControl: "private, max-age=31536000, immutable",
    },
  }),
  driveRoute("GET", "/items/:id/mentionable"),
  driveRoute("GET", "/items/:id/access"),
  driveRoute("PUT", "/items/:id/grants"),
  driveRoute("POST", "/items/:id/access-requests"),
  driveRoute("DELETE", "/items/:id/access-requests/:id"),
  driveRoute("GET", "/aliases/:alias"),
  driveRoute("GET", "/directory"),
  driveRoute("GET", "/people/faces"),
  driveRoute("GET", "/search"),
  driveRoute("POST", "/move"),
  driveRoute("GET", "/trash"),
  driveRoute("POST", "/trash"),
  driveRoute("POST", "/trash/:id/restore"),
  driveRoute("GET", "/shortcuts"),
  driveRoute("POST", "/shortcuts/opens/:id"),
  driveRoute("PUT", "/shortcuts/pins/:id", { renamedErrors: { storage_full: "too_many" } }),
  driveRoute("DELETE", "/shortcuts/pins/:id"),
];

const previewUrlPath = pathPattern("/items/(:id)/versions/(:number)/preview-url");
const framePath = new RegExp(`^${drivePreviewPath}/(${segments.id})/(${segments.number})$`);
const roomPath = pathPattern("/items/(:id)/room");
const roomSeedPath = pathPattern("/items/(:id)/room/seed");
const roomTicketPath = pathPattern("/items/(:id)/room/ticket");

export type FilesSession = { person: Person; sid: string; computer: string };

type Answered = { status: number; headers: IncomingHttpHeaders; stream: IncomingMessage };
type Failure = { status: number; error: string };
type Call = {
  request: IncomingMessage;
  response: ServerResponse;
  path: string;
  url: URL;
  session: FilesSession;
  startedAt: number;
};

export type DirectFiles = {
  answer(request: IncomingMessage, response: ServerResponse, url: URL, session: FilesSession): Promise<boolean>;
  join(request: IncomingMessage, socket: Duplex, head: Buffer, url: URL, session: FilesSession): boolean;
};

async function readText(stream: Readable, limit: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk as Uint8Array);
      total += bytes.length;
      if (total > limit) return null;
      chunks.push(bytes);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  } catch {
    return null;
  }
}

async function readAnswer(stream: Readable, limit: number): Promise<unknown> {
  const text = await readText(stream, limit);
  try {
    return text === null ? null : (JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

async function failureOf(answered: Answered, renamed: Readonly<Record<string, string>> = {}): Promise<Failure> {
  const parsed = DriveError.safeParse(await readAnswer(answered.stream, maxSmallAnswerBytes));
  const code = parsed.success ? parsed.data.error : "invalid";
  if (lostAccess.has(code)) return { status: 403, error: code };
  return { status: passedFailures.has(answered.status) ? answered.status : 502, error: renamed[code] ?? code };
}

function mediaType(headers: IncomingHttpHeaders): string {
  return (headers["content-type"] ?? "").split(";")[0]?.trim() ?? "";
}

function contentHeaders(content: Content, headers: IncomingHttpHeaders): OutgoingHttpHeaders | null {
  const type = mediaType(headers);
  if (content.kind === "attachment") {
    return {
      "content-type": "application/octet-stream",
      "content-disposition": "attachment",
      "cache-control": "private, no-store",
    };
  }
  if (content.kind === "picture") {
    return content.types.includes(type) ? { "content-type": type, "cache-control": content.cacheControl } : null;
  }
  return type === "application/json" ? { "content-type": type, "cache-control": "no-store" } : null;
}

export function createDirectFiles(options: {
  publicOrigin: string;
  driveUrl: string;
  roomsUrl: string | null;
  driveMasterKey: Buffer;
  sessionKey: Buffer;
  securityHeaders: () => OutgoingHttpHeaders;
  keepOnComputer: (request: IncomingMessage, session: FilesSession, target?: string) => void;
  track: (session: FilesSession, socket: Duplex) => void;
  nowSeconds?: () => number;
}): DirectFiles {
  const drive = createDriveCalls({ driveUrl: options.driveUrl, driveMasterKey: options.driveMasterKey });
  const rooms = options.roomsUrl
    ? createDriveCalls({ driveUrl: options.roomsUrl, driveMasterKey: options.driveMasterKey })
    : null;
  const signing = { key: options.sessionKey, ...(options.nowSeconds ? { nowSeconds: options.nowSeconds } : {}) };
  const tickets = new RoomTickets(signing);
  const frames = new FrameSeals(signing);
  const refusedRooms = new WebSocketServer({ noServer: true });

  const signed = (session: FilesSession, method: string, target: string, body: Buffer | null) =>
    deviceHeaders(
      signDeviceCall({
        key: deriveDriveKey(options.driveMasterKey, session.computer),
        device: { kind: "computer", name: session.computer },
        method,
        target,
        body: body ?? "",
        ...(options.nowSeconds ? { nowSeconds: options.nowSeconds() } : {}),
      }),
    );

  const ask = (
    service: DriveCalls,
    session: FilesSession,
    method: string,
    target: string,
    body: Buffer | null,
    timeoutMs: number,
  ) =>
    new Promise<Answered | null>((resolve) => {
      service.send(
        method,
        target,
        { ...signed(session, method, target, body), ...(body ? { "content-type": "application/json" } : {}) },
        body,
        (status, headers, stream) => resolve({ status, headers, stream }),
        () => resolve(null),
        timeoutMs,
      );
    });

  const commonHeaders = (call: Call): OutgoingHttpHeaders => ({
    ...options.securityHeaders(),
    "x-content-type-options": "nosniff",
    "content-security-policy": serviceAnswerPolicy,
    [answeredByHeader]: answeredByGateway,
    "server-timing": `files;dur=${(performance.now() - call.startedAt).toFixed(1)}`,
  });

  const reply = (call: Call, status: number, body: unknown) => {
    call.response.writeHead(status, {
      ...commonHeaders(call),
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    call.response.end(JSON.stringify(body));
    return true;
  };

  const pass = (call: Call, answered: Answered, headers: OutgoingHttpHeaders) => {
    const length = answered.headers["content-length"];
    call.response.writeHead(answered.status, {
      ...commonHeaders(call),
      ...headers,
      ...(length === undefined ? {} : { "content-length": length }),
    });
    pipeline(answered.stream, call.response, () => undefined);
    return true;
  };

  const bodyOf = async (call: Call, limit: number): Promise<Buffer | null> => {
    try {
      return await readRequestBody(call.request, limit);
    } catch (error) {
      reply(call, error instanceof BodyTooLarge ? 413 : 400, { error: "invalid" });
      return null;
    }
  };

  const throughDrive = async (call: Call, route: DriveRoute): Promise<boolean> => {
    const reads = route.method === "GET";
    const body = reads ? null : await bodyOf(call, maxBodyBytes);
    if (!reads && body === null) return true;
    const answered = await ask(
      drive,
      call.session,
      route.method,
      `${drivePrefix}${call.path}${reads ? call.url.search : ""}`,
      body && body.length > 0 ? body : null,
      route.content.kind === "json" ? answerTimeoutMs : contentTimeoutMs,
    );
    if (!answered) return reads ? false : reply(call, 503, { error: "unreachable" });
    if (route.keptByComputer && [200, 403, 404].includes(answered.status)) {
      options.keepOnComputer(call.request, call.session);
    }
    if (answered.status >= 200 && answered.status < 300) {
      const headers = contentHeaders(route.content, answered.headers);
      if (headers) return pass(call, answered, headers);
      answered.stream.destroy();
      return reply(call, 502, { error: "invalid" });
    }
    const failure = await failureOf(answered, route.renamedErrors);
    if (reads && failure.error === "signed_out") return false;
    return reply(call, failure.status, { error: failure.error });
  };

  const previewUrl = async (call: Call, itemId: string, version: number): Promise<boolean> => {
    const target = `${drivePrefix}/items/${itemId}/versions/${version}`;
    const answered = await ask(drive, call.session, "GET", target, null, answerTimeoutMs);
    if (!answered) return false;
    if (answered.status !== 200) {
      const failure = await failureOf(answered);
      return failure.error === "signed_out" ? false : reply(call, failure.status, { error: failure.error });
    }
    const opened = DriveVersion.safeParse(await readAnswer(answered.stream, maxVersionBytes));
    const wanted = parsePageEntry(Object.fromEntries(call.url.searchParams));
    const frame = opened.success ? driveHtmlFrame(opened.data, wanted) : null;
    if (!frame || frame.blob.size > maxFrameBytes) return false;
    const { links, app } = frame;
    const seal = frames.issue({ itemId, version }, { sha256: frame.blob.sha256, links, app }, call.session);
    return reply(call, 200, { url: `${drivePreviewPath}/${itemId}/${version}?seal=${seal}`, links });
  };

  const sendFrame = (call: Call, status: number, body: string, headers: OutgoingHttpHeaders) => {
    call.response.writeHead(status, { ...commonHeaders(call), ...headers });
    call.response.end(body);
    return true;
  };

  const refuseFrame = (call: Call, status: number, reason: string) =>
    sendFrame(call, status, reason, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });

  const frame = async (call: Call, itemId: string, version: number): Promise<boolean> => {
    const sealed = frames.open(call.url.searchParams.get("seal"), { itemId, version }, call.session);
    if (!sealed) return refuseFrame(call, 403, "This preview link expired. Reopen the item.");
    const blob = `/items/${itemId}/blobs/${sealed.sha256}`;
    const answered = await ask(drive, call.session, "GET", `${drivePrefix}${blob}`, null, contentTimeoutMs);
    if (!answered) return refuseFrame(call, 503, "The file did not answer. Reopen the item.");
    if (answered.status !== 200) {
      answered.stream.destroy();
      return refuseFrame(call, 404, "Not found");
    }
    const html = await readText(answered.stream, maxFrameBytes);
    if (html === null) return refuseFrame(call, 502, "The file did not arrive whole. Reopen the item.");
    options.keepOnComputer(call.request, call.session, `${browserPrefix}${blob}`);
    return sendFrame(call, 200, driveHtmlDocument(html, sealed), driveFrameHeaders("html", sealed.links));
  };

  const status = async (call: Call): Promise<boolean> => {
    const answered = await ask(drive, call.session, "GET", `${drivePrefix}/me`, null, answerTimeoutMs);
    if (!answered) return false;
    if (answered.status !== 200) {
      const { error } = await failureOf(answered);
      if (error !== "device_revoked") return false;
      return reply(call, 200, { state: "device_revoked" } satisfies DriveStatus);
    }
    const person = DriveMe.safeParse(await readAnswer(answered.stream, maxSmallAnswerBytes));
    return person.success ? reply(call, 200, { state: "ready", person: person.data } satisfies DriveStatus) : false;
  };

  const roomAnswer = async (
    service: DriveCalls,
    call: Call,
    method: "GET" | "POST",
    target: string,
    body: Buffer | null,
  ): Promise<{ body: unknown } | { handled: boolean }> => {
    const answered = await ask(service, call.session, method, target, body, contentTimeoutMs);
    if (!answered) return { handled: reply(call, 503, { error: "unavailable" }) };
    if (answered.status === 200) return { body: await readAnswer(answered.stream, maxSmallAnswerBytes) };
    const failure = await failureOf(answered);
    if (method === "GET" && failure.error === "signed_out") return { handled: false };
    return {
      handled: lostAccess.has(failure.error)
        ? reply(call, 503, { error: "unavailable" })
        : reply(call, answered.status, { error: failure.error }),
    };
  };

  const room = async (service: DriveCalls, call: Call, itemId: string): Promise<boolean> => {
    const answer = await roomAnswer(service, call, "GET", `${roomsPrefix}/documents/${itemId}`, null);
    if ("handled" in answer) return answer.handled;
    const state = DocumentRoomStatus.safeParse(answer.body);
    if (!state.success) return reply(call, 502, { error: "invalid" });
    const { identity } = state.data;
    if (!identity || call.url.searchParams.get("enter") !== "1") return reply(call, 200, state.data);
    const ticket = tickets.issue({ itemId, identity }, call.session);
    return reply(call, 200, { ...state.data, ticket } satisfies DocumentRoomEntry);
  };

  const roomSeed = async (service: DriveCalls, call: Call, itemId: string): Promise<boolean> => {
    const body = await bodyOf(call, maxRoomSeedBytes);
    if (!body) return true;
    const answer = await roomAnswer(service, call, "POST", `${roomsPrefix}/documents/${itemId}/seed`, body);
    return "handled" in answer ? answer.handled : reply(call, 200, answer.body);
  };

  const roomTicket = async (call: Call, itemId: string): Promise<boolean> => {
    const body = await bodyOf(call, maxSmallAnswerBytes);
    if (!body) return true;
    let input: unknown;
    try {
      input = JSON.parse(body.toString("utf8"));
    } catch {
      input = null;
    }
    const asked = DocumentRoomTicketRequest.safeParse(input);
    if (!asked.success) return reply(call, 400, { error: "invalid" });
    const ticket = tickets.issue({ itemId, identity: asked.data.identity }, call.session);
    return reply(call, 200, { ticket } satisfies DocumentRoomTicket);
  };

  const workFor = (method: string, path: string): ((call: Call) => Promise<boolean>) | null => {
    if (method === "GET" && path === "/status") return status;
    const previewed = method === "GET" ? previewUrlPath.exec(path) : null;
    if (previewed?.[1]) return (call) => previewUrl(call, previewed[1] as string, Number(previewed[2]));
    if (rooms) {
      const seeded = method === "POST" ? roomSeedPath.exec(path)?.[1] : undefined;
      if (seeded) return (call) => roomSeed(rooms, call, seeded);
      const ticketed = method === "POST" ? roomTicketPath.exec(path)?.[1] : undefined;
      if (ticketed) return (call) => roomTicket(call, ticketed);
      const entered = method === "GET" ? roomPath.exec(path)?.[1] : undefined;
      if (entered) return (call) => room(rooms, call, entered);
    }
    const route = driveRoutes.find((candidate) => candidate.method === method && candidate.path.test(path));
    return route ? (call) => throughDrive(call, route) : null;
  };

  const refusalOf = (request: IncomingMessage): string | null => {
    const { origin } = request.headers;
    if (origin && origin !== options.publicOrigin) return "forbidden_origin";
    if (request.method !== "GET" && !hasRequestMarker((name) => request.headers[name])) return "missing_header";
    return null;
  };

  return {
    answer: async (request, response, url, session) => {
      const method = request.method ?? "GET";
      const framed = method === "GET" && url.searchParams.has("seal") ? framePath.exec(url.pathname) : null;
      if (!framed && !url.pathname.startsWith(`${browserPrefix}/`)) return false;
      const path = url.pathname.slice(browserPrefix.length);
      const work = framed?.[1]
        ? (call: Call) => frame(call, framed[1] as string, Number(framed[2]))
        : workFor(method, path);
      if (!work) return false;
      const call = { request, response, path, url, session, startedAt: performance.now() };
      const refusal = refusalOf(request);
      if (refusal) {
        request.resume();
        return reply(call, 403, { error: refusal });
      }
      return work(call);
    },
    join: (request, socket, head, url, session) => {
      if (url.pathname !== documentRoomSocketPath || !options.roomsUrl) return false;
      const place = tickets.open(url.searchParams.get("ticket"), session);
      if (!place) return false;
      const target = `${roomsPrefix}/documents/${place.itemId}/connect?identity=${place.identity}`;
      options.track(session, socket);
      bridgeServiceSocket({
        upstream: options.roomsUrl,
        target,
        headers: signed(session, "GET", target, null),
        request,
        socket,
        head,
        refused: (code) =>
          refusedRooms.handleUpgrade(request, socket, head, (client) =>
            client.close(code === 401 || code === 403 ? 4403 : 1011, "refused"),
          ),
      });
      return true;
    },
  };
}
