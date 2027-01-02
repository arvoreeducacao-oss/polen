import { createHash } from "node:crypto";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Transform, pipeline, type Readable } from "node:stream";
import { z } from "zod";
import { deriveServiceKey, type Person } from "@polen/identity";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import {
  DriveAppApprovalAnswer,
  DriveAppApprovalId,
  DriveAppAuthorizeAnswer,
  driveAppApprovalsPath,
  driveAppAuthorizePath,
  driveAppBlobsPath,
  driveAppInternalApprovalPath,
  driveAppInternalAuthorizePath,
  driveAppIssuerPath,
  driveAppRegisterPath,
  driveAppResourceMetadataPath,
  driveAppResourcePath,
  driveAppRevokePath,
  driveAppServerMetadataPaths,
  driveAppTokenPath,
  driveSlackPreviewImagePath,
  driveSlackPreviewImageUpstreamPath,
  maxDriveFileBytes,
  type DriveAppApprovalDecision,
  type DriveAppAuthorizeParams,
} from "@polen/shared";
import type { CookieSigner } from "./cookies.ts";
import { sendAppConsentPage, sendAppWritePage } from "./pages.ts";

const consentLifetimeSeconds = 10 * 60;
const maxFormBytes = 16 * 1024;
const maxSmallBodyBytes = 64 * 1024;
const maxMcpBodyBytes = 1_000_000;
const upstreamTimeoutMs = 60_000;

type Forward = {
  methods: readonly string[];
  upstreamPath: string;
  maxBodyBytes: number;
  requestHeaders: readonly string[];
  answerHeaders: readonly string[];
  openToBrowsers: boolean;
  streamed?: boolean;
};

const metadataForward = (upstreamPath: string): Forward => ({
  methods: ["GET", "HEAD"],
  upstreamPath,
  maxBodyBytes: 0,
  requestHeaders: [],
  answerHeaders: ["content-type"],
  openToBrowsers: true,
});

const oauthForward = (upstreamPath: string): Forward => ({
  methods: ["POST"],
  upstreamPath,
  maxBodyBytes: maxSmallBodyBytes,
  requestHeaders: ["content-type", "accept"],
  answerHeaders: ["content-type", "pragma"],
  openToBrowsers: false,
});

export function driveAppForwards(): Map<string, Forward> {
  const forwards = new Map<string, Forward>([
    [driveAppResourceMetadataPath, metadataForward("/drive/apps/resource-metadata")],
    [driveAppRegisterPath, oauthForward("/drive/apps/register")],
    [driveAppTokenPath, oauthForward("/drive/apps/token")],
    [driveAppRevokePath, oauthForward("/drive/apps/revoke")],
    [
      driveAppResourcePath,
      {
        methods: ["GET", "POST", "DELETE"],
        upstreamPath: "/drive/mcp",
        maxBodyBytes: maxMcpBodyBytes,
        requestHeaders: ["authorization", "content-type", "accept", "mcp-protocol-version", "mcp-session-id"],
        answerHeaders: ["content-type", "www-authenticate", "retry-after", "mcp-session-id"],
        openToBrowsers: false,
      },
    ],
    [
      driveAppBlobsPath,
      {
        methods: ["PUT"],
        upstreamPath: "/drive/app-blobs",
        maxBodyBytes: maxDriveFileBytes,
        requestHeaders: ["authorization", "content-type"],
        answerHeaders: ["content-type", "www-authenticate", "retry-after"],
        openToBrowsers: false,
        streamed: true,
      },
    ],
  ]);
  for (const path of driveAppServerMetadataPaths) forwards.set(path, metadataForward("/drive/apps/server-metadata"));
  forwards.set(driveSlackPreviewImagePath, {
    methods: ["GET", "HEAD"],
    upstreamPath: driveSlackPreviewImageUpstreamPath,
    maxBodyBytes: 0,
    requestHeaders: [],
    answerHeaders: ["content-type", "cache-control"],
    openToBrowsers: false,
  });
  return forwards;
}

const ConsentToken = z.object({ sid: z.string(), digest: z.string() });
const ApprovalToken = z.object({ sid: z.string(), id: z.string() });

