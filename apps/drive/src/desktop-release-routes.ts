import { Hono } from "hono";
import { DesktopReleaseStatus, desktopReleaseDrivePath } from "@polen/shared";
import type { DriveEnv } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";

export function desktopReleaseRoutes(blobs: BlobStore): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();
  routes.get(desktopReleaseDrivePath, async (c) => {
    const latest = blobs.desktopReleaseManifest ? await blobs.desktopReleaseManifest() : null;
    return c.json(DesktopReleaseStatus.parse({ latest }), 200, { "cache-control": "private, no-store" });
  });
  return routes;
}
