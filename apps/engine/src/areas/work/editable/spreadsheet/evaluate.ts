import "@univerjs/engine-formula/facade";
import "@univerjs/sheets/facade";
import "@univerjs/sheets-formula/facade";
import { LocaleType, LogLevel, Univer, UniverInstanceType, type IWorkbookData } from "@univerjs/core";
import { FUniver } from "@univerjs/core/facade";
import { IFunctionService, UniverFormulaEnginePlugin } from "@univerjs/engine-formula";
import { UniverSheetsPlugin } from "@univerjs/sheets";
import { UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula";
import {
  blockedFormulaFunctions,
  workbookFromUniver,
  workbookToUniver,
  type Cell,
  type UniverWorkbook,
  type Workbook,
} from "@polen/shared/spreadsheet";

export const evaluationTimeoutMs = 5_000;

const unitId = "polen-evaluation";

export type EvaluationResult = { workbook: Workbook; complete: boolean };

function hasFormulas(workbook: Workbook): boolean {
  return workbook.sheets.some((sheet) => Object.values(sheet.cells).some((cell) => cell.formula !== undefined));
}

function waitForCalculation(api: FUniver, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const formula = api.getFormula();
    const timer = setTimeout(() => {
      subscription.dispose();
      resolve(false);
    }, timeoutMs);
    const subscription = formula.calculationEnd(() => {
      clearTimeout(timer);
      subscription.dispose();
      resolve(true);
    });
    formula.executeCalculation();
  });
}

function withComputedValues(original: Workbook, evaluated: Workbook): Workbook {
  return {
    ...original,
    sheets: original.sheets.map((sheet, index) => {
      const computed = evaluated.sheets[index]?.cells ?? {};
      const cells: Record<string, Cell> = {};
      for (const [address, cell] of Object.entries(sheet.cells)) {
        if (cell.formula === undefined) {
          cells[address] = cell;
          continue;
        }
        const value = computed[address]?.value;
        const { value: _stale, ...rest } = cell;
        cells[address] = value === undefined ? rest : { ...rest, value };
      }
      return { ...sheet, cells };
    }),
  };
}

export async function evaluateWorkbook(
  workbook: Workbook,
  options: { timeoutMs?: number } = {},
): Promise<EvaluationResult> {
  if (!hasFormulas(workbook)) return { workbook, complete: true };
  const univer = new Univer({ locale: LocaleType.EN_US, logLevel: LogLevel.SILENT });
  try {
    univer.registerPlugin(UniverFormulaEnginePlugin);
    univer.registerPlugin(UniverSheetsPlugin);
    univer.registerPlugin(UniverSheetsFormulaPlugin);
    const snapshot = workbookToUniver(workbook, {
      id: unitId,
      name: unitId,
      locale: LocaleType.EN_US,
      appVersion: "1.4.0",
    });
    univer.createUnit(UniverInstanceType.UNIVER_SHEET, snapshot as unknown as Partial<IWorkbookData>);
    univer
      .__getInjector()
      .get(IFunctionService)
      .unregisterExecutors(...blockedFormulaFunctions);
    const api = FUniver.newAPI(univer);
    const complete = await waitForCalculation(api, options.timeoutMs ?? evaluationTimeoutMs);
    const saved = api.getWorkbook(unitId)?.save();
    if (!saved) return { workbook, complete: false };
    const evaluated = workbookFromUniver(saved as unknown as UniverWorkbook);
    if (!evaluated.ok) return { workbook, complete: false };
    return { workbook: withComputedValues(workbook, evaluated.workbook), complete };
  } finally {
    univer.dispose();
  }
}
