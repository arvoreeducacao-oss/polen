import { applyDeckOps } from "@polen/shared";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { chartFormatCode, deckToPptxPlan, type PptxItem } from "./pptx-plan.ts";
import { writePptx } from "./pptx-writer.ts";
import { countLines, fitTextScale, type MeasureText } from "./text-fit.ts";
import { northwindDeck } from "./test-deck.ts";

const measure: MeasureText = (text, size) => text.length * size * 0.5;

function texts(items: PptxItem[]): string[] {
  return items.flatMap((item) => (item.type === "text" ? [item.runs.map((run) => run.text).join("")] : []));
}

describe("deckToPptxPlan", () => {
  it("places every slide in inches on a wide layout with its notes", () => {
    const plans = deckToPptxPlan(northwindDeck(), measure);
    expect(plans).toHaveLength(6);
    expect(plans[0]?.background).toBe("FEFEFC");
    expect(plans[2]?.notes).toBe("Open with the renewal list: 40 accounts.\nAsk each owner for one first meeting.");
    for (const plan of plans) {
      for (const item of plan.items) {
        expect(item.box.x + item.box.w).toBeLessThanOrEqual(13.334);
        expect(item.box.y + item.box.h).toBeLessThanOrEqual(7.5);
      }
    }
  });

  it("keeps the kicker in capitals, the title, the columns and the page number", () => {
    const [, , columns] = deckToPptxPlan(northwindDeck(), measure);
    expect(texts(columns!.items)).toEqual([
      "Q3 SALES KICKOFFThree plays for Q3",
      "1",
      "Expand in accountsThe 40 accounts that renew before December.",
      "2",
      "Win back on priceTeams we lost to price in Q1.",
      "3",
      "Partner channelsTwo partners in Spain, $300K by September.",
      "Northwind · July 8",
      "3 / 6",
    ]);
    expect(
      columns!.items.filter((item) => item.type === "shape").map((item) => item.type === "shape" && item.shape),
    ).toEqual(["roundRect", "ellipse", "roundRect", "ellipse", "roundRect", "ellipse"]);
  });

  it("carries bold, links and bullets into the runs and breaks paragraphs", () => {
    const plans = deckToPptxPlan(northwindDeck(), measure);
    const columnText = plans[2]!.items.find(
      (item) => item.type === "text" && item.runs.some((run) => run.text === "$300K"),
    );
    expect(columnText?.type === "text" && columnText.runs.find((run) => run.text === "$300K")?.options.bold).toBe(true);
    const bullets = plans[4]!.items.find((item) => item.type === "text" && item.runs.some((run) => run.options.bullet));
    if (bullets?.type !== "text") throw new Error("expected bullets");
    const link = bullets.runs.find((run) => run.options.hyperlink);
    expect(link?.text).toBe("renewal list");
    expect(link?.options.hyperlink?.url).toBe("https://northwind.example/renewals");
    expect(bullets.runs.some((run) => run.options.hyperlink?.url.startsWith("javascript"))).toBe(false);
    expect(bullets.runs.filter((run) => run.options.bullet)).toHaveLength(3);
    expect(bullets.runs.filter((run) => run.options.breakLine)).toHaveLength(2);
  });

  it("sends the chart with its data, colors and number format", () => {
    const chart = deckToPptxPlan(northwindDeck(), measure)[3]!.items.find((item) => item.type === "chart");
    if (chart?.type !== "chart") throw new Error("expected a chart");
    expect(chart.chart.series[0]?.values).toEqual([4.8, 3.1, 1.9, 0.9]);
    expect(chart.colors).toEqual(["FFC21A"]);
    expect(chart.formatCode).toBe('"$"#,##0.0"M"');
  });

  it("turns a table into a header row with a strong rule and plain rows", () => {
    const deck = applyDeckOps(northwindDeck(), [
      {
        op: "insert_slide",
        slide: {
          layout: "table",
          title: "Owners",
          table: { header: ["Play", "Owner"], rows: [["Expand", "Marta Silva"]] },
        },
      },
    ]);
    const table = deckToPptxPlan(deck, measure)[6]!.items.find((item) => item.type === "table");
    if (table?.type !== "table") throw new Error("expected a table");
    expect(table.rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ["Play", "Owner"],
      ["Expand", "Marta Silva"],
    ]);
    expect(table.rows[0]?.[0]?.options.bold).toBe(true);
    expect(table.rows[0]?.[0]?.options.border[2]).toEqual({ type: "solid", pt: 1.5, color: "1F1D18" });
  });
});

describe("chartFormatCode", () => {
  it("quotes the prefix and suffix and escapes quotes", () => {
    const base = northwindDeck().slides[3]!.chart!;
    expect(chartFormatCode({ ...base, prefix: "", suffix: "%", series: [{ name: "", values: [1, 2, 3, 4] }] })).toBe(
      '#,##0"%"',
    );
    expect(chartFormatCode({ ...base, prefix: 'R"', suffix: "" })).toBe('"R"""#,##0.0');
  });
});

