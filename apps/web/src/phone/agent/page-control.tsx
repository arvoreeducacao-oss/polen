import { CaretLeftIcon } from "@phosphor-icons/react";
import { KeyboardIcon } from "../../components/icons.tsx";
import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { AgentBrowserInput } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { siteOf } from "../../screens/agents/personal/live-browser.tsx";
import { useBrowserFrame, useBrowserInput, useGiveBack } from "../../screens/agents/personal/use-live-browser.ts";
import { useBackCloses } from "../back-guard.tsx";
import { useFocusInside } from "../focus-inside.ts";
import { RoomButton } from "../room.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { PageKeyboard, usePageKeyboard } from "./page-keyboard.tsx";
import { usePageTouch } from "./use-page-touch.ts";

const scrollMs = 120;
const farthestScroll = 4000;

function useInOrder(send: (input: AgentBrowserInput) => Promise<void>): (input: AgentBrowserInput) => void {
  const latest = useRef(send);
  latest.current = send;
  const line = useRef<Promise<void>>(Promise.resolve());
  return useCallback((input) => {
    line.current = line.current.then(() => latest.current(input));
  }, []);
}

function useScrolling(say: (input: AgentBrowserInput) => void): (distance: number) => void {
  const gathered = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (distance) => {
    gathered.current += distance;
    if (timer.current !== undefined) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const dy = Math.max(-farthestScroll, Math.min(farthestScroll, Math.round(gathered.current)));
      gathered.current = 0;
      if (dy !== 0) say({ kind: "scroll", dy });
    }, scrollMs);
  };
}

export function PageControl({
  conversationId,
  held,
  onClose,
}: {
  conversationId: string;
  held: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const layer = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const frame = useBrowserFrame(conversationId);
  const { send, failed } = useBrowserInput(conversationId);
  const { giveBack, givingBack } = useGiveBack(conversationId, onClose);
  const say = useInOrder(send);
  const scroll = useScrolling(say);
  const keyboard = usePageKeyboard(say);
  const { view, touch } = usePageTouch({
    area,
    onTap: (point) => {
      if (!held) return;
      feel("tap");
      keyboard.flush();
      say({ kind: "click", ...point });
    },
    onScroll: (distance) => {
      if (held) scroll(distance);
    },
  });
  useBackCloses(true, onClose);
  useFocusInside(true, layer, onClose);
  const site = frame.data ? siteOf(frame.data.url) : null;
  return createPortal(
    <div
      ref={layer}
      className="ph-layer ph-control"
      role="dialog"
      aria-modal="true"
      aria-label={t("personalAgent.now.title")}
      tabIndex={-1}
      data-el="page-control"
    >
      <header className="ph-control-top">
        <RoomButton label={t("common.back")} onClick={onClose}>
          <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
        </RoomButton>
        <div className="ph-pill ph-glass ph-grow">
          <span className="ph-pill-name ph-cut">
            {t(held ? "personalAgent.browser.yours" : "personalAgent.browser.live")}
          </span>
          <span className="ph-pill-line ph-cut">{held ? t("phoneScreens.agent.live.withYou") : site}</span>
        </div>
        {held ? (
          <button
            type="button"
            className="ph-bt go"
            disabled={givingBack}
            onClick={() => {
              keyboard.flush();
              void giveBack().then((back) => {
                feel(back ? "done" : "wrong");
                if (!back) showToast({ text: t("personalAgent.browser.failed") });
              });
            }}
            data-el="give-back"
          >
            {t("personalAgent.browser.giveBack")}
          </button>
        ) : null}
      </header>
      <div
        ref={area}
        className="ph-control-area"
        role={held ? "application" : "img"}
        aria-label={site ? t("personalAgent.browser.view", { site }) : t("personalAgent.browser.loading")}
        onMouseDown={(event) => event.preventDefault()}
        {...touch}
      >
        {frame.data && view ? (
          <img
            src={frame.data.image}
            alt=""
            draggable={false}
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          />
        ) : (
          <p className="ph-control-note" role="status">
            {t(frame.isError ? "personalAgent.browser.gone" : "personalAgent.browser.loading")}
          </p>
        )}
      </div>
      {failed ? (
        <p className="ph-control-failed ph-glass" role="alert">
          {t("personalAgent.browser.failed")}
        </p>
      ) : null}
      {held ? (
        <>
          <PageKeyboard
            box={keyboard.box}
            onType={keyboard.later}
            onKey={(input) => {
              keyboard.flush();
              say(input);
            }}
          />
          <button
            type="button"
            className="ph-control-type ph-glass"
            onClick={() => {
              feel("tap");
              keyboard.open();
            }}
            data-el="page-keyboard"
          >
            <KeyboardIcon size={20} weight="fill" aria-hidden="true" />
            {t("phoneScreens.agent.live.keyboard")}
          </button>
        </>
      ) : null}
    </div>,
    document.body,
  );
}
