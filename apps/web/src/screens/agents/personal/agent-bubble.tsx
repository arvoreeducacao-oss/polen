import { ArrowBendUpLeftIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { CopyIcon, SmileyIcon } from "../../../components/icons.tsx";
import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { AgentBubble as Bubble, MessageQuote } from "@polen/shared";
import { EmojiPicker } from "../../../components/emoji-picker.tsx";
import { Floating } from "../../../components/floating.tsx";
import { MenuRow } from "../../../components/pointer-menu.tsx";
import { useDismiss } from "../../../components/presence.ts";
import { quoteExcerpt } from "../../../components/quote-excerpt.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { useLongPress } from "./card-reactions.tsx";

export type QuotedBubble = MessageQuote & { text: string };

export const quickEmoji = ["👍", "❤️", "✅", "😂", "🙏"];

type Spot = { left: number; top: number; width: number; height: number };

const spotRoom = { top: 72, bottom: 150 };

function spotOf(element: HTMLElement): Spot {
  const rect = element.getBoundingClientRect();
  const top = Math.max(rect.top, spotRoom.top);
  const bottom = Math.max(top, Math.min(rect.bottom, window.innerHeight - spotRoom.bottom));
  return { left: rect.left, top, width: rect.width, height: bottom - top };
}

function walkButtons(event: KeyboardEvent<HTMLElement>): void {
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  const at = buttons.findIndex((button) => button === document.activeElement);
  if (at < 0) return;
  event.preventDefault();
  buttons[(at + step + buttons.length) % buttons.length]?.focus();
}

function QuickEmoji({ value, onPick }: { value: string | null; onPick: (emoji: string) => void }) {
  const { t } = useI18n();
  return quickEmoji.map((emoji) => (
    <button
      key={emoji}
      type="button"
      className="pa-emoji-b pa-emoji"
      aria-label={t("personalAgent.bubble.reactWith", { emoji })}
      aria-pressed={value === emoji}
      onClick={() => onPick(emoji)}
    >
      {emoji}
    </button>
  ));
}

export function AgentBubble({
  bubble,
  reaction,
  onReact,
  onReply,
  children,
}: {
  bubble: Bubble;
  reaction: string | null;
  onReact: (emoji: string | null) => void;
  onReply: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const spotRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [picking, setPicking] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const closePicker = useCallback(() => setPicking(false), []);
  const closeSheet = useCallback(() => {
    setSpot(null);
    setPicking(false);
  }, []);
  useDismiss(picking && !spot, bar, closePicker);
  useDismiss(spot !== null, sheet, closeSheet);
  const openSheet = () => {
    if (root.current) setSpot(spotOf(root.current));
  };
  const press = useLongPress(openSheet);
  const react = (emoji: string) => {
    closeSheet();
    onReact(emoji === reaction ? null : emoji);
  };
  const reply = () => {
    closeSheet();
    onReply();
  };
  const copy = () => {
    closeSheet();
    void navigator.clipboard.writeText(bubble.text).catch(() => undefined);
  };
  const open = near || picking;
  return (
    <div
      ref={root}
      className={`pa-b${open ? " near" : ""}${reaction ? " reacted" : ""}`}
      onPointerEnter={(event) => setNear(event.pointerType !== "touch")}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setNear(false);
        press.onPointerLeave();
      }}
      onPointerDown={press.onPointerDown}
      onPointerMove={press.onPointerMove}
      onPointerUp={press.onPointerUp}
      onPointerCancel={press.onPointerCancel}
      onContextMenu={press.onContextMenu}
      data-el="agent-bubble"
    >
      {children}
      <div
        ref={bar}
        className="pa-b-bar"
        role="toolbar"
        aria-label={t("personalAgent.bubble.actions")}
        onKeyDown={walkButtons}
        onFocus={() => setNear(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setNear(false);
        }}
      >
        {open ? <QuickEmoji value={reaction} onPick={react} /> : null}
        <button
          key="more"
          type="button"
          className="pa-emoji-b"
          aria-label={t("personalAgent.bubble.react")}
          title={t("personalAgent.bubble.react")}
          aria-expanded={picking}
          onClick={() => setPicking((current) => !current)}
          data-el="bubble-react"
        >
          <SmileyIcon size={18} weight="bold" aria-hidden="true" />
        </button>
        {open ? (
          <button type="button" className="pa-b-reply" onClick={reply} data-el="bubble-reply">
            <ArrowBendUpLeftIcon size={16} weight="bold" aria-hidden="true" />
            {t("personalAgent.bubble.reply")}
          </button>
        ) : null}
        {picking && !spot ? (
          <Floating anchor={bar} side="bottom" align="start" offset={6} className="pa-b-picker">
            <EmojiPicker value={reaction ?? undefined} autoFocus onPick={react} />
          </Floating>
        ) : null}
      </div>
      {reaction ? (
        <button
          type="button"
          className="pa-b-reaction pa-emoji"
          aria-label={t("personalAgent.bubble.takeBack", { emoji: reaction })}
          title={t("personalAgent.bubble.takeBack", { emoji: reaction })}
          onClick={() => onReact(null)}
          data-el="person-reaction"
        >
          {reaction}
        </button>
      ) : null}
      {spot
        ? createPortal(
            <div ref={sheet} role="dialog" aria-modal="true" aria-label={t("personalAgent.bubble.actions")}>
              <button type="button" className="pa-b-scrim" aria-label={t("common.close")} onClick={closeSheet} />
              <div ref={spotRef} className="pa-b-spot" style={spot} />
              {picking ? (
                <div className="pa-b-picker pa-b-picker-sheet">
                  <EmojiPicker value={reaction ?? undefined} onPick={react} />
                </div>
              ) : (
                <>
                  <Floating anchor={spotRef} side="top" align="start" offset={10} className="pa-b-pill">
                    <QuickEmoji value={reaction} onPick={react} />
                    <button
                      type="button"
                      className="pa-emoji-b plus"
                      aria-label={t("personalAgent.bubble.more")}
                      onClick={() => setPicking(true)}
                      data-el="bubble-more"
                    >
                      <PlusIcon size={20} weight="bold" aria-hidden="true" />
                    </button>
                  </Floating>
                  <Floating
                    anchor={spotRef}
                    side="bottom"
                    align="start"
                    offset={10}
                    className="pop pa-b-menu"
                    role="menu"
                  >
                    <MenuRow Icon={ArrowBendUpLeftIcon} label={t("personalAgent.bubble.reply")} onClick={reply} />
                    <MenuRow Icon={CopyIcon} label={t("personalAgent.bubble.copy")} onClick={copy} />
                  </Floating>
                </>
              )}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function ReplyingTo({ quote, onClear }: { quote: QuotedBubble; onClear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="pa-quoting" data-el="replying-to">
      <ArrowBendUpLeftIcon size={16} weight="bold" aria-hidden="true" />
      <div className="pa-quoting-text">
        <b>{t("personalAgent.bubble.replyingTo")}</b>
        <span>{quoteExcerpt(quote.text)}</span>
      </div>
      <button type="button" className="ib" aria-label={t("personalAgent.bubble.cancelReply")} onClick={onClear}>
        <XIcon size={14} weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}
