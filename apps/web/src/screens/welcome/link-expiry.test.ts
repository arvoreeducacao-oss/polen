import { describe, expect, it } from "vitest";
import { linkHasEnded } from "./link-expiry.ts";

describe("linkHasEnded", () => {
  const expiresAt = "2026-03-02T12:05:00.000Z";
  const ends = Date.parse(expiresAt);

  it("is false while the link still has time", () => {
    expect(linkHasEnded(expiresAt, ends - 60_000)).toBe(false);
  });

  it("is true once the link is past its time or within a few seconds of it", () => {
    expect(linkHasEnded(expiresAt, ends + 1_000)).toBe(true);
    expect(linkHasEnded(expiresAt, ends - 10_000)).toBe(true);
  });

  it("treats an unreadable time as ended", () => {
    expect(linkHasEnded("soon", ends)).toBe(true);
  });
});
