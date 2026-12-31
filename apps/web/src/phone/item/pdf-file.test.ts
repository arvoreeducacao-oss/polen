import { describe, expect, it } from "vitest";
import { heaviestPdf, pageAt, pageDots } from "./pdf-file.ts";
import { isPdf } from "./pdf-room.tsx";

describe("a PDF on the phone", () => {
  it("draws each page as sharp as the screen, up to a limit", () => {
    expect(pageDots(366, 3)).toBe(1098);
    expect(pageDots(366, 0.5)).toBe(366);
    expect(pageDots(740, 3)).toBe(1800);
  });

  it("counts the page that crosses the middle of the screen", () => {
    expect(pageAt([100, 700, 1300], 400)).toBe(1);
    expect(pageAt([-600, 0, 600], 400)).toBe(2);
    expect(pageAt([500, 1100], 400)).toBe(1);
  });

  it("opens a PDF of a size the phone can hold, and leaves the rest as a file to download", () => {
    expect(isPdf({ mediaType: "application/pdf", size: 2048 })).toBe(true);
    expect(isPdf({ mediaType: "application/pdf", size: heaviestPdf + 1 })).toBe(false);
    expect(isPdf({ mediaType: "application/zip", size: 2048 })).toBe(false);
  });
});
