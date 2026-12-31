import { lstatSync, renameSync } from "node:fs";
import { join } from "node:path";

export const previousUserDataName = "Moss";

export type UserDataFolder = { folder: string; movedFrom: string | null };

function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export function settleUserDataFolder(appData: string, name: string): UserDataFolder {
  const current = join(appData, name);
  const previous = join(appData, previousUserDataName);
  if (present(current) || !present(previous)) return { folder: current, movedFrom: null };
  try {
    renameSync(previous, current);
    return { folder: current, movedFrom: previous };
  } catch {
    return { folder: previous, movedFrom: null };
  }
}
