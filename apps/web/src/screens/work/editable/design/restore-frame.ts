import type * as Y from "yjs";
import { Design, type DesignFrame } from "@polen/shared";
import { liveRoomSnapshot, writeLiveRoomChange } from "@polen/shared/live-room";
import { roomDesignOf } from "./copy-changes.ts";

export function oldDesignFrame(raw: string | undefined, frameId: string): DesignFrame | null {
  if (raw === undefined) return null;
  try {
    const design = Design.safeParse(JSON.parse(raw));
    return design.success ? (design.data.frames.find((frame) => frame.id === frameId) ?? null) : null;
  } catch {
    return null;
  }
}

export function designWithFrame(now: Design, old: DesignFrame): Design | null {
  const current = now.frames.find((frame) => frame.id === old.id);
  const frames = current
    ? now.frames.map((frame) => (frame.id === old.id ? { ...old, x: frame.x, y: frame.y } : frame))
    : [...now.frames, old];
  const next = Design.safeParse({ ...now, frames });
  return next.success ? next.data : null;
}

export function roomHasDesign(doc: Y.Doc): boolean {
  const room = liveRoomSnapshot(doc);
  return room !== null && roomDesignOf(room) !== null;
}

export function restoreDesignFrame(doc: Y.Doc, old: DesignFrame, origin: unknown = null): boolean {
  const room = liveRoomSnapshot(doc);
  const now = room ? roomDesignOf(room) : null;
  if (!room || !now) return false;
  const next = designWithFrame(now, old);
  if (!next) return false;
  return writeLiveRoomChange(doc, room, next, origin) !== null;
}
