import { z } from "zod";

export type InternalHosts = ReadonlyMap<string, string>;

export const noInternalHosts: InternalHosts = new Map();

const publicHostName = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

function internalOriginOf(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
  return url.origin;
}

export const InternalHostsText = z.string().transform((text, context): InternalHosts => {
  const hosts = new Map<string, string>();
  for (const entry of text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)) {
    const separator = entry.indexOf("=");
    const host = entry.slice(0, Math.max(separator, 0)).trim().toLowerCase();
    const origin = separator > 0 ? internalOriginOf(entry.slice(separator + 1).trim()) : null;
    if (!publicHostName.test(host) || !origin || hosts.has(host)) {
      context.addIssue({ code: "custom", message: `Invalid internal host entry: ${entry}` });
      return z.NEVER;
    }
    hosts.set(host, origin);
  }
  return hosts;
});

export function internalOrigin(url: URL, hosts: InternalHosts): string | null {
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return null;
  return hosts.get(url.hostname) ?? null;
}
