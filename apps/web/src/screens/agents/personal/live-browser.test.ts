import { describe, expect, it } from "vitest";
import { keyInput, pointOnPage, siteOf } from "./live-browser.tsx";

const plain = { ctrlKey: false, metaKey: false, altKey: false };

describe("live browser input", () => {
  it("maps a click on the scaled view to the page viewport", () => {
    expect(pointOnPage({ clientX: 160, clientY: 100 }, { left: 0, top: 0, width: 320, height: 200 })).toEqual({
      x: 640,
      y: 400,
    });
    expect(pointOnPage({ clientX: 500, clientY: -5 }, { left: 0, top: 0, width: 320, height: 200 })).toEqual({
      x: 1280,
      y: 0,
    });
  });

  it("sends printable keys as text and named keys as keys", () => {
    expect(keyInput({ key: "a", ...plain })).toEqual({ kind: "text", text: "a" });
    expect(keyInput({ key: "Enter", ...plain })).toEqual({ kind: "key", key: "Enter" });
    expect(keyInput({ key: "Shift", ...plain })).toBeNull();
    expect(keyInput({ key: "c", ...plain, metaKey: true })).toBeNull();
  });

  it("shows the host of the page", () => {
    expect(siteOf("https://northwind.example/orders?id=1")).toBe("northwind.example");
    expect(siteOf("about:blank")).toBe("about:blank");
  });
});