describe("text fitting", () => {
  it("wraps words greedily and splits words wider than the line", () => {
    const width = (text: string) => text.length * 10;
    expect(countLines("one two three", 80, width)).toBe(2);
    expect(countLines("", 80, width)).toBe(1);
    expect(countLines("abcdefghijklmnopqrst", 80, width)).toBe(3);
  });

  it("shrinks a long title down to its minimum and reports when it still does not fit", () => {
    const deck = applyDeckOps(northwindDeck(), [
      {
        op: "set_text",
        index: 5,
        path: "body",
        text: Array.from({ length: 40 }, (_, at) => `- Point ${at}`).join("\n"),
      },
    ]);
    const plans = deckToPptxPlan(deck, measure);
    const body = plans[4]!.items.find((item) => item.type === "text" && item.runs.length > 10);
    if (body?.type !== "text") throw new Error("expected the body");
    expect(body.runs[0]?.options.fontSize).toBe(12.6);
    const fit = fitTextScale(
      [{ role: "body", path: "body", text: "word ".repeat(400), multiline: true, placeholder: null, optional: false }],
      { x: 0, y: 0, w: 400, h: 100 },
      measure,
    );
    expect(fit).toEqual({ scale: 0.6, overflow: true });
  });
});

describe("writePptx", () => {
  it("writes a PowerPoint file", async () => {
    const output = await writePptx(deckToPptxPlan(northwindDeck(), measure), {
      title: "Q3 sales kickoff",
      loadImage: async () => null,
      outputType: "uint8array",
    });
    const bytes = output instanceof Uint8Array ? output : new Uint8Array(await output.arrayBuffer());
    expect(String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0)).toBe("PK");
    expect(bytes.length).toBeGreaterThan(20_000);
  });

  it("writes each slide's transition where PowerPoint reads it", async () => {
    const deck = applyDeckOps(northwindDeck(), [
      { op: "update_slide", index: 2, slide: { transition: "fade" } },
      { op: "update_slide", index: 3, slide: { transition: "push" } },
    ]);
    const output = await writePptx(deckToPptxPlan(deck, measure), {
      title: "Q3 sales kickoff",
      loadImage: async () => null,
      outputType: "uint8array",
    });
    const files = unzipSync(output instanceof Uint8Array ? output : new Uint8Array(await output.arrayBuffer()));
    const slideXml = (at: number) => strFromU8(files[`ppt/slides/slide${at}.xml`] ?? new Uint8Array());
    expect(slideXml(1)).not.toContain("<p:transition");
    expect(slideXml(2)).toContain('<p:transition spd="fast"><p:fade/></p:transition></p:sld>');
    expect(slideXml(3)).toContain('<p:push dir="l"/>');
    expect(Object.keys(files)).toContain("[Content_Types].xml");
  });
});

describe("figures in PowerPoint", () => {
  it("shrinks a figure that is wider than its column instead of wrapping it", () => {
    const figure = {
      role: "number" as const,
      path: "items.1.value",
      text: "45 days",
      multiline: false,
      placeholder: null,
      optional: false,
    };
    const narrow = { x: 0, y: 0, w: 200, h: 300 };
    expect(fitTextScale([figure], narrow, measure).scale).toBe(0.75);
    expect(fitTextScale([figure], { ...narrow, w: 400 }, measure).scale).toBe(1);
  });
});

describe("rows in PowerPoint", () => {
  function firstRunSizes(items: PptxItem[], firstTexts: string[]): number[] {
    return items.flatMap((item) =>
      item.type === "text" && firstTexts.includes(item.runs[0]?.text ?? "") ? [item.runs[0]!.options.fontSize] : [],
    );
  }

  it("gives the figures of a row the size of the figure that shrank most", () => {
    const deck = northwindDeck();
    const figures = deck.slides[1]!;
    figures.items.push({ ...figures.items[0]!, value: "18", body: "partners signed" });
    const sizes = firstRunSizes(deckToPptxPlan(deck, measure)[1]!.items, ["$2.4M", "45 days", "$300K", "18"]);
    expect(sizes).toHaveLength(4);
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBeLessThan(57);
  });

  it("gives the cards of a row the size of the card that shrank most", () => {
    const deck = applyDeckOps(northwindDeck(), [
      { op: "set_text", index: 3, path: "items.1.body", text: "Renewal ".repeat(60) },
    ]);
    const headings = ["Expand in accounts", "Win back on price", "Partner channels"];
    const sizes = firstRunSizes(deckToPptxPlan(deck, measure)[2]!.items, headings);
    expect(sizes).toHaveLength(3);
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBeLessThan(firstRunSizes(deckToPptxPlan(northwindDeck(), measure)[2]!.items, headings)[0]!);
  });
});

describe("free elements in PowerPoint", () => {
  it("writes shapes and text boxes where they are, with their colors", () => {
    const deck = applyDeckOps(northwindDeck(), [
      {
        op: "add_element",
        index: 1,
        element: {
          kind: "shape",
          shape: "ellipse",
          frame: { x: 960, y: 96, w: 192, h: 192 },
          fill: "#C7861C",
          stroke: "text",
          strokeWidth: 2,
          text: "New",
          color: "onAccent",
          size: 32,
          bold: true,
        },
      },
      {
        op: "add_element",
        index: 1,
        element: { kind: "shape", shape: "line", frame: { x: 96, y: 600, w: 400, h: 8 } },
      },
    ]);
    const items = deckToPptxPlan(deck, measure)[0]!.items;
    const ellipse = items.find((item) => item.type === "shape" && item.shape === "ellipse");
    expect(ellipse).toMatchObject({ box: { x: 10, y: 1, w: 2, h: 2 }, fill: "C7861C", line: { width: 1.5 } });
    const label = items.find((item) => item.type === "text" && item.runs[0]?.text === "New");
    expect(label?.type === "text" && label.runs[0]?.options).toMatchObject({ fontSize: 24, bold: true });
    const line = items.find((item) => item.type === "shape" && item.shape === "line");
    expect(line).toMatchObject({ box: { x: 1, y: 6.2917, w: 4.1667, h: 0 }, fill: null });
  });
});