type SessionLike = { person: Person; sid: string };

export type DriveAppRoutesOptions = {
  publicOrigin: string;
  driveUrl: string | null;
  driveMasterKey: Buffer | null;
  signer: CookieSigner;
  sessionOf: (request: IncomingMessage) => Promise<SessionLike | null>;
  signInRedirect: (request: IncomingMessage, response: ServerResponse, next: string) => void;
  securityHeaders: () => OutgoingHttpHeaders;
  json: (response: ServerResponse, status: number, body: unknown, headers?: OutgoingHttpHeaders) => void;
};

class TooLarge extends Error {}

function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    request.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        request.removeAllListeners("data");
        request.resume();
        reject(new TooLarge());
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function cappedBody(request: IncomingMessage, limit: number): Readable {
  let total = 0;
  const body = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      total += chunk.length;
      if (total > limit) done(new TooLarge());
      else done(null, chunk);
    },
  });
  body.once("close", () => request.resume());
  request.once("close", () => {
    if (!request.complete) body.destroy(new Error("The request ended early"));
  });
  return request.pipe(body);
}

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

function paramsFrom(values: URLSearchParams): DriveAppAuthorizeParams {
  return {
    clientId: values.get("client_id") ?? "",
    redirectUri: values.get("redirect_uri") ?? "",
    responseType: values.get("response_type") ?? "",
    codeChallenge: values.get("code_challenge") ?? "",
    codeChallengeMethod: values.get("code_challenge_method") ?? "",
    scope: values.get("scope"),
    resource: values.get("resource"),
  };
}

function consentDigest(params: DriveAppAuthorizeParams, state: string | null): string {
  return createHash("sha256")
    .update(JSON.stringify([params, state]))
    .digest("base64url");
}

function fieldsOf(params: DriveAppAuthorizeParams, state: string | null): Record<string, string> {
  const fields: Record<string, string> = {
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: params.responseType,
    code_challenge: params.codeChallenge,
    code_challenge_method: params.codeChallengeMethod,
  };
  if (params.scope !== null) fields.scope = params.scope;
  if (params.resource !== null) fields.resource = params.resource;
  if (state !== null) fields.state = state;
  return fields;
}

function validField(value: string | null, max: number): boolean {
  return value === null || value.length <= max;
}

function boundedParams(params: DriveAppAuthorizeParams, state: string | null): boolean {
  return (
    params.clientId.length <= 100 &&
    params.redirectUri.length <= 2048 &&
    params.responseType.length <= 40 &&
    params.codeChallenge.length <= 200 &&
    params.codeChallengeMethod.length <= 20 &&
    validField(params.scope, 400) &&
    validField(params.resource, 2048) &&
    validField(state, 1024)
  );
}

function remoteHost(uri: string): string | null {
  try {
    const url = new URL(uri);
    return url.protocol === "https:" ? url.host : null;
  } catch {
    return null;
  }
}

function redirectOrigin(uri: string): string | null {
  try {
    return new URL(uri).origin;
  } catch {
    return null;
  }
}

export type DriveCalls = ReturnType<typeof createDriveCalls>;

