import type { DeckChart } from "@polen/shared";
import { arcPath, chartDomain, chartSummary, chartTicks, formatChartValue, pieSlices } from "./chart-math.ts";
import { deckSeriesColor, type DeckTheme } from "./themes.ts";

const labelSize = 18;
const valueSize = 20;

function Legend({ chart, theme, width }: { chart: DeckChart; theme: DeckTheme; width: number }) {
  if (chart.series.length < 2) return null;
  let x = width;
  const entries = [...chart.series]
    .map((series, index) => ({ name: series.name || String(index + 1), index }))
    .reverse()
    .map((entry) => {
      x -= entry.name.length * 10 + 40;
      return { ...entry, x };
    });
  return (
    <g>
      {entries.map((entry) => (
        <g key={entry.index} transform={`translate(${entry.x} 0)`}>
          <rect width={14} height={14} y={3} rx={3} fill={deckSeriesColor(theme, entry.index)} />
          <text x={22} y={15} fontSize={16} fill={theme.muted}>
            {entry.name}
          </text>
        </g>
      ))}
    </g>
  );
}

function ColumnChart({ chart, theme, width, height, locale }: ChartProps) {
  const legend = chart.series.length > 1 ? 32 : 0;
  const top = legend + 34;
  const bottom = 40;
  const plotHeight = height - top - bottom;
  const { min, max } = chartTicks(chartDomain(chart));
  const scale = (value: number) => top + ((max - value) / (max - min)) * plotHeight;
  const zero = scale(0);
  const group = width / chart.categories.length;
  const gap = Math.min(28, group * 0.18);
  const barWidth = (group - gap * 2) / chart.series.length;
  return (
    <>
      <Legend chart={chart} theme={theme} width={width} />
      <line x1={0} x2={width} y1={zero} y2={zero} stroke={theme.line} strokeWidth={2} />
      {chart.categories.map((category, column) => (
        <g key={column}>
          {chart.series.map((series, row) => {
            const value = series.values[column] ?? 0;
            const y = Math.min(scale(value), zero);
            const barHeight = Math.abs(scale(value) - zero);
            const x = column * group + gap + row * barWidth;
            return (
              <g key={row}>
                <rect
                  x={x}
                  y={y}
                  width={Math.max(1, barWidth - 4)}
                  height={barHeight}
                  rx={4}
                  fill={deckSeriesColor(theme, row)}
                />
                <text
                  x={x + (barWidth - 4) / 2}
                  y={value >= 0 ? y - 10 : y + barHeight + valueSize + 4}
                  textAnchor="middle"
                  fontSize={chart.series.length > 2 ? 15 : valueSize}
                  fontWeight={600}
                  fill={theme.text}
                >
                  {formatChartValue(value, chart, locale)}
                </text>
              </g>
            );
          })}
          <text
            x={column * group + group / 2}
            y={height - 10}
            textAnchor="middle"
            fontSize={labelSize}
            fill={theme.muted}
          >
            {category}
          </text>
        </g>
      ))}
    </>
  );
}

function BarChart({ chart, theme, width, height, locale }: ChartProps) {
  const legend = chart.series.length > 1 ? 32 : 0;
  const left = Math.min(260, width * 0.26);
  const right = 110;
  const plotWidth = width - left - right;
  const { min, max } = chartTicks(chartDomain(chart));
  const scale = (value: number) => left + ((value - min) / (max - min)) * plotWidth;
  const zero = scale(0);
  const group = (height - legend) / chart.categories.length;
  const gap = Math.min(16, group * 0.16);
  const barHeight = (group - gap * 2) / chart.series.length;
  return (
    <>
      <Legend chart={chart} theme={theme} width={width} />
      <line x1={zero} x2={zero} y1={legend} y2={height} stroke={theme.line} strokeWidth={2} />
      {chart.categories.map((category, row) => (
        <g key={row}>
          <text
            x={left - 16}
            y={legend + row * group + group / 2 + 6}
            textAnchor="end"
            fontSize={labelSize}
            fill={theme.muted}
          >
            {category}
          </text>
          {chart.series.map((series, index) => {
            const value = series.values[row] ?? 0;
            const x = Math.min(scale(value), zero);
            const barWidth = Math.abs(scale(value) - zero);
            const y = legend + row * group + gap + index * barHeight;
            return (
              <g key={index}>
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={Math.max(1, barHeight - 4)}
                  rx={4}
                  fill={deckSeriesColor(theme, index)}
                />
                <text
                  x={x + barWidth + 10}
                  y={y + (barHeight - 4) / 2 + 7}
                  fontSize={valueSize - 2}
                  fontWeight={600}
                  fill={theme.text}
                >
                  {formatChartValue(value, chart, locale)}
                </text>
              </g>
            );
          })}
        </g>
      ))}
    </>
  );
}

