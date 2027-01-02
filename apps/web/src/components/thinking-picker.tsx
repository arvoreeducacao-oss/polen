import { CaretDownIcon } from "@phosphor-icons/react";
import { BrainIcon, SparkleIcon } from "./icons.tsx";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { thinkingHintKey, thinkingLevelKey, type ThinkingLevel } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";
import { Floating } from "./floating.tsx";
import { useDismiss, usePresence } from "./presence.ts";

export type ThinkingChoice = ThinkingLevel | null;

export function thinkingChoices(levels: readonly ThinkingLevel[]): ThinkingChoice[] {
  return [null, ...levels];
}

export function choiceIndex(choices: readonly ThinkingChoice[], value: ThinkingChoice): number {
  return Math.max(0, choices.indexOf(value));
}

export function steppedChoice(
  choices: readonly ThinkingChoice[],
  value: ThinkingChoice,
  key: string,
): ThinkingChoice | undefined {
  const index = choiceIndex(choices, value);
  const last = choices.length - 1;
  const next =
    key === "ArrowRight" || key === "ArrowUp"
      ? Math.min(last, index + 1)
      : key === "ArrowLeft" || key === "ArrowDown"
        ? Math.max(0, index - 1)
        : key === "Home"
          ? 0
          : key === "End"
            ? last
            : null;
  if (next === null) return undefined;
  return choices[next];
}

export function pointedIndex(fraction: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.floor(fraction * count)));
}

export function knobFraction(fraction: number, count: number): number {
  const edge = 0.5 / count;
  return Math.min(1 - edge, Math.max(edge, fraction));
}

function choiceKey(choice: ThinkingChoice): string {
  return choice ?? "auto";
}

export function ThinkingTrack({
  levels,
  value,
  onChange,
  heading,
}: {
  levels: readonly ThinkingLevel[];
  value: ThinkingChoice;
  onChange: (next: ThinkingChoice) => void;
  heading?: boolean;
}) {
  const { t } = useI18n();
  const choices = thinkingChoices(levels);
  const [drag, setDrag] = useState<number | null>(null);
  const index = drag === null ? choiceIndex(choices, value) : pointedIndex(drag, choices.length);
  const group = useRef<HTMLDivElement>(null);
  const trackStyle = {
    "--count": choices.length,
    "--i": index,
    ...(drag === null ? {} : { "--thinking-center": `${knobFraction(drag, choices.length) * 100}%` }),
  } as CSSProperties;
  const rollStyle = { "--i": index } as CSSProperties;

  const focusChoice = (choice: ThinkingChoice) => {
    requestAnimationFrame(() => {
      group.current?.querySelector<HTMLButtonElement>(`[data-choice="${choiceKey(choice)}"]`)?.focus();
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = steppedChoice(choices, value, event.key);
    if (next === undefined) return;
    event.preventDefault();
    onChange(next);
    focusChoice(next);
  };

  const fractionAt = (clientX: number): number => {
    const rect = group.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return (clientX - rect.left) / rect.width;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag(fractionAt(event.clientX));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    setDrag(fractionAt(event.clientX));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const next = choices[pointedIndex(fractionAt(event.clientX), choices.length)] ?? null;
    setDrag(null);
    if (next !== value) onChange(next);
    focusChoice(next);
  };

  return (
    <div className="thinking">
      <div className="thinking-head">
        <BrainIcon size={heading ? 20 : 15} weight="bold" />
        <span>{t("composer.thinking")}</span>
      </div>
      <div className="thinking-name" aria-hidden="true">
        <span className="thinking-roll" style={rollStyle}>
          {choices.map((choice) => (
            <span key={choiceKey(choice)}>{t(thinkingLevelKey(choice))}</span>
          ))}
        </span>
      </div>
      <div className="thinking-hint" aria-live="polite">
        <span className="thinking-roll" style={rollStyle} aria-hidden="true">
          {choices.map((choice) => (
            <span key={choiceKey(choice)}>{t(thinkingHintKey(choice))}</span>
          ))}
        </span>
        <span className="sr-only">{t(thinkingHintKey(value))}</span>
      </div>
      <div
        ref={group}
        className={`thinking-track${drag === null ? "" : " held"}`}
        style={trackStyle}
        role="radiogroup"
        aria-label={t("composer.thinking")}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        <div className="thinking-rail" aria-hidden="true">
          <span className="thinking-fill" />
          {choices.map((choice, position) => (
            <span
              key={choiceKey(choice)}
              className={`thinking-stop${position < index ? " in" : ""}`}
              style={{ "--s": position } as CSSProperties}
            />
          ))}
        </div>
        <span className="thinking-knob" aria-hidden="true" />
        <div className="thinking-options">
          {choices.map((choice) => {
            const checked = choice === choices[choiceIndex(choices, value)];
            return (
              <button
                key={choiceKey(choice)}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                data-choice={choiceKey(choice)}
                className={choice === choices[index] ? "on" : undefined}
                onClick={(event) => {
                  if (event.detail === 0) onChange(choice);
                }}
              >
                {choice === null ? <SparkleIcon size={12} weight="fill" /> : null}
                {t(thinkingLevelKey(choice))}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ThinkingChip({
  levels,
  value,
  onChange,
}: {
  levels: readonly ThinkingLevel[];
  value: ThinkingChoice;
  onChange: (next: ThinkingChoice) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = usePresence(open);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, root, close);
  const chip = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      pop.current?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const onPopKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    setOpen(false);
    chip.current?.focus();
  };
  const label = value ? t(thinkingLevelKey(value)) : t("composer.thinking");

  return (
    <div ref={root} className="thinking-chip-wrap">
      <button
        ref={chip}
        className={`cbtn thinking-chip${open ? " open" : ""}`}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${t("composer.thinking")}: ${t(thinkingLevelKey(value))}`}
        onClick={() => setOpen((current) => !current)}
      >
        <BrainIcon size={16} weight="bold" />
        <span key={label} className="thinking-chip-label">
          {label}
        </span>
        <CaretDownIcon size={12} weight="bold" className="thinking-chip-caret" />
      </button>
      {menu.mounted ? (
        <Floating
          anchor={root}
          side="top"
          align="start"
          offset={8}
          className="pop thinking-pop"
          state={menu.state}
          role="dialog"
          label={t("composer.thinking")}
        >
          <div ref={pop} onKeyDown={onPopKeyDown}>
            <ThinkingTrack levels={levels} value={value} onChange={onChange} />
          </div>
        </Floating>
      ) : null}
    </div>
  );
}
