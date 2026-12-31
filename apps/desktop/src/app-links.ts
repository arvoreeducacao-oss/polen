import { thisComputerBrowserPage, thisComputerLinkHost, thisComputerSettingsPath } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { z } from "zod";

export const appLinkScheme = brand.slug;

const AppId = z.string().regex(/^[\w-]{1,80}$/);

export function isAppId(value: string): boolean {
  return AppId.safeParse(value).success;
}

export function appLink(appId: string): string {
  return `${appLinkScheme}://apps/${appId}`;
}

function parsedLink(link: string): URL | null {
  try {
    return new URL(link);
  } catch {
    return null;
  }
}

export function appIdFromLink(link: string): string | null {
  const parsed = parsedLink(link);
  if (!parsed || parsed.protocol !== `${appLinkScheme}:` || parsed.host !== "apps") return null;
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length !== 1) return null;
  const id = AppId.safeParse(segments[0]);
  return id.success ? id.data : null;
}

export type ThisComputerPaths = { ownWindow: string; mainWindow: string };

export function thisComputerPathsFromLink(link: string): ThisComputerPaths | null {
  const parsed = parsedLink(link);
  if (!parsed || parsed.protocol !== `${appLinkScheme}:` || parsed.host !== thisComputerLinkHost) return null;
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) return { ownWindow: "/settings/this-mac", mainWindow: thisComputerSettingsPath };
  if (segments.length === 1 && segments[0] === thisComputerBrowserPage) {
    return { ownWindow: "/settings/browser", mainWindow: `${thisComputerSettingsPath}/${thisComputerBrowserPage}` };
  }
  return null;
}

export function appLinkFromArgv(argv: readonly string[]): string | null {
  return argv.find((argument) => argument.startsWith(`${appLinkScheme}://`)) ?? null;
}
