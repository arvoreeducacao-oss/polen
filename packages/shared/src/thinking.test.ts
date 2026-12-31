import { describe, expect, it } from "vitest";
import { autoEffort, canThink, chooseEffort, effortOfLevel, levelOfEffort, levelsFor } from "./thinking.ts";
import type { Effort } from "./models.ts";

const claude = { efforts: ["low", "medium", "high", "xhigh", "max"] as Effort[], defaultEffort: "medium" as Effort };
const basic = { efforts: ["low", "medium", "high"] as Effort[], defaultEffort: "medium" as Effort };
const none = { efforts: [] as Effort[], defaultEffort: null };

describe("how much a model thinks", () => {
  it("lets Auto think by the kind of question", () => {
    expect(chooseEffort(claude, { requested: null, kind: "quick" })).toBe("low");
    expect(chooseEffort(claude, { requested: null, kind: "writing" })).toBe("medium");
    expect(chooseEffort(claude, { requested: null, kind: "code" })).toBe("high");
    expect(autoEffort("voice")).toBe("low");
    expect(autoEffort("slides_design")).toBe("high");
  });

  it("uses the level the person picked, clamped to what the model offers", () => {
    expect(chooseEffort(claude, { requested: "xhigh", kind: "quick" })).toBe("xhigh");
    expect(chooseEffort(basic, { requested: "xhigh", kind: null })).toBe("high");
    expect(chooseEffort(basic, { requested: "low", kind: "code" })).toBe("low");
  });

  it("falls back to the model's default, then to the closest level", () => {
    expect(chooseEffort(basic, { requested: null, kind: null })).toBe("medium");
    const highOnly = { efforts: ["high"] as Effort[], defaultEffort: "high" as Effort };
    expect(chooseEffort(highOnly, { requested: null, kind: "quick" })).toBe("high");
    const lowMedium = { efforts: ["low", "medium"] as Effort[], defaultEffort: "low" as Effort };
    expect(chooseEffort(lowMedium, { requested: null, kind: "code" })).toBe("medium");
  });

  it("sends nothing to a model that cannot change how much it thinks", () => {
    expect(chooseEffort(none, { requested: "high", kind: "code" })).toBeNull();
    expect(canThink(none)).toBe(false);
    expect(canThink(basic)).toBe(true);
  });
});

describe("thinking levels in the message box", () => {
  it("shows only the levels the model accepts, and all of them for Auto", () => {
    expect(levelsFor(claude)).toEqual(["quick", "normal", "deep", "max"]);
    expect(levelsFor(basic)).toEqual(["quick", "normal", "deep"]);
    expect(levelsFor(none)).toEqual([]);
    expect(levelsFor(undefined)).toEqual(["quick", "normal", "deep", "max"]);
  });

  it("maps each level to an effort and back", () => {
    expect(effortOfLevel("quick")).toBe("low");
    expect(effortOfLevel("max")).toBe("xhigh");
    expect(levelOfEffort("high")).toBe("deep");
    expect(levelOfEffort("max")).toBe("max");
    expect(levelOfEffort(null)).toBeNull();
  });
});
