import { describe, expect, it } from "vitest";
import { blockedFunctionIn, renameSheetInFormula, sheetReference } from "./formulas.ts";

describe("blockedFunctionIn", () => {
  it("finds functions that reach the network or open links", () => {
    expect(blockedFunctionIn('=WEBSERVICE("https://example.com")')).toBe("WEBSERVICE");
    expect(blockedFunctionIn('=image("https://example.com/pixel.png")')).toBe("IMAGE");
    expect(blockedFunctionIn('=IF(A1, HYPERLINK("https://example.com"), "")')).toBe("HYPERLINK");
    expect(blockedFunctionIn('=IMPORTRANGE("x", "A1")')).toBe("IMPORTRANGE");
  });

  it("ignores names inside text and longer names", () => {
    expect(blockedFunctionIn('=CONCAT("IMAGE(", A1)')).toBeNull();
    expect(blockedFunctionIn("=MYIMAGE(A1)")).toBeNull();
    expect(blockedFunctionIn("=SUM(B3:B8)")).toBeNull();
  });
});

describe("renameSheetInFormula", () => {
  it("renames bare and quoted references, any case", () => {
    expect(renameSheetInFormula("=Assumptions!B2*B3", "Assumptions", "Inputs")).toBe("=Inputs!B2*B3");
    expect(renameSheetInFormula("=assumptions!B2", "Assumptions", "Growth rates")).toBe("='Growth rates'!B2");
    expect(renameSheetInFormula("=SUM('By region'!B3:B8)", "By region", "Regions")).toBe("=SUM(Regions!B3:B8)");
  });

  it("leaves other sheets, text and longer names alone", () => {
    expect(renameSheetInFormula('=Plan!A1&"Plan!A1"', "Plan", "Budget")).toBe('=Budget!A1&"Plan!A1"');
    expect(renameSheetInFormula("=OldPlan!A1+Plan!A1", "Plan", "Budget")).toBe("=OldPlan!A1+Budget!A1");
    expect(renameSheetInFormula("='Other plan'!A1", "Plan", "Budget")).toBe("='Other plan'!A1");
  });
});

describe("sheetReference", () => {
  it("quotes names that need it", () => {
    expect(sheetReference("Inputs")).toBe("Inputs!");
    expect(sheetReference("By region")).toBe("'By region'!");
    expect(sheetReference("Q1")).toBe("'Q1'!");
    expect(sheetReference("Iara's")).toBe("'Iara''s'!");
  });
});
