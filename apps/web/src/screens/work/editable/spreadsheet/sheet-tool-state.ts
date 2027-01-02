import {
  ArrowLineDownIcon,
  ArrowLineLeftIcon,
  ArrowLineRightIcon,
  ArrowLineUpIcon,
  LineVerticalIcon,
  MinusIcon,
  PlusIcon,
  SquareIcon,
  TextAlignCenterIcon,
  TextAlignLeftIcon,
  TextAlignRightIcon,
  XIcon,
  type Icon,
} from "@phosphor-icons/react";
import { GridFourIcon } from "../../../../components/icons.tsx";
import { BorderType, HorizontalAlign, WrapStrategy } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import { useEffect, useState } from "react";
import type { MessageKey } from "@polen/shared/i18n";

export type SheetIcon = Icon;

export type ActiveState = {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  merged: boolean;
  wrap: boolean;
  align: HorizontalAlign;
  frozenRows: number;
  frozenColumns: number;
  row: number;
  column: number;
};

const idle: ActiveState = {
  bold: false,
  italic: false,
  strike: false,
  merged: false,
  wrap: false,
  align: HorizontalAlign.UNSPECIFIED,
  frozenRows: 0,
  frozenColumns: 0,
  row: 0,
  column: 0,
};

export const alignments: { value: HorizontalAlign; label: MessageKey; Icon: SheetIcon }[] = [
  { value: HorizontalAlign.LEFT, label: "sheets.alignLeft", Icon: TextAlignLeftIcon },
  { value: HorizontalAlign.CENTER, label: "sheets.alignCenter", Icon: TextAlignCenterIcon },
  { value: HorizontalAlign.RIGHT, label: "sheets.alignRight", Icon: TextAlignRightIcon },
];

export const borderChoices: { type: BorderType; label: MessageKey; Icon: SheetIcon }[] = [
  { type: BorderType.ALL, label: "sheets.borderAll", Icon: GridFourIcon },
  { type: BorderType.OUTSIDE, label: "sheets.borderOuter", Icon: SquareIcon },
  { type: BorderType.INSIDE, label: "sheets.borderInner", Icon: PlusIcon },
  { type: BorderType.HORIZONTAL, label: "sheets.borderHorizontal", Icon: MinusIcon },
  { type: BorderType.VERTICAL, label: "sheets.borderVertical", Icon: LineVerticalIcon },
  { type: BorderType.TOP, label: "sheets.borderTop", Icon: ArrowLineUpIcon },
  { type: BorderType.BOTTOM, label: "sheets.borderBottom", Icon: ArrowLineDownIcon },
  { type: BorderType.LEFT, label: "sheets.borderLeft", Icon: ArrowLineLeftIcon },
  { type: BorderType.RIGHT, label: "sheets.borderRight", Icon: ArrowLineRightIcon },
  { type: BorderType.NONE, label: "sheets.borderNone", Icon: XIcon },
];

function readActive(api: FUniver | null): ActiveState {
  const sheet = api?.getActiveWorkbook()?.getActiveSheet();
  const range = sheet?.getActiveRange();
  if (!sheet || !range) return idle;
  const style = range.getCellStyleData();
  return {
    bold: style?.bl === 1,
    italic: style?.it === 1,
    strike: style?.st?.s === 1,
    merged: range.isPartOfMerge(),
    wrap: style?.tb === WrapStrategy.WRAP,
    align: typeof style?.ht === "number" ? style.ht : HorizontalAlign.UNSPECIFIED,
    frozenRows: sheet.getFrozenRows(),
    frozenColumns: sheet.getFrozenColumns(),
    row: range.getRow(),
    column: range.getColumn(),
  };
}

export function useActiveState(api: FUniver | null, selection: unknown): ActiveState {
  const [state, setState] = useState(idle);
  useEffect(() => {
    setState(readActive(api));
    if (!api) return;
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setState(readActive(api)));
    };
    const subscription = api.addEvent(api.Event.CommandExecuted, refresh);
    return () => {
      cancelAnimationFrame(frame);
      subscription.dispose();
    };
  }, [api, selection]);
  return state;
}
