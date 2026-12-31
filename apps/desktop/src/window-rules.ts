import { desktopGatewayDownloadPrefix } from "@polen/shared";
import { installedAppsPath } from "./company-apps.ts";

export const windowOpenPath = "/window/open";

const unreachableErrors = new Set([-2, -7, -21, -100, -101, -102, -104, -105, -106, -109, -118, -137, -324]);

export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function isAppUrl(url: string, origins: readonly (string | null)[]): boolean {
  const target = originOf(url);
  return target !== null && origins.some((origin) => origin !== null && originOf(origin) === target);
}

export function newWindowOpensInBrowser(
  url: string,
  input: { origins: readonly (string | null)[]; companyOrigin: string | null },
): boolean {
  if (originOf(url) === null) return false;
  if (!isAppUrl(url, input.origins)) return true;
  return isAppUrl(url, [input.companyOrigin]) && new URL(url).pathname.startsWith(desktopGatewayDownloadPrefix);
}

export function startPath(companyOrigin: string | null, shell: string): string {
  return companyOrigin ? `${windowOpenPath}?shell=${shell}` : `/?shell=${shell}`;
}

export function afterLinkPath(input: {
  before: string | null;
  after: string | null;
  executorOn: boolean;
  shell: string;
}): string {
  if (input.before === null && input.after !== null && !input.executorOn) return `/this-mac/start?shell=${input.shell}`;
  return startPath(input.after, input.shell);
}

export function unreachablePath(shell: string): string {
  return `/unreachable?shell=${shell}`;
}

export function companyOutOfReach(input: {
  companyOrigin: string | null;
  url: string;
  errorCode: number;
  mainFrame: boolean;
}): boolean {
  if (!input.mainFrame || !input.companyOrigin) return false;
  return isAppUrl(input.url, [input.companyOrigin]) && unreachableErrors.has(input.errorCode);
}

const pagePermissions = new Set(["clipboard-sanitized-write", "notifications"]);

export function pagePermissionAllowed(input: {
  permission: string;
  pageUrl: string;
  origins: readonly (string | null)[];
}): boolean {
  return pagePermissions.has(input.permission) && isAppUrl(input.pageUrl, input.origins);
}

export function carriesAppHost(url: string, companyOrigin: string | null): boolean {
  if (!companyOrigin || !isAppUrl(url, [companyOrigin])) return false;
  const path = new URL(url).pathname;
  return path === installedAppsPath || path.startsWith(`${installedAppsPath}/`);
}

export function appHostUrlPatterns(companyOrigin: string): string[] {
  const parsed = new URL(companyOrigin);
  return [`${parsed.protocol}//${parsed.host}${installedAppsPath}*`];
}

export function isUnreachableRetry(url: string, input: { localOrigin: string; companyOrigin: string | null }): boolean {
  if (!input.companyOrigin || !isAppUrl(url, [input.localOrigin])) return false;
  return new URL(url).pathname === windowOpenPath;
}

export function followsCompanyApps(input: {
  companyOrigin: string | null;
  mainWindowOpen: boolean;
  appWindowsOpen: number;
}): boolean {
  return input.companyOrigin !== null && (input.mainWindowOpen || input.appWindowsOpen > 0);
}
