import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveViewPart, MessagePart } from "@polen/shared";
import { widgetDraft } from "../areas/widgets/tool.ts";
import { liveViewDraft } from "../areas/work/live-views/tool.ts";
import { LiveDrafts, droppedDraft, withoutDrafts, type DraftTarget } from "./live-drafts.ts";

const ready = (id: string, title: string): LiveViewPart => ({
  type: "live_view",
  id,
  status: "ready",
  title,
  html: "<h3>Northwind</h3>",
  table: null,
  source: null,
});

function setup() {
  const placed: { key: string; part: MessagePart }[] = [];
  const settled: { key: string; part: MessagePart | null }[] = [];
  const target: DraftTarget = {
    place: (key, part) => placed.push({ key, part }),
    settle: (key, part) => settled.push({ key, part }),
  };
  const drafts = new LiveDrafts({
    tools: [{ definition: { name: "show_live_view" }, draft: liveViewDraft }, { definition: { name: "web_search" } }],
    target,
    intervalMs: 100,
  });
  return { drafts, placed, settled };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("live drafts", () => {
  it("place a building view while the input streams and refresh it at most once per interval", () => {
    const { drafts, placed } = setup();
    drafts.input("call_1", "show_live_view", '{"title":"North');
    vi.advanceTimersByTime(0);
    expect(placed).toEqual([
      { key: "call_1", part: expect.objectContaining({ status: "building", title: "North", id: "draft_call_1" }) },
    ]);
    drafts.input("call_1", "show_live_view", "wind sales");
    drafts.input("call_1", "show_live_view", '","html":"<h3>');
    vi.advanceTimersByTime(50);
    expect(placed).toHaveLength(1);
    vi.advanceTimersByTime(60);
    expect(placed.at(-1)?.part).toEqual(expect.objectContaining({ title: "Northwind sales" }));
    drafts.input("call_1", "show_live_view", "Sales</h3>");
    vi.advanceTimersByTime(200);
    expect(placed).toHaveLength(2);
  });

  it("replace the draft with the finished view and hand back the other parts", () => {
    const { drafts, settled } = setup();
    drafts.input("call_1", "show_live_view", '{"title":"Sales"');
    vi.advanceTimersByTime(0);
    const other: MessagePart = { type: "text", text: "kept" };
    const rest = drafts.settle("call_1", [other, ready("lv_1", "Sales")]);
    expect(rest).toEqual([other]);
    expect(settled).toEqual([{ key: "call_1", part: expect.objectContaining({ id: "lv_1", status: "ready" }) }]);
  });

  it("drop a draft whose call failed and leave tools without a drafter alone", () => {
    const { drafts, placed, settled } = setup();
    drafts.input("call_1", "show_live_view", '{"title":"Sales"');
    drafts.input("call_2", "web_search", '{"query":"northwind"}');
    vi.advanceTimersByTime(0);
    expect(placed).toHaveLength(1);
    expect(drafts.settle("call_2", [])).toEqual([]);
    drafts.settle("call_1", []);
    expect(settled).toEqual([{ key: "call_1", part: null }]);
  });

  it("read a view that streams through the tool gateway", () => {
    const { drafts, placed } = setup();
    drafts.input("call_1", "call_tool", '{"name":"show_live_view","arguments":{"title":"Through the gate"');
    vi.advanceTimersByTime(0);
    expect(placed.at(-1)?.part).toEqual(expect.objectContaining({ title: "Through the gate", status: "building" }));
  });

  it("match finished views from the bridge to the oldest open draft, in order", () => {
    const { drafts, settled } = setup();
    drafts.input("call_a", "show_live_view", '{"title":"First"');
    drafts.input("call_b", "show_live_view", '{"title":"Second"');
    vi.advanceTimersByTime(0);
    const text: MessagePart = { type: "text", text: "extra" };
    expect(drafts.settleByParts([ready("lv_a", "First"), text])).toEqual([text]);
    expect(drafts.settleByParts([ready("lv_b", "Second")])).toEqual([]);
    expect(settled.map((entry) => [entry.key, entry.part?.type === "live_view" ? entry.part.id : null])).toEqual([
      ["call_a", "lv_a"],
      ["call_b", "lv_b"],
    ]);
    expect(drafts.settleByParts([ready("lv_c", "Third")])).toEqual([ready("lv_c", "Third")]);
  });

  it("drop every open draft when the turn ends", () => {
    const { drafts, settled } = setup();
    drafts.input("call_a", "show_live_view", '{"title":"First"');
    vi.advanceTimersByTime(0);
    drafts.dispose();
    expect(settled).toEqual([{ key: "call_a", part: null }]);
  });

  it("mark dropped views and keep only finished ones in the saved message", () => {
    const building = { ...ready("draft_1", "Sales"), status: "building" as const };
    expect(droppedDraft(building)).toEqual({ ...building, status: "dropped" });
    expect(droppedDraft({ type: "text", text: "x" })).toBeNull();
    const widget = widgetDraft({ title: "Meetings" }, "call_1")!;
    expect(droppedDraft(widget)).toEqual({ ...widget, status: "dropped" });
    expect(withoutDrafts([widget])).toEqual([]);
    const text: MessagePart = { type: "text", text: "x" };
    expect(withoutDrafts([text, building, ready("lv_1", "Sales"), { ...building, status: "dropped" }])).toEqual([
      text,
      ready("lv_1", "Sales"),
    ]);
  });
});
