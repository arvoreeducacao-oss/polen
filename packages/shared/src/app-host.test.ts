import { describe, expect, it } from "vitest";
import { appHostHeaderValue, readAppHostHeader } from "./app-host.ts";

const northwindLaptop = {
  desktop: "northwind-laptop-0001",
  support: { menuBar: "unavailable", globalShortcut: "unknown", alwaysOnTop: "available" },
} as const;

describe("the header a desktop sends with each app request", () => {
  it("reads back what the desktop wrote", () => {
    expect(readAppHostHeader(appHostHeaderValue(northwindLaptop))).toEqual(northwindLaptop);
  });

  it("ignores a missing, malformed, oversized or unknown value instead of failing the request", () => {
    expect(readAppHostHeader(undefined)).toBeNull();
    expect(readAppHostHeader("")).toBeNull();
    expect(readAppHostHeader("{not json")).toBeNull();
    expect(readAppHostHeader(JSON.stringify({ ...northwindLaptop, desktop: "short" }))).toBeNull();
    expect(readAppHostHeader(JSON.stringify({ ...northwindLaptop, desktop: "has spaces in it, sixteen+" }))).toBeNull();
    expect(
      readAppHostHeader(
        JSON.stringify({ ...northwindLaptop, support: { ...northwindLaptop.support, menuBar: "yes" } }),
      ),
    ).toBeNull();
    expect(readAppHostHeader(JSON.stringify({ ...northwindLaptop, padding: "x".repeat(500) }))).toBeNull();
  });

  it("refuses to write a value the engine would not read", () => {
    expect(() => appHostHeaderValue({ ...northwindLaptop, desktop: "short" })).toThrow();
  });
});
