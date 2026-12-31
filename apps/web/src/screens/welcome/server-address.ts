import { secureOrOnThisMachine } from "@polen/shared";

export function serverAddress(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (!secureOrOnThisMachine(url.href)) return null;
    if (url.protocol === "https:" && !url.hostname.includes(".")) return null;
    return url.origin;
  } catch {
    return null;
  }
}
