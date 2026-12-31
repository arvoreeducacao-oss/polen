import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { maxDriveBlobBytes } from "@polen/shared";
import { adminRoutes } from "./admin-routes.ts";
import type { DeviceCallVerifier } from "@polen/identity/device";
import { driveAppRoutes } from "./app-routes.ts";
import { answerRoutes } from "./answer-routes.ts";
import { deviceAuth, type DriveAuthDeps, type DriveEnv } from "./auth.ts";
import { desktopReleaseRoutes } from "./desktop-release-routes.ts";
import type { BlobStore } from "./blob-store.ts";
import { blobRoutes } from "./blobs.ts";
import { commentRoutes } from "./comment-routes.ts";
import { roomFileRoutes } from "./document-room-files.ts";
import { DesignPictures, designPictureRoutes } from "./design-pictures.ts";
import { itemRoutes } from "./item-routes.ts";
import { DriveFailure, screensReadOnly } from "./items.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";
import { meetingRoutes } from "./meeting-routes.ts";
import { pageRoutes } from "./page-routes.ts";
import type { ScreenShots } from "./screen-shots.ts";
import type { RoomAgentClient } from "./room-agent.ts";
import { screenRoutes } from "./screen-routes.ts";
import { shortcutRoutes } from "./shortcut-routes.ts";
import { ScreensLive } from "./screen-live.ts";
import { screenLiveRoutes } from "./screen-live-routes.ts";
import { screensToolsRoutes } from "./screens-tools.ts";
import { screenCanvasRoutes } from "./screen-canvas-routes.ts";
import { sharedDataRoutes } from "./shared-data-routes.ts";
import { slackRoutes } from "./slack-routes.ts";
import type { SlackPreviewImages } from "./slack-preview-image.ts";
import type { UploadTickets } from "./upload-tickets.ts";
import { trashRoutes } from "./trash-routes.ts";
import { searchRoutes } from "./search-routes.ts";

export const driveApiPrefix = "/drive/api";
export const maxDriveRequestBytes = 1_000_000;

export type DriveAppDeps = DriveAuthDeps & {
  blobs: BlobStore;
  shots?: ScreenShots;
  notifier?: DriveNotifier;
  now?: () => Date;
  rooms?: RoomAgentClient;
  apps?: { publicUrl: string; gatewayCalls: DeviceCallVerifier; uploadTickets: UploadTickets } | null;
  orgCalls?: DeviceCallVerifier | null;
  meetingCalls?: DeviceCallVerifier | null;
  slackPreviewImages?: SlackPreviewImages | null;
};

const tooLarge = (c: Context) => c.json({ error: "invalid" }, 413);
const requestBodyLimit = bodyLimit({ maxSize: maxDriveRequestBytes, onError: tooLarge });
const blobBodyLimit = bodyLimit({ maxSize: maxDriveBlobBytes, onError: tooLarge });

export function createDriveApp(deps: DriveAppDeps): Hono<DriveEnv> {
  const app = new Hono<DriveEnv>();
  const live = new ScreensLive(deps.sql);
  app.get("/drive/health", (c) => c.json({ ok: true }));
  if (deps.orgCalls)
    app.route(
      "/",
      slackRoutes({
        sql: deps.sql,
        blobs: deps.blobs,
        orgCalls: deps.orgCalls,
        publicUrl: deps.apps?.publicUrl ?? null,
        allowedDomains: deps.allowedDomains,
        images: deps.slackPreviewImages ?? null,
      }),
    );
  if (deps.meetingCalls && deps.apps) {
    app.route(
      "/",
      meetingRoutes({
        sql: deps.sql,
        blobs: deps.blobs,
        publicUrl: deps.apps.publicUrl,
        meetingCalls: deps.meetingCalls,
        ...(deps.rooms ? { rooms: deps.rooms } : {}),
      }),
    );
  }
  if (deps.apps) {
    app.route(
      "/",
      driveAppRoutes({
        sql: deps.sql,
        blobs: deps.blobs,
        ...(deps.shots ? { shots: deps.shots } : {}),
        allowedDomains: deps.allowedDomains,
        publicUrl: deps.apps.publicUrl,
        gatewayCalls: deps.apps.gatewayCalls,
        uploadTickets: deps.apps.uploadTickets,
        live,
        ...(deps.notifier ? { notifier: deps.notifier } : {}),
        ...(deps.rooms ? { rooms: deps.rooms } : {}),
      }),
    );
  }
  app.use(`${driveApiPrefix}/*`, (c, next) =>
    c.req.method === "PUT" && c.req.path.startsWith(`${driveApiPrefix}/blobs/`)
      ? blobBodyLimit(c, next)
      : requestBodyLimit(c, next),
  );
  app.use(`${driveApiPrefix}/*`, deviceAuth(deps));
  app.get(`${driveApiPrefix}/me`, async (c) => {
    const caller = c.get("caller");
    const readOnly = await screensReadOnly(deps.sql);
    return c.json({
      id: caller.personId,
      email: caller.email,
      name: caller.name,
      ...(readOnly ? { screensReadOnly: true } : {}),
    });
  });
  const notifier = deps.notifier ?? silentNotifier;
  app.route(driveApiPrefix, itemRoutes(deps.sql, deps.blobs, notifier));
  app.route(driveApiPrefix, blobRoutes(deps.sql, deps.blobs));
  app.route(driveApiPrefix, roomFileRoutes(deps.sql));
  app.route(driveApiPrefix, desktopReleaseRoutes(deps.blobs));
  app.route(driveApiPrefix, adminRoutes(deps.sql));
  app.route(driveApiPrefix, commentRoutes(deps.sql, deps.blobs, notifier));
  app.route(driveApiPrefix, trashRoutes(deps.sql));
  app.route(driveApiPrefix, shortcutRoutes(deps.sql, deps.now));
  app.route(driveApiPrefix, searchRoutes(deps.sql));
  app.route(driveApiPrefix, answerRoutes(deps.sql, deps.blobs));
  app.route(driveApiPrefix, sharedDataRoutes(deps.sql));
  app.route(driveApiPrefix, pageRoutes(deps.sql, deps.blobs));
  app.route(driveApiPrefix, screenRoutes(deps.sql, deps.blobs, deps.shots));
  app.route(driveApiPrefix, screenLiveRoutes(live));
  app.route(
    driveApiPrefix,
    screensToolsRoutes({
      sql: deps.sql,
      blobs: deps.blobs,
      publicUrl: deps.apps?.publicUrl ?? "",
      live,
      ...(deps.notifier ? { notifier: deps.notifier } : {}),
      ...(deps.shots ? { shots: deps.shots } : {}),
    }),
  );
  app.route(driveApiPrefix, screenCanvasRoutes(deps.sql, deps.blobs));
  if (deps.shots) {
    app.route(
      driveApiPrefix,
      designPictureRoutes(new DesignPictures({ sql: deps.sql, blobs: deps.blobs, shots: deps.shots })),
    );
  }
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((error, c) => {
    if (error instanceof DriveFailure) return c.json({ error: error.code }, error.status);
    return c.json({ error: "invalid" }, 500);
  });
  return app;
}