function LineChart({ chart, theme, width, height, locale }: ChartProps) {
  const legend = chart.series.length > 1 ? 32 : 0;
  const top = legend + 34;
  const bottom = 40;
  const axis = 84;
  const side = 80;
  const plotHeight = height - top - bottom;
  const { min, max, ticks } = chartTicks(chartDomain(chart));
  const scale = (value: number) => top + ((max - value) / (max - min)) * plotHeight;
  const step = chart.categories.length > 1 ? (width - axis - side * 2) / (chart.categories.length - 1) : 0;
  const x = (index: number) => (chart.categories.length > 1 ? axis + side + index * step : (width + axis) / 2);
  return (
    <>
      <Legend chart={chart} theme={theme} width={width} />
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={axis}
            x2={width}
            y1={scale(tick)}
            y2={scale(tick)}
            stroke={theme.line}
            strokeWidth={tick === 0 ? 2 : 1}
          />
          <text x={axis - 14} y={scale(tick) + 6} textAnchor="end" fontSize={16} fill={theme.faint}>
            {formatChartValue(tick, chart, locale)}
          </text>
        </g>
      ))}
      {chart.series.map((series, index) => {
        const color = deckSeriesColor(theme, index);
        const points = series.values.map((value, at) => `${x(at)},${scale(value)}`).join(" ");
        return (
          <g key={index}>
            <polyline
              points={points}
              fill="none"
              stroke={color}
              strokeWidth={4}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {series.values.map((value, at) => (
              <g key={at}>
                <circle cx={x(at)} cy={scale(value)} r={6} fill={color} />
                {chart.series.length === 1 ? (
                  <text
                    x={x(at)}
                    y={scale(value) - 16}
                    textAnchor="middle"
                    fontSize={valueSize - 2}
                    fontWeight={600}
                    fill={theme.text}
                  >
                    {formatChartValue(value, chart, locale)}
                  </text>
                ) : null}
              </g>
            ))}
          </g>
        );
      })}
      {chart.categories.map((category, index) => (
        <text key={index} x={x(index)} y={height - 10} textAnchor="middle" fontSize={labelSize} fill={theme.muted}>
          {category}
        </text>
      ))}
    </>
  );
}

function PieChart({ chart, theme, width, height, locale }: ChartProps) {
  const radius = Math.min(height / 2 - 8, width / 4);
  const cx = radius + 8;
  const cy = height / 2;
  const slices = pieSlices(chart);
  const legendX = cx + radius + 56;
  const rowHeight = Math.min(44, height / Math.max(1, slices.length));
  const legendTop = cy - (rowHeight * slices.length) / 2;
  return (
    <>
      {slices.map((slice, index) =>
        slice.share > 0 ? (
          <path
            key={index}
            d={arcPath(cx, cy, radius, slice.start, slice.end)}
            fill={deckSeriesColor(theme, index)}
            stroke={theme.background}
            strokeWidth={3}
          />
        ) : null,
      )}
      {slices.map((slice, index) => (
        <g key={index} transform={`translate(${legendX} ${legendTop + index * rowHeight})`}>
          <rect width={16} height={16} y={rowHeight / 2 - 10} rx={4} fill={deckSeriesColor(theme, index)} />
          <text x={28} y={rowHeight / 2 + 4} fontSize={labelSize + 2} fill={theme.text}>
            {slice.category}
            <tspan fill={theme.muted} dx={12}>
              {chart.suffix === "%"
                ? formatChartValue(slice.value, chart, locale)
                : `${formatChartValue(slice.value, chart, locale)} · ${Math.round(slice.share * 100)}%`}
            </tspan>
          </text>
        </g>
      ))}
    </>
  );
}

type ChartProps = { chart: DeckChart; theme: DeckTheme; width: number; height: number; locale: string };

export function ChartView(props: ChartProps) {
  const { width, height, chart, locale } = props;
  return (
    <svg
      className="deck-chart"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={chartSummary(chart, locale)}
    >
      {chart.type === "bar" ? <BarChart {...props} /> : null}
      {chart.type === "line" ? <LineChart {...props} /> : null}
      {chart.type === "pie" ? <PieChart {...props} /> : null}
      {chart.type === "column" ? <ColumnChart {...props} /> : null}
    </svg>
  );
}
