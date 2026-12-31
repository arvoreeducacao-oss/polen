import type { ArtifactKind, ArtifactSummary, LibraryFile } from "@polen/shared";

export const libraryCategories = [
  "document",
  "presentation",
  "spreadsheet",
  "board",
  "design",
  "video",
  "app",
  "image",
  "code",
  "pdf",
] as const;
export type LibraryCategory = (typeof libraryCategories)[number] | "other";
export type LibraryOrigin = "made" | "uploaded";
export type LibraryChat = { id: string; title: string };

type ItemBase = {
  key: string;
  id: string;
  title: string;
  category: LibraryCategory;
  origin: LibraryOrigin;
  chat: LibraryChat | null;
  updatedAt: string;
};

export type LibraryItem =
  (ItemBase & { type: "artifact"; artifact: ArtifactSummary }) | (ItemBase & { type: "file"; file: LibraryFile });

const artifactCategories: Record<ArtifactKind, LibraryCategory> = {
  markdown: "document",
  html: "app",
  react: "app",
  image: "image",
  svg: "image",
  mermaid: "image",
  code: "code",
  document: "document",
  presentation: "presentation",
  deck: "presentation",
  spreadsheet: "spreadsheet",
  board: "board",
  design: "design",
  video: "video",
};

export function artifactCategory(kind: ArtifactKind): LibraryCategory {
  return artifactCategories[kind];
}

export function fileCategory(file: Pick<LibraryFile, "kind" | "mime" | "name">): LibraryCategory {
  if (file.mime === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf";
  if (file.kind === "other") return "other";
  return file.kind;
}

export function artifactItem(artifact: ArtifactSummary): LibraryItem {
  return {
    type: "artifact",
    key: `artifact:${artifact.id}`,
    id: artifact.id,
    title: artifact.title,
    category: artifactCategory(artifact.kind),
    origin: "made",
    chat: artifact.conversationId ? { id: artifact.conversationId, title: artifact.conversationTitle ?? "" } : null,
    updatedAt: artifact.updatedAt,
    artifact,
  };
}

export function fileItem(file: LibraryFile): LibraryItem {
  return {
    type: "file",
    key: `file:${file.id}`,
    id: file.id,
    title: file.name,
    category: fileCategory(file),
    origin: file.origin === "generated" ? "made" : "uploaded",
    chat: file.conversation,
    updatedAt: file.createdAt,
    file,
  };
}

export function buildLibrary(
  files: readonly LibraryFile[],
  artifacts: readonly ArtifactSummary[],
  artifactFileIds: readonly string[],
): LibraryItem[] {
  const kept = new Set(artifactFileIds);
  const items = [...artifacts.map(artifactItem), ...files.filter((file) => !kept.has(file.id)).map(fileItem)];
  return items.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
