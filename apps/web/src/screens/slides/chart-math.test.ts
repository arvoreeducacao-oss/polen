import type { DeckChart } from "@polen/shared";
import { describe, expect, it } from "vitest";
import {
  chartDomain,
  chartSummary,
  chartTicks,
  chartValueDecimals,
  formatChartValue,
  pieSlices,
} from "./chart-math.ts";

const pipeline: DeckChart = {
  type: "column",
  categories: ["Qualified", "Demo done", "Proposal", "Negotiation"],
  series: [{ name: "Pipeline", values: [4.8, 3.1, 1.9, 0.9] }],
  prefix: "$",
  suffix: "M",
};

describe("chart values", () => {
  it("formats every value with the same decimals, prefix and suffix", () => {
    expect(chartValueDecimals(pipeline)).toBe(1);
    expect(formatChartValue(4.8, pipeline, "en")).toBe("$4.8M");
    expect(formatChartValue(4, pipeline, "en")).toBe("$4.0M");
    expect(formatChartValue(4.8, pipeline, "pt-BR")).toBe("$4,8M");
  });

  it("summarizes the chart for screen readers", () => {
    expect(chartSummary(pipeline, "en")).toBe(
      "Pipeline: Qualified $4.8M, Demo done $3.1M, Proposal $1.9M, Negotiation $0.9M",
    );
  });
});

describe("chartTicks", () => {
  it("starts at zero and rounds the top to a nice step", () => {
    expect(chartTicks(chartDomain(pipeline))).toEqual({ min: 0, max: 6, ticks: [0, 2, 4, 6] });
  });

  it("covers negative values", () => {
    const chart = { ...pipeline, series: [{ name: "Change", values: [-12, 30, 18, 4] }] };
    const { min, max, ticks } = chartTicks(chartDomain(chart));
    expect(min).toBeLessThanOrEqual(-12);
    expect(max).toBeGreaterThanOrEqual(30);
    expect(ticks).toContain(0);
  });

  it("handles a chart of zeros", () => {
    const chart = { ...pipeline, series: [{ name: "", values: [0, 0, 0, 0] }] };
    expect(chartDomain(chart)).toEqual({ min: 0, max: 1 });
  });
});

describe("pieSlices", () => {
  it("splits the circle by share and ignores negative values", () => {
    const chart: DeckChart = { ...pipeline, type: "pie", series: [{ name: "", values: [1, 1, 2, -5] }] };
    const slices = pieSlices(chart);
    expect(slices.map((slice) => slice.share)).toEqual([0.25, 0.25, 0.5, 0]);
    expect(slices.at(-1)?.end).toBeCloseTo(Math.PI * 2);
  });
});
