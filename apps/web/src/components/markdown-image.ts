import { polenFileIdOf, polenFileIdPattern } from "@polen/shared";
import { defaultUrlTransform } from "react-markdown";

const storedFilePrefix = "/api/files/";
const rasterDataImage = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i;

export function storedImageSource(url: string): string | null {
  const stored = storedFileSource(url);
  if (stored) return stored;
  if (url.startsWith(storedFilePrefix) && polenFileIdPattern.test(url.slice(storedFilePrefix.length))) return url;
  if (rasterDataImage.test(url)) return url;
  return null;
}

export function storedFileSource(url: string): string | null {
  const fileId = polenFileIdOf(url);
  return fileId ? `${storedFilePrefix}${fileId}` : null;
}

export function markdownUrlTransform(url: string, key: string): string {
  if (key === "href" && polenFileIdOf(url)) return url;
  if (key === "src" && storedImageSource(url) !== null) return url;
  return defaultUrlTransform(url);
}

export function outsideImageHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.host || null : null;
  } catch {
    return null;
  }
}
