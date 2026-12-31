import { createContext, useContext } from "react";
import type { DriveCellAnchor, DriveCellShift } from "@polen/shared";

export type CellMark = { commentId: string; anchor: DriveCellAnchor };

export type SheetComments = {
  marks: readonly CellMark[];
  focused: string | null;
  focusRequest: number;
  canComment: boolean;
  onTarget: (anchor: DriveCellAnchor | null) => void;
  onSheets: (sheets: ReadonlyMap<string, string>) => void;
  onLinesMoved: (shift: DriveCellShift) => void;
};

export const SheetCommentsContext = createContext<SheetComments | null>(null);

export function useSheetComments(): SheetComments | null {
  return useContext(SheetCommentsContext);
}
