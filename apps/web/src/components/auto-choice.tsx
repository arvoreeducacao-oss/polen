import { SparkleIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import type { AutoDecision, ModelOption } from "@polen/shared";
import { explainAuto } from "../lib/auto-choice.ts";
import { useI18n } from "../lib/i18n.tsx";
import { useModels } from "../lib/queries.ts";
import { usePopover } from "../screens/work/shared/hooks.ts";
import { Floating } from "./floating.tsx";

const hoverCloseMs = 160;

export function AutoChoice({
  decision,
  model,
  usage,
  onRedo,
}: {
  decision: AutoDecision;
  model: string;
  usage: string;
  onRedo?: (model: ModelOption) => void;
}) {
  const { t } = useI18n();
  const models = useModels();
  const { open, setOpen, ref } = usePopover<HTMLSpanElement>();
  const [hovering, setHovering] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardId = useId();
  const explanation = explainAuto(decision, model, t);
  const shown = open || hovering;

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  const enter = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setHovering(true);
  };
  const leave = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setHovering(false), hoverCloseMs);
  };

  return (
    <span ref={ref} className="auto-choice" onMouseEnter={enter} onMouseLeave={leave}>
      <button
        type="button"
        className="auto-line"
        aria-expanded={open}
        aria-controls={shown ? cardId : undefined}
        onClick={() => setOpen((current) => !current)}
        onFocus={enter}
        onBlur={leave}
      >
        <SparkleIcon size={12} aria-hidden="true" />
        <span>{explanation.line}</span>
        <span aria-hidden="true">·</span>
        <span className="auto-kind">{explanation.kind}</span>
      </button>
      {shown ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="start"
          className="pop auto-card"
          id={cardId}
          role="dialog"
          label={explanation.title}
        >
          <div onMouseEnter={enter} onMouseLeave={leave}>
            <div className="auto-why">
              <div className="auto-title">
                <SparkleIcon size={13} className="accent" aria-hidden="true" />
                {explanation.title}
              </div>
              <p>{explanation.reason}</p>
              <p>{explanation.source}</p>
              {explanation.skipped ? <p>{explanation.skipped}</p> : null}
              {usage ? <div className="auto-usage">{usage}</div> : null}
            </div>
            {onRedo ? (
              <>
                <div className="auto-divider" />
                <div className="auto-label">{t("auto.redo")}</div>
                {(models.data?.models ?? []).map((option) => (
                  <button
                    key={`${option.connectionId}:${option.modelId}`}
                    type="button"
                    className="menu-row auto-row"
                    onClick={() => {
                      setOpen(false);
                      setHovering(false);
                      onRedo(option);
                    }}
                  >
                    <span className="auto-row-model">{option.label}</span>
                    <span className="faint">
                      {models.data?.connections.find((connection) => connection.id === option.connectionId)?.label}
                    </span>
                  </button>
                ))}
                <div className="auto-foot">{t("auto.staysAuto")}</div>
              </>
            ) : null}
          </div>
        </Floating>
      ) : null}
    </span>
  );
}
