import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { DriveItem, DriveShortcut } from "@polen/shared";
import type { DrivePlace } from "../../../drive/share-link.ts";
import { driveEntry, type EntryCategory } from "../../../files/my-files.ts";
import { shortcutCategory } from "../../../files/recent.ts";

export type FileCategory = EntryCategory | "folder";
export type LinkedFile = Pick<DrivePlace, "folder" | "id">;
export type PlaceOfLink = (href: string) => DrivePlace | null;

const maxLinkedFiles = 60;

const inks: Record<FileCategory, string> = {
  document: "var(--lilac)",
  spreadsheet: "var(--water)",
  presentation: "var(--coral)",
  video: "var(--coral)",
  design: "var(--rose)",
  image: "var(--rose)",
  pdf: "var(--ruby)",
  board: "var(--accent-text)",
  page: "var(--sky)",
  app: "var(--muted)",
  code: "var(--muted)",
  conversation: "var(--muted)",
  project: "var(--muted)",
  folder: "var(--muted)",
  other: "var(--muted)",
};

export function fileInk(category: FileCategory): string {
  return inks[category];
}

export function itemCategory(item: DriveItem): FileCategory {
  return item.kind === "folder" ? "folder" : driveEntry(item, null).category;
}

export function knownCategory(shortcut: Pick<DriveShortcut, "kind" | "artifactKind" | "title">): FileCategory {
  return shortcut.kind === "folder" ? "folder" : shortcutCategory(shortcut);
}

export function linkedFiles(doc: ProseMirrorNode, placeOf: PlaceOfLink): LinkedFile[] {
  const found = new Map<string, LinkedFile>();
  doc.descendants((node) => {
    if (found.size >= maxLinkedFiles) return false;
    for (const mark of node.marks) {
      if (mark.type.name !== "link" || typeof mark.attrs.href !== "string") continue;
      const place = placeOf(mark.attrs.href);
      if (place) found.set(place.id, { folder: place.folder, id: place.id });
    }
    return true;
  });
  return [...found.values()];
}

export function sameFiles(one: readonly LinkedFile[], other: readonly LinkedFile[]): boolean {
  return (
    one.length === other.length &&
    one.every(({ id, folder }, at) => other[at]?.id === id && other[at].folder === folder)
  );
}

export function fileLinkStyle(file: LinkedFile, category: FileCategory, drawing: string | undefined): string {
  if (!drawing) return "";
  const address = `/drive/${file.folder ? "f" : "i"}/${file.id}`;
  const image = `url("data:image/svg+xml,${encodeURIComponent(drawing)}")`;
  return `.document-view a[href*="${address}"]{--file-mark:"";--file-room:1.35em;--file-icon:${image};--file-ink:${fileInk(category)}}`;
}
