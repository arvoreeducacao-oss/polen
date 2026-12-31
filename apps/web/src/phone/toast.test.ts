import { describe, expect, it } from "vitest";
import { hideToast, showToast, shownToast } from "./toast.tsx";

describe("the message over the bar", () => {
  it("shows the newest one, and an old timer never hides it", () => {
    showToast({ text: "Chat archived" });
    const first = shownToast();
    showToast({ text: "Chat pinned" });
    hideToast(first?.id ?? 0);
    expect(shownToast()?.text).toBe("Chat pinned");
    hideToast(shownToast()?.id ?? 0);
    expect(shownToast()).toBeNull();
  });
});
