import { describe, expect, it } from "vitest";
import type { TimelineItem } from "../../lib/work-timeline.ts";
import { liveSteps } from "./steps.tsx";

const thought: TimelineItem = { type: "thought", key: "thought", text: "The sheet has a tab per month." };
const step = (key: string): TimelineItem => ({ type: "tools", key, name: "drive_read", tools: [] });
const keysOf = (items: readonly TimelineItem[]) => liveSteps(items).shown.map((item) => item.key);

describe("liveSteps", () => {
  it("shows every step while they fit, without the thoughts between them", () => {
    expect(liveSteps([]).earlier).toBe(0);
    expect(keysOf([thought, step("a"), thought, step("b")])).toEqual(["a", "b"]);
    expect(liveSteps([thought, step("a"), step("b")]).earlier).toBe(0);
  });

  it("keeps the latest four and counts the ones before them", () => {
    const items = ["a", "b", "c", "d", "e", "f"].map(step);
    expect(keysOf([thought, ...items])).toEqual(["c", "d", "e", "f"]);
    expect(liveSteps([thought, ...items]).earlier).toBe(2);
  });
});
