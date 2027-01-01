import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HelpTip } from "../../components/help-tip.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { FilesShell } from "./files-shell.tsx";
import type { FilesPlace } from "./places.ts";

export type FilesFramePlace = FilesPlace | "pending" | "results";

type HeadSlots = { count: HTMLElement | null; actions: HTMLElement | null };

const HeadSlotsContext = createContext<HeadSlots>({ count: null, actions: null });

export function FilesHeadActions({ children }: { children: ReactNode }) {
  const { actions } = useContext(HeadSlotsContext);
  return actions ? createPortal(children, actions) : null;
}

export function FilesHeadCount({ children }: { children: ReactNode }) {
  const { count } = useContext(HeadSlotsContext);
  return count ? createPortal(<> · {children}</>, count) : null;
}

export function FilesFrame({
  place,
  title,
  help,
  children,
}: {
  place: FilesFramePlace;
  title: string;
  help: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [count, setCount] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const shown = useRef(place);
  useLayoutEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [place]);
  return (
    <FilesShell
      heading={
        <span className="help-head files-top-help">
          <h1 className="files-top-h">
            {title}
            <span ref={setCount} className="files-top-count" />
          </h1>
          {help ? (
            <HelpTip label={t("common.helpAbout", { topic: title })}>
              <p>{help}</p>
            </HelpTip>
          ) : null}
        </span>
      }
      actions={<div ref={setActions} className="files-top-actions" />}
      scrollRef={scroll}
    >
      <HeadSlotsContext.Provider value={{ count, actions }}>{children}</HeadSlotsContext.Provider>
    </FilesShell>
  );
}
