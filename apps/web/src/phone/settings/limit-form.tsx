import { useState, type FormEvent } from "react";
import type { UpdateSpendLimitsBody } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import {
  browserTimeZone,
  dollarsToMicros,
  microsToDollars,
  useSaveSpendLimits,
} from "../../screens/personalize/api.ts";
import { feel } from "../touch.ts";

export function LimitForm({
  label,
  initialMicros,
  body,
  onDone,
}: {
  label: string;
  initialMicros: number | null;
  body: (micros: number | null) => Omit<UpdateSpendLimitsBody, "timeZone">;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const save = useSaveSpendLimits();
  const [value, setValue] = useState(microsToDollars(initialMicros));
  const wanted = dollarsToMicros(value);
  const submit = (micros: number | null) =>
    save.mutate(
      { ...body(micros), timeZone: browserTimeZone() },
      {
        onSuccess: () => {
          feel("done");
          onDone();
        },
        onError: () => feel("wrong"),
      },
    );
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (wanted !== null) submit(wanted);
      }}
    >
      <label className="ph-field ph-money">
        <span aria-hidden="true">$</span>
        <input
          data-first-focus
          className="num"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          maxLength={12}
          aria-label={label}
          placeholder="50"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <span className="ph-faint">{t("usage.perMonth")}</span>
      </label>
      {save.isError ? (
        <p className="ph-error" role="alert">
          {t("prefs.saveFailed")}
        </p>
      ) : null}
      <button
        type="submit"
        className="ph-bt go full"
        disabled={wanted === null || wanted === initialMicros || save.isPending}
      >
        {t("common.save")}
      </button>
      {initialMicros === null ? null : (
        <button
          type="button"
          className="ph-bt full ph-limit-off"
          disabled={save.isPending}
          onClick={() => {
            feel("tap");
            submit(null);
          }}
        >
          {t("usage.removeLimit")}
        </button>
      )}
    </form>
  );
}
