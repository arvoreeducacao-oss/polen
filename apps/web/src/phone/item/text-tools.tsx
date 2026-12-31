import { lazy, Suspense, type ReactNode } from "react";
import { PassageBarContext } from "../../screens/drive/passages.tsx";
import { DocumentToolsContext, type DocumentToolsProps } from "../../screens/work/editable/document/document-tools.ts";
import { SheetToolsContext, type SheetToolsProps } from "../../screens/work/editable/spreadsheet/sheet-tools.ts";
import { AskCellsContext } from "../sheets/ask-cells.ts";
import { AskPassageContext, PassageBar } from "./passage-bar.tsx";
import "./document-tools.css";

const LoadedTools = lazy(async () => ({ default: (await import("./document-tools.tsx")).DocumentTools }));
const LoadedSheetTools = lazy(async () => ({ default: (await import("../sheets/sheet-tools.tsx")).SheetTools }));

function PhoneDocumentTools(props: DocumentToolsProps) {
  return (
    <Suspense fallback={null}>
      <LoadedTools {...props} />
    </Suspense>
  );
}

function PhoneSheetTools(props: SheetToolsProps) {
  return (
    <Suspense fallback={null}>
      <LoadedSheetTools {...props} />
    </Suspense>
  );
}

export function TextTools({
  onAskPassage = null,
  asksCells = false,
  children,
}: {
  onAskPassage?: ((quote: string) => void) | null;
  asksCells?: boolean;
  children: ReactNode;
}) {
  return (
    <DocumentToolsContext.Provider value={PhoneDocumentTools}>
      <SheetToolsContext.Provider value={PhoneSheetTools}>
        <PassageBarContext.Provider value={PassageBar}>
          <AskPassageContext.Provider value={onAskPassage}>
            <AskCellsContext.Provider value={asksCells}>{children}</AskCellsContext.Provider>
          </AskPassageContext.Provider>
        </PassageBarContext.Provider>
      </SheetToolsContext.Provider>
    </DocumentToolsContext.Provider>
  );
}
