import type { DriveStatus } from "@polen/shared";

const filesPlaces = ["all", "recent", "shared"] as const;
export type FilesPlace = (typeof filesPlaces)[number];

export type TreePlace = "mine" | "recent" | "shared" | "trash" | "search" | { folderId: string };

const placeKey = "polen.files.place";
const formerPlaces: Record<string, FilesPlace> = { chats: "all", drive: "all", mine: "all", team: "all" };

export function parsePlace(value: string | null | undefined): FilesPlace | null {
  if (!value) return null;
  return filesPlaces.find((place) => place === value) ?? formerPlaces[value] ?? null;
}

export function placePath(place: FilesPlace): string {
  return place === "all" ? "/files" : `/files?in=${place}`;
}

export const driveHomePath = placePath("all");
export const trashPath = "/drive/trash";

export function savedPlace(): FilesPlace {
  try {
    return parsePlace(window.localStorage.getItem(placeKey)) ?? "all";
  } catch {
    return "all";
  }
}

export function savePlace(place: FilesPlace): void {
  try {
    window.localStorage.setItem(placeKey, place);
  } catch {
    return;
  }
}

export function driveIsShown(state: DriveStatus["state"] | undefined): boolean {
  return state !== undefined && state !== "not_connected";
}

export function shownPlace(
  requested: FilesPlace,
  drive: { loading: boolean; state: DriveStatus["state"] | undefined },
): FilesPlace | "pending" {
  if (requested === "all") return "all";
  if (driveIsShown(drive.state)) return requested;
  return drive.loading ? "pending" : "all";
}

export function treePlaceOf(
  address: { pathname: string; folderId: string | undefined; query: string },
  shown: { place: FilesPlace | "pending"; places: boolean },
): TreePlace {
  if (address.folderId !== undefined) return { folderId: address.folderId };
  if (address.pathname === trashPath) return "trash";
  if (shown.places && address.query.trim()) return "search";
  return shown.place === "all" || shown.place === "pending" ? "mine" : shown.place;
}
