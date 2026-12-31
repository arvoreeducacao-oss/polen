import type { z } from "zod";
import { boardKindSpec } from "./editable/board.ts";
import { documentSpec } from "./editable/document.ts";
import { presentationSpec } from "./editable/presentation.ts";
import { deckSpec } from "./editable/deck.ts";
import { designSpec } from "./editable/design.ts";
import { videoSpec } from "./editable/video.ts";
import { isEditableArtifactKind, type ArtifactKind, type EditableArtifactKind } from "./work.ts";
import type { ArtifactChangeUnit, ChangeEntries } from "./artifact-change.ts";
import { spreadsheetSpec } from "./editable/spreadsheet.ts";

export { boardKindSpec };
export type { BoardScene } from "./board/scene.ts";

export type EditableContent = { schemaVersion: number };

export type EditableFileRefs<Content> = {
  ids: (content: Content) => string[];
  rename: (content: Content, renamed: ReadonlyMap<string, string>) => Content;
};

export type EditableKindSpec<Content extends EditableContent> = {
  kind: EditableArtifactKind;
  content: z.ZodType<Content>;
  empty: () => Content;
  searchText: (content: Content) => string;
  files?: EditableFileRefs<Content>;
  changes?: { unit: ArtifactChangeUnit; entries: (content: Content) => ChangeEntries };
};

export type AnyEditableKindSpec = {
  kind: EditableArtifactKind;
  content: z.ZodType<EditableContent>;
  empty: () => EditableContent;
  searchText: (content: never) => string;
  files?: {
    ids: (content: never) => string[];
    rename: (content: never, renamed: ReadonlyMap<string, string>) => EditableContent;
  };
};

export const editableImageMimes = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const maxEditableImageBytes = 20 * 1024 * 1024;

export const editableSoundMime = "audio/mpeg";
export const editableClipMime = "video/mp4";

export function isEditablePictureMime(mime: string): boolean {
  return mime === editableClipMime || isEditableImageMime(mime);
}

export function isEditableFileMime(mime: string): boolean {
  return mime === editableSoundMime || isEditablePictureMime(mime);
}

export function isEditableImageMime(mime: string): boolean {
  return (editableImageMimes as readonly string[]).includes(mime);
}

export const editableKindSpecs: Partial<Record<EditableArtifactKind, AnyEditableKindSpec>> = {
  document: documentSpec,
  spreadsheet: spreadsheetSpec as AnyEditableKindSpec,
  board: boardKindSpec,
  presentation: presentationSpec,
  deck: deckSpec as AnyEditableKindSpec,
  design: designSpec as AnyEditableKindSpec,
  video: videoSpec as AnyEditableKindSpec,
};

export function serializeEditableContent(content: EditableContent): string {
  return JSON.stringify(content);
}

export type ParsedEditableContent<Content> = { ok: true; content: Content } | { ok: false; message: string };

export function parseEditableContent<Content extends EditableContent>(
  spec: EditableKindSpec<Content>,
  raw: string,
): ParsedEditableContent<Content> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, message: "The content is not valid JSON." };
  }
  const parsed = spec.content.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "content"}: ${issue.message}`)
      .join("; ");
    return { ok: false, message: `The content does not match the ${spec.kind} format. ${issues}` };
  }
  return { ok: true, content: parsed.data };
}

export function editableKindSpec(kind: EditableArtifactKind): EditableKindSpec<EditableContent> | null {
  return (editableKindSpecs[kind] as EditableKindSpec<EditableContent> | undefined) ?? null;
}

export function editableFileIds(kind: ArtifactKind, raw: string): string[] {
  if (!isEditableArtifactKind(kind)) return [];
  const spec = editableKindSpec(kind);
  if (!spec?.files) return [];
  const parsed = parseEditableContent(spec, raw);
  return parsed.ok ? [...new Set(spec.files.ids(parsed.content))] : [];
}

export function renameEditableFiles(kind: ArtifactKind, raw: string, renamed: ReadonlyMap<string, string>): string {
  if (renamed.size === 0 || !isEditableArtifactKind(kind)) return raw;
  const spec = editableKindSpec(kind);
  if (!spec?.files) return raw;
  const parsed = parseEditableContent(spec, raw);
  return parsed.ok ? serializeEditableContent(spec.files.rename(parsed.content, renamed)) : raw;
}

export function editableArtifactText(kind: ArtifactKind, raw: string): string | null {
  if (!isEditableArtifactKind(kind)) return null;
  const spec = editableKindSpec(kind);
  if (!spec) return null;
  const parsed = parseEditableContent(spec, raw);
  return parsed.ok ? spec.searchText(parsed.content) : null;
}
