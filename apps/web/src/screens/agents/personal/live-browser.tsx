import { ArrowUUpLeftIcon, XIcon } from "@phosphor-icons/react";
import { ArrowsOutSimpleIcon } from "../../../components/icons.tsx";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type WheelEvent } from "react";
import { agentBrowserKeys, agentBrowserViewport, type AgentBrowserInput } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";
import { useBrowserFrame, useBrowserInput, useGiveBack } from "./use-live-browser.ts";

const browserKeys: ReadonlySet<string> = new Set(agentBrowserKeys);

export function siteOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

export function pointOnPage(
  event: { clientX: number; clientY: number },
  box: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  const x = ((event.clientX - box.left) / Math.max(1, box.width)) * agentBrowserViewport.width;
  const y = ((event.clientY - box.top) / Math.max(1, box.height)) * agentBrowserViewport.height;
  return {
    x: Math.round(Math.min(agentBrowserViewport.width, Math.max(0, x))),
    y: Math.round(Math.min(agentBrowserViewport.height, Math.max(0, y))),
  };
}

export function keyInput(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}): AgentBrowserInput | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (browserKeys.has(event.key)) return { kind: "key", key: event.key as (typeof agentBrowserKeys)[number] };
  if (event.key.length === 1) return { kind: "text", text: event.key };
  return null;
}

function BrowserView({ conversationId, held, large }: { conversationId: string; held: boolean; large?: boolean }) {
  const { t } = useI18n();
  const frame = useBrowserFrame(conversationId);
  const { send, failed } = useBrowserInput(conversationId);
  const typed = useRef("");
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrolled = useRef(0);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
      if (scrollTimer.current) clearTimeout(scrollTimer.current);
    },
    [],
  );

  const flushText = () => {
    flushTimer.current = null;
    const text = typed.current;
    typed.current = "";
    if (text) void send({ kind: "text", text });
  };

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!held) return;
    event.currentTarget.focus();
    void send({ kind: "click", ...pointOnPage(event, event.currentTarget.getBoundingClientRect()) });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!held) return;
    const input = keyInput(event);
    if (!input) return;
    event.preventDefault();
    if (input.kind === "text") {
      typed.current += input.text;
      if (flushTimer.current) clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(flushText, 150);
      return;
    }
    if (flushTimer.current) {
      clearTimeout(flushTimer.current);
      flushText();
    }
    void send(input);
  };

  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!held) return;
    scrolled.current += event.deltaY;
    if (scrollTimer.current) return;
    scrollTimer.current = setTimeout(() => {
      scrollTimer.current = null;
      const dy = Math.max(-4000, Math.min(4000, Math.round(scrolled.current)));
      scrolled.current = 0;
      if (dy !== 0) void send({ kind: "scroll", dy });
    }, 120);
  };

  const data = frame.data;
  if (!data) {
    return (
      <div className={large ? "pa-browser-screen large empty" : "pa-browser-screen empty"}>
        {frame.isError ? t("personalAgent.browser.gone") : t("personalAgent.browser.loading")}
      </div>
    );
  }
  const site = siteOf(data.url);
  return (
    <>
      <div className="pa-browser-bar">
        <span className="pa-browser-site" title={data.url}>
          {site}
        </span>
      </div>
      <div
        className={`pa-browser-screen${large ? " large" : ""}${held ? " held" : ""}`}
        role={held ? "application" : "img"}
        aria-label={t("personalAgent.browser.view", { site })}
        tabIndex={held ? 0 : -1}
        onClick={onClick}
        onKeyDown={onKeyDown}
        onWheel={onWheel}
        data-el="agent-browser"
      >
        <img src={data.image} alt="" draggable={false} />
      </div>
      {failed ? (
        <p className="help err" role="alert">
          {t("personalAgent.browser.failed")}
        </p>
      ) : null}
    </>
  );
}

export function LiveBrowser({ conversationId, held }: { conversationId: string; held: boolean }) {
  const { t } = useI18n();
  const [large, setLarge] = useState(false);
  const { giveBack, givingBack } = useGiveBack(conversationId, () => setLarge(false));

  useEffect(() => {
    if (!large) return;
    const close = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !held) setLarge(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [large, held]);

  const status = (
    <div className={held ? "pa-browser-status held" : "pa-browser-status"}>
      <span className={held ? "pa-live" : "pa-live on"} aria-hidden="true" />
      {held ? t("personalAgent.browser.yours") : t("personalAgent.browser.live")}
      <button
        type="button"
        className="pa-browser-expand"
        onClick={() => setLarge((open) => !open)}
        aria-label={large ? t("personalAgent.browser.close") : t("personalAgent.browser.expand")}
        data-el="browser-expand"
      >
        {large ? (
          <XIcon size={14} weight="bold" aria-hidden="true" />
        ) : (
          <ArrowsOutSimpleIcon size={14} weight="bold" aria-hidden="true" />
        )}
      </button>
    </div>
  );

  const actions = held ? (
    <div className="pa-now-actions">
      <button
        type="button"
        className="btn sm p"
        disabled={givingBack}
        onClick={() => void giveBack()}
        data-el="give-back"
      >
        <ArrowUUpLeftIcon size={15} weight="bold" aria-hidden="true" />
        {t("personalAgent.browser.giveBack")}
      </button>
    </div>
  ) : null;

  return (
    <div className="pa-browser" data-el="live-browser">
      {status}
      {large ? null : <BrowserView conversationId={conversationId} held={held} />}
      {held ? <p className="pa-browser-hint">{t("personalAgent.browser.hint")}</p> : null}
      {large ? (
        <div className="pa-browser-overlay" role="dialog" aria-modal="true" aria-label={t("personalAgent.now.title")}>
          <div className="pa-browser-sheet">
            {status}
            <BrowserView conversationId={conversationId} held={held} large />
            {held ? <p className="pa-browser-hint">{t("personalAgent.browser.hint")}</p> : null}
            {actions}
          </div>
        </div>
      ) : null}
      {large ? null : actions}
    </div>
  );
}
