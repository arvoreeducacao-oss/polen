import { useRef, type FocusEvent, type MouseEvent } from "react";
import type { AsidePaneProps } from "../../screens/work/chat-aside.tsx";
import { PanelPlaceContext, type PanelPlace } from "../../screens/work/shared/panel-place.ts";
import { useBackCloses } from "../back-guard.tsx";
import { TextTools } from "../item/text-tools.tsx";
import { useStops } from "../use-stops.ts";
import { FileBar, FileFoot } from "./file-bar.tsx";
import { FileHead } from "./file-head.tsx";
import { FileSheetContext } from "./file-handle.ts";
import "./file.css";

const place: PanelPlace = { Head: FileHead, Bar: FileBar, Foot: FileFoot };

function writes(target: EventTarget): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea"));
}

const inside = (event: { currentTarget: Element; target: EventTarget }) =>
  event.target instanceof Element && event.currentTarget.contains(event.target);

export function FileSheet({ onClose, children }: AsidePaneProps) {
  const root = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const handle = useStops({ root, first: "half", halfAtLeast: 430, onClose });
  const { stop, leaving, close, turn, settleAt } = handle;
  useBackCloses(!leaving, close);

  const growToEdit = (event: MouseEvent) => {
    if (stop !== "half" || !inside(event)) return;
    if (event.target instanceof Element && event.target.closest(".deck-stage, .html-deck-stage")) turn();
  };

  const growToWrite = (event: FocusEvent) => {
    if (touched.current && inside(event) && writes(event.target)) settleAt("full");
  };

  return (
    <FileSheetContext.Provider value={handle}>
      <PanelPlaceContext.Provider value={place}>
        <div
          ref={root}
          className="ph-file"
          data-stop={stop}
          data-state={leaving ? "closed" : "open"}
          onPointerDownCapture={() => {
            touched.current = true;
          }}
          onFocus={growToWrite}
          onClick={growToEdit}
        >
          <TextTools asksCells>{children}</TextTools>
        </div>
      </PanelPlaceContext.Provider>
    </FileSheetContext.Provider>
  );
}
