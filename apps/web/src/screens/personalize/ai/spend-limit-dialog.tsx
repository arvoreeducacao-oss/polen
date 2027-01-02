import { CircleNotchIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../../components/icons.tsx";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { browserTimeZone, dollarsToMicros, microsToDollars, useSaveSpendLimits } from "../api.ts";

export function SpendLimitDialog({
  title,
  help,
  initialMicros,
  connectionId,
  onClose,
}: {
  title: string;
  help: string;
  initialMicros: number | null;
  connectionId: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const save = useSaveSpendLimits();
  const [value, setValue] = useState(microsToDollars(initialMicros));
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = (micros: number | null) =>
    save.mutate({ connection: { connectionId, micros }, timeZone: browserTimeZone() }, { onSuccess: () => onClose() });

  return (
    <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="spend-limit-title">
        <h2 className="h2" id="spend-limit-title">
          {title}
        </h2>
        <p className="sub2" style={{ margin: "4px 0 14px" }}>
          {help}
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit(dollarsToMicros(value));
          }}
        >
          <div className="row" style={{ gap: 8 }}>
            <div className="field num" style={{ width: 140 }}>
              <span className="faint">$</span>
              <input
                ref={input}
                inputMode="decimal"
                aria-label={title}
                value={value}
                placeholder="50"
                onChange={(event) => setValue(event.target.value)}
              />
            </div>
            <span className="faint" style={{ fontSize: 12.5 }}>
              {t("usage.perMonth")}
            </span>
          </div>
          {save.isError ? (
            <div className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t("prefs.saveFailed")}
            </div>
          ) : null}
          <div className="dialog-actions">
            {initialMicros !== null ? (
              <button type="button" className="btn g" disabled={save.isPending} onClick={() => submit(null)}>
                {t("usage.removeLimit")}
              </button>
            ) : null}
            <span className="sp" />
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={save.isPending}>
              {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("common.save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
