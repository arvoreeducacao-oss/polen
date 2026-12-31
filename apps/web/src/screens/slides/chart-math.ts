import type { DeckChart } from "@polen/shared";

export function chartValueDecimals(chart: DeckChart): number {
  let decimals = 0;
  for (const series of chart.series) {
    for (const value of series.values) {
      const fraction = String(value).split(".")[1] ?? "";
      decimals = Math.max(decimals, Math.min(fraction.length, 2));
    }
  }
  return decimals;
}

export function formatChartValue(value: number, chart: DeckChart, locale: string): string {
  const decimals = chartValueDecimals(chart);
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${chart.prefix}${number}${chart.suffix}`;
}

export function chartDomain(chart: DeckChart): { min: number; max: number } {
  const values = chart.series.flatMap((series) => series.values);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  if (min === max) return { min: 0, max: 1 };
  return { min, max };
}

function niceStep(range: number, count: number): number {
  const rough = range / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const scaled = rough / power;
  const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
  return nice * power;
}

export function chartTicks(
  domain: { min: number; max: number },
  count = 4,
): { min: number; max: number; ticks: number[] } {
  const step = niceStep(domain.max - domain.min, count);
  const min = Math.floor(domain.min / step) * step;
  const max = Math.ceil(domain.max / step) * step;
  const ticks: number[] = [];
  for (let value = min; value <= max + step / 2; value += step) ticks.push(Number(value.toFixed(10)));
  return { min, max, ticks };
}

export type PieSlice = { category: string; value: number; share: number; start: number; end: number };

export function pieSlices(chart: DeckChart): PieSlice[] {
  const values = (chart.series[0]?.values ?? []).map((value) => Math.max(0, value));
  const total = values.reduce((sum, value) => sum + value, 0);
  let angle = 0;
  return chart.categories.map((category, index) => {
    const value = values[index] ?? 0;
    const share = total > 0 ? value / total : 0;
    const start = angle;
    angle += share * Math.PI * 2;
    return { category, value, share, start, end: angle };
  });
}

export function arcPath(cx: number, cy: number, radius: number, start: number, end: number): string {
  if (end - start >= Math.PI * 2 - 1e-6) {
    return `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius} Z`;
  }
  const point = (angle: number) => [cx + radius * Math.sin(angle), cy - radius * Math.cos(angle)] as const;
  const [x1, y1] = point(start);
  const [x2, y2] = point(end);
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
}

export function chartSummary(chart: DeckChart, locale: string): string {
  return chart.series
    .map((series) => {
      const values = chart.categories.map(
        (category, index) => `${category} ${formatChartValue(series.values[index] ?? 0, chart, locale)}`,
      );
      return [series.name, values.join(", ")].filter(Boolean).join(": ");
    })
    .join("; ");
}
