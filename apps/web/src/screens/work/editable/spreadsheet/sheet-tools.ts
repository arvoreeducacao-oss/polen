import type { Univer } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import { createContext, type ComponentType, type RefObject } from "react";
import type { SpreadsheetSelection } from "./sheet-toolbar.tsx";

export type SheetEngine = { univer: Univer; api: FUniver };

export type SheetToolsProps = {
  engine: SheetEngine;
  host: RefObject<HTMLDivElement | null>;
  selection: SpreadsheetSelection | null;
  locked: boolean;
  changedCount: number | null;
  onAskAbout: ((selection: SpreadsheetSelection) => void) | null;
};

export const SheetToolsContext = createContext<ComponentType<SheetToolsProps> | null>(null);
