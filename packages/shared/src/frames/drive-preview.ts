import { z } from "zod";
import {
  DrivePageTab,
  drivePageTrail,
  type ArtifactKind,
  type DriveBlobRef,
  type DriveManifest,
  type DrivePageTabVersion,
  type DriveVersion,
} from "../index.ts";
import { artifactStorageBridgeScript } from "./bridge-script.ts";
import { withFrameLinks } from "./frame-links.ts";
import { withBootScript } from "./html.ts";
import { pagePassageScript } from "./page-passages.ts";
import { previewSecurityPolicy } from "./preview-policy.ts";

export const drivePreviewPath = "/api/drive-preview";

const PageEntry = z.object({ tab: DrivePageTab, entry: z.coerce.number().int().positive() });
export type DrivePageEntry = z.infer<typeof PageEntry>;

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

export type DriveFrameTraits = { links: boolean; app: boolean };
export type DriveHtmlFrame = DriveFrameTraits & { blob: DriveBlobRef };

export function driveHtmlFrame(version: DriveVersion, wanted: DrivePageEntry | null): DriveHtmlFrame | null {
  const { manifest } = version;
  if (manifest.kind === "page") {
    const entry = pageHtmlEntry(manifest, wanted);
    if (entry?.content.type !== "html") return null;
    return { blob: entry.content.blob, links: linksOpenFromAdmin(version, entry.authorId), app: false };
  }
  if (manifest.kind !== "artifact" || manifest.artifactKind !== "html") return null;
  return { blob: manifest.content, links: linksOpenFromAdmin(version, version.authorId), app: true };
}

export function driveFrameScript({ links, app }: DriveFrameTraits): string {
  const script = app ? `${artifactStorageBridgeScript()};\n${pagePassageScript()}` : pagePassageScript();
  return links ? withFrameLinks(script) : script;
}

export function driveHtmlDocument(html: string, traits: DriveFrameTraits): string {
  return withBootScript(html, driveFrameScript(traits));
}

export function driveFrameHeaders(kind: ArtifactKind, links: boolean): Record<string, string> {
  return {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": previewSecurityPolicy(kind, "preview", { downloads: true, popups: links }),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "private, no-store",
  };
}
