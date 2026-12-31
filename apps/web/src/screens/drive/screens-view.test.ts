import { describe, expect, it } from "vitest";
import { screensViewerPage, screensViewerUrl } from "./screens-view.tsx";

describe("the screens viewer address", () => {
  it("opens the file, focuses the proposal and keeps a screen link", () => {
    expect(screensViewerUrl("file_01", "", "", null)).toBe(`${screensViewerPage}?file=file_01`);
    expect(screensViewerUrl("prop_01", "", "#cart/v3", "checkout")).toBe(
      `${screensViewerPage}?file=prop_01&proposal=checkout#cart/v3`,
    );
    expect(screensViewerUrl("file_01", "?proposal=one-page", "", "checkout")).toBe(
      `${screensViewerPage}?file=file_01&proposal=one-page`,
    );
  });

  it("drops anything that is not a proposal key or a screen link", () => {
    expect(screensViewerUrl("file_01", "?proposal=%22%3E%3Cscript%3E", "#x/../../api", null)).toBe(
      `${screensViewerPage}?file=file_01`,
    );
  });
});
