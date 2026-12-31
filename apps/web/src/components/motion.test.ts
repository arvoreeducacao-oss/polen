import { afterEach, describe, expect, it } from "vitest";
import { currentMotionChoice, motionAttribute, resolveReducedMotion, setMotionChoice } from "./motion.tsx";

afterEach(() => setMotionChoice("system"));

describe("resolveReducedMotion", () => {
  it("follows the computer when the choice is system", () => {
    expect(resolveReducedMotion("system", true)).toBe(true);
    expect(resolveReducedMotion("system", false)).toBe(false);
  });

  it("lets the person's choice win over the computer", () => {
    expect(resolveReducedMotion("reduced", false)).toBe(true);
    expect(resolveReducedMotion("full", true)).toBe(false);
  });
});

describe("motionAttribute", () => {
  it("marks the page only when the person chose something other than the system", () => {
    expect(motionAttribute("system")).toBeNull();
    expect(motionAttribute("reduced")).toBe("reduce");
    expect(motionAttribute("full")).toBe("full");
  });
});

describe("setMotionChoice", () => {
  it("keeps the latest choice", () => {
    setMotionChoice("reduced");
    expect(currentMotionChoice()).toBe("reduced");
    setMotionChoice("full");
    expect(currentMotionChoice()).toBe("full");
  });
});
