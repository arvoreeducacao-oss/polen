import type * as Y from "yjs";
import { Design, type DesignFrame } from "@polen/shared";
import type { LiveRoomSnapshot } from "@polen/shared/live-room";
import { bringPieceCopy, comparePieceCopy, type PieceCopyComparison, type PieceSpec } from "../piece-copy-changes.ts";

const designPieces: PieceSpec<Design, DesignFrame> = {
  pieces: (design) => design.frames,
  title: (frame) => frame.name.trim(),
  settings: (design) => ({
    css: design.css,
    start: design.start,
    components: design.components ?? [],
    prototypes: design.prototypes ?? [],
  }),
  settingsTitle: (design) => design.frames.find((frame) => frame.id === design.start)?.name.trim() ?? "",
  rebuild: (now, frames, settings) => {
    const start = settings && "start" in settings ? settings.start : now.start;
    const next = Design.safeParse({
      ...now,
      ...settings,
      frames,
      start: frames.some((frame) => frame.id === start) ? start : null,
    });
    return next.success ? next.data : null;
  },
};

export function roomDesignOf(room: LiveRoomSnapshot): Design | null {
  if (room.kind !== "design") return null;
  const parsed = Design.safeParse(room.content);
  return parsed.success ? parsed.data : null;
}

export function compareDesignCopy(base: Design, copy: Design, room: LiveRoomSnapshot): PieceCopyComparison {
  const now = roomDesignOf(room);
  return now ? comparePieceCopy(designPieces, base, copy, now) : { mine: [], later: [] };
}

export function bringDesignCopy(doc: Y.Doc, base: Design, copy: Design, origin: unknown = null): boolean {
  return bringPieceCopy(doc, designPieces, roomDesignOf, base, copy, origin);
}
