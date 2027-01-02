import { type Icon } from "@phosphor-icons/react";
import { BuildingsIcon, FolderIcon, LockSimpleIcon, UsersIcon, UsersThreeIcon } from "../../components/icons.tsx";
import type { Words } from "../files/folder-line.ts";
import type { FolderDestination } from "./folder-picker.tsx";

export type MoveEffectLine = { key: string; icon: Icon; title: string; detail: string | null };

export function moveEffects({ folder }: FolderDestination, { t, plural }: Words): MoveEffectLine[] {
  if (!folder) return [{ key: "root", icon: FolderIcon, title: t("drive.moveTo.effectRoot"), detail: null }];
  const readers = folder.readers;
  const count = readers?.count ?? 0;
  const lines: MoveEffectLine[] = [];
  if (folder.teamFolder && folder.teamName) {
    lines.push({
      key: "team",
      icon: UsersThreeIcon,
      title: t("drive.moveTo.effectTeam", { team: folder.teamName }),
      detail: readers?.company ? null : plural("drive.team.people", count),
    });
  }
  if (readers?.company) {
    const title =
      readers.companyRole === "editor"
        ? t("drive.moveTo.effectCompanyEdit")
        : readers.companyRole === "commenter"
          ? t("drive.moveTo.effectCompanyComment")
          : t("drive.moveTo.effectCompany");
    lines.push({ key: "company", icon: BuildingsIcon, title, detail: null });
  }
  if (lines.length > 0) return lines;
  if (count > 0) {
    return [
      {
        key: "folder",
        icon: UsersIcon,
        title: t("drive.moveTo.effectFolder", { folder: folder.title }),
        detail: plural("files.readers.more", count),
      },
    ];
  }
  return [{ key: "private", icon: LockSimpleIcon, title: t("drive.moveTo.effectPrivate"), detail: null }];
}
