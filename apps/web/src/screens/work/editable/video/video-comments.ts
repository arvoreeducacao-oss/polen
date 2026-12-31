import type { DriveFilmAnchor, DriveFrameElement, DriveItem, DriveMe, DriveVideoAnchor, Video } from "@polen/shared";
import { createContext, useContext } from "react";
import type { CommentThread } from "../../../drive/comment-threads.ts";

export type VideoThread = CommentThread & { anchor: DriveVideoAnchor };
export type FilmThread = CommentThread & { anchor: DriveFilmAnchor };

type MomentComments<Thread> = {
  item: DriveItem;
  me: DriveMe;
  threads: readonly Thread[];
  focused: string | null;
  focusRequest: number;
  canComment: boolean;
  cardHere: boolean;
  onFocus: (commentId: string | null) => void;
};

export type VideoComments = MomentComments<VideoThread> & {
  onScenes?: (starts: ReadonlyMap<string, number>) => void;
};
export type FilmComments = MomentComments<FilmThread>;

export const VideoCommentsContext = createContext<VideoComments | null>(null);

export function useVideoComments(): VideoComments | null {
  return useContext(VideoCommentsContext);
}

function onTimeline({ comment, replies }: CommentThread, focused: string | null): boolean {
  if (comment.resolved && comment.id !== focused) return false;
  return !comment.deleted || replies.some((reply) => !reply.deleted);
}

export function videoThreads(threads: readonly CommentThread[], focused: string | null): VideoThread[] {
  return threads.flatMap((thread) =>
    thread.comment.video && onTimeline(thread, focused) ? [{ ...thread, anchor: thread.comment.video }] : [],
  );
}

export function filmThreads(threads: readonly CommentThread[], focused: string | null): FilmThread[] {
  return threads.flatMap((thread) =>
    thread.comment.film && onTimeline(thread, focused) ? [{ ...thread, anchor: thread.comment.film }] : [],
  );
}

export type MarkMoment = { index: number; seconds: number; at: number };

export type MarkDraft = {
  moment: MarkMoment | null;
  mark: DriveVideoAnchor["mark"];
  element: DriveFrameElement | null;
};

export const emptyDraft: MarkDraft = { moment: null, mark: [], element: null };

const endMargin = 0.05;
const round = (value: number) => Math.round(value * 1000) / 1000;

export function momentOf(starts: readonly number[], index: number, at: number): MarkMoment {
  const time = round(at);
  return { index, at: time, seconds: round(Math.max(0, time - (starts[index] ?? 0))) };
}

export function sameMoment(one: Pick<MarkMoment, "at">, other: Pick<MarkMoment, "at">): boolean {
  return Math.abs(one.at - other.at) < 0.02;
}

export function anchorMoment(
  anchor: Pick<DriveVideoAnchor, "scene" | "seconds">,
  video: Video,
  starts: readonly number[],
): MarkMoment | null {
  const index = video.scenes.findIndex((scene) => scene.id === anchor.scene);
  const scene = video.scenes[index];
  if (!scene) return null;
  const last = Math.max(0, scene.seconds - endMargin);
  return momentOf(starts, index, (starts[index] ?? 0) + Math.min(anchor.seconds, last));
}
