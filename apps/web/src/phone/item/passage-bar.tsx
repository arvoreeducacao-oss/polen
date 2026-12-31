import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../lib/i18n.tsx";
import type { PassageBarProps } from "../../screens/drive/passages.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { chosenRange, passagePlace } from "./passage-place.ts";

export const AskPassageContext = createContext<((quote: string) => void) | null>(null);

const settleMs = 220;

type Chosen = { top: number; quote: string; onComment: (() => void) | null };

export function PassageBar({ container, commentOn, onAsk }: PassageBarProps & { onAsk?: (() => void) | null }) {
  const { t } = useI18n();
  const askAbout = useContext(AskPassageContext);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const comment = useRef(commentOn);
  useEffect(() => {
    comment.current = commentOn;
  });
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    let timer = 0;
    let marked = false;
    const look = () => {
      const range = chosenRange(root);
      const top = range ? passagePlace(range) : null;
      if (!range || top === null) return setChosen(null);
      if (!marked) feel("hold");
      marked = true;
      setChosen({ top, quote: document.getSelection()?.toString().trim() ?? "", onComment: comment.current(range) });
    };
    const settle = () => {
      setChosen(null);
      window.clearTimeout(timer);
      if (chosenRange(root)) timer = window.setTimeout(look, settleMs);
      else marked = false;
    };
    document.addEventListener("selectionchange", settle);
    window.addEventListener("scroll", settle, true);
    window.visualViewport?.addEventListener("resize", settle);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("selectionchange", settle);
      window.removeEventListener("scroll", settle, true);
      window.visualViewport?.removeEventListener("resize", settle);
    };
  }, [container]);

  if (!chosen) return null;
  const ask = onAsk ?? (askAbout ? () => askAbout(chosen.quote) : null);
  if (!chosen.onComment && !ask) return null;
  const leave = (run: () => void) => () => {
    feel("tap");
    run();
    document.getSelection()?.removeAllRanges();
    setChosen(null);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(chosen.quote);
      showToast({ text: t("common.copied") });
    } catch {
      feel("wrong");
      showToast({ text: t("common.somethingWrong") });
    }
  };
  return createPortal(
    <div
      className="ph-passage ph-glass"
      role="toolbar"
      aria-label={t("phoneScreens.doc.passage")}
      style={{ top: chosen.top }}
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      {chosen.onComment ? (
        <button type="button" onClick={leave(chosen.onComment)}>
          {t("drive.comments.onSelection")}
        </button>
      ) : null}
      <button type="button" onClick={leave(() => void copy())}>
        {t("common.copy")}
      </button>
      {ask ? (
        <button type="button" onClick={leave(ask)}>
          {t("work.document.askPolen")}
        </button>
      ) : null}
    </div>,
    document.body,
  );
}
