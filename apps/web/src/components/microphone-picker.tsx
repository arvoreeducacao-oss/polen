import { CaretDownIcon, CaretUpIcon, CheckIcon } from "@phosphor-icons/react";
import { GearSixIcon, MicrophoneIcon, WarningIcon } from "./icons.tsx";
import { Link } from "react-router";
import { useI18n } from "../lib/i18n.tsx";
import { useMicrophones, type MicrophoneState } from "../lib/use-microphones.ts";
import { usePopover } from "../screens/work/shared/hooks.ts";
import type { RefObject } from "react";
import { Floating } from "./floating.tsx";

export function microphoneName(state: MicrophoneState, fallback: string): string {
  const chosen = state.options.find((option) => option.deviceId === state.chosenId);
  return chosen?.label || fallback;
}

function MicrophoneMenu({
  state,
  side,
  anchor,
  onDone,
}: {
  state: MicrophoneState;
  side: "top" | "bottom";
  anchor: RefObject<HTMLElement | null>;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const pick = (option: MicrophoneState["options"][number] | null) => {
    state.choose(option);
    onDone();
  };
  return (
    <Floating
      anchor={anchor}
      side={side}
      align="end"
      offset={6}
      className="pop artifact-menu mic-menu"
      role="menu"
      label={t("work.mic.title")}
    >
      <div className="mic-menu-head">{t("work.mic.title")}</div>
      {state.missing && state.saved ? (
        <div className="mic-menu-note" role="status">
          <WarningIcon size={14} aria-hidden="true" />
          <span>{t("work.mic.missing", { name: state.saved.label || t("work.mic.saved") })}</span>
        </div>
      ) : null}
      <button
        type="button"
        className={`menu-row${state.chosenId === null ? " on" : ""}`}
        role="menuitemradio"
        aria-checked={state.chosenId === null}
        onClick={() => pick(null)}
      >
        {state.chosenId === null ? <CheckIcon size={14} className="menu-check" /> : null}
        <span className="mic-menu-text">
          {t("work.mic.default")}
          {state.defaultName ? <span className="mic-menu-sub">{state.defaultName}</span> : null}
        </span>
      </button>
      {state.options.map((option, index) => {
        const chosen = !state.hidden && option.deviceId === state.chosenId;
        return (
          <button
            key={option.deviceId || index}
            type="button"
            className={`menu-row${chosen ? " on" : ""}`}
            role="menuitemradio"
            aria-checked={chosen}
            disabled={state.hidden}
            onClick={() => pick(option)}
          >
            {chosen ? <CheckIcon size={14} className="menu-check" /> : null}
            <span className="mic-menu-text">{option.label || t("work.mic.numbered", { number: index + 1 })}</span>
          </button>
        );
      })}
      {state.loaded && state.options.length === 0 ? <p className="mic-menu-why">{t("work.mic.none")}</p> : null}
      {state.hidden ? (
        <>
          <div className="divider" />
          <p className="mic-menu-why">{t(state.revealFailed ? "work.mic.revealFailed" : "work.mic.hiddenHelp")}</p>
          <button type="button" className="btn sm mic-menu-reveal" onClick={() => void state.reveal()}>
            <MicrophoneIcon size={14} />
            {t("work.mic.reveal")}
          </button>
        </>
      ) : null}
      <div className="divider" />
      <Link className="menu-row" role="menuitem" to="/settings/general" onClick={onDone}>
        <GearSixIcon size={14} className="menu-icon" />
        {t("work.mic.settings")}
      </Link>
    </Floating>
  );
}

export function MicrophonePicker({ variant, disabled = false }: { variant: "caret" | "button"; disabled?: boolean }) {
  const { t } = useI18n();
  const state = useMicrophones();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  if (!state.supported) return null;
  const name = microphoneName(state, t("work.mic.default"));
  return (
    <div className="pop-anchor" ref={ref}>
      {variant === "caret" ? (
        <button
          type="button"
          className="cbtn mic-caret"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t("work.mic.chooseShort")}
          title={t("work.mic.choose", { name })}
          disabled={disabled}
          onClick={() => setOpen((value) => !value)}
        >
          <CaretUpIcon size={11} weight="bold" />
        </button>
      ) : (
        <button
          type="button"
          className="btn sm voice-pick mic-pick"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t("work.mic.choose", { name })}
          title={disabled ? t("work.mic.afterCall") : t("work.mic.choose", { name })}
          disabled={disabled}
          onClick={() => setOpen((value) => !value)}
        >
          <MicrophoneIcon size={15} />
          <span className="mic-pick-name">{name}</span>
          <CaretDownIcon size={12} />
        </button>
      )}
      {open ? (
        <MicrophoneMenu
          state={state}
          side={variant === "caret" ? "top" : "bottom"}
          anchor={ref}
          onDone={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
