import { CircleNotchIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../components/icons.tsx";
import { useId, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { maxAgentDescriptionChars } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { Dialog } from "../company/ui.tsx";
import { useCreateAgent } from "./api.ts";
import { capMicrosFrom, isAgentSlug, maxDailyCapDollars, slugFromName } from "./model.ts";

const defaultCapDollars = "20";

export function NewAgentDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const titleId = useId();
  const create = useCreateAgent();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [cap, setCap] = useState(defaultCapDollars);
  const shownSlug = slugTouched ? slug : slugFromName(name);
  const capMicros = capMicrosFrom(cap);
  const slugValid = isAgentSlug(shownSlug);
  const ready = name.trim().length > 0 && slugValid && capMicros !== null && !create.isPending;
  const failure =
    create.error instanceof ApiError && create.error.code === "slug_taken"
      ? t("agents.create.slugTaken")
      : create.error instanceof ApiError && create.error.code === "unavailable"
        ? t("agents.create.unavailable")
        : create.error
          ? t("prefs.saveFailed")
          : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || capMicros === null) return;
    create.mutate(
      { slug: shownSlug, name: name.trim(), description: description.trim(), dailyCapMicros: capMicros },
      {
        onSuccess: (agent) => {
          onClose();
          navigate(`/agents/${agent.slug}`);
        },
      },
    );
  };

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.new")}
      </h2>
      <p className="sub2 co-dialog-sub">{t("agents.create.help")}</p>
      <form onSubmit={submit}>
        <label className="co-label">
          <span className="lbl">{t("agents.create.name")}</span>
          <input
            className="field"
            value={name}
            maxLength={120}
            autoFocus
            placeholder={t("agents.create.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="co-label">
          <span className="lbl">{t("agents.create.slug")}</span>
          <input
            className={`field mono${shownSlug && !slugValid ? " err" : ""}`}
            value={shownSlug}
            maxLength={40}
            aria-describedby={`${titleId}-slug`}
            onChange={(event) => {
              setSlugTouched(true);
              setSlug(event.target.value.toLowerCase());
            }}
          />
          <span className={`help${shownSlug && !slugValid ? " err" : ""}`} id={`${titleId}-slug`}>
            {shownSlug && !slugValid ? t("agents.create.slugInvalid") : t("agents.create.slugHelp")}
          </span>
        </label>
        <label className="co-label">
          <span className="lbl">{t("agents.create.description")}</span>
          <input
            className="field"
            value={description}
            maxLength={maxAgentDescriptionChars}
            placeholder={t("agents.create.descriptionPlaceholder")}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label className="co-label">
          <span className="lbl">{t("agents.history.cap")}</span>
          <input
            className={`field ag-cap-input${capMicros === null ? " err" : ""}`}
            value={cap}
            inputMode="decimal"
            onChange={(event) => setCap(event.target.value)}
          />
          <span className={`help${capMicros === null ? " err" : ""}`}>
            {capMicros === null
              ? t("agents.history.capInvalid", { max: maxDailyCapDollars })
              : t("agents.history.capHelp")}
          </span>
        </label>
        {failure ? (
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {failure}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!ready}>
            {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("agents.create.confirm")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
