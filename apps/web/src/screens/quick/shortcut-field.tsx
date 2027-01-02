import { CircleNotchIcon } from "@phosphor-icons/react";
import { CheckCircleIcon, KeyboardIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useEffect, useRef, useState } from "react";
import { readShortcutKeys, shortcutLabel } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import type { KeyboardPlatform } from "../../lib/keyboard.ts";
import { useSavePreferences } from "../../lib/queries.ts";
import "./quick.css";

const savedNoticeMs = 3000;

export function QuickAskShortcutField({ value, platform }: { value: string; platform: KeyboardPlatform }) {
  const { t } = useI18n();
  const save = useSavePreferences();
  const [recording, setRecording] = useState(false);
  const [held, setHeld] = useState("");
  const [needsModifier, setNeedsModifier] = useState(false);
  const recorder = useRef<HTMLButtonElement>(null);
  const { isSuccess, reset } = save;

  useEffect(() => {
    if (recording) recorder.current?.focus();
  }, [recording]);

  useEffect(() => {
    if (!isSuccess) return;
    const timer = setTimeout(reset, savedNoticeMs);
    return () => clearTimeout(timer);
  }, [isSuccess, reset]);

  const stopRecording = () => {
    setRecording(false);
    setHeld("");
  };

  const store = (accelerator: string) => {
    stopRecording();
    setNeedsModifier(false);
    if (accelerator !== value) save.mutate({ quickAskShortcut: accelerator });
  };

  const taken = save.error instanceof ApiError && save.error.code === "shortcut_taken";

  return (
    <div className="quick-shortcut">
      <div className="row quick-shortcut-row">
        {recording ? (
          <button
            ref={recorder}
            type="button"
            className="quick-shortcut-keys recording"
            aria-live="polite"
            onBlur={stopRecording}
            onKeyUp={(event) => setHeld(readShortcutKeys(event, platform).held)}
            onKeyDown={(event) => {
              if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) return;
              event.preventDefault();
              event.stopPropagation();
              if (event.key === "Escape") {
                stopRecording();
                return;
              }
              const pressed = readShortcutKeys(event, platform);
              setHeld(pressed.held);
              setNeedsModifier(pressed.needsModifier);
              if (pressed.accelerator) store(pressed.accelerator);
            }}
          >
            {held || t("quick.settings.record")}
          </button>
        ) : (
          <span className={`quick-shortcut-keys${value ? "" : " off"}`}>
            <KeyboardIcon size={14} aria-hidden="true" />
            {value ? shortcutLabel(value, platform) : t("quick.settings.off")}
          </span>
        )}
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            if (!save.isIdle) save.reset();
            setNeedsModifier(false);
            setRecording(true);
          }}
          disabled={recording || save.isPending}
        >
          {t("quick.settings.change")}
        </button>
        {value ? (
          <button type="button" className="btn sm g" onClick={() => store("")} disabled={save.isPending}>
            {t("quick.settings.turnOff")}
          </button>
        ) : null}
        {save.isPending ? <CircleNotchIcon size={14} className="spin faint" aria-hidden="true" /> : null}
        <span role="status" className="quick-shortcut-status">
          {save.isSuccess ? (
            <>
              <CheckCircleIcon size={14} className="accent" aria-hidden="true" />
              {t("quick.settings.saved")}
            </>
          ) : null}
        </span>
      </div>
      {recording && needsModifier ? (
        <div className="help">
          {t(platform === "mac" ? "quick.settings.needsModifierMac" : "quick.settings.needsModifierOther")}
        </div>
      ) : null}
      {save.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} aria-hidden="true" />
          {t(taken ? "quick.settings.taken" : "quick.settings.failed")}
        </div>
      ) : null}
    </div>
  );
}
