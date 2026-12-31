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

const driveItemPathPattern = /^\/drive\/i\/([^/]+)\/?$/;

function originOf(address: string): string | null {
  try {
    return new URL(address).origin;
  } catch {
    return null;
  }
}

export function driveItemIdOfLink(
  link: string,
  account: CompanyAccount | undefined,
  currentOrigin: string,
): string | null {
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
  const id = driveItemPathPattern.exec(parsed.pathname)?.[1];
  return id !== undefined && DriveId.safeParse(id).success ? id : null;
}
