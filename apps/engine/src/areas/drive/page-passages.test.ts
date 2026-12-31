import {
  pagePassageCommentType,
  pagePassageFocusType,
  pagePassageMarksType,
  pagePieceCommentType,
} from "@polen/shared";
import { describe, expect, it } from "vitest";
import { pagePassageScript } from "./page-passages.ts";

describe("page passage script", () => {
  const script = pagePassageScript();

  it("parses and talks only to the window that framed the page", () => {
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain("if (event.source !== host) return;");
    expect(script.match(/host\.postMessage\(/g)).toHaveLength(4);
    expect(script).not.toMatch(/fetch\(|XMLHttpRequest|localStorage|document\.cookie/);
  });

  it("uses the shared message types", () => {
    for (const type of [pagePassageMarksType, pagePassageCommentType, pagePassageFocusType, pagePieceCommentType]) {
      expect(script).toContain(JSON.stringify(type));
    }
  });

  it("draws its controls in a closed shadow root, apart from the page's own styles", () => {
    expect(script).toContain('attachShadow({ mode: "closed" })');
    expect(script).toContain("pointer-events:none");
  });
});
