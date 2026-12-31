import { CaretRightIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { feel } from "./touch.ts";

const settleMs = 900;
const wholeTime = /^\d{2}:\d{2}$/;

export function TimeRow({
  label,
  value,
  disabled,
  onSave,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onSave: (time: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const waiting = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(onSave);
  latest.current = onSave;
  const settle = useCallback(() => {
    window.clearTimeout(timer.current);
    const time = waiting.current;
    waiting.current = null;
    if (time === null) setDraft(null);
    else latest.current(time);
  }, []);
  useEffect(() => setDraft(null), [value]);
  useEffect(() => settle, [settle]);
  return (
    <label className="ph-item ph-item-slim ph-time" data-disabled={disabled ? true : undefined}>
      <span className="ph-grow ph-item-title ph-cut">{label}</span>
      <span className="ph-item-value num" aria-hidden="true">
        {draft ?? value}
      </span>
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
      <input
        type="time"
        value={draft ?? value}
        disabled={disabled}
        onClick={(event) => {
          feel("tap");
          try {
            event.currentTarget.showPicker();
          } catch {
            event.currentTarget.focus();
          }
        }}
        onChange={(event) => {
          const time = event.target.value;
          if (!wholeTime.test(time)) return;
          setDraft(time);
          waiting.current = time === value ? null : time;
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(settle, settleMs);
        }}
        onBlur={settle}
      />
    </label>
  );
}
