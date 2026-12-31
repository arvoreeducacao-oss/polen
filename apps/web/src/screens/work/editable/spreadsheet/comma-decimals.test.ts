import { CellValueType } from "@univerjs/core";
import { describe, expect, it } from "vitest";
import { readCommaDecimal, shownWithComma } from "./comma-decimals.ts";

describe("readCommaDecimal", () => {
  it("reads a number with thousands and decimals", () => {
    expect(readCommaDecimal("1.234,50")).toEqual({ text: "1234,50", pattern: "#,##0.00" });
    expect(readCommaDecimal("-1.234.567,8")).toEqual({ text: "-1234567,8", pattern: "#,##0.00" });
    expect(readCommaDecimal("1.234,567")).toEqual({ text: "1234,567", pattern: "#,##0.000" });
    expect(readCommaDecimal("1.234,5%")).toEqual({ text: "1234,5%", pattern: null });
  });

  it("reads a dot as the decimal mark when it does not split thousands", () => {
    expect(readCommaDecimal("12.5")).toEqual({ text: "12,5", pattern: null });
    expect(readCommaDecimal(" 1234.5 ")).toEqual({ text: "1234,5", pattern: null });
    expect(readCommaDecimal("0.125")).toEqual({ text: "0,125", pattern: null });
    expect(readCommaDecimal("50.5%")).toEqual({ text: "50,5%", pattern: null });
  });

  it("leaves everything else as it was typed", () => {
    for (const typed of ["1234,5", "1.234", "1.234.567", "30.12.2026", "12", "", "Route 1.5", "=B3*1.5", "1.5.2"])
      expect(readCommaDecimal(typed)).toBeNull();
  });
});

describe("shownWithComma", () => {
  it("shows the decimals of a number with a comma", () => {
    expect(shownWithComma({ v: 1234.5, t: CellValueType.NUMBER })).toBe("1234,5");
    expect(shownWithComma({ v: -0.25 })).toBe("-0,25");
    expect(shownWithComma({ v: "12.5%", t: CellValueType.NUMBER })).toBe("12,5%");
  });

  it("does not touch whole numbers, texts, dates and formulas", () => {
    expect(shownWithComma({ v: 1234, t: CellValueType.NUMBER })).toBeNull();
    expect(shownWithComma({ v: "12.50", t: CellValueType.STRING })).toBeNull();
    expect(shownWithComma({ v: "2026-12-30", t: CellValueType.NUMBER })).toBeNull();
    expect(shownWithComma({ v: 1.5, t: CellValueType.NUMBER, f: "=3/2" })).toBeNull();
    expect(shownWithComma({ v: null })).toBeNull();
  });
});
