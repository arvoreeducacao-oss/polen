import type { DriveAdminFolder, DriveHold } from "@polen/shared";

export function holdTargetName(target: DriveHold["target"]): string {
  return target.kind === "person" ? (target.person.name ?? target.person.email) : target.folder.title;
}

export function folderPath(folder: Pick<DriveAdminFolder, "title" | "path">): string {
  return [...folder.path, folder.title].join(" / ");
}
