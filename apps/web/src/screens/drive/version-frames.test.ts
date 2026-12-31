import { describe, expect, it } from "vitest";
import type { DesignFrameChange } from "@polen/shared";
import { framesShown, versionsOfFrame } from "./version-frames.tsx";

const frame = (number: number): DesignFrameChange => ({
  id: `f_frame${number}`,
  number,
  name: `Frame ${number}`,
  change: "changed",
});

describe("framesShown", () => {
  it("shows two short frames side by side, and otherwise the first one with a count", () => {
    expect(framesShown([frame(4), frame(5)], false)).toEqual({ shown: [frame(4), frame(5)], hidden: 0 });
    const long = { ...frame(10), name: "Relatório da trilha" };
    expect(framesShown([long, { ...frame(21), name: "Relatório vazio" }], false)).toEqual({
      shown: [long],
      hidden: 1,
    });
    const fourteen = Array.from({ length: 14 }, (_, index) => frame(index + 1));
    expect(framesShown(fourteen, false)).toEqual({ shown: [frame(1)], hidden: 13 });
  });

  it("shows every frame once the version is opened", () => {
    const fourteen = Array.from({ length: 14 }, (_, index) => frame(index + 1));
    expect(framesShown(fourteen, true)).toEqual({ shown: fourteen, hidden: 0 });
  });
});

describe("versionsOfFrame", () => {
  it("keeps the versions that changed the frame and drops the ones saved before frames were listed", () => {
    const versions = [
      { number: 26, frames: [frame(4), frame(5)] },
      { number: 25, frames: [frame(10)] },
      { number: 24, frames: [{ ...frame(4), change: "removed" as const }] },
      { number: 3 },
    ];
    expect(versionsOfFrame(versions, "f_frame4").map((version) => version.number)).toEqual([26, 24]);
    expect(versionsOfFrame(versions, "f_frame99")).toEqual([]);
  });
});
