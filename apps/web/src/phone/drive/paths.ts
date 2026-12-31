export type DrivePlace = "home" | "find" | "recent" | "folders" | "shared" | "mine";

const listed = ["recent", "folders", "shared", "mine"] as const;

export const homePath = "/files";
export const recentPath = "/files?in=recent";
export const foldersPath = "/files?in=folders";
export const sharedPath = "/files?in=shared";
export const minePath = "/files?in=mine";
export const trashPath = "/drive/trash";

export const findParam = "q";

export function findPath(folderId: string | null = null): string {
  return folderId ? `/files?${findParam}=&folder=${encodeURIComponent(folderId)}` : `/files?${findParam}=`;
}

export function drivePlaceOf(params: URLSearchParams): DrivePlace {
  if (params.has(findParam)) return "find";
  return listed.find((place) => place === params.get("in")) ?? "home";
}

export function folderPath(folderId: string): string {
  return `/drive/f/${folderId}`;
}
