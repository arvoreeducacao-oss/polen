import { DriveId, type CompanyAccount, type DriveItem } from "@polen/shared";

export function drivePagePath(item: Pick<DriveItem, "id" | "kind">): string {
  return item.kind === "folder" ? `/drive/f/${item.id}` : `/drive/i/${item.id}`;
}

export function shareableDriveUrl(
  item: Pick<DriveItem, "id" | "kind">,
  account: CompanyAccount | undefined,
  currentOrigin: string,
): string {
  const base = account?.status === "linked" && account.server ? account.server.replace(/\/+$/, "") : currentOrigin;
  return `${base}${drivePagePath(item)}`;
}

export function shareableFrameUrl(
  item: Pick<DriveItem, "id" | "kind">,
  frameId: string,
  account: CompanyAccount | undefined,
  currentOrigin: string,
): string {
  return `${shareableDriveUrl(item, account, currentOrigin)}?frame=${encodeURIComponent(frameId)}`;
}

const drivePathPattern = /^\/drive\/([if])\/([^/]+)\/?$/;

function originOf(address: string): string | null {
  try {
    return new URL(address).origin;
  } catch {
    return null;
  }
}

export type DrivePlace = { folder: boolean; id: string; path: string };

export function drivePlaceOfLink(
  link: string,
  account: CompanyAccount | undefined,
  currentOrigin: string,
): DrivePlace | null {
  let parsed: URL;
  try {
    parsed = new URL(link);
  } catch {
    return null;
  }
  const driveOrigins = [
    originOf(currentOrigin),
    account?.status === "linked" && account.server ? originOf(account.server) : null,
  ];
  if (!driveOrigins.includes(parsed.origin)) return null;
  const [, place, id] = drivePathPattern.exec(parsed.pathname) ?? [];
  if (id === undefined || !DriveId.safeParse(id).success) return null;
  return { folder: place === "f", id, path: `${parsed.pathname}${parsed.search}${parsed.hash}` };
}

export function driveItemIdOfLink(
  link: string,
  account: CompanyAccount | undefined,
  currentOrigin: string,
): string | null {
  const place = drivePlaceOfLink(link, account, currentOrigin);
  return place && !place.folder ? place.id : null;
}
