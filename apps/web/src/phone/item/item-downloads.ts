import { isEditableArtifactKind, type DriveBlobRef, type DriveItem, type DriveManifest } from "@polen/shared";
import { liveRoomSnapshot } from "@polen/shared/live-room";
import { driveApi, fetchDriveFile } from "../../screens/drive/api.ts";
import type { DocumentRoomState } from "../../screens/drive/document-room.tsx";
import { contentOf } from "../../screens/drive/item-screen.tsx";
import { driveImageSource } from "../../screens/drive/room-images.ts";
import type { DocumentRoomBinding } from "../../screens/work/editable/document/document-room.ts";
import { editableExports, type ExportLook, type FileExport } from "../file/file-exports.ts";

const wholeExports: ReadonlySet<string> = new Set(["document", "spreadsheet"]);

export function driveOriginalOf(itemId: string, ref: DriveBlobRef): FileExport {
  return {
    id: "original",
    labelKey: "phoneScreens.file.original",
    helpKey: "phoneScreens.file.originalHelp",
    way: "file",
    make: async () => new File([await fetchDriveFile(itemId, ref)], ref.name, { type: ref.mediaType }),
  };
}

function liveContent(room: DocumentRoomBinding): string | null {
  const blocks = room.bridge.read();
  if (blocks) return JSON.stringify({ schemaVersion: 1, blocks });
  const snapshot = liveRoomSnapshot(room.doc);
  return snapshot ? JSON.stringify(snapshot.content) : null;
}

export function itemDownloads(
  { item, manifest, room }: { item: DriveItem; manifest: DriveManifest | undefined; room: DocumentRoomState },
  look: ExportLook,
): FileExport[] {
  const content = contentOf(manifest);
  if (!manifest || !content) return [];
  const original = driveOriginalOf(item.id, content);
  if (manifest.kind !== "artifact") return [original];
  const { artifactKind: kind, files } = manifest;
  if (kind === "video") return [];
  if (!wholeExports.has(kind) || !isEditableArtifactKind(kind)) return [original];
  const read = async () => {
    const live = room.state === "ready" ? liveContent(room.binding) : null;
    if (live === null)
      return {
        raw: await (await fetchDriveFile(item.id, content)).text(),
        imageSource: driveImageSource(item.id, files),
      };
    const shared = await driveApi.roomFiles(item.id);
    return { raw: live, imageSource: driveImageSource(item.id, [...(files ?? []), ...shared.files]) };
  };
  return [...editableExports({ id: item.id, title: item.title, kind }, read, look), original];
}
