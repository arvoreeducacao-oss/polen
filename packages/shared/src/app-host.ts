import { z } from "zod";
import { AppHostSupport } from "./apps.ts";

export const appHostHeader = "x-polen-app-host";
export const legacyAppHostHeader = "x-moss-app-host";

const maxAppHostHeaderLength = 400;

export const AppDesktopId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const AppDesktopHost = z.object({ desktop: AppDesktopId, support: AppHostSupport });
export type AppDesktopHost = z.infer<typeof AppDesktopHost>;

export function appHostHeaderValue(host: AppDesktopHost): string {
  return JSON.stringify(AppDesktopHost.parse(host));
}

export function appHostHeaders(host: AppDesktopHost): Record<string, string> {
  const value = appHostHeaderValue(host);
  return { [appHostHeader]: value, [legacyAppHostHeader]: value };
}

export function readAppHostHeader(value: string | null | undefined): AppDesktopHost | null {
  if (!value || value.length > maxAppHostHeaderLength) return null;
  try {
    const parsed = AppDesktopHost.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
