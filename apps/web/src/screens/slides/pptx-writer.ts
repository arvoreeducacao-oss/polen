import type PptxGenJS from "pptxgenjs";
import type { Deck } from "@polen/shared";
import { loadPolenImage, type LoadDeckImage } from "./images.ts";
import { canvasMeasure, type MeasureText } from "./text-fit.ts";
import { deckToPptxPlan, pptxFontFace, type PptxItem, type PptxSlidePlan } from "./pptx-plan.ts";
import { withSlideTransition } from "./transitions.ts";

export const pptxMimeType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

type PptxSlide = ReturnType<PptxGenJS["addSlide"]>;

function chartOptions(item: Extract<PptxItem, { type: "chart" }>): PptxGenJS.IChartOpts {
  const { chart } = item;
  const single = chart.series.length === 1;
  const base: PptxGenJS.IChartOpts = {
    ...item.box,
    chartColors: item.colors,
    dataLabelFormatCode: item.formatCode,
    dataLabelColor: item.theme.text,
    dataLabelFontFace: pptxFontFace,
    dataLabelFontSize: 13,
    dataLabelFontBold: true,
    legendFontFace: pptxFontFace,
    legendFontSize: 12,
    legendColor: item.theme.muted,
    catAxisLabelColor: item.theme.muted,
    catAxisLabelFontFace: pptxFontFace,
    catAxisLabelFontSize: 13,
    catAxisLineColor: item.theme.line,
    valAxisLabelColor: item.theme.muted,
    valAxisLabelFontSize: 12,
    valAxisLabelFormatCode: item.formatCode,
    altText: chart.categories.join(", "),
  };
  if (chart.type === "pie") {
    return { ...base, showValue: false, showPercent: true, showLegend: true, legendPos: "r", dataLabelColor: "FFFFFF" };
  }
  if (chart.type === "line") {
    return {
      ...base,
      showValue: single,
      dataLabelPosition: "t",
      showLegend: !single,
      legendPos: "t",
      lineSize: 3,
      lineDataSymbolSize: 8,
      valGridLine: { color: item.theme.line, size: 1 },
      catGridLine: { style: "none" },
    };
  }
  return {
    ...base,
    barDir: chart.type === "bar" ? "bar" : "col",
    barGapWidthPct: 45,
    showValue: true,
    dataLabelPosition: "outEnd",
    showLegend: !single,
    legendPos: "t",
    valAxisHidden: true,
    valAxisLineShow: false,
    valGridLine: { style: "none" },
    catGridLine: { style: "none" },
  };
}

function chartData(item: Extract<PptxItem, { type: "chart" }>) {
  return item.chart.series.map((series, index) => ({
    name: series.name || String(index + 1),
    labels: item.chart.categories,
    values: series.values,
  }));
}

async function addItem(pptx: PptxGenJS, slide: PptxSlide, item: PptxItem, loadImage: LoadDeckImage): Promise<void> {
  switch (item.type) {
    case "text":
      slide.addText(item.runs, {
        ...item.box,
        align: item.align,
        valign: item.valign,
        margin: 0,
        fontFace: pptxFontFace,
        fit: "none",
        wrap: true,
      });
      return;
    case "shape":
      slide.addShape(pptx.ShapeType[item.shape], {
        ...item.box,
        fill: item.fill ? { color: item.fill } : { type: "none" },
        line: item.line ? { color: item.line.color, width: item.line.width } : { type: "none" },
        ...(item.rectRadius !== undefined ? { rectRadius: item.rectRadius } : {}),
      });
      return;
    case "image": {
      const data = await loadImage(item.fileId);
      if (!data) return;
      slide.addImage({
        ...item.box,
        data,
        altText: item.alt,
        sizing: { type: item.fit, w: item.box.w, h: item.box.h },
      });
      return;
    }
    case "table":
      slide.addTable(item.rows, {
        ...item.box,
        fontFace: pptxFontFace,
        fontSize: item.fontSize,
        color: item.color,
        rowH: item.rowHeight,
        valign: "middle",
        margin: [0, 6, 0, 0],
        autoPage: false,
      });
      return;
    case "chart":
      slide.addChart(
        item.chart.type === "pie"
          ? pptx.ChartType.pie
          : item.chart.type === "line"
            ? pptx.ChartType.line
            : pptx.ChartType.bar,
        chartData(item),
        chartOptions(item),
      );
      return;
  }
}

export async function writePptx(
  plans: PptxSlidePlan[],
  options: { title: string; loadImage: LoadDeckImage; outputType?: "blob" | "uint8array" },
): Promise<Blob | Uint8Array> {
  const { default: PptxGenJSClass } = await import("pptxgenjs");
  const pptx = new PptxGenJSClass();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = options.title;
  for (const plan of plans) {
    const slide = pptx.addSlide();
    slide.background = { color: plan.background };
    for (const item of plan.items) await addItem(pptx, slide, item, options.loadImage);
    if (plan.notes.trim()) slide.addNotes(plan.notes);
  }
  const output = await pptx.write({ outputType: "uint8array" });
  if (!(output instanceof Uint8Array)) throw new Error("pptx_output");
  const bytes = await withTransitions(output, plans);
  return options.outputType === "uint8array" ? bytes : new Blob([bytes as BlobPart], { type: pptxMimeType });
}

async function withTransitions(bytes: Uint8Array, plans: PptxSlidePlan[]): Promise<Uint8Array> {
  if (plans.every((plan) => plan.transition === "none")) return bytes;
  const { strFromU8, strToU8, unzipSync, zipSync } = await import("fflate");
  const files = unzipSync(bytes);
  plans.forEach((plan, index) => {
    const name = `ppt/slides/slide${index + 1}.xml`;
    const slide = files[name];
    if (slide) files[name] = strToU8(withSlideTransition(strFromU8(slide), plan.transition));
  });
  return zipSync(files);
}

export async function exportDeckToPptx(
  deck: Deck,
  options: { title: string; loadImage?: LoadDeckImage; measure?: MeasureText },
): Promise<Blob> {
  const plans = deckToPptxPlan(deck, options.measure ?? canvasMeasure(pptxFontFace));
  const output = await writePptx(plans, { title: options.title, loadImage: options.loadImage ?? loadPolenImage });
  return new Blob([output as BlobPart], { type: pptxMimeType });
}
