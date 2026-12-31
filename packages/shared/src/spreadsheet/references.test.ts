import { describe, expect, it } from "vitest";
import {
  offsetRelativeReferences,
  rewriteFormulaReferences,
  shiftReference,
  type FormulaCache,
  type LineChange,
} from "./references.ts";

function shift(formula: string, change: LineChange, sheet: string | null = null): string {
  return rewriteFormulaReferences(formula, (reference) =>
    (reference.sheet ?? "Sheet1") === (sheet ?? "Sheet1") ? shiftReference(reference, change) : reference,
  ).formula;
}

const insertRows = (before: number, count: number): LineChange => ({
  type: "insert",
  axis: "rows",
  at: before - 1,
  count,
});
const deleteRows = (first: number, last: number): LineChange => ({
  type: "delete",
  axis: "rows",
  first: first - 1,
  last: last - 1,
});

describe("rewriteFormulaReferences", () => {
  it("leaves strings, function names and other sheets alone", () => {
    const formula = "=IF(LOG10(A5)>1,\"B5 is big\",Other!A5)&'Q3 plan'!B5";
    expect(shift(formula, insertRows(3, 1))).toBe("=IF(LOG10(A6)>1,\"B5 is big\",Other!A5)&'Q3 plan'!B5");
  });

  it("keeps how each reference was written when it does not move", () => {
    expect(shift("=sum($a$1:b2)", insertRows(5, 1))).toBe("=sum($a$1:b2)");
  });

  it("moves references that name the changed sheet, quoted or not", () => {
    const change = insertRows(2, 2);
    expect(shift("='Q3 plan'!B5+'Q3 plan'!$B$1", change, "Q3 plan")).toBe("='Q3 plan'!B7+'Q3 plan'!$B$1");
  });
});

describe("shiftReference on insert", () => {
  it("moves cells at or after the new rows and keeps the $ signs", () => {
    expect(shift("=A2+$B$3+C1", insertRows(2, 3))).toBe("=A5+$B$6+C1");
  });

  it("grows a range the new rows land inside and leaves a range that ends just before", () => {
    expect(shift("=SUM(B2:B9)", insertRows(5, 2))).toBe("=SUM(B2:B11)");
    expect(shift("=SUM(B2:B4)", insertRows(5, 2))).toBe("=SUM(B2:B4)");
  });

  it("moves whole-row ranges and leaves whole-column ranges", () => {
    expect(shift("=SUM(3:4)+SUM(A:A)", insertRows(2, 1))).toBe("=SUM(4:5)+SUM(A:A)");
  });

  it("moves columns with the columns axis", () => {
    const change: LineChange = { type: "insert", axis: "columns", at: 1, count: 1 };
    expect(shift("=SUM(A1:C1)+D2+SUM(B:B)", change)).toBe("=SUM(A1:D1)+E2+SUM(C:C)");
  });
});

describe("shiftReference on delete", () => {
  it("turns a reference to a deleted cell into #REF! and counts it", () => {
    const result = rewriteFormulaReferences("=A3+Sheet1!B4+A6", (reference) =>
      shiftReference(reference, deleteRows(3, 4)),
    );
    expect(result).toEqual({ formula: "=#REF!+Sheet1!#REF!+A4", lost: 2 });
  });

  it("shrinks a range that loses some of its rows", () => {
    expect(shift("=SUM(B2:B9)", deleteRows(4, 5))).toBe("=SUM(B2:B7)");
    expect(shift("=SUM(B4:B9)", deleteRows(2, 5))).toBe("=SUM(B2:B5)");
    expect(shift("=SUM(B2:B5)", deleteRows(4, 8))).toBe("=SUM(B2:B3)");
    expect(shift("=SUM(B4:B5)", deleteRows(3, 6))).toBe("=SUM(#REF!)");
  });

  it("keeps a range written bottom-up in its order", () => {
    expect(shift("=SUM(B9:B2)", deleteRows(4, 5))).toBe("=SUM(B7:B2)");
  });
});

describe("the formula cache of a batch", () => {
  it("gives the same text as reading each formula again after every change", () => {
    const changes = [insertRows(2, 3), deleteRows(4, 4), insertRows(1, 1), deleteRows(1, 9)];
    const formula = "='Q3 plan'!B5+SUM(A2:A9)*$C$4+IF(A3>1,\"A3\",Sheet1!D12)";
    const cache: FormulaCache = new Map();
    let cached = formula;
    let fresh = formula;
    for (const change of changes) {
      const rewrite = (reference: Parameters<typeof shiftReference>[0]) =>
        (reference.sheet ?? "Sheet1") === "Sheet1" ? shiftReference(reference, change) : reference;
      cached = rewriteFormulaReferences(cached, rewrite, cache).formula;
      fresh = rewriteFormulaReferences(fresh, rewrite).formula;
      expect(cached).toBe(fresh);
    }
    expect(cached).toBe("='Q3 plan'!B5+SUM(A1:A3)*#REF!+IF(#REF!>1,\"A3\",Sheet1!D6)");
  });
});

describe("offsetRelativeReferences", () => {
  it("moves relative parts and keeps absolute parts", () => {
    expect(offsetRelativeReferences("=A1*$B$1+B$2+$C3", 2, 1)).toEqual({ formula: "=B3*$B$1+C$2+$C5", lost: 0 });
  });

  it("gives #REF! when a reference would leave the sheet", () => {
    expect(offsetRelativeReferences("=A1+B2", -1, 0)).toEqual({ formula: "=#REF!+B1", lost: 1 });
  });
});
