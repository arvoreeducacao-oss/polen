import { z } from "zod";
import { brand } from "./brand.ts";

export const desktopReleaseRepository = "arvoreeducacao-oss/polen";
export const desktopReleaseManifestFile = "release.json";
export const desktopReleasesPage = `https://github.com/${desktopReleaseRepository}/releases`;
export const desktopGatewayDownloadPrefix = "/gateway/desktop/download/";

const releaseVersionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const releaseFileNamePattern = /^[\w.-]+$/;

export const DesktopReleaseVersion = z.string().max(64).regex(releaseVersionPattern);

export const DesktopPlatform = z.enum(["mac", "windows", "linux"]);
export type DesktopPlatform = z.infer<typeof DesktopPlatform>;

export const DesktopInstallerKind = z.enum(["dmg", "exe", "appimage", "deb"]);
export type DesktopInstallerKind = z.infer<typeof DesktopInstallerKind>;

export type DesktopInstaller = {
  platform: DesktopPlatform;
  kind: DesktopInstallerKind;
  arch: string;
  file: string;
};

export const desktopInstallers: readonly DesktopInstaller[] = [
  { platform: "mac", kind: "dmg", arch: "arm64", file: `${brand.slug}-mac-arm64.dmg` },
  { platform: "windows", kind: "exe", arch: "x64", file: `${brand.slug}-win-x64.exe` },
  { platform: "linux", kind: "appimage", arch: "x86_64", file: `${brand.slug}-linux-x86_64.AppImage` },
  { platform: "linux", kind: "deb", arch: "amd64", file: `${brand.slug}-linux-amd64.deb` },
];

export function desktopDownloadUrl(file: string): string {
  return `${desktopReleasesPage}/latest/download/${encodeURIComponent(file)}`;
}

export function desktopGatewayDownloadPath(file: string): string {
  return `${desktopGatewayDownloadPrefix}${encodeURIComponent(file)}`;
}

export const desktopReleaseStorageFolder = "desktop-releases/";
export const desktopInstallerInternalPath = "/drive/internal/desktop-installer";
export const desktopReleaseDrivePath = "/desktop-release";
export const maxDesktopReleaseManifestBytes = 64 * 1024;

export const DesktopInstallerFile = z
  .string()
  .refine((file) => desktopInstallers.some((installer) => installer.file === file));

export const DesktopInstallerLinkRequest = z.object({ file: DesktopInstallerFile }).strict();
export type DesktopInstallerLinkRequest = z.infer<typeof DesktopInstallerLinkRequest>;

export const DesktopInstallerLink = z.object({ url: z.url({ protocol: /^https?$/ }).nullable() });
export type DesktopInstallerLink = z.infer<typeof DesktopInstallerLink>;

export const DesktopReleaseFile = z.object({
  name: z.string().min(1).max(200).regex(releaseFileNamePattern),
  size: z.number().int().nonnegative(),
});
export type DesktopReleaseFile = z.infer<typeof DesktopReleaseFile>;

export const DesktopReleaseManifest = z.object({
  version: DesktopReleaseVersion,
  files: z.array(DesktopReleaseFile).max(50),
});
export type DesktopReleaseManifest = z.infer<typeof DesktopReleaseManifest>;

export const DesktopReleaseStatus = z.object({ latest: DesktopReleaseManifest.nullable() });
export type DesktopReleaseStatus = z.infer<typeof DesktopReleaseStatus>;

function prereleaseOrder(left: string, right: string): number {
  const leftParts = left.split(".");
  const rightParts = right.split(".");
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    const a = leftParts[index];
    const b = rightParts[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) return Number(a) - Number(b);
    if (aNumeric) return -1;
    if (bNumeric) return 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

export function compareReleaseVersions(left: string, right: string): number {
  const [leftCore = "", leftPre] = DesktopReleaseVersion.parse(left).split(/-(.*)/s);
  const [rightCore = "", rightPre] = DesktopReleaseVersion.parse(right).split(/-(.*)/s);
  const leftNumbers = leftCore.split(".").map(Number);
  const rightNumbers = rightCore.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftNumbers[index] ?? 0) - (rightNumbers[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  if (leftPre === undefined && rightPre === undefined) return 0;
  if (leftPre === undefined) return 1;
  if (rightPre === undefined) return -1;
  return Math.sign(prereleaseOrder(leftPre, rightPre));
}

export function desktopUpdateAvailable(running: string, latest: DesktopReleaseManifest | null): boolean {
  if (!latest || !DesktopReleaseVersion.safeParse(running).success) return false;
  return compareReleaseVersions(latest.version, running) > 0;
}

export function desktopPlatformOf(userAgent: string, touchPoints = 0): DesktopPlatform | null {
  if (/Android|iPhone|iPad|iPod|Mobile|CrOS/.test(userAgent)) return null;
  if (/Windows NT|Win64|Win32/.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/.test(userAgent)) return touchPoints > 1 ? null : "mac";
  if (/Linux|X11/.test(userAgent)) return "linux";
  return null;
}

const desktopAppToken = new RegExp(`(?:^|\\s)${brand.slug}/(\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?)(?=\\s|$)`);

export function desktopAppOf(userAgent: string): { version: string; platform: DesktopPlatform | null } | null {
  if (!/\sElectron\/\d/.test(userAgent)) return null;
  const version = desktopAppToken.exec(userAgent)?.[1];
  if (!version) return null;
  return { version, platform: desktopPlatformOf(userAgent) };
}
