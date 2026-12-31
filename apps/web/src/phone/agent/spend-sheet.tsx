import { useId, useState, type FormEvent } from "react";
import { maxAgentCapMicros, type PersonalAgentState } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useUpdateAgent } from "../../screens/agents/personal/api.ts";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { spendShare, spendText } from "./settings-text.ts";

const dollar = 1_000_000;
const highestCap = maxAgentCapMicros / dollar;

export function SpendSheet({
  agent,
  offline,
  onClose,
}: {
  agent: PersonalAgentState;
  offline: boolean;
  onClose: () => void;
}) {
  const { t, locale, number } = useI18n();
  const update = useUpdateAgent();
  const noteId = useId();
  const saved = String(Math.round(agent.capMicros / dollar));
  const [cap, setCap] = useState(saved);
  const value = Number(cap);
  const valid = value >= 1 && value <= highestCap;
  const changed = cap !== saved;
  const ready = valid && changed && !offline && !update.isPending;
  const submit = (event: FormEvent, close: () => void) => {
    event.preventDefault();
    if (!ready) return;
    update.mutate(
      { capMicros: value * dollar },
      {
        onSuccess: () => {
          feel("done");
          close();
        },
        onError: () => feel("wrong"),
      },
    );
  };
  return (
    <Sheet title={t("personalAgent.settings.spend")} keeps={changed && !update.isSuccess} onClose={onClose}>
      {(close) => (
        <form onSubmit={(event) => submit(event, close)}>
          <p className="ph-spend-text num">{t("personalAgent.settings.spendOf", spendText(agent, locale))}</p>
          <div className="ph-meter" data-full={agent.overCap ? true : undefined} aria-hidden="true">
            <span style={{ width: `${spendShare(agent)}%` }} />
          </div>
          <label className="ph-page-group" htmlFor={`${noteId}-cap`}>
            {t("personalAgent.settings.cap")}
          </label>
          <input
            id={`${noteId}-cap`}
            className="ph-field num"
            type="text"
            inputMode="numeric"
            enterKeyHint="done"
            autoComplete="off"
            maxLength={String(highestCap).length}
            value={cap}
            aria-describedby={noteId}
            aria-invalid={cap !== "" && !valid}
            onChange={(event) => setCap(event.target.value.replace(/\D/g, ""))}
          />
          <p id={noteId} className="ph-page-foot">
            {cap === "" || valid
              ? t("phoneScreens.agent.settings.capHelp")
              : t("phoneScreens.agent.settings.capRange", { most: number(highestCap) })}
          </p>
          {update.isError ? (
            <p className="ph-error" role="alert">
              {t("personalAgent.settings.saveFailed")}
            </p>
          ) : null}
          <button type="submit" className="ph-bt go full" disabled={!ready} data-el="cap-save">
            {t("personalAgent.settings.capSave")}
          </button>
        </form>
      )}
    </Sheet>
  );
}
