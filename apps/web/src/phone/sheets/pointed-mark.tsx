import { useLayoutEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { FUniver } from "@univerjs/core/facade";
import type { CellBox } from "../../screens/work/editable/spreadsheet/cell-box.ts";
import { placeRanges } from "../../screens/work/editable/spreadsheet/sheet-cell-boxes.ts";
import type { Pointed } from "./use-cell-draft.ts";

export function PointedMark({
  api,
  host,
  pointed,
}: {
  api: FUniver;
  host: RefObject<HTMLDivElement | null>;
  pointed: Pointed;
}) {
  const [box, setBox] = useState<CellBox | null>(null);
  const stage = host.current?.parentElement ?? null;
  useLayoutEffect(() => {
    if (!stage) return;
    const measure = () => setBox(placeRanges(api, stage, [{ id: "pointed", ...pointed }])[0]?.box ?? null);
    measure();
    const subscriptions = [
      api.addEvent(api.Event.Scroll, measure),
      api.addEvent(api.Event.SheetZoomChanged, measure),
      api.addEvent(api.Event.ActiveSheetChanged, measure),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [api, stage, pointed]);
  return stage && box
    ? createPortal(<span className="ph-sheet-pointed" style={box} aria-hidden="true" />, stage)
    : null;
}
