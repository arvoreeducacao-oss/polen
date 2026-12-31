import { designBounds, designFrameByReference, designFrameNumber, type Design } from "./design.ts";
import type { DesignOperation } from "./edit.ts";

type Place = { x: number; y: number };

export type DesignMoves = {
  sections: { section: string; from: Place; to: Place }[];
  frames: { frame: string; name: string; asked: Partial<Place>; at: Place }[];
};

function corner(frames: Design["frames"]): Place {
  const { x, y } = designBounds(frames);
  return { x, y };
}

function places(operation: DesignOperation): boolean {
  return operation.x !== undefined || operation.y !== undefined;
}

function movedSections(before: Design, after: Design, operations: readonly DesignOperation[]): DesignMoves["sections"] {
  const placedByHand = new Set(
    operations.flatMap((operation) =>
      operation.op === "move_frame" && operation.frame ? [designFrameByReference(before, operation.frame)?.id] : [],
    ),
  );
  const earlier = new Map(before.frames.map((frame) => [frame.id, frame]));
  return (after.sections ?? []).flatMap((section) => {
    const now = after.frames.filter(
      (frame) => frame.section === section.id && earlier.has(frame.id) && !placedByHand.has(frame.id),
    );
    const then = now.flatMap((frame) => earlier.get(frame.id) ?? []);
    if (now.length === 0) return [];
    const from = corner(then);
    const to = corner(now);
    return from.x === to.x && from.y === to.y ? [] : [{ section: section.name, from, to }];
  });
}

function movedFrames(before: Design, after: Design, operations: readonly DesignOperation[]): DesignMoves["frames"] {
  const known = new Set(before.frames.map((frame) => frame.id));
  const created = after.frames.filter((frame) => !known.has(frame.id));
  const creating = operations.filter(({ op }) => op === "add_frame" || op === "duplicate_frame");
  if (created.length !== creating.length) return [];
  return created.flatMap((frame, index) => {
    const operation = creating[index];
    if (!operation || !places(operation)) return [];
    const { x, y } = operation;
    if ((x ?? frame.x) === frame.x && (y ?? frame.y) === frame.y) return [];
    const asked = { ...(x === undefined ? {} : { x }), ...(y === undefined ? {} : { y }) };
    return [{ frame: `#${designFrameNumber(after, frame)}`, name: frame.name, asked, at: { x: frame.x, y: frame.y } }];
  });
}

export function designMoves(before: Design, after: Design, operations: readonly DesignOperation[]): DesignMoves | null {
  const sections = movedSections(before, after, operations);
  const frames = movedFrames(before, after, operations);
  return sections.length === 0 && frames.length === 0 ? null : { sections, frames };
}

export const designMovesAdvice =
  "The canvas moved these to keep sections apart. Use the new places, or read the design again, before you place a frame by x and y.";
