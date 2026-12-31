import {
  editableFileIds,
  isEditableFileMime,
  isEditableImageMime,
  editableSoundMime,
  maxEditableImageBytes,
  polenFileIdPattern,
  type ArtifactKind,
} from "@polen/shared";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { FileService } from "../../../files/service.ts";
import type { ArtifactRepository } from "../artifacts/repository.ts";
import { brand } from "@polen/shared/brand";

export type EditableFileStore = Pick<FileService, "get">;

export type FileCheck = { ok: true } | { ok: false; message: string };

export async function checkEditableFiles(
  files: EditableFileStore,
  kind: ArtifactKind,
  raw: string,
  previous: string | null,
): Promise<FileCheck> {
  const wanted = `a PNG, JPEG, GIF or WebP image${kind === "video" ? ", an MP4 clip or an MP3 sound," : ""}`;
  const known = new Set(previous === null ? [] : editableFileIds(kind, previous));
  for (const id of editableFileIds(kind, raw)) {
    if (known.has(id)) continue;
    const file = polenFileIdPattern.test(id) ? await files.get(id) : null;
    const filmed = kind === "video" && file !== null && isEditableFileMime(file.mime);
    if (!file || !(filmed || isEditableImageMime(file.mime)) || file.size > maxEditableImageBytes) {
      return { ok: false, message: `The file ${id} is not ${wanted} stored in ${brand.name}.` };
    }
  }
  return { ok: true };
}

export async function conversationImageFile(
  artifacts: Pick<ArtifactRepository, "get" | "version">,
  conversationId: string,
  artifactId: string,
): Promise<string | null> {
  const artifact = await artifacts.get(artifactId);
  if (!artifact || artifact.kind !== "image" || artifact.conversationId !== conversationId) return null;
  const version = await artifacts.version(artifact.id, artifact.latestVersion);
  return version?.fileId ?? null;
}

export async function soundFile(files: Pick<FileService, "read">, id: string): Promise<Uint8Array | null> {
  const read = polenFileIdPattern.test(id) ? await files.read(id) : null;
  return read?.file.mime === editableSoundMime ? read.bytes : null;
}

export async function conversationFileNamed(
  chats: Pick<ChatRepository, "listMessages">,
  files: Pick<FileService, "read">,
  conversationId: string,
  name: string,
): Promise<{ name: string; mime: string; bytes: Uint8Array } | { missing: string[] }> {
  const attached = (await chats.listMessages(conversationId)).flatMap(({ parts }) =>
    parts.flatMap((part) => (part.type === "attachment" ? [part] : [])),
  );
  const wanted = name.replace(/^.*\//, "").toLowerCase();
  const found = attached.findLast((part) => part.name.toLowerCase() === wanted || part.fileId === name);
  const read = found ? await files.read(found.fileId) : null;
  if (!found || !read) return { missing: [...new Set(attached.map((part) => part.name))] };
  return { name: found.name, mime: found.mime, bytes: read.bytes };
}
