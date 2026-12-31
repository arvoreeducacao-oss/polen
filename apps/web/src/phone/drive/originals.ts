import type { DriveItem } from "@polen/shared";
import { canGiveFile } from "../../lib/give-file.ts";
import { driveApi, fetchDriveFile } from "../../screens/drive/api.ts";
import type { LibraryItem } from "../../screens/files/library.ts";
import { downloadHref } from "../../screens/files/library-item.tsx";

export async function driveOriginal(item: DriveItem): Promise<File> {
  const { manifest } = await driveApi.version(item.id, item.currentVersion);
  if (manifest.kind !== "file") throw new Error("The item is not a file.");
  const blob = await fetchDriveFile(item.id, manifest.blob);
  return new File([blob], manifest.blob.name, { type: manifest.blob.mediaType });
}

export async function localOriginal(local: LibraryItem): Promise<File> {
  const response = await fetch(downloadHref(local));
  if (!response.ok) throw new Error(`The file answered ${response.status}.`);
  const blob = await response.blob();
  return new File([blob], local.title, { type: blob.type });
}

export function givesOriginals(): boolean {
  return canGiveFile(new File([""], "file.pdf", { type: "application/pdf" }));
}
