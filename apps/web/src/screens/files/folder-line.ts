import type { DriveItem } from "@polen/shared";
import type { useI18n } from "../../lib/i18n.tsx";

export type Words = Pick<ReturnType<typeof useI18n>, "t" | "plural">;

export function folderLine(folder: DriveItem, { t, plural }: Words): string | null {
  if (folder.teamFolder && folder.teamName)
    return plural("files.folder.team", folder.readers?.count ?? 0, { team: folder.teamName });
  if (folder.childCount !== undefined) return plural("files.folder.items", folder.childCount);
  return folder.readers?.company ? t("files.readers.company") : null;
}
