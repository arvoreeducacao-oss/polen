import { describe, expect, it } from "vitest";
import { siteOf } from "./answer-sheet.tsx";

describe("siteOf", () => {
  it("names the site of a source without the www", () => {
    expect(siteOf("https://www.example.org/freight?year=2026")).toBe("example.org");
    expect(siteOf("http://docs.example.org/a")).toBe("docs.example.org");
  });

  it("leaves out an address that is not a web page", () => {
    expect(siteOf("javascript:alert(1)")).toBeNull();
    expect(siteOf("file:///notes.txt")).toBeNull();
    expect(siteOf("not an address")).toBeNull();
  });
});
