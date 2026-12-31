import { applyDeckOps, blankDeck, parseDeckText } from "@polen/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { DeckEditor } from "../deck-editor.tsx";
import { northwindDeck } from "../test-deck.ts";
import {
  addChartRow,
  addChartSeries,
  parseChartNumber,
  removeChartRow,
  removeChartSeries,
  setChartValue,
} from "./chart-editor.tsx";
import { pushHistory, redoHistory, undoHistory } from "./history.ts";
import { escapeDeckText, readEditable, type EditableNode } from "./inline-dom.ts";
import { brand } from "@polen/shared/brand";

function text(value: string): EditableNode {
  return { nodeType: 3, nodeName: "#text", textContent: value, childNodes: [] };
}

function element(name: string, children: EditableNode[], attributes: Record<string, string> = {}): EditableNode {
  return {
    nodeType: 1,
    nodeName: name,
    textContent: null,
    childNodes: children,
    getAttribute: (key) => attributes[key] ?? null,
  };
}

describe("readEditable", () => {
  it("turns bold, italic and safe links back into the slide text", () => {
    const root = element("DIV", [
      text("Close "),
      element("STRONG", [text("$2.4M")]),
      text(" by "),
      element("EM", [text("September")]),
      text(" with "),
      element("A", [text("the plan")], { href: "https://northwind.example/plan" }),
      element("A", [text(" and this")], { href: "javascript:alert(1)" }),
    ]);
    expect(readEditable(root, false)).toBe(
      "Close **$2.4M** by *September* with [the plan](https://northwind.example/plan) and this",
    );
  });

  it("keeps lines and bullets of a multi-line text", () => {
    const root = element("DIV", [
      element("DIV", [text("Renewals first")]),
      element("DIV", [text("40 accounts")], { "data-bullet": "true" }),
      element("DIV", [text("- typed bullet")]),
      element("DIV", [element("BR", [])]),
      element("DIV", [text("Owner: "), element("B", [text("Marta")])], { "data-bullet": "true" }),
    ]);
    const value = readEditable(root, true);
    expect(value).toBe("Renewals first\n- 40 accounts\n- typed bullet\n\n- Owner: **Marta**");
    expect(parseDeckText(value).map((paragraph) => paragraph.bullet)).toEqual([false, true, true, true]);
  });

  it("escapes characters the person typed so they stay as text", () => {
    expect(escapeDeckText("2 * 3 [draft] snake_case _note_")).toBe("2 \\* 3 \\[draft] snake_case \\_note\\_");
    const root = element("DIV", [text("2 * 3 and _x_")]);
    expect(parseDeckText(readEditable(root, false))[0]?.runs).toEqual([
      { text: "2 * 3 and _x_", bold: false, italic: false, href: null },
    ]);
  });

  it("joins a single-line field into one line", () => {
    const root = element("DIV", [text("Three   plays"), element("BR", []), text(" for Q3 ")]);
    expect(readEditable(root, false)).toBe("Three plays for Q3");
  });
});

describe("deck history", () => {
  it("undoes and redoes in order and drops the redo stack on a new change", () => {
    const first = blankDeck("s_first1");
    const second = { ...first, footer: "Northwind" };
    const third = { ...first, footer: "Northwind · July 8" };
    let state = pushHistory({ past: [], future: [] }, first);
    state = pushHistory(state, second);
    const undone = undoHistory(state, third);
    expect(undone?.deck).toBe(second);
    const redone = redoHistory(undone!.state, second);
    expect(redone?.deck).toBe(third);
    expect(pushHistory(undone!.state, second).future).toEqual([]);
    expect(undoHistory({ past: [], future: [] }, first)).toBeNull();
  });
});

describe("chart data", () => {
  const chart = northwindDeck().slides[3]!.chart!;

  it("adds and removes rows and series keeping every series as long as the labels", () => {
    const withRow = addChartRow(chart, "Won");
    expect(withRow.categories).toHaveLength(5);
    expect(withRow.series[0]?.values).toEqual([4.8, 3.1, 1.9, 0.9, 0]);
    const withSeries = addChartSeries(withRow, "Last year");
    expect(withSeries.series[1]?.values).toEqual([0, 0, 0, 0, 0]);
    const trimmed = removeChartRow(withSeries, 0);
    expect(trimmed.categories[0]).toBe("Demo done");
    expect(trimmed.series.every((series) => series.values.length === 4)).toBe(true);
    expect(removeChartSeries(trimmed, 1).series).toHaveLength(1);
    expect(setChartValue(chart, 0, 2, 2.2).series[0]?.values).toEqual([4.8, 3.1, 2.2, 0.9]);
  });

  it("reads numbers typed with dots or commas", () => {
    expect(parseChartNumber("1,234.5")).toBe(1234.5);
    expect(parseChartNumber("4,8")).toBe(4.8);
    expect(parseChartNumber("1.234,56")).toBe(1234.56);
    expect(parseChartNumber("")).toBe(0);
    expect(parseChartNumber("abc")).toBeNull();
  });
});

describe("DeckEditor", () => {
  function render(props: Partial<Parameters<typeof DeckEditor>[0]> = {}) {
    return renderToStaticMarkup(
      <I18nProvider locale="en">
        <DeckEditor deck={northwindDeck()} title="Q3 sales kickoff" onChange={() => undefined} {...props} />
      </I18nProvider>,
    );
  }

  it("puts a selectable box over every piece and offers the insert tools, but not on an old version", () => {
    const html = render({ initialSlideId: "s_web0003" });
    for (const piece of ["heading", "items.1", "items.2", "items.3"]) expect(html).toContain(`data-hit="${piece}"`);
    for (const label of ["Text", "Image", "Shape", "Table", "Chart"]) expect(html).toContain(`aria-label="${label}"`);
    const readOnly = render({ initialSlideId: "s_web0003", readOnly: true });
    expect(readOnly).not.toContain("data-hit=");
    expect(readOnly).not.toContain('aria-label="Shape"');
  });

  it("shows the rail, the editable slide and the notes", () => {
    const html = render({ initialSlideId: "s_web0003", onAsk: () => undefined });
    expect(html.match(/class="deck-thumb[ "]/g)).toHaveLength(6);
    expect(html).toContain('contentEditable="true"');
    expect(html).toContain('data-path="items.3.body"');
    expect(html).toContain(`Ask ${brand.name} about slide 3`);
    expect(html).toContain("Speaker notes");
    expect(html).toContain("Three columns");
    expect(html).toContain("Moss");
  });

  it("shows the transition of the selected slide and marks slides that have one in the rail", () => {
    const deck = applyDeckOps(northwindDeck(), [{ op: "update_slide", index: 3, slide: { transition: "push" } }]);
    const plain = render({ deck, initialSlideId: "s_web0001" });
    expect(plain).toContain("Transition");
    expect(plain).not.toContain("Transition: Push</button>");
    expect(plain.match(/aria-label="Transition: Push"/g)).toHaveLength(1);
    const pushed = render({ deck, initialSlideId: "s_web0003" });
    expect(pushed).toContain("Transition: Push");
  });

  it("keeps everything read only for an older version", () => {
    const html = render({ readOnly: true });
    expect(html).not.toContain('contentEditable="true"');
    expect(html).toContain("This is an older version");
    expect(html).not.toContain("New slide");
  });

  it("uses a bottom strip and no notes in the conversation panel", () => {
    const html = render({ mode: "panel" });
    expect(html).toContain("deck-rail horizontal");
    expect(html).not.toContain("Speaker notes");
  });
});