export function createDriveCalls(options: { driveUrl: string | null; driveMasterKey: Buffer | null }) {
  const gatewayKey = options.driveMasterKey ? deriveServiceKey(options.driveMasterKey, "gateway") : null;

  const send = (
    method: string,
    path: string,
    headers: OutgoingHttpHeaders,
    body: Buffer | Readable | null,
    onAnswer: (status: number, headers: IncomingMessage["headers"], answer: IncomingMessage) => void,
    onError: (error?: unknown) => void,
    timeoutMs = upstreamTimeoutMs,
  ) => {
    if (!options.driveUrl) {
      onError();
      return;
    }
    const upstream = new URL(options.driveUrl);
    const sender = upstream.protocol === "https:" ? httpsRequest : httpRequest;
    const outgoing = sender({
      protocol: upstream.protocol,
      hostname: upstream.hostname,
      port: upstream.port || (upstream.protocol === "https:" ? 443 : 80),
      method,
      path,
      headers: { ...headers, ...(Buffer.isBuffer(body) ? { "content-length": String(body.length) } : {}) },
    });
    let settled = false;
    const fail = (error?: unknown) => {
      if (settled) return;
      settled = true;
      outgoing.destroy();
      onError(error);
    };
    outgoing.setTimeout(timeoutMs, () => fail());
    outgoing.on("error", fail);
    outgoing.on("response", (answer) => {
      if (settled) {
        answer.resume();
        return;
      }
      settled = true;
      onAnswer(answer.statusCode ?? 502, answer.headers, answer);
    });
    if (body === null || Buffer.isBuffer(body)) outgoing.end(body ?? undefined);
    else
      pipeline(body, outgoing, (error) => {
        if (error) fail(error);
      });
  };

  const internalCall = <T extends z.ZodType>(path: string, payload: unknown, schema: T): Promise<z.infer<T> | null> => {
    if (!gatewayKey) return Promise.resolve(null);
    const body = Buffer.from(JSON.stringify(payload));
    return new Promise((resolve) => {
      send(
        "POST",
        path,
        {
          "content-type": "application/json",
          ...deviceHeaders(
            signDeviceCall({
              key: gatewayKey,
              device: { kind: "service", name: "gateway" },
              method: "POST",
              target: path,
              body,
            }),
          ),
        },
        body,
        (status, _headers, answer) => {
          const chunks: Buffer[] = [];
          answer.on("data", (chunk: Buffer) => chunks.push(chunk));
          answer.on("end", () => {
            if (status !== 200) return resolve(null);
            try {
              const parsed = schema.safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
              resolve(parsed.success ? parsed.data : null);
            } catch {
              resolve(null);
            }
          });
          answer.on("error", () => resolve(null));
        },
        () => resolve(null),
      );
    });
  };

  return { gatewayKey, send, internalCall };
}

