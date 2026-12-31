import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import type { AgentBrowserInput } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { keyInput } from "../../screens/agents/personal/live-browser.tsx";
import { typedInputs, typingMark } from "./typed-change.ts";

const typingMs = 150;

export function usePageKeyboard(say: (input: AgentBrowserInput) => void) {
  const box = useRef<HTMLInputElement>(null);
  const sent = useRef(typingMark);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const start = () => {
    sent.current = typingMark;
    if (box.current) box.current.value = typingMark;
  };
  const flush = () => {
    window.clearTimeout(timer.current);
    const element = box.current;
    if (!element) return;
    for (const input of typedInputs(sent.current, element.value)) say(input);
    sent.current = element.value;
    if (element.value === "") start();
  };
  return {
    box,
    open: () => box.current?.focus({ preventScroll: true }),
    flush: () => {
      flush();
      start();
    },
    later: () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, typingMs);
    },
  };
}

export function PageKeyboard({
  box,
  onType,
  onKey,
}: {
  box: RefObject<HTMLInputElement | null>;
  onType: () => void;
  onKey: (input: AgentBrowserInput) => void;
}) {
  const { t } = useI18n();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Backspace") return;
    const input = keyInput(event);
    if (input?.kind !== "key") return;
    event.preventDefault();
    event.stopPropagation();
    onKey(input);
  };
  return (
    <input
      ref={box}
      type="text"
      className="ph-control-keys"
      defaultValue={typingMark}
      aria-label={t("phoneScreens.agent.live.typing")}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="enter"
      onInput={onType}
      onKeyDown={onKeyDown}
    />
  );
}
