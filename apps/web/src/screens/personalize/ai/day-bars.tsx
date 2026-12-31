import { useState } from "react";
import { formatUsd, type UsageReport } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";
import type { SpendingMeasure } from "./spending.ts";

export function DayBars({ days, measure }: { days: UsageReport["days"]; measure: SpendingMeasure }) {
  const { t, locale, number } = useI18n();
  const [hovered, setHovered] = useState<number | null>(null);
  const values = days.map((day) => (measure === "cost" ? day.costMicros : day.inputTokens + day.outputTokens));
  const max = Math.max(...values, 1);
  const dayFormat = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const label = (index: number) => {
    const day = days[index];
    const value = values[index] ?? 0;
    if (!day) return "";
    const date = dayFormat.format(new Date(`${day.day}T12:00:00Z`));
    return `${date} · ${measure === "cost" ? formatUsd(value) : t("usage.tokensCount", { count: number(value) })}`;
  };
  return (
    <div style={{ position: "relative" }}>
      <div className="bars" role="img" aria-label={t(measure === "cost" ? "usage.chartCost" : "usage.chartTokens")}>
        {values.map((value, index) => (
          <div
            key={days[index]?.day ?? index}
            style={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end" }}
            onMouseEnter={() => setHovered(index)}
            onMouseLeave={() => setHovered(null)}
          >
            <div
              className={`bar${value === 0 ? " empty" : ""}`}
              style={{ width: "100%", height: value === 0 ? 2 : `${Math.max(4, (value / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
      {hovered !== null ? (
        <div
          className="pop"
          role="tooltip"
          style={{
            top: -30,
            left: `${((hovered + 0.5) / values.length) * 100}%`,
            transform: "translateX(-50%)",
            padding: "4px 8px",
            fontSize: 12,
            whiteSpace: "nowrap",
            pointerEvents: "none",
          }}
        >
          {label(hovered)}
        </div>
      ) : null}
      <div className="row faint" style={{ fontSize: 11.5, marginTop: 4 }}>
        <span>{days[0] ? dayFormat.format(new Date(`${days[0].day}T12:00:00Z`)) : ""}</span>
        <span className="sp" />
        <span>{days.at(-1) ? dayFormat.format(new Date(`${days.at(-1)?.day}T12:00:00Z`)) : ""}</span>
      </div>
    </div>
  );
}