export function createDriveAppRoutes(
  options: DriveAppRoutesOptions,
): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const forwards = driveAppForwards();
  const issuer = `${options.publicOrigin}${driveAppIssuerPath}`;
  const { gatewayKey, send, internalCall } = createDriveCalls(options);

  const personOf = (person: Person) => ({ sub: person.sub, email: person.email, name: person.name });

  const askDrive = (
    person: Person,
    params: DriveAppAuthorizeParams,
    decision: "check" | "allow",
  ): Promise<DriveAppAuthorizeAnswer | null> =>
    internalCall(
      driveAppInternalAuthorizePath,
      { person: personOf(person), params, decision },
      DriveAppAuthorizeAnswer,
    );

  const askApproval = (
    person: Person,
    approvalId: string,
    decision: DriveAppApprovalDecision,
  ): Promise<DriveAppApprovalAnswer | null> =>
    internalCall(
      driveAppInternalApprovalPath,
      { person: personOf(person), approvalId, decision },
      DriveAppApprovalAnswer,
    );

  const writePage = (
    request: IncomingMessage,
    response: ServerResponse,
    status: number,
    input: Parameters<typeof sendAppWritePage>[3],
  ) => {
    for (const [name, value] of Object.entries(options.securityHeaders())) {
      if (value !== undefined) response.setHeader(name, value);
    }
    sendAppWritePage(request, response, status, input);
  };

  const showApproval = async (request: IncomingMessage, response: ServerResponse, url: URL, id: string) => {
    const session = await options.sessionOf(request);
    if (!session) return options.signInRedirect(request, response, url.pathname);
    const answer = await askApproval(session.person, id, "view");
    if (answer === null) return writePage(request, response, 503, { kind: "unavailable" });
    if (!answer.ok) return writePage(request, response, 404, { kind: "invalid" });
    if (answer.status !== "pending") return writePage(request, response, 200, { kind: answer.status, app: answer.app });
    writePage(request, response, 200, {
      kind: "confirm",
      app: answer.app,
      email: session.person.email,
      name: session.person.name,
      summary: answer.summary,
      fields: { approval: options.signer.seal("approval", { sid: session.sid, id }, consentLifetimeSeconds) },
      formAction: url.pathname,
    });
  };

  const decideApproval = async (request: IncomingMessage, response: ServerResponse, id: string) => {
    if (request.headers.origin !== options.publicOrigin) {
      options.json(response, 403, { error: "forbidden" });
      return;
    }
    let form: URLSearchParams;
    try {
      form = new URLSearchParams((await readBody(request, maxFormBytes)).toString("utf8"));
    } catch {
      return writePage(request, response, 400, { kind: "invalid" });
    }
    const session = await options.sessionOf(request);
    const token = options.signer.open("approval", form.get("approval") ?? undefined, ApprovalToken);
    const decision = form.get("decision");
    if (
      !session ||
      !token ||
      token.sid !== session.sid ||
      token.id !== id ||
      (decision !== "allow_once" && decision !== "allow_always" && decision !== "deny")
    ) {
      return writePage(request, response, 400, { kind: "invalid" });
    }
    const answer = await askApproval(session.person, id, decision);
    if (answer === null) return writePage(request, response, 503, { kind: "unavailable" });
    if (!answer.ok || answer.status === "pending") return writePage(request, response, 404, { kind: "invalid" });
    writePage(request, response, 200, { kind: answer.status, app: answer.app });
  };

  const redirectBack = (response: ServerResponse, redirectUri: string, values: Record<string, string>) => {
    const target = new URL(redirectUri);
    for (const [name, value] of Object.entries(values)) target.searchParams.set(name, value);
    target.searchParams.set("iss", issuer);
    response.writeHead(302, { location: target.toString(), "cache-control": "no-store", ...options.securityHeaders() });
    response.end();
  };

  const page = (
    request: IncomingMessage,
    response: ServerResponse,
    status: number,
    kind: "invalid" | "unavailable",
  ) => {
    for (const [name, value] of Object.entries(options.securityHeaders())) {
      if (value !== undefined) response.setHeader(name, value);
    }
    sendAppConsentPage(request, response, status, { kind });
  };

  const answerFailure = (
    request: IncomingMessage,
    response: ServerResponse,
    answer: DriveAppAuthorizeAnswer | null,
    params: DriveAppAuthorizeParams,
    state: string | null,
  ): boolean => {
    if (answer === null) {
      page(request, response, 503, "unavailable");
      return true;
    }
    if (answer.ok) return false;
    if (!answer.redirectable) {
      page(request, response, 400, "invalid");
      return true;
    }
    redirectBack(response, params.redirectUri, { error: answer.error, ...(state !== null ? { state } : {}) });
    return true;
  };

  const showConsent = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const params = paramsFrom(url.searchParams);
    const state = url.searchParams.get("state");
    if (!boundedParams(params, state)) return page(request, response, 400, "invalid");
    const session = await options.sessionOf(request);
    if (!session) return options.signInRedirect(request, response, `${url.pathname}${url.search}`);
    const answer = await askDrive(session.person, params, "check");
    if (answerFailure(request, response, answer, params, state) || !answer?.ok) return;
    const token = options.signer.seal(
      "consent",
      { sid: session.sid, digest: consentDigest(params, state) },
      consentLifetimeSeconds,
    );
    for (const [name, value] of Object.entries(options.securityHeaders())) {
      if (value !== undefined) response.setHeader(name, value);
    }
    sendAppConsentPage(request, response, 200, {
      kind: "confirm",
      app: answer.client.name,
      email: session.person.email,
      returnsTo: remoteHost(params.redirectUri),
      scopes: answer.scopes,
      fields: { ...fieldsOf(params, state), consent: token },
      formAction: driveAppAuthorizePath,
      redirectOrigin: redirectOrigin(params.redirectUri),
    });
  };

  const decideConsent = async (request: IncomingMessage, response: ServerResponse) => {
    if (request.headers.origin !== options.publicOrigin) {
      options.json(response, 403, { error: "forbidden" });
      return;
    }
    let form: URLSearchParams;
    try {
      form = new URLSearchParams((await readBody(request, maxFormBytes)).toString("utf8"));
    } catch {
      page(request, response, 400, "invalid");
      return;
    }
    const params = paramsFrom(form);
    const state = form.get("state");
    if (!boundedParams(params, state)) return page(request, response, 400, "invalid");
    const session = await options.sessionOf(request);
    const consent = options.signer.open("consent", form.get("consent") ?? undefined, ConsentToken);
    if (!session || !consent || consent.sid !== session.sid || consent.digest !== consentDigest(params, state)) {
      return page(request, response, 400, "invalid");
    }
    const decision = form.get("decision");
    if (decision !== "allow") {
      const checked = await askDrive(session.person, params, "check");
      if (answerFailure(request, response, checked, params, state)) return;
      redirectBack(response, params.redirectUri, { error: "access_denied", ...(state !== null ? { state } : {}) });
      return;
    }
    const answer = await askDrive(session.person, params, "allow");
    if (answerFailure(request, response, answer, params, state) || !answer?.ok || !answer.code) {
      if (!response.headersSent) page(request, response, 503, "unavailable");
      return;
    }
    redirectBack(response, params.redirectUri, { code: answer.code, ...(state !== null ? { state } : {}) });
  };

  const forward = async (request: IncomingMessage, response: ServerResponse, url: URL, route: Forward) => {
    const method = request.method ?? "GET";
    const corsHeaders: OutgoingHttpHeaders = route.openToBrowsers ? { "access-control-allow-origin": "*" } : {};
    if (!route.methods.includes(method)) {
      options.json(response, 405, { error: "method_not_allowed" }, { allow: route.methods.join(", "), ...corsHeaders });
      return;
    }
    const headers: OutgoingHttpHeaders = {};
    let body: Buffer | Readable | null = null;
    if (route.streamed) {
      const declared = single(request.headers["content-length"]);
      if (declared !== null && Number(declared) > route.maxBodyBytes) {
        request.resume();
        options.json(response, 413, { error: "invalid_request" });
        return;
      }
      if (declared !== null) headers["content-length"] = declared;
      body = cappedBody(request, route.maxBodyBytes);
    } else if (method !== "GET" && method !== "HEAD") {
      try {
        body = await readBody(request, route.maxBodyBytes);
      } catch (error) {
        options.json(response, error instanceof TooLarge ? 413 : 400, { error: "invalid_request" });
        return;
      }
    }
    for (const name of route.requestHeaders) {
      const value = single(request.headers[name]);
      if (value !== null) headers[name] = value;
    }
    send(
      method,
      `${route.upstreamPath}${url.search}`,
      headers,
      body,
      (status, answerHeaders, answer) => {
        const out: OutgoingHttpHeaders = {
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          ...options.securityHeaders(),
          ...corsHeaders,
        };
        for (const name of route.answerHeaders) {
          const value = answerHeaders[name];
          if (value !== undefined) out[name] = value;
        }
        response.writeHead(status, out);
        pipeline(answer, response, () => undefined);
      },
      (error) => {
        if (response.headersSent) response.destroy();
        else if (error instanceof TooLarge) options.json(response, 413, { error: "invalid_request" });
        else options.json(response, 503, { error: "temporarily_unavailable" });
      },
    );
  };

  return async (request, response, url) => {
    if (url.pathname === driveAppAuthorizePath) {
      if (!options.driveUrl || !gatewayKey) {
        options.json(response, 404, { error: "not_found" });
        return true;
      }
      if (request.method === "GET") await showConsent(request, response, url);
      else if (request.method === "POST") await decideConsent(request, response);
      else options.json(response, 405, { error: "method_not_allowed" });
      return true;
    }
    if (url.pathname.startsWith(driveAppApprovalsPath)) {
      const id = DriveAppApprovalId.safeParse(url.pathname.slice(driveAppApprovalsPath.length));
      if (!options.driveUrl || !gatewayKey || !id.success) {
        options.json(response, 404, { error: "not_found" });
        return true;
      }
      if (request.method === "GET") await showApproval(request, response, url, id.data);
      else if (request.method === "POST") await decideApproval(request, response, id.data);
      else options.json(response, 405, { error: "method_not_allowed" });
      return true;
    }
    const route = forwards.get(url.pathname);
    if (!route) return false;
    if (!options.driveUrl || !gatewayKey) {
      options.json(response, 404, { error: "not_found" });
      return true;
    }
    await forward(request, response, url, route);
    return true;
  };
}
