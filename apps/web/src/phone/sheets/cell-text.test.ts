import { CellValueType } from "@univerjs/core";
import { describe, expect, it } from "vitest";
import { cellText, keyboardFor, pointsAtCells, tidyFormula, typedCell, withReference } from "./cell-text.ts";

const plain = { asText: false, missingBrackets: () => 0 };

describe("what a cell gets from the keyboard", () => {
  it("keeps a value as it was typed and clears an empty one", () => {
    expect(typedCell("8950", plain)).toMatchObject({ v: "8950", f: null });
    expect(typedCell("", plain)).toMatchObject({ v: null, f: null, p: null });
    expect(typedCell("true", plain)).toMatchObject({ v: "TRUE" });
  });

  it("closes the brackets of a formula and writes it in capitals, but not its texts", () => {
    expect(typedCell("=sum(b2:b9", { ...plain, missingBrackets: () => 1 })).toMatchObject({ f: "=SUM(B2:B9)" });
    expect(tidyFormula("=if(a1=\"yes\",b2,'my tab'!c3)")).toBe("=IF(A1=\"yes\",B2,'my tab'!C3)");
  });

  it("writes text in a text cell and after an apostrophe", () => {
    expect(typedCell("=1+1", { ...plain, asText: true })).toMatchObject({ v: "=1+1", t: CellValueType.STRING });
    expect(typedCell("'007", plain)).toMatchObject({ v: "007", t: CellValueType.FORCE_STRING });
  });
});

describe("what the strip shows", () => {
  it("shows the formula before the value", () => {
    expect(cellText({ v: 8950 }, "=B3+C3")).toBe("=B3+C3");
    expect(cellText({ v: 8950 }, "")).toBe("8950");
    expect(cellText({ v: 1, t: CellValueType.BOOLEAN }, "")).toBe("TRUE");
    expect(cellText(null, "")).toBe("");
  });

  it("starts with numbers where the column has numbers", () => {
    const empty = { text: "", isNumber: false, isFormula: false };
    expect(keyboardFor({ text: "12", isNumber: true, isFormula: false }, null)).toBe("numbers");
    expect(keyboardFor(empty, { isNumber: true })).toBe("numbers");
    expect(keyboardFor(empty, null)).toBe("letters");
    expect(keyboardFor({ text: "=B3", isNumber: true, isFormula: true }, null)).toBe("letters");
  });
});

describe("a touch on a cell while a formula is open", () => {
  it("points at the cell after a sign, not after a finished value", () => {
    expect(pointsAtCells("=", 1, null)).toBe(true);
    expect(pointsAtCells("=SUM(", 5, null)).toBe(true);
    expect(pointsAtCells("=B2", 3, null)).toBe(false);
    expect(pointsAtCells("B2+", 3, null)).toBe(false);
    expect(pointsAtCells('="a+', 4, null)).toBe(false);
  });

  it("puts the address in, and the next touch changes it", () => {
    const first = withReference("=SUM()", 5, "B2", null);
    expect(first).toEqual({ text: "=SUM(B2)", last: { start: 5, end: 7 } });
    expect(withReference(first.text, 7, "B2:B9", first.last)).toEqual({
      text: "=SUM(B2:B9)",
      last: { start: 5, end: 10 },
    });
  });
});
