import { describe, expect, it } from "vitest";
import { browserName } from "./user-browser-screen.tsx";

describe("browserName", () => {
  it("keeps the name and the major version", () => {
    expect(browserName("Chrome/150.0.7432.12")).toBe("Chrome 150");
    expect(browserName("Microsoft Edge/149.0.1.2")).toBe("Microsoft Edge 149");
  });

  it("shows an unknown format as it came", () => {
    expect(browserName("HeadlessShell")).toBe("HeadlessShell");
  });

  it("shows nothing without a browser", () => {
    expect(browserName(null)).toBe("");
  });
});
