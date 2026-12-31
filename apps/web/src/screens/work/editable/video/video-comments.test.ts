import { DriveComment, sceneStarts, Video } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { threadsOf } from "../../../drive/comment-threads.ts";
import { strokePath } from "./ink.tsx";
import { anchorMoment, filmThreads, momentOf, sameMoment, videoThreads } from "./video-comments.ts";

const video = Video.parse({
  schemaVersion: 1,
  css: "",
  scenes: [
    { id: "s_open0001", name: "Opening", seconds: 3, html: "<h1>Northwind</h1>" },
    { id: "s_grow0001", name: "Growth", seconds: 6, html: "<p>1,200 orders</p>" },
  ],
});

const comment = (id: string, change: Record<string, unknown> = {}) =>
  DriveComment.parse({
    id,
    parentId: null,
    author: null,
    body: "Bigger",
    version: 1,
    anchor: null,
    video: { scene: "s_grow0001", title: "Growth", seconds: 2, at: 5, mark: [[[0.2, 0.4]]] },
    createdAt: "2027-01-04T10:00:00.000Z",
    deleted: false,
    mine: false,
    ...change,
  });

describe("comments on a video", () => {
  it("shows the open ones that point at a moment, and a resolved one only while it is open on screen", () => {
    const resolved = { by: { id: "person_grace_01", name: "Grace" }, at: "2027-01-05T10:00:00.000Z" };
    const threads = threadsOf([
      comment("comment_00000001"),
      comment("comment_00000002", { resolved }),
      comment("comment_00000003", { video: undefined }),
      comment("comment_00000004", { deleted: true, body: null }),
    ]);
    const ids = (focused: string | null) => videoThreads(threads, focused).map((thread) => thread.comment.id);
    expect(ids(null)).toEqual(["comment_00000001"]);
    expect(ids("comment_00000002")).toEqual(["comment_00000001", "comment_00000002"]);
  });

  it("keeps the comments of a video file apart from those of a video with scenes", () => {
    const film = { at: 42.5, mark: [] };
    const threads = threadsOf([
      comment("comment_00000001"),
      comment("comment_00000002", { video: undefined, film }),
      comment("comment_00000003", { video: undefined }),
    ]);
    expect(filmThreads(threads, null).map((thread) => [thread.comment.id, thread.anchor])).toEqual([
      ["comment_00000002", film],
    ]);
    expect(videoThreads(threads, null).map((thread) => thread.comment.id)).toEqual(["comment_00000001"]);
  });

  it("finds the moment again after the scenes moved, and not when the scene is gone", () => {
    const anchor = { scene: "s_grow0001", seconds: 2 };
    expect(anchorMoment(anchor, video, sceneStarts(video))).toEqual({ index: 1, seconds: 2, at: 5 });
    const turned = { ...video, scenes: [...video.scenes].reverse() };
    expect(anchorMoment(anchor, turned, sceneStarts(turned))).toEqual({ index: 0, seconds: 2, at: 2 });
    const shorter = { ...video, scenes: video.scenes.map((scene) => ({ ...scene, seconds: 1 })) };
    expect(anchorMoment(anchor, shorter, sceneStarts(shorter))?.seconds).toBe(0.95);
    expect(anchorMoment({ scene: "s_gone0001", seconds: 2 }, video, sceneStarts(video))).toBeNull();
  });

  it("knows when the picture on screen is the one the person drew on", () => {
    const moment = momentOf(sceneStarts(video), 1, 5.0004);
    expect(moment).toEqual({ index: 1, seconds: 2, at: 5 });
    expect(sameMoment(moment, { at: 5.01 })).toBe(true);
    expect(sameMoment(moment, { at: 5.2 })).toBe(false);
  });

  it("draws a touch as a ring and a stroke as a curve", () => {
    const size = { width: 1000, height: 500 };
    expect(strokePath([[0.5, 0.5]], size)).toBe("M478 250a22 22 0 1 0 44 0a22 22 0 1 0 -44 0");
    expect(
      strokePath(
        [
          [0, 0],
          [0.1, 0.2],
          [0.2, 0],
        ],
        size,
      ),
    ).toBe("M0 0Q100 100 150 50L200 0");
  });
});
