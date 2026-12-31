import { useState } from "react";
import { widgetSizes, type WidgetPart, type WidgetSize, type WidgetView } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";
import { WidgetFace } from "./widget-face.tsx";
import { WidgetOnPhone, type WidgetPlace } from "./widget-on-phone.tsx";
import "./widgets.css";

const sizeNames: Record<WidgetSize, MessageKey> = {
  small: "widget.small",
  medium: "widget.medium",
  large: "widget.large",
};

export function WidgetCard({ part, place = null }: { part: WidgetPart; place?: WidgetPlace | null }) {
  if (part.status === "building") return <WidgetBuilding title={part.title} />;
  if (part.status === "dropped" || !part.view) return null;
  return <WidgetReady part={part} view={part.view} place={place} />;
}

function WidgetBuilding({ title }: { title: string }) {
  const { t } = useI18n();
  return (
    <div className="wg-card" aria-busy="true">
      <div className="wg-wall">
        <div className="wg-face" data-size="medium">
          <span className="wg-head">
            <b>{title}</b>
            <span role="status">{t("widget.building")}</span>
          </span>
          <span className="skeleton wg-sk wg-sk-first" aria-hidden="true" />
          <span className="skeleton wg-sk" aria-hidden="true" />
          <span className="skeleton wg-sk wg-sk-last" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

function WidgetReady({ part, view, place }: { part: WidgetPart; view: WidgetView; place: WidgetPlace | null }) {
  const { t } = useI18n();
  const [size, setSize] = useState<WidgetSize>("medium");
  return (
    <div className="wg-card">
      <div className="wg-wall">
        <WidgetFace view={view} size={size} />
      </div>
      <div className="wg-foot">
        {part.source ? <span className="wg-source">{t("widget.from", { source: part.source })}</span> : null}
        <div className="seg" role="group" aria-label={t("widget.size")}>
          {widgetSizes.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={option === size}
              className={option === size ? "on" : ""}
              onClick={() => setSize(option)}
            >
              {t(sizeNames[option])}
            </button>
          ))}
        </div>
      </div>
      {place && part.forPhone ? <WidgetOnPhone part={part} place={place} /> : null}
    </div>
  );
}
