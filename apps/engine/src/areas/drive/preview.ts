import { Hono } from "hono";
import { z } from "zod";
import {
  ArtifactPreviewTheme,
  DriveId,
  DrivePageTab,
  drivePageTrail,
  isInstallableArtifactKind,
  type DriveManifest,
  type DrivePageTabVersion,
  type DriveVersion,
} from "@polen/shared";
import { artifactStorageBridgeScript } from "../apps/bridge-script.ts";
import { previewDocument, previewSecurityPolicy } from "../work/artifacts/preview.ts";
import type { PreviewSigner } from "../work/artifacts/preview-token.ts";
import type { DriveClient } from "./client.ts";
import { withFrameLinks } from "./frame-links.ts";
import { readBlob, readVersion } from "./offline-reads.ts";
import type { OfflineCopies } from "./offline.ts";
import { pagePassageScript } from "./page-passages.ts";

function appBootScript(): string {
  return `${artifactStorageBridgeScript()};\n${pagePassageScript()}`;
}

export const drivePreviewLifetimeMs = 60_000;
export const drivePreviewPath = "/api/drive-preview";

const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const PreviewParams = z.object({ id: DriveId, version: z.coerce.number().int().positive() });
const PageEntry = z.object({ tab: DrivePageTab, entry: z.coerce.number().int().positive() });
export type DrivePageEntry = z.infer<typeof PageEntry>;

const PreviewQuery = z.object({
  exp: z.coerce.number().int(),
  sig: z.string().min(1).max(100),
  theme: ArtifactPreviewTheme,
  tab: DrivePageTab.optional(),
  entry: z.coerce.number().int().positive().optional(),
});

export function parsePageEntry(query: Record<string, string>): DrivePageEntry | null {
  const parsed = PageEntry.safeParse(query);
  return parsed.success ? parsed.data : null;
}

export function pageHtmlEntry(manifest: DriveManifest, wanted: DrivePageEntry | null): DrivePageTabVersion | null {
  if (manifest.kind !== "page" || !wanted) return null;
  const found = drivePageTrail(manifest, wanted.tab).find((version) => version.number === wanted.entry);
  return found?.content.type === "html" ? found : null;
}

export function linksOpenFromAdmin(version: DriveVersion, authorId: string): boolean {
  return version.adminAuthorIds?.includes(authorId) ?? false;
}

export function pageLinksOpen(version: DriveVersion, wanted: DrivePageEntry | null): boolean {
  const entry = pageHtmlEntry(version.manifest, wanted);
  return entry !== null && linksOpenFromAdmin(version, entry.authorId);
}

export function drivePreviewUrl(
  signer: PreviewSigner,
  itemId: string,
  version: number,
  theme: ArtifactPreviewTheme,
  page: DrivePageEntry | null = null,
): string {
  const { expires, signature } = signer.sign(itemId, version);
  const query = new URLSearchParams({ exp: String(expires), sig: signature, theme });
  if (page) {
    query.set("tab", page.tab);
    query.set("entry", String(page.entry));
  }
  return `${drivePreviewPath}/${itemId}/${version}?${query.toString()}`;
}

const previewHeaders = (policy: string) => ({
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": policy,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "private, no-store",
});

export function drivePreviewRoutes(options: {
  client: DriveClient | null;
  signer: PreviewSigner;
  offline?: OfflineCopies | null;
}): Hono {
  const { client, signer } = options;
  const offline = options.offline ?? null;
  const app = new Hono();

  app.get("/:id/:version", async (c) => {
    const params = PreviewParams.safeParse(c.req.param());
    const query = PreviewQuery.safeParse(c.req.query());
    if (!client || !params.success || !query.success) return c.text("Not found", 404);
    const { id, version: number } = params.data;
    if (!signer.verify(id, number, query.data.exp, query.data.sig)) {
      return c.text("This preview link expired. Reopen the item.", 403);
    }
    const version = await readVersion(client, offline, id, number);
    if (!version.ok) return c.text("Not found", 404);
    if (version.data.manifest.kind === "page") {
      const wanted = query.data.tab && query.data.entry ? { tab: query.data.tab, entry: query.data.entry } : null;
      const content = pageHtmlEntry(version.data.manifest, wanted)?.content;
      if (content?.type !== "html") return c.text("Not found", 404);
      const blob = await readBlob(client, offline, id, content.blob.sha256);
      if (!blob.ok) return c.text("Not found", 404);
      const popups = pageLinksOpen(version.data, wanted);
      const html = previewDocument({
        kind: "html",
        title: content.blob.name,
        content: new TextDecoder().decode(blob.data),
        language: null,
        theme: query.data.theme,
        mode: "preview",
        imageDataUrl: null,
        bootScript: popups ? withFrameLinks(pagePassageScript()) : pagePassageScript(),
      });
      return new Response(html, {
        headers: previewHeaders(previewSecurityPolicy("html", "preview", { downloads: true, popups })),
      });
    }
    if (version.data.manifest.kind !== "artifact") return c.text("Not found", 404);
    const manifest = version.data.manifest;
    const blob = await readBlob(client, offline, id, manifest.content.sha256);
    if (!blob.ok) return c.text("Not found", 404);
    const popups = linksOpenFromAdmin(version.data, version.data.authorId);
    const image = manifest.artifactKind === "image";
    const imageType = imageTypes.has(manifest.content.mediaType) ? manifest.content.mediaType : "image/png";
    const html = previewDocument({
      kind: manifest.artifactKind,
      title: manifest.content.name,
      content: image ? "" : new TextDecoder().decode(blob.data),
      language: manifest.language,
      theme: query.data.theme,
      mode: "preview",
      imageDataUrl: image ? `data:${imageType};base64,${Buffer.from(blob.data).toString("base64")}` : null,
      bootScript: isInstallableArtifactKind(manifest.artifactKind)
        ? popups
          ? withFrameLinks(appBootScript())
          : appBootScript()
        : null,
    });
    return new Response(html, {
      headers: previewHeaders(previewSecurityPolicy(manifest.artifactKind, "preview", { downloads: true, popups })),
    });
  });

  return app;
}
