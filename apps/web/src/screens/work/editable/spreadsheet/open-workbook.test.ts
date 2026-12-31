import {
  IUniverInstanceService,
  LocaleType,
  LogLevel,
  Univer,
  UniverInstanceType,
  type Workbook,
} from "@univerjs/core";
import { UniverFormulaEnginePlugin } from "@univerjs/engine-formula";
import { SheetInterceptorService, UniverSheetsPlugin } from "@univerjs/sheets";
import { afterEach, describe, expect, it } from "vitest";
import { workbookToUniver, type Workbook as SavedWorkbook } from "@polen/shared/spreadsheet";
import { openWorkbook } from "./open-workbook.ts";

const unitId = "northwind-orders";
const content: SavedWorkbook = {
  schemaVersion: 1,
  sheets: [{ id: "orders", name: "Orders", cells: { A1: { value: 1.5 } } }],
};
let editor: Univer | null = null;

function editorIn(locale: LocaleType): Univer {
  editor = new Univer({ locale, logLevel: LogLevel.SILENT });
  editor.registerPlugin(UniverFormulaEnginePlugin);
  editor.registerPlugin(UniverSheetsPlugin);
  return editor;
}

function open(univer: Univer, locale: LocaleType): void {
  openWorkbook(univer, workbookToUniver(content, { id: unitId, name: unitId, locale, appVersion: "1.4.0" }), locale);
}

function typed(univer: Univer, text: string): unknown {
  const injector = univer.__getInjector();
  const workbook = injector.get(IUniverInstanceService).getUnit<Workbook>(unitId, UniverInstanceType.UNIVER_SHEET);
  const sheet = workbook?.getActiveSheet();
  if (!workbook || !sheet) throw new Error("The spreadsheet did not open.");
  return injector.get(SheetInterceptorService).onWriteCell(workbook, sheet, 0, 0, { v: text })?.v;
}

afterEach(() => {
  editor?.dispose();
  editor = null;
});

describe("opening a spreadsheet", () => {
  it("opens in Portuguese, and reads the decimals the way they are typed there", () => {
    const univer = editorIn(LocaleType.PT_BR);
    open(univer, LocaleType.PT_BR);
    expect(typed(univer, "12.5")).toBe("12,5");
    expect(typed(univer, "1.234,50")).toBe("1234,50");
  });

  it("opens another one in the same editor", () => {
    const univer = editorIn(LocaleType.PT_BR);
    open(univer, LocaleType.PT_BR);
    univer.__getInjector().get(IUniverInstanceService).disposeUnit(unitId);
    open(univer, LocaleType.PT_BR);
    expect(typed(univer, "12.5")).toBe("12,5");
  });

  it("leaves what is typed in English alone", () => {
    const univer = editorIn(LocaleType.EN_US);
    open(univer, LocaleType.EN_US);
    expect(typed(univer, "12.5")).toBe("12.5");
  });
});
