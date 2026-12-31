import type { Video } from "@polen/shared";
import { liveRoomSnapshot, liveRoomState } from "@polen/shared/live-room";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { settingsPieceId } from "../piece-copy-changes.ts";
import { bringVideoCopy, compareVideoCopy, roomVideoOf } from "./copy-changes.ts";

const scene = (id: string, name: string, seconds = 3) => ({
  id,
  name,
  seconds,
  html: `<h1>${name}</h1>`,
  transition: "none" as const,
});

const base: Video = {
  schemaVersion: 1,
  format: "landscape",
  css: "",
  scenes: [scene("s_open0001", "Opening"), scene("s_plan0001", "Plan"), scene("s_end00001", "End")],
};

const withScene = (video: Video, id: string, change: Partial<Video["scenes"][number]>): Video => ({
  ...video,
  scenes: video.scenes.map((item) => (item.id === id ? { ...item, ...change } : item)),
});

function roomOf(video: Video): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, liveRoomState("video", video));
  return doc;
}

function snapshot(doc: Y.Doc) {
  const room = liveRoomSnapshot(doc);
  if (!room) throw new Error("no room");
  return room;
}

describe("video copies", () => {
  it("splits what this copy changed from what others changed later, with the format", () => {
    const copy = { ...withScene(base, "s_plan0001", { seconds: 5 }), format: "portrait" as const };
    const doc = roomOf(withScene(base, "s_end00001", { html: "<h1>Thank you</h1>" }));
    const { mine, later } = compareVideoCopy(base, copy, snapshot(doc));
    expect(mine.map((change) => change.id)).toEqual(["s_plan0001", settingsPieceId]);
    expect(later.map((change) => change.id)).toEqual(["s_end00001"]);
  });

  it("brings this copy's scenes into the live video and keeps what others changed", () => {
    const copy = { ...withScene(base, "s_plan0001", { seconds: 5 }), format: "portrait" as const };
    const doc = roomOf(withScene(base, "s_end00001", { html: "<h1>Thank you</h1>" }));
    expect(bringVideoCopy(doc, base, copy)).toBe(true);
    const now = roomVideoOf(snapshot(doc));
    expect(now?.format).toBe("portrait");
    expect(now?.scenes.map((item) => [item.seconds, item.html])).toEqual([
      [3, "<h1>Opening</h1>"],
      [5, "<h1>Plan</h1>"],
      [3, "<h1>Thank you</h1>"],
    ]);
  });

  it("finds nothing in a room of another kind", () => {
    expect(roomVideoOf({ ...snapshot(roomOf(base)), kind: "deck" })).toBeNull();
  });
});
