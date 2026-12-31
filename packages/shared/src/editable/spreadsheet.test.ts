import { describe, expect, it } from "vitest";
import { editableArtifactText, editableKindSpecs, parseEditableContent } from "../editable.ts";
import { spreadsheetSpec } from "./spreadsheet.ts";
import { serializeWorkbook, type Workbook } from "../spreadsheet/workbook.ts";

const workbook: Workbook = {
  schemaVersion: 1,
  sheets: [
    { id: "sheet-1", name: "Pipeline", cells: { A1: { value: "Northwind" }, B1: { formula: "=1+1", value: 2 } } },
  ],
};

describe("spreadsheetSpec", () => {
  it("is the registered spec for spreadsheets", () => {
    expect(editableKindSpecs.spreadsheet).toBe(spreadsheetSpec);
  });

  it("gives search text for the Drive index and the preview", () => {
    expect(editableArtifactText("spreadsheet", serializeWorkbook(workbook))).toBe("Pipeline\nNorthwind\n2");
    expect(editableArtifactText("spreadsheet", "{}")).toBeNull();
  });

  it("starts empty with one sheet and parses its own content", () => {
    const empty = spreadsheetSpec.empty();
    expect(empty.sheets).toHaveLength(1);
    expect(parseEditableContent(spreadsheetSpec, serializeWorkbook(empty))).toEqual({ ok: true, content: empty });
  });
});
