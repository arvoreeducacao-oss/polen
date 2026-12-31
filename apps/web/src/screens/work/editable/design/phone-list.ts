import type { Design, DesignFrame } from "@polen/shared";
import { frameGroups } from "./sections.ts";

export type PhoneChip = { id: string; name: string; count: number; firstFrame: string };

export function phoneChips(design: Pick<Design, "sections" | "frames">): PhoneChip[] {
  return frameGroups(design).flatMap((group) => {
    const first = group.frames[0];
    if (!group.section || !first) return [];
    return [{ id: group.section.id, name: group.section.name, count: group.frames.length, firstFrame: first.id }];
  });
}

export function phoneFrameOrder(design: Pick<Design, "sections" | "frames">): DesignFrame[] {
  return frameGroups(design).flatMap((group) => group.frames);
}

export function phoneFrameHeight(frame: Pick<DesignFrame, "width" | "height">, width: number): number {
  if (frame.width <= 0 || width <= 0) return 0;
  return Math.round((frame.height * width) / frame.width);
}

export function currentPhoneFrame(tops: readonly { id: string; top: number }[], scrollTop: number): string | null {
  let current = tops[0]?.id ?? null;
  for (const item of tops) {
    if (item.top > scrollTop + 1) break;
    current = item.id;
  }
  return current;
}

const framesBefore = 1;
const framesAfter = 2;

export function framesAround(
  frames: readonly Pick<DesignFrame, "id">[],
  currentId: string | null,
): ReadonlySet<string> {
  const at = Math.max(
    0,
    frames.findIndex((frame) => frame.id === currentId),
  );
  return new Set(frames.slice(Math.max(0, at - framesBefore), at + framesAfter + 1).map((frame) => frame.id));
}
