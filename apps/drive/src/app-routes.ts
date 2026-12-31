import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { requestTarget } from "@polen/identity";
import { deviceHeaderValue, type DeviceCallVerifier } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import {
  DriveAppApprovalRequest,
  DriveAppAuthorizeRequest,
  DriveBlobDigest,
  driveAppAuthorizePath,
  driveAppInternalApprovalPath,
  driveAppInternalAuthorizePath,
  desktopInstallerInternalPath,
  DesktopInstallerLinkRequest,
  driveAppIssuerPath,
  driveAppRegisterPath,
  driveAppResourceMetadataPath,
  driveAppResourcePath,
  driveAppRevokePath,
  driveAppScopes,
  driveAppTokenPath,
  maxDriveFileBytes,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import {
  DriveAppFailure,
  appForBearer,
  appForGrant,
  authorizeApp,
  exchangeToken,
  registerApp,
  revokeAppToken,
  type DriveAppGrant,
} from "./apps.ts";
import { answerApproval, appWritePolicy } from "./app-writes.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { uploadBlob } from "./blobs.ts";
import { DriveFailure } from "./items.ts";
import { handleMcpRequest } from "./mcp.ts";
import type { RoomAgentClient } from "./room-agent.ts";
import type { ScreenShots } from "./screen-shots.ts";
import type { ScreensLive } from "./screen-live.ts";
import { withScreensPresence } from "./screens-presence.ts";
import type { DriveNotifier } from "./notify.ts";
import { uploadTicketPrefix, type UploadTickets } from "./upload-tickets.ts";

export const driveAppUpstream = {
  mcp: "/drive/mcp",
  blobs: "/drive/app-blobs",
  register: "/drive/apps/register",
  token: "/drive/apps/token",
  revoke: "/drive/apps/revoke",
  resourceMetadata: "/drive/apps/resource-metadata",
  serverMetadata: "/drive/apps/server-metadata",
} as const;

export const maxDriveAppRequestBytes = 1_000_000;
const requestsPerMinute = 120;
const uploadsPerMinute = 20;
const noStore = { "cache-control": "no-store" };

export type DriveAppRouteDeps = {
  sql: Sql;
  blobs: BlobStore;
  allowedDomains: readonly string[];
  publicUrl: string;
  gatewayCalls: DeviceCallVerifier;
  uploadTickets: UploadTickets;
  notifier?: DriveNotifier;
  live?: ScreensLive;
  shots?: ScreenShots;
  rooms?: RoomAgentClient;
};

export function driveAppUrls(publicUrl: string) {
  return {
    issuer: `${publicUrl}${driveAppIssuerPath}`,
    resource: `${publicUrl}${driveAppResourcePath}`,
    resourceMetadata: `${publicUrl}${driveAppResourceMetadataPath}`,
    authorize: `${publicUrl}${driveAppAuthorizePath}`,
    token: `${publicUrl}${driveAppTokenPath}`,
    register: `${publicUrl}${driveAppRegisterPath}`,
    revoke: `${publicUrl}${driveAppRevokePath}`,
  };
}

class MinuteLimit {
  private readonly counts = new Map<string, { minute: number; count: number }>();
  private readonly perMinute: number;

  constructor(perMinute: number = requestsPerMinute) {
    this.perMinute = perMinute;
  }

  take(key: string, now: number = Date.now()): boolean {
    const minute = Math.floor(now / 60_000);
    const seen = this.counts.get(key);
    if (!seen || seen.minute !== minute) {
      if (this.counts.size > 10_000) this.counts.clear();
      this.counts.set(key, { minute, count: 1 });
      return true;
    }
    seen.count += 1;
    return seen.count <= this.perMinute;
  }
}

async function formOrJson(c: Context): Promise<Record<string, unknown>> {
  const type = c.req.header("content-type") ?? "";
  const text = await c.req.text();
  if (type.startsWith("application/json")) {
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

function callerFor(grant: DriveAppGrant): DriveCaller {
  return {
    personId: grant.person.id,
    email: grant.person.email,
    name: grant.person.name,
    deviceId: `app:${grant.grantId}`,
    app: { grantId: grant.grantId, clientId: grant.clientId, name: grant.clientName, scopes: grant.scopes },
  };
}

export function driveAppRoutes(deps: DriveAppRouteDeps): Hono {
  const app = new Hono();
  const urls = driveAppUrls(deps.publicUrl);
  const limit = new MinuteLimit();
  const uploads = new MinuteLimit(uploadsPerMinute);
  const tooLarge = (c: Context) => c.json({ error: "invalid_request" }, 413);
  app.use("/drive/apps/*", bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }));
  app.use(driveAppUpstream.mcp, bodyLimit({ maxSize: maxDriveAppRequestBytes, onError: tooLarge }));
  app.use(driveAppUpstream.blobs, bodyLimit({ maxSize: maxDriveFileBytes, onError: tooLarge }));
  app.use(driveAppInternalAuthorizePath, bodyLimit({ maxSize: 16 * 1024, onError: tooLarge }));
  app.use(driveAppInternalApprovalPath, bodyLimit({ maxSize: 16 * 1024, onError: tooLarge }));
  app.use(desktopInstallerInternalPath, bodyLimit({ maxSize: 1024, onError: tooLarge }));

  const fromGateway = async (c: Context): Promise<unknown> => {
    const text = await c.req.text();
    const signed = await deps.gatewayCalls.verify({
      method: "POST",
      target: requestTarget(c.req.url),
      body: text,
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    if (!signed.ok || signed.claims.device.kind !== "service" || signed.claims.device.name !== "gateway") {
      return undefined;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  };

  app.get(driveAppUpstream.resourceMetadata, (c) =>
    c.json(
      {
        resource: urls.resource,
        authorization_servers: [urls.issuer],
        scopes_supported: [...driveAppScopes],
        bearer_methods_supported: ["header"],
        resource_name: `${brand.name} Drive`,
      },
      200,
      noStore,
    ),
  );

  app.get(driveAppUpstream.serverMetadata, (c) =>
    c.json(
      {
        issuer: urls.issuer,
        authorization_endpoint: urls.authorize,
        token_endpoint: urls.token,
        registration_endpoint: urls.register,
        revocation_endpoint: urls.revoke,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        revocation_endpoint_auth_methods_supported: ["none"],
        scopes_supported: [...driveAppScopes],
      },
      200,
      noStore,
    ),
  );

  app.post(driveAppUpstream.register, async (c) => {
    if (!limit.take(`register:${c.req.header("x-forwarded-for") ?? ""}`)) {
      return c.json({ error: "invalid_client_metadata" }, 429, noStore);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_client_metadata" }, 400, noStore);
    }
    try {
      return c.json(await registerApp(deps.sql, body), 201, noStore);
    } catch (error) {
      if (error instanceof DriveAppFailure) return c.json({ error: error.code }, 400, noStore);
      throw error;
    }
  });

  app.post(driveAppUpstream.token, async (c) => {
    try {
      return c.json(await exchangeToken(deps.sql, await formOrJson(c)), 200, { ...noStore, pragma: "no-cache" });
    } catch (error) {
      if (error instanceof DriveAppFailure) return c.json({ error: error.code }, 400, noStore);
      throw error;
    }
  });

  app.post(driveAppUpstream.revoke, async (c) => {
    await revokeAppToken(deps.sql, await formOrJson(c));
    return c.body(null, 200, noStore);
  });

  app.post(driveAppInternalAuthorizePath, async (c) => {
    const json = await fromGateway(c);
    if (json === undefined) return c.json({ error: "signed_out" }, 401);
    const parsed = DriveAppAuthorizeRequest.safeParse(json);
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    return c.json(
      await authorizeApp(deps.sql, {
        ...parsed.data,
        allowedDomains: deps.allowedDomains,
        resourceUrl: urls.resource,
      }),
    );
  });

  app.post(desktopInstallerInternalPath, async (c) => {
    const json = await fromGateway(c);
    if (json === undefined) return c.json({ error: "signed_out" }, 401);
    const parsed = DesktopInstallerLinkRequest.safeParse(json);
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    const url = deps.blobs.desktopInstallerUrl ? await deps.blobs.desktopInstallerUrl(parsed.data.file) : null;
    return c.json({ url }, 200, noStore);
  });

  app.post(driveAppInternalApprovalPath, async (c) => {
    const json = await fromGateway(c);
    if (json === undefined) return c.json({ error: "signed_out" }, 401);
    const parsed = DriveAppApprovalRequest.safeParse(json);
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    return c.json(await answerApproval(deps.sql, { ...parsed.data, allowedDomains: deps.allowedDomains }));
  });

  const grantOfTicket = async (c: Context, token: string): Promise<DriveAppGrant | null> => {
    const ticket = deps.uploadTickets.open(token);
    const declared = c.req.header("content-length");
    if (!ticket || ticket.sha256 !== c.req.query("sha256")) return null;
    if (declared !== undefined && Number(declared) !== ticket.size) return null;
    return appForGrant(deps.sql, ticket, deps.allowedDomains);
  };

  const grantFor = async (c: Context, scope: "drive:read" | "drive:write"): Promise<DriveAppGrant | Response> => {
    const challenge = `Bearer resource_metadata="${urls.resourceMetadata}"`;
    const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1] ?? null;
    if (!bearer) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": challenge });
    const grant =
      c.req.path === driveAppUpstream.blobs && bearer.startsWith(uploadTicketPrefix)
        ? await grantOfTicket(c, bearer)
        : await appForBearer(deps.sql, bearer, deps.allowedDomains);
    if (!grant) {
      return c.json({ error: "invalid_token" }, 401, {
        "www-authenticate": `${challenge}, error="invalid_token"`,
      });
    }
    if (!grant.scopes.includes(scope)) {
      return c.json({ error: "insufficient_scope" }, 403, {
        "www-authenticate": `${challenge}, error="insufficient_scope", scope="${scope}"`,
      });
    }
    return grant;
  };

  app.put(driveAppUpstream.blobs, async (c) => {
    const grant = await grantFor(c, "drive:write");
    if (grant instanceof Response) return grant;
    if (!uploads.take(`upload:${grant.grantId}`)) {
      return c.json({ error: "rate_limited" }, 429, { "retry-after": "30" });
    }
    const digest = DriveBlobDigest.safeParse(c.req.query("sha256"));
    if (!digest.success) return c.json({ error: "invalid_request" }, 400, noStore);
    const caller = callerFor(grant);
    const allowed = await appWritePolicy(deps.sql, caller);
    if (!allowed.ok) return c.json({ error: "access_denied", error_description: allowed.reason }, 403, noStore);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    try {
      return c.json(await uploadBlob(deps.sql, deps.blobs, caller, digest.data, bytes), 201, noStore);
    } catch (error) {
      if (error instanceof DriveFailure) return c.json({ error: "invalid_request" }, 400, noStore);
      throw error;
    }
  });

  app.all(driveAppUpstream.mcp, async (c) => {
    const grant = await grantFor(c, "drive:read");
    if (grant instanceof Response) return grant;
    if (!limit.take(`mcp:${grant.grantId}`)) return c.json({ error: "rate_limited" }, 429, { "retry-after": "30" });
    const caller = callerFor(grant);
    const mcpDeps = {
      sql: deps.sql,
      blobs: deps.blobs,
      publicUrl: deps.publicUrl,
      uploadTickets: deps.uploadTickets,
      ...(deps.notifier ? { notifier: deps.notifier } : {}),
      ...(deps.shots ? { shots: deps.shots } : {}),
      ...(deps.rooms ? { rooms: deps.rooms } : {}),
    };
    const live = deps.live;
    if (!live) return handleMcpRequest(mcpDeps, caller, c.req.raw);
    return withScreensPresence(
      c.req.raw,
      ({ itemId, report }) => live.agent(caller, itemId, report),
      (request) => handleMcpRequest(mcpDeps, caller, request),
    );
  });

  return app;
}
