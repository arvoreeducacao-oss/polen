import { LocaleType, UniverInstanceType, type IWorkbookData, type Univer } from "@univerjs/core";
import { IFunctionService } from "@univerjs/engine-formula";
import { blockedFormulaFunctions, type UniverWorkbook } from "@polen/shared/spreadsheet";
import { readDecimalsWithComma } from "./comma-decimals.ts";

export function openWorkbook(univer: Univer, snapshot: UniverWorkbook, localeType: string): void {
  univer.createUnit(UniverInstanceType.UNIVER_SHEET, structuredClone(snapshot) as unknown as Partial<IWorkbookData>);
  univer
    .__getInjector()
    .get(IFunctionService)
    .unregisterExecutors(...blockedFormulaFunctions);
  if (localeType === LocaleType.PT_BR) readDecimalsWithComma(univer);
}
