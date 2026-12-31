import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { northwindPptx, pngBytes } from "./pptx-fixture.ts";
import { PptxImportError, importPptx } from "./pptx-import.ts";

function reasonOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof PptxImportError) return error.reason;
    throw error;
  }
  throw new Error("expected a PptxImportError");
}

describe("importPptx", () => {
  const imported = importPptx(northwindPptx(), "Northwind board review.pptx");
  const [slide] = imported.slides;
  const elements = slide?.elements ?? [];

  it("reads the title, the slides, the master background, the notes and the transition", () => {
    expect(imported.title).toBe("Northwind board review");
    expect(imported.dark).toBe(true);
    expect(imported.slides).toHaveLength(1);
    expect(slide?.background).toBe("#0F2A3D");
    expect(slide?.notes).toBe("Open with the renewal list.");
    expect(slide?.transition).toBe("push");
  });

  it("keeps the master decoration under the slide, then the slide pieces in order", () => {
    expect(elements.map((element) => element.kind)).toEqual([
      "shape",
      "text",
      "text",
      "shape",
      "image",
      "table",
      "chart",
      "image",
      "shape",
      "shape",
    ]);
    expect(elements[0]).toMatchObject({ shape: "rect", fill: "#E0A43A", frame: { x: 0, y: 0, w: 13, h: 720 } });
  });

  it("places a title placeholder where its layout puts it, with the master title size and color", () => {
    expect(elements[1]).toMatchObject({
      kind: "text",
      text: "Northwind growth plan",
      bold: true,
      frame: { x: 96, y: 48, w: 768, h: 96 },
      size: 58.7,
      color: "#FFFFFF",
    });
  });

  it("converts text with its color, size, alignment, bullets, links and escaped Markdown", () => {
    expect(elements[2]).toMatchObject({
      kind: "text",
      text: "Owners \\*confirm\\* by Friday\n- [*Renewal list*](https://northwind.example/renewals)",
      color: "#A2382A",
      size: 32,
      align: "center",
      anchor: "middle",
      frame: { x: 96, y: 192, w: 480, h: 144 },
    });
  });

  it("turns shapes, pictures, tables and charts into editable elements", () => {
    expect(elements[3]).toMatchObject({
      kind: "shape",
      shape: "rounded",
      fill: "#2E6A47",
      text: "Q3",
      color: "#FFFFFF",
    });
    expect(elements[4]).toMatchObject({
      kind: "image",
      alt: "Madrid partner office",
      frame: { x: 640, y: 192, w: 320, h: 240 },
    });
    expect(elements[5]).toMatchObject({
      kind: "table",
      table: { header: ["Play", "Owner"], rows: [["Expand", "Marta Silva"]] },
    });
    expect(elements[6]).toMatchObject({
      kind: "chart",
      chart: { type: "column", categories: ["Q1", "Q2"], series: [{ name: "Pipeline", values: [1.2, 1.9] }] },
    });
    expect(imported.media).toEqual([
      { key: "ppt/media/image1.png", name: "image1.png", mime: "image/png", bytes: pngBytes },
    ]);
  });

  it("keeps what it cannot convert as a picture or a named gray box, and says so", () => {
    expect(elements[7]).toMatchObject({ kind: "image", keptAs: "picture", label: "3D Model 7" });
    expect(elements[8]).toMatchObject({
      kind: "shape",
      keptAs: "placeholder",
      label: "Embedded sheet",
      text: "Embedded sheet",
    });
    expect(imported.kept).toEqual([
      { slide: 1, name: "3D Model 7", as: "picture" },
      { slide: 1, name: "Embedded sheet", as: "placeholder" },
    ]);
  });

  it("maps shapes inside a group through the group's scale", () => {
    expect(elements[9]).toMatchObject({
      kind: "shape",
      shape: "ellipse",
      fill: "#C7861C",
      frame: { x: 96, y: 96, w: 96, h: 96 },
    });
  });

  it("names why a file cannot be opened", () => {
    expect(reasonOf(() => importPptx(new Uint8Array([1, 2, 3, 4]), "notes.pptx"))).toBe("unreadable");
    expect(
      reasonOf(() => importPptx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]), "locked.pptx")),
    ).toBe("encrypted");
    expect(reasonOf(() => importPptx(northwindPptx(), "old deck.ppt"))).toBe("legacy");
    expect(reasonOf(() => importPptx(zipSync({ "readme.txt": strToU8("hello") }), "plain.pptx"))).toBe("unreadable");
  });
});
