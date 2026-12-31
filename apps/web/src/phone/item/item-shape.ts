import {
  documentBlockText,
  DocumentContent,
  type ArtifactKind,
  type DriveItem,
  type DriveManifest,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { filePreview, type PageTrailState } from "../../screens/drive/item-screen.tsx";
import { pageEntry } from "../../screens/drive/page-view.tsx";
import { artifactCategory, fileCategory } from "../../screens/files/library.ts";
import { categoryFromName, type EntryCategory } from "../../screens/files/my-files.ts";

export type ItemFlow = "under" | "fit";

const readKinds: ReadonlySet<string> = new Set(["document", "code"]);

export function localFlow(kind: ArtifactKind, code: boolean): ItemFlow {
  return code || kind === "markdown" || readKinds.has(kind) ? "under" : "fit";
}

export function itemFlow(
  manifest: DriveManifest,
  { code, page }: { code: boolean; page: Pick<PageTrailState, "selection"> | null },
): ItemFlow {
  if (code) return "under";
  if (manifest.kind === "artifact") return readKinds.has(manifest.artifactKind) ? "under" : "fit";
  if (manifest.kind === "file") {
    const preview = filePreview(manifest.blob);
    return preview === "image" || preview === "video" ? "fit" : "under";
  }
  if (manifest.kind === "page" && page)
    return pageEntry(manifest, page.selection)?.content.type === "html" ? "fit" : "under";
  return "under";
}

export function leadsWithTitle(manifest: DriveManifest | undefined, code: boolean): boolean {
  return manifest?.kind === "artifact" && manifest.artifactKind === "document" && !code;
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLocaleLowerCase();

export function opensWithTitle(raw: string | undefined, title: string): boolean {
  if (raw === undefined) return false;
  try {
    const parsed = DocumentContent.safeParse(JSON.parse(raw));
    const first = parsed.success ? parsed.data.blocks[0] : undefined;
    return first?.type === "heading" && plain(documentBlockText(first)) === plain(title);
  } catch {
    return false;
  }
}

export function isSlides(manifest: DriveManifest | undefined): boolean {
  return manifest?.kind === "artifact" && isSlideKind(manifest.artifactKind);
}

export function isSlideKind(kind: ArtifactKind): boolean {
  return kind === "presentation" || kind === "deck";
}

export function askLabel(manifest: DriveManifest | undefined, writes = false): MessageKey {
  if (isSlides(manifest)) return writes ? "phoneScreens.slides.change" : "phoneScreens.slides.askShort";
  if (manifest?.kind === "artifact" && manifest.artifactKind === "spreadsheet") return "phoneScreens.item.askSheet";
  return fileAskLabel(manifest?.kind === "file" ? manifest.blob.mediaType : "");
}

export function fileAskLabel(mediaType: string): MessageKey {
  if (mediaType === "application/pdf") return "phoneScreens.item.askPdf";
  if (mediaType.startsWith("image/")) return "phoneScreens.item.askImage";
  return "phoneScreens.item.askFile";
}

export function itemCategory(item: Pick<DriveItem, "kind" | "title">, manifest?: DriveManifest): EntryCategory {
  if (item.kind === "conversation" || item.kind === "project" || item.kind === "page") return item.kind;
  if (manifest?.kind === "artifact") return artifactCategory(manifest.artifactKind);
  const byName = categoryFromName(manifest?.kind === "file" ? manifest.blob.name : item.title);
  if (manifest?.kind !== "file" || byName !== "other") return byName;
  const { mediaType, name } = manifest.blob;
  return fileCategory({ kind: mediaType.startsWith("image/") ? "image" : "other", mime: mediaType, name });
}
