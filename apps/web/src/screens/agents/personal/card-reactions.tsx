import { XIcon } from "@phosphor-icons/react";
import { ClockIcon, ThumbsUpIcon } from "../../../components/icons.tsx";
import { useEffect, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type { AgentCardReaction } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";

const reactions: { reaction: AgentCardReaction; label: MessageKey; icon: (size: number) => ReactNode }[] = [
  { reaction: "ok", label: "personalAgent.react.ok", icon: (size) => <ThumbsUpIcon size={size} weight="fill" /> },
  { reaction: "later", label: "personalAgent.react.later", icon: (size) => <ClockIcon size={size} weight="bold" /> },
  { reaction: "no", label: "personalAgent.react.no", icon: (size) => <XIcon size={size} weight="bold" /> },
];

const longPressMs = 450;
const longPressSlack = 10;

export function CardReactions({
  big,
  disabled,
  onReact,
}: {
  big: boolean;
  disabled: boolean;
  onReact: (reaction: AgentCardReaction) => void;
}) {
  const { t } = useI18n();
  const size = big ? 22 : 17;
  return (
    <div
      className={big ? "pa-react pa-react-big" : "pa-react"}
      role="toolbar"
      aria-label={t("personalAgent.react.label")}
      data-el="card-reactions"
    >
      {reactions.map((item) => (
        <button
          key={item.reaction}
          type="button"
          className={`pa-react-b k-${item.reaction}`}
          aria-label={t(item.label)}
          title={big ? undefined : t(item.label)}
          disabled={disabled}
          onClick={() => onReact(item.reaction)}
          data-el={`react-${item.reaction}`}
        >
          {item.icon(size)}
          {big ? <span className="pa-react-l">{t(item.label)}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressing = useRef(false);
  const from = useRef({ x: 0, y: 0 });
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);
  return {
    onPointerDown: (event: PointerEvent) => {
      pressing.current = false;
      if (event.pointerType !== "touch") return;
      if (event.target instanceof Element && event.target.closest("button, input, a, label")) return;
      cancel();
      pressing.current = true;
      from.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        timer.current = null;
        onLongPress();
      }, longPressMs);
    },
    onPointerMove: (event: PointerEvent) => {
      const moved = Math.hypot(event.clientX - from.current.x, event.clientY - from.current.y);
      if (moved > longPressSlack) cancel();
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent) => {
      if (pressing.current) event.preventDefault();
    },
  };
}

export function ReactedBadge({ reaction }: { reaction: AgentCardReaction }) {
  const item = reactions.find((candidate) => candidate.reaction === reaction);
  if (!item) return null;
  return (
    <span className={`pa-reacted k-${reaction}`} aria-hidden="true">
      {item.icon(13)}
    </span>
  );
}
