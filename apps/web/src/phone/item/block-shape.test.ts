import { describe, expect, it } from "vitest";
import { headingOf, isTextBlock, linkAddress, nextHeading, nextKind } from "./block-shape.ts";

describe("the text tools of a document", () => {
  it("goes through the three headings and back to plain text", () => {
    expect([null, 1, 2, 3].map(nextHeading)).toEqual([1, 2, 3, null]);
    expect(headingOf({ type: "heading", props: { level: 2 } })).toBe(2);
    expect(headingOf({ type: "paragraph", props: {} })).toBeNull();
  });

  it("turns a list off only when every block is already in it", () => {
    expect(nextKind(["bulletListItem", "bulletListItem"], "bulletListItem")).toBe("paragraph");
    expect(nextKind(["bulletListItem", "paragraph"], "bulletListItem")).toBe("bulletListItem");
  });

  it("leaves tables and pictures as they are", () => {
    expect(["table", "image", "divider"].some(isTextBlock)).toBe(false);
    expect(isTextBlock("checkListItem")).toBe(true);
  });

  it("completes the address of a link", () => {
    expect(linkAddress(" northwind.example/fair ")).toBe("https://northwind.example/fair");
    expect(linkAddress("http://northwind.example")).toBe("http://northwind.example");
    expect(linkAddress("iara@northwind.example")).toBe("mailto:iara@northwind.example");
  });
});
