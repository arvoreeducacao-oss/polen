import type { DesignFrame } from "@polen/shared";
import type { CSSProperties } from "react";

export type KeptPicture = { src: string; frameId: string; width: number; height: number };

export function keptPicture(
  kept: KeptPicture | null,
  frame: Pick<DesignFrame, "id" | "width" | "height">,
): { src: string; style?: CSSProperties } | null {
  if (!kept || kept.frameId !== frame.id) return null;
  if (kept.width === frame.width && kept.height === frame.height) return { src: kept.src };
  return {
    src: kept.src,
    style: { width: `${(kept.width / frame.width) * 100}%`, height: `${(kept.height / frame.height) * 100}%` },
  };
}
