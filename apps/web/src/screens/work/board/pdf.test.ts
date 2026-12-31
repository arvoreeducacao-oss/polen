import { describe, expect, it } from "vitest";
import { pdfFromJpeg } from "./pdf.ts";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);

function text(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes);
}

describe("pdfFromJpeg", () => {
  it("writes one page the size of the board with the picture on it", () => {
    const pdf = text(pdfFromJpeg(jpeg, 1600, 900, 2));
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdf).toContain("/MediaBox [0 0 600 337.5]");
    expect(pdf).toContain("/Width 1600 /Height 900");
    expect(pdf).toContain("/Filter /DCTDecode /Length 8");
    expect(pdf).toContain("q 600 0 0 337.5 0 0 cm /Board Do Q");
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("points the cross-reference table at every object", () => {
    const bytes = pdfFromJpeg(jpeg, 200, 100, 1);
    const pdf = text(bytes);
    const start = Number(/startxref\n(\d+)\n/.exec(pdf)?.[1]);
    expect(pdf.slice(start, start + 4)).toBe("xref");
    const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, index) => expect(pdf.slice(offset, offset + 8)).toBe(`${index + 1} 0 obj\n`));
  });

  it("keeps the picture bytes untouched", () => {
    const bytes = pdfFromJpeg(jpeg, 10, 10, 1);
    const pdf = text(bytes);
    const at = pdf.indexOf("stream\n", pdf.indexOf("/DCTDecode")) + "stream\n".length;
    expect([...bytes.slice(at, at + jpeg.length)]).toEqual([...jpeg]);
  });
});
