import { createContext, useContext } from "react";
import { designPictureFrame, designPictureSource, type DesignFrame } from "@polen/shared";

type PicturedFrame = Pick<DesignFrame, "id" | "html" | "width" | "height">;

export type FramePictureServer = (frame: Omit<PicturedFrame, "html">, width: number, content: string) => string;

export const FramePictureServerContext = createContext<FramePictureServer | null>(null);

export function useFramePictureServer(): FramePictureServer | null {
  return useContext(FramePictureServerContext);
}

export function drivePictureServer(itemId: string): FramePictureServer {
  return (frame, width, content) =>
    `/api/drive/items/${encodeURIComponent(itemId)}/design-pictures/${encodeURIComponent(frame.id)}?width=${width}&frame=${designPictureFrame(frame)}&content=${content}`;
}

export async function frameContentDigest(css: string, html: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(designPictureSource(css, html)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function serverFramePicture(
  server: FramePictureServer,
  css: string,
  frame: PicturedFrame,
  tier: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Blob | null> {
  try {
    const content = await frameContentDigest(css, frame.html);
    const response = await fetchImpl(server(frame, tier, content), { credentials: "same-origin" });
    if (!response.ok) return null;
    const blob = await response.blob();
    return blob.type === "image/webp" && blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}
