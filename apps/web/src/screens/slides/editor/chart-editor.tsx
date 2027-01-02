import { CaretDownIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { ChartBarIcon } from "../../../components/icons.tsx";
import { deckChartTypes, deckLimits, type DeckChart, type DeckChartType } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useState } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { usePopover } from "../../work/shared/hooks.ts";

const chartTypeKeys: Record<DeckChartType, MessageKey> = {
  column: "slides.chart.column",
  bar: "slides.chart.bar",
  line: "slides.chart.line",
  pie: "slides.chart.pie",
};

export function addChartRow(chart: DeckChart, label: string): DeckChart {
  return {
    ...chart,
    categories: [...chart.categories, label],
    series: chart.series.map((series) => ({ ...series, values: [...series.values, 0] })),
  };
}

export function removeChartRow(chart: DeckChart, row: number): DeckChart {
  return {
    ...chart,
    categories: chart.categories.filter((_, index) => index !== row),
    series: chart.series.map((series) => ({ ...series, values: series.values.filter((_, index) => index !== row) })),
  };
}

export function addChartSeries(chart: DeckChart, name: string): DeckChart {
  return { ...chart, series: [...chart.series, { name, values: chart.categories.map(() => 0) }] };
}

export function removeChartSeries(chart: DeckChart, index: number): DeckChart {
  return { ...chart, series: chart.series.filter((_, at) => at !== index) };
}

export function setChartValue(chart: DeckChart, seriesIndex: number, row: number, value: number): DeckChart {
  return {
    ...chart,
    series: chart.series.map((series, at) =>
      at === seriesIndex
        ? { ...series, values: series.values.map((old, index) => (index === row ? value : old)) }
        : series,
    ),
  };
}

export function parseChartNumber(text: string): number | null {
  const cleaned = text.trim().replace(/\s/g, "");
  if (!cleaned) return 0;
  const normalized = /,\d{1,2}$/.test(cleaned)
    ? cleaned.replace(/\./g, "").replace(",", ".")
    : cleaned.replace(/,/g, "");
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

function NumberCell({ value, label, onCommit }: { value: number; label: string; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className="deck-data-input num"
      inputMode="decimal"
      aria-label={label}
      value={draft ?? String(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft === null) return;
        const parsed = parseChartNumber(draft);
        setDraft(null);
        if (parsed !== null && parsed !== value) onCommit(parsed);
      }}
    />
  );
}

function TextCell({
  value,
  label,
  className,
  maxLength,
  onCommit,
}: {
  value: string;
  label: string;
  className?: string;
  maxLength: number;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className={`deck-data-input${className ? ` ${className}` : ""}`}
      aria-label={label}
      maxLength={maxLength}
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft === null) return;
        setDraft(null);
        if (draft !== value) onCommit(draft);
      }}
    />
  );
}

export function ChartDataButton({ chart, onChange }: { chart: DeckChart; onChange: (chart: DeckChart) => void }) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const pieBlocked = chart.series.length > 1;
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className={`chip${open ? " on" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChartBarIcon size={14} />
        {t("slides.chart.editData")}
        <CaretDownIcon size={11} />
      </button>
      {open ? (
        <div
          className="pop deck-data-pop"
          role="dialog"
          aria-label={t("slides.chart.editData")}
          style={{ left: 0, top: 36 }}
        >
          <div className="seg deck-data-types" role="radiogroup" aria-label={t("slides.chart.type")}>
            {deckChartTypes.map((type) => (
              <button
                key={type}
                role="radio"
                aria-checked={chart.type === type}
                className={chart.type === type ? "on" : ""}
                disabled={type === "pie" && pieBlocked}
                title={type === "pie" && pieBlocked ? t("slides.chart.pieOneSeries") : undefined}
                onClick={() => onChange({ ...chart, type })}
              >
                {t(chartTypeKeys[type])}
              </button>
            ))}
          </div>
          <div className="deck-data-scroll">
            <table className="deck-data-grid">
              <thead>
                <tr>
                  <th scope="col">{t("slides.chart.label")}</th>
                  {chart.series.map((series, index) => (
                    <th key={index} scope="col">
                      <span className="deck-data-head">
                        <TextCell
                          value={series.name}
                          label={t("slides.chart.seriesName", { number: index + 1 })}
                          maxLength={60}
                          onCommit={(name) =>
                            onChange({
                              ...chart,
                              series: chart.series.map((item, at) => (at === index ? { ...item, name } : item)),
                            })
                          }
                        />
                        {chart.series.length > 1 ? (
                          <button
                            className="ib deck-data-remove"
                            aria-label={t("slides.chart.removeSeries", { number: index + 1 })}
                            title={t("slides.chart.removeSeries", { number: index + 1 })}
                            onClick={() => onChange(removeChartSeries(chart, index))}
                          >
                            <XIcon size={12} />
                          </button>
                        ) : null}
                      </span>
                    </th>
                  ))}
                  <th aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {chart.categories.map((category, row) => (
                  <tr key={row}>
                    <th scope="row">
                      <TextCell
                        value={category}
                        label={t("slides.chart.categoryName", { number: row + 1 })}
                        maxLength={60}
                        onCommit={(label) =>
                          onChange({
                            ...chart,
                            categories: chart.categories.map((item, at) => (at === row ? label : item)),
                          })
                        }
                      />
                    </th>
                    {chart.series.map((series, index) => (
                      <td key={index}>
                        <NumberCell
                          value={series.values[row] ?? 0}
                          label={t("slides.chart.value", {
                            series: series.name || String(index + 1),
                            category: category || String(row + 1),
                          })}
                          onCommit={(value) => onChange(setChartValue(chart, index, row, value))}
                        />
                      </td>
                    ))}
                    <td>
                      {chart.categories.length > 1 ? (
                        <button
                          className="ib deck-data-remove"
                          aria-label={t("slides.chart.removeRow", { number: row + 1 })}
                          title={t("slides.chart.removeRow", { number: row + 1 })}
                          onClick={() => onChange(removeChartRow(chart, row))}
                        >
                          <XIcon size={12} />
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="deck-data-actions">
            <button
              className="btn sm"
              disabled={chart.categories.length >= deckLimits.chartCategories}
              onClick={() =>
                onChange(addChartRow(chart, t("slides.editor.defaultItem", { number: chart.categories.length + 1 })))
              }
            >
              <PlusIcon size={13} />
              {t("slides.chart.addRow")}
            </button>
            <button
              className="btn sm"
              disabled={chart.type === "pie" || chart.series.length >= deckLimits.chartSeries}
              onClick={() =>
                onChange(addChartSeries(chart, t("slides.editor.defaultSeries", { number: chart.series.length + 1 })))
              }
            >
              <PlusIcon size={13} />
              {t("slides.chart.addSeries")}
            </button>
          </div>
          <div className="deck-data-units">
            <label>
              <span>{t("slides.chart.prefix")}</span>
              <TextCell
                value={chart.prefix}
                label={t("slides.chart.prefix")}
                maxLength={8}
                onCommit={(prefix) => onChange({ ...chart, prefix })}
              />
            </label>
            <label>
              <span>{t("slides.chart.suffix")}</span>
              <TextCell
                value={chart.suffix}
                label={t("slides.chart.suffix")}
                maxLength={8}
                onCommit={(suffix) => onChange({ ...chart, suffix })}
              />
            </label>
            <span className="sp" />
            <button className="btn p sm" onClick={() => setOpen(false)}>
              {t("slides.chart.done")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
