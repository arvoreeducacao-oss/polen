import { ArrowBendUpLeftIcon, XIcon } from "@phosphor-icons/react";
import { CopyIcon, SmileyIcon } from "../../components/icons.tsx";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { AgentBubble } from "@polen/shared";
import { EmojiPicker } from "../../components/emoji-picker.tsx";
import { quoteExcerpt } from "../../components/quote-excerpt.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { quickEmoji, type QuotedBubble } from "../../screens/agents/personal/agent-bubble.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";

function walkButtons(event: KeyboardEvent<HTMLElement>): void {
  const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  const at = buttons.findIndex((button) => button === document.activeElement);
  event.preventDefault();
  buttons[(at + step + buttons.length) % buttons.length]?.focus();
}

function ReactionBar({
  value,
  onPick,
  onMore,
}: {
  value: string | null;
  onPick: (emoji: string) => void;
  onMore: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      className="ph-reactions"
      role="toolbar"
      aria-label={t("personalAgent.bubble.react")}
      onKeyDown={walkButtons}
      data-el="bubble-reactions"
    >
      {quickEmoji.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="pa-emoji"
          aria-label={t("personalAgent.bubble.reactWith", { emoji })}
          aria-pressed={value === emoji}
          onClick={() => onPick(emoji)}
        >
          {emoji}
        </button>
      ))}
      <button type="button" aria-label={t("personalAgent.bubble.more")} aria-haspopup="dialog" onClick={onMore}>
        <SmileyIcon size={26} weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}

export function HeardBubble({
  bubble,
  time,
  reaction,
  onReact,
  onReply,
  children,
}: {
  bubble: AgentBubble;
  time: string;
  reaction: string | null;
  onReact: (emoji: string | null) => void;
  onReply: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<HeldRow | null>(null);
  const [picking, setPicking] = useState(false);
  const touch = useRowTouch({ onHold: (row) => setHeld(heldRowOf(row)), onSwipe: onReply, only: "right" });
  const react = (emoji: string) => {
    feel("pick");
    onReact(emoji === reaction ? null : emoji);
  };
  const copy = () => {
    void navigator.clipboard.writeText(bubble.text).then(
      () => {
        feel("done");
        showToast({ text: t("common.copied") });
      },
      () => feel("wrong"),
    );
  };
  return (
    <div className={reaction ? "ph-heard reacted" : "ph-heard"} data-el="agent-bubble">
      <ArrowBendUpLeftIcon size={20} weight="bold" className="ph-heard-reply" aria-hidden="true" />
      <div ref={root} className="ph-heard-bubble" {...touch}>
        {children}
      </div>
      <button
        type="button"
        className="sr-only"
        aria-haspopup="menu"
        onClick={() => {
          if (root.current) setHeld(heldRowOf(root.current));
        }}
      >
        {t("personalAgent.bubble.actions")}
      </button>
      {reaction ? (
        <button
          type="button"
          className="ph-heard-reaction pa-emoji"
          aria-label={t("personalAgent.bubble.takeBack", { emoji: reaction })}
          onClick={() => {
            feel("tap");
            onReact(null);
          }}
          data-el="person-reaction"
        >
          <span>{reaction}</span>
        </button>
      ) : null}
      {held ? (
        <ItemMenu
          label={t("personalAgent.bubble.actions")}
          note={time}
          className="ph-heard-layer"
          row={held}
          lifted={
            <div className="ph-thread">
              <div className="ph-heard">
                <div className="ph-heard-bubble">{children}</div>
              </div>
            </div>
          }
          bar={(close) => (
            <ReactionBar
              value={reaction}
              onPick={(emoji) => {
                close();
                react(emoji);
              }}
              onMore={() => {
                feel("tap");
                close();
                setPicking(true);
              }}
            />
          )}
          entries={[
            { id: "reply", icon: ArrowBendUpLeftIcon, label: t("personalAgent.bubble.reply"), onSelect: onReply },
            { id: "copy", icon: CopyIcon, label: t("personalAgent.bubble.copy"), onSelect: copy },
          ]}
          onClose={() => setHeld(null)}
        />
      ) : null}
      {picking ? (
        <Sheet title={t("personalAgent.bubble.react")} className="ph-emoji-sheet" onClose={() => setPicking(false)}>
          {(close) => (
            <EmojiPicker
              value={reaction ?? undefined}
              onPick={(emoji) => {
                close();
                react(emoji);
              }}
            />
          )}
        </Sheet>
      ) : null}
    </div>
  );
}

export function Quoting({ quote, onClear }: { quote: QuotedBubble; onClear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="ph-quoting" data-el="replying-to">
      <ArrowBendUpLeftIcon size={18} weight="bold" aria-hidden="true" />
      <div className="ph-grow">
        <b>{t("personalAgent.bubble.replyingTo")}</b>
        <span className="ph-cut">{quoteExcerpt(quote.text)}</span>
      </div>
      <button
        type="button"
        className="ph-hit"
        aria-label={t("personalAgent.bubble.cancelReply")}
        onClick={() => {
          feel("tap");
          onClear();
        }}
      >
        <XIcon size={16} weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}
