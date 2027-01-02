import { describe, expect, it, vi } from "vitest";
import { failedAheadOfTime, warmPages, warmingPages } from "./lazy-page.tsx";

const atOnce = (run: () => void) => {
  run();
  return () => undefined;
};

describe("loading the code of the other pages ahead of time", () => {
  it("goes one page at a time, and past a page that fails", async () => {
    const order: string[] = [];
    const page =
      (name: string, fails = false) =>
      async () => {
        order.push(`${name} starts`);
        await Promise.resolve();
        order.push(`${name} ends`);
        if (fails) throw new Error("gone");
      };
    warmPages([page("general"), page("memory", true), page("skills")], atOnce);
    expect(warmingPages()).toBe(true);
    await vi.waitFor(() => expect(warmingPages()).toBe(false));
    expect(order).toEqual([
      "general starts",
      "general ends",
      "memory starts",
      "memory ends",
      "skills starts",
      "skills ends",
    ]);
  });

  it("tells a page that failed ahead of time from one the person was opening", async () => {
    const ahead = new Error("gone");
    const opening = new Error("gone");
    warmPages([() => Promise.reject(ahead)], atOnce);
    await vi.waitFor(() => expect(warmingPages()).toBe(false));
    expect(failedAheadOfTime(ahead)).toBe(true);
    expect(failedAheadOfTime(opening)).toBe(false);
    expect(failedAheadOfTime(undefined)).toBe(false);
  });

  it("stops when the person leaves", async () => {
    const second = vi.fn(async () => undefined);
    let finish = () => undefined as void;
    const first = () => new Promise<void>((resolve) => (finish = resolve));
    const stop = warmPages([first, second], atOnce);
    stop();
    finish();
    await vi.waitFor(() => expect(warmingPages()).toBe(false));
    expect(second).not.toHaveBeenCalled();
  });

  it("does nothing when the person leaves before the browser is idle", () => {
    const load = vi.fn(async () => undefined);
    const cancel = vi.fn();
    warmPages([load], () => cancel)();
    expect(cancel).toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });
});
