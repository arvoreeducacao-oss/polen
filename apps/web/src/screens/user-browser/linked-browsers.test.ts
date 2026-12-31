import { describe, expect, it } from "vitest";
import { rowState } from "./linked-browsers.tsx";

const browser = {
  id: "brw_k2n8q4w7z1x5c9v3",
  name: "Chrome on Linux",
  createdAt: "2026-11-21T10:00:00Z",
  lastSeenAt: null,
};

describe("the state of each linked browser", () => {
  it("is connected now, last seen on a day, or not connected yet", () => {
    const connected = [
      { id: browser.id, name: browser.name, browser: "Chrome/140", connectedAt: "2026-11-30T10:00:00Z" },
    ];

    expect(rowState(browser, connected)).toEqual({ kind: "connected" });
    expect(rowState({ ...browser, lastSeenAt: "2026-11-28T10:00:00Z" }, [])).toEqual({
      kind: "seen",
      at: "2026-11-28T10:00:00Z",
    });
    expect(rowState(browser, [])).toEqual({ kind: "never" });
  });
});
