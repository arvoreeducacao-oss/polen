import type * as Y from "yjs";
import { Video, videoSceneName, type VideoScene } from "@polen/shared";
import type { LiveRoomSnapshot } from "@polen/shared/live-room";
import { bringPieceCopy, comparePieceCopy, type PieceCopyComparison, type PieceSpec } from "../piece-copy-changes.ts";

const videoPieces: PieceSpec<Video, VideoScene> = {
  pieces: (video) => video.scenes,
  title: videoSceneName,
  settings: (video) => ({
    css: video.css,
    format: video.format,
    ...(video.code === undefined ? {} : { code: video.code }),
    ...(video.sounds === undefined ? {} : { sounds: video.sounds }),
  }),
  rebuild: (now, scenes, settings) => {
    const next = Video.safeParse({ ...now, ...settings, scenes });
    return next.success ? next.data : null;
  },
};

export function roomVideoOf(room: LiveRoomSnapshot): Video | null {
  if (room.kind !== "video") return null;
  const parsed = Video.safeParse(room.content);
  return parsed.success ? parsed.data : null;
}

export function compareVideoCopy(base: Video, copy: Video, room: LiveRoomSnapshot): PieceCopyComparison {
  const now = roomVideoOf(room);
  return now ? comparePieceCopy(videoPieces, base, copy, now) : { mine: [], later: [] };
}

export function bringVideoCopy(doc: Y.Doc, base: Video, copy: Video, origin: unknown = null): boolean {
  return bringPieceCopy(doc, videoPieces, roomVideoOf, base, copy, origin);
}
