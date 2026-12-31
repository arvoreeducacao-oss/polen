import { useQuery } from "@tanstack/react-query";
import {
  desktopAppOf,
  desktopDownloadUrl,
  desktopGatewayDownloadPath,
  desktopInstallers,
  desktopPlatformOf,
  desktopReleasesPage,
  desktopUpdateAvailable,
  type DesktopInstaller,
  type DesktopInstallerKind,
  type DesktopPlatform,
  type DesktopReleaseManifest,
} from "@polen/shared";
import { api } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";

const hourMs = 60 * 60 * 1000;
const dismissedKey = "polen.desktopUpdate.dismissed";

export const desktopReleaseKey = ["desktop-release"] as const;
export const desktopVersionSectionId = "desktop-version";

export function useLatestDesktopRelease(enabled = true) {
  return useQuery({
    queryKey: desktopReleaseKey,
    queryFn: api.desktopRelease,
    enabled,
    staleTime: hourMs,
    refetchInterval: hourMs,
    retry: false,
  });
}

export type RunningDesktop = { version: string; platform: DesktopPlatform | null };

export function runningDesktop(): RunningDesktop | null {
  return typeof navigator === "undefined" ? null : desktopAppOf(navigator.userAgent);
}

export function browserDesktopPlatform(): DesktopPlatform | null {
  return typeof navigator === "undefined" ? null : desktopPlatformOf(navigator.userAgent, navigator.maxTouchPoints);
}

export function installersFor(platform: DesktopPlatform): DesktopInstaller[] {
  return desktopInstallers.filter((installer) => installer.platform === platform);
}

export type UpdateDownload = { href: string; kind: DesktopInstallerKind | null; inBrowser: boolean };

export type UpdateSource = { mode: "local" | "server"; companyOrigin?: string | null };

export function updateDownloads(platform: DesktopPlatform | null, source: UpdateSource): UpdateDownload[] {
  const companyOrigin = source.mode === "local" ? (source.companyOrigin ?? null) : null;
  if (source.mode === "server" || companyOrigin) {
    return (platform ? installersFor(platform) : []).map((installer) => ({
      href: `${companyOrigin ?? ""}${desktopGatewayDownloadPath(installer.file)}`,
      kind: installer.kind,
      inBrowser: companyOrigin !== null,
    }));
  }
  const installer = platform === "mac" || platform === "windows" ? installersFor(platform)[0] : undefined;
  return [
    {
      href: installer ? desktopDownloadUrl(installer.file) : `${desktopReleasesPage}/latest`,
      kind: null,
      inBrowser: true,
    },
  ];
}

export function useUpdateDownloads(platform: DesktopPlatform | null): UpdateDownload[] {
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  return me.data ? updateDownloads(platform, me.data) : [];
}

export type UpdateOffer = { running: string; latest: string };

export function updateOffer(
  running: RunningDesktop | null,
  latest: DesktopReleaseManifest | null | undefined,
): UpdateOffer | null {
  if (!running || !latest || !desktopUpdateAvailable(running.version, latest)) return null;
  return { running: running.version, latest: latest.version };
}

export function dismissedUpdate(): string | null {
  try {
    return localStorage.getItem(dismissedKey);
  } catch {
    return null;
  }
}

export function dismissUpdate(version: string): void {
  try {
    localStorage.setItem(dismissedKey, version);
  } catch {
    return;
  }
}
