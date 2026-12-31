import { z } from "zod";
import { DriveId, DriveItemKind, DriveTitle } from "./drive.ts";
import { isInstallableArtifactKind } from "./apps.ts";
import { ArtifactKind } from "./work.ts";

export const maxDrivePins = 50;
export const maxDriveRecent = 50;
export const maxDriveFrequent = 10;
export const driveFrequentDays = 30;
export const driveOpensKeptDays = 90;
export const driveFrequentMinOpens = 2;
export const driveSameOpenWindowMs = 10 * 60 * 1000;
export const maxDriveKeptOpens = 5000;
export const maxDriveOpenImport = 1000;

export const DriveShortcut = z.object({
  itemId: DriveId,
  title: DriveTitle,
  kind: DriveItemKind,
  artifactKind: ArtifactKind.nullable(),
  parentId: DriveId.nullable(),
  parentTitle: DriveTitle.nullable(),
  owner: z.boolean(),
  company: z.boolean(),
  made: z.boolean(),
});
export type DriveShortcut = z.infer<typeof DriveShortcut>;

export const DrivePin = DriveShortcut.extend({ pinnedAt: z.iso.datetime() });
export type DrivePin = z.infer<typeof DrivePin>;

export const DriveOpened = DriveShortcut.extend({
  openedAt: z.iso.datetime(),
  opens: z.number().int().positive(),
});
export type DriveOpened = z.infer<typeof DriveOpened>;

export const DriveShortcutList = z.object({
  pins: z.array(DrivePin).max(maxDrivePins),
  recent: z.array(DriveOpened).max(maxDriveRecent),
  frequent: z.array(DriveOpened).max(maxDriveFrequent),
});
export type DriveShortcutList = z.infer<typeof DriveShortcutList>;

export const DriveOpenImportBody = z
  .object({
    opens: z
      .array(z.object({ itemId: DriveId, openedAt: z.iso.datetime() }).strict())
      .min(1)
      .max(maxDriveOpenImport),
  })
  .strict();
export type DriveOpenImportBody = z.infer<typeof DriveOpenImportBody>;

export const DriveOpenImported = z.object({ imported: z.number().int().nonnegative() });
export type DriveOpenImported = z.infer<typeof DriveOpenImported>;

export const DriveUnpinned = z.object({ removed: z.literal(true) });
export type DriveUnpinned = z.infer<typeof DriveUnpinned>;

export function isDriveApp(shortcut: Pick<DriveShortcut, "kind" | "artifactKind">): boolean {
  return (
    shortcut.kind === "artifact" && shortcut.artifactKind !== null && isInstallableArtifactKind(shortcut.artifactKind)
  );
}
