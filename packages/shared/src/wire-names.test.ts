import { describe, expect, it } from "vitest";
import {
  appHostHeaders,
  hasRequestMarker,
  legacyAppHostHeader,
  polenFrameMessage,
  readAppHostHeader,
  requestMarkerHeaders,
  signInHeaders,
  signInTarget,
} from "./index.ts";

const reader = (values: Record<string, string | string[]>) => (name: string) => values[name];

describe("request marker", () => {
  it("accepts the new and the old name with the value 1 and nothing else", () => {
    expect(hasRequestMarker(reader({ "x-polen": "1" }))).toBe(true);
    expect(hasRequestMarker(reader({ "x-moss": "1" }))).toBe(true);
    expect(hasRequestMarker(reader({ "x-polen": "0", "x-moss": "yes" }))).toBe(false);
    expect(hasRequestMarker(reader({}))).toBe(false);
  });

  it("sends both names", () => {
    expect(requestMarkerHeaders()).toEqual({ "x-polen": "1", "x-moss": "1" });
  });
});

describe("sign-in header", () => {
  it("sends both names and reads either", () => {
    expect(signInHeaders("/gateway/sign-in")).toEqual({
      "x-polen-sign-in": "/gateway/sign-in",
      "x-moss-sign-in": "/gateway/sign-in",
    });
    expect(signInTarget(reader({ "x-moss-sign-in": "/old" }))).toBe("/old");
    expect(signInTarget(reader({ "x-polen-sign-in": "/new", "x-moss-sign-in": "/old" }))).toBe("/new");
    expect(signInTarget(reader({}))).toBeNull();
  });
});

describe("app host header", () => {
  const host = {
    desktop: "northwind-laptop-0001",
    support: { menuBar: "unavailable", globalShortcut: "unknown", alwaysOnTop: "available" },
  } as const;

  it("sends both names with the same value", () => {
    const headers = appHostHeaders(host);
    expect(headers["x-polen-app-host"]).toBe(headers[legacyAppHostHeader]);
    expect(readAppHostHeader(headers["x-moss-app-host"])).toEqual(host);
  });
});

describe("frame messages", () => {
  it("rewrites the old channel names to the new ones", () => {
    expect(polenFrameMessage({ type: "moss:deck:ready", n: 1 })).toEqual({ type: "polen:deck:ready", n: 1 });
    expect(polenFrameMessage({ type: "moss:live:resize" })).toEqual({ type: "polen:live:resize" });
    expect(polenFrameMessage({ type: "moss:artifact-error" })).toEqual({ type: "polen:artifact-error" });
  });

  it("leaves new names and other messages alone", () => {
    const current = { type: "polen:deck:ready" };
    expect(polenFrameMessage(current)).toBe(current);
    expect(polenFrameMessage("moss:deck:ready")).toBe("moss:deck:ready");
    expect(polenFrameMessage(null)).toBeNull();
    expect(polenFrameMessage({ type: 3 })).toEqual({ type: 3 });
  });
});
