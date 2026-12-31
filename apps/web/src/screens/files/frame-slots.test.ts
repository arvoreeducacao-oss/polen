import { describe, expect, it, vi } from "vitest";
import { createFrameSlots } from "./frame-slots.ts";

function slotsFor(limit: number) {
  return createFrameSlots<number>(limit, (left, right) => left < right);
}

describe("frame slots", () => {
  it("never grants more slots than the limit", () => {
    const slots = slotsFor(2);
    slots.request("a", 1);
    slots.request("b", 2);
    slots.request("c", 3);
    slots.request("d", 4);
    expect(["a", "b", "c", "d"].map(slots.holds)).toEqual([true, true, false, false]);
    expect(slots.active()).toBe(2);
  });

  it("gives the slots to the cards that come first on the page, even when they ask later", () => {
    const slots = slotsFor(2);
    const listener = vi.fn();
    slots.subscribe(listener);
    slots.request("lower", 9);
    slots.request("middle", 5);
    listener.mockClear();
    slots.request("top", 1);
    expect(slots.holds("top")).toBe(true);
    expect(slots.holds("middle")).toBe(true);
    expect(slots.holds("lower")).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("hands a released slot to the next card waiting", () => {
    const slots = slotsFor(1);
    slots.request("a", 1);
    slots.request("b", 2);
    slots.release("a");
    expect(slots.holds("a")).toBe(false);
    expect(slots.holds("b")).toBe(true);
  });

  it("forgets a card that leaves before its turn and ignores repeated requests", () => {
    const slots = slotsFor(1);
    slots.request("a", 1);
    slots.request("b", 2);
    slots.request("b", 0);
    slots.release("b");
    slots.release("a");
    slots.release("a");
    expect(slots.active()).toBe(0);
    expect(slots.holds("b")).toBe(false);
  });

  it("stops telling a listener after it unsubscribes", () => {
    const slots = slotsFor(1);
    const listener = vi.fn();
    const unsubscribe = slots.subscribe(listener);
    unsubscribe();
    slots.request("a", 1);
    expect(listener).not.toHaveBeenCalled();
  });
});
