import { describe, expect, it } from "vitest";
import { quickAskFrame, quickAskUrl } from "./quick-ask-frame.ts";

describe("the quick question frame", () => {
  it("floats on Mac and Windows, and stays a plain box on Linux", () => {
    expect(quickAskFrame("darwin").floating).toBe(true);
    expect(quickAskFrame("win32").floating).toBe(true);
    expect(quickAskFrame("linux")).toEqual({ width: 640, height: 112, cardOffset: 0, floating: false });
  });

  it("tells the page when it draws its own card", () => {
    const origin = "https://polen.example.com";
    expect(quickAskUrl({ origin, shell: "desktop-mac", floating: true })).toBe(
      "https://polen.example.com/quick?shell=desktop-mac&floating=1",
    );
    expect(quickAskUrl({ origin, shell: "desktop", floating: false })).toBe(
      "https://polen.example.com/quick?shell=desktop",
    );
  });
});
