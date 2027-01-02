import { Hono } from "hono";
import { z } from "zod";
import { ArtifactPreviewTheme, DriveId, DrivePageTab, isInstallableArtifactKind } from "@polen/shared";
import {
  driveFrameHeaders,
  driveFrameScript,
  driveHtmlDocument,
  driveHtmlFrame,
  drivePreviewPath,
  linksOpenFromAdmin,
  type DrivePageEntry,
} from "@polen/shared/frames";
import { previewDocument } from "../work/artifacts/preview.ts";
import type { PreviewSigner } from "../work/artifacts/preview-token.ts";
import type { DriveClient } from "./client.ts";
import { readBlob, readVersion } from "./offline-reads.ts";
import type { OfflineCopies } from "./offline.ts";

export const drivePreviewLifetimeMs = 60_000;

const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const PreviewParams = z.object({ id: DriveId, version: z.coerce.number().int().positive() });
const PreviewQuery = z.object({
  exp: z.coerce.number().int(),
  sig: z.string().min(1).max(100),
  theme: ArtifactPreviewTheme,
  tab: DrivePageTab.optional(),
  entry: z.coerce.number().int().positive().optional(),
});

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
    const wanted = query.data.tab && query.data.entry ? { tab: query.data.tab, entry: query.data.entry } : null;
    const frame = driveHtmlFrame(version.data, wanted);
    if (frame) {
      const page = await readBlob(client, offline, id, frame.blob.sha256);
      if (!page.ok) return c.text("Not found", 404);
      return new Response(driveHtmlDocument(new TextDecoder().decode(page.data), frame), {
        headers: driveFrameHeaders("html", frame.links),
      });
    }
    const { manifest } = version.data;
    if (manifest.kind !== "artifact") return c.text("Not found", 404);
    const blob = await readBlob(client, offline, id, manifest.content.sha256);
    if (!blob.ok) return c.text("Not found", 404);
    const links = linksOpenFromAdmin(version.data, version.data.authorId);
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
      bootScript: isInstallableArtifactKind(manifest.artifactKind) ? driveFrameScript({ links, app: true }) : null,
    });
    return new Response(html, { headers: driveFrameHeaders(manifest.artifactKind, links) });
  });

  return app;
}
