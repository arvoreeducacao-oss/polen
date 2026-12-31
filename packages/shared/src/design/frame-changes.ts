import { z } from "zod";
import { designFrameIdPattern, designFrameNumber, designLimits, type Design, type DesignFrame } from "./design.ts";

export const DesignFrameChange = z.object({
  id: z.string().regex(designFrameIdPattern),
  number: z.number().int().min(1).max(designLimits.frameNumber),
  name: z.string().trim().min(1).max(designLimits.name),
  change: z.enum(["added", "changed", "removed"]),
});
export type DesignFrameChange = z.infer<typeof DesignFrameChange>;

export const DesignFrameChanges = z.array(DesignFrameChange).max(designLimits.frames * 2);
export type DesignFrameChanges = z.infer<typeof DesignFrameChanges>;

function drawnAlike(before: DesignFrame, after: DesignFrame): boolean {
  return (
    before.html === after.html &&
    before.name === after.name &&
    before.device === after.device &&
    before.width === after.width &&
    before.height === after.height &&
    (before.section ?? null) === (after.section ?? null) &&
    (before.route ?? "") === (after.route ?? "")
  );
}

function changeOf(design: Design, frame: DesignFrame, change: DesignFrameChange["change"]): DesignFrameChange {
  return { id: frame.id, number: designFrameNumber(design, frame), name: frame.name, change };
}

export function designFrameChanges(before: Design, after: Design): DesignFrameChanges {
  const earlier = new Map(before.frames.map((frame) => [frame.id, frame]));
  const later = new Set(after.frames.map((frame) => frame.id));
  const changes: DesignFrameChange[] = [];
  for (const frame of after.frames) {
    const previous = earlier.get(frame.id);
    if (!previous) changes.push(changeOf(after, frame, "added"));
    else if (!drawnAlike(previous, frame)) changes.push(changeOf(after, frame, "changed"));
  }
  for (const frame of before.frames) {
    if (!later.has(frame.id)) changes.push(changeOf(before, frame, "removed"));
  }
  return changes.sort((left, right) => left.number - right.number);
}
