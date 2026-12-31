import { describe, expect, it } from "vitest";
import { deckTextLines, deckTextPlain, isAllowedDeckLink, parseDeckText } from "./rich-text.ts";

describe("parseDeckText", () => {
  it("splits lines into paragraphs and marks bullets", () => {
    const paragraphs = parseDeckText("Renewals first\n\n- 40 accounts\n* $1.1M up for renewal");
    expect(paragraphs.map((paragraph) => paragraph.bullet)).toEqual([false, true, true]);
    expect(deckTextLines("Renewals first\n\n- 40 accounts")).toEqual(["Renewals first", "40 accounts"]);
  });

  it("reads bold, italic and nested styles", () => {
    const [paragraph] = parseDeckText("Close **$2.4M** by *September*, **all *three* plays**");
    expect(paragraph?.runs).toEqual([
      { text: "Close ", bold: false, italic: false, href: null },
      { text: "$2.4M", bold: true, italic: false, href: null },
      { text: " by ", bold: false, italic: false, href: null },
      { text: "September", bold: false, italic: true, href: null },
      { text: ", ", bold: false, italic: false, href: null },
      { text: "all ", bold: true, italic: false, href: null },
      { text: "three", bold: true, italic: true, href: null },
      { text: " plays", bold: true, italic: false, href: null },
    ]);
  });

  it("keeps safe links and drops the address of unsafe ones", () => {
    const [paragraph] = parseDeckText("See [the plan](https://northwind.example/plan) or [this](javascript:alert(1))");
    expect(paragraph?.runs).toEqual([
      { text: "See ", bold: false, italic: false, href: null },
      { text: "the plan", bold: false, italic: false, href: "https://northwind.example/plan" },
      { text: " or this", bold: false, italic: false, href: null },
    ]);
  });

  it("leaves unmatched markers as text and honors escapes", () => {
    expect(deckTextPlain("2 * 3 = 6 and a lone ** here")).toBe("2 * 3 = 6 and a lone ** here");
    expect(deckTextPlain("\\*not italic\\*")).toBe("*not italic*");
    expect(deckTextPlain("snake_case_name")).toBe("snake_case_name");
  });
});

describe("isAllowedDeckLink", () => {
  it("accepts http, https and mailto only", () => {
    expect(isAllowedDeckLink("https://northwind.example")).toBe(true);
    expect(isAllowedDeckLink("mailto:iara@northwind.example")).toBe(true);
    expect(isAllowedDeckLink("data:text/html,hi")).toBe(false);
    expect(isAllowedDeckLink("file:///etc/passwd")).toBe(false);
  });
});
