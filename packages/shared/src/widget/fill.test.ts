import { describe, expect, it } from "vitest";
import { fillWidget } from "./fill.ts";
import { WidgetRecipe } from "./recipe.ts";
import type { WidgetClock } from "./values.ts";

const clock: WidgetClock = { now: Date.parse("2026-12-29T15:00:00Z"), timeZone: "America/New_York", locale: "en" };

const meetings = {
  meetings: [
    { title: "Closed review", start: "2026-12-29T13:00:00Z", people: "Ana", url: "https://meet.example.com/1" },
    { title: "Vendor call", start: "2026-12-29T20:30:00Z", people: "Leo", url: "https://meet.example.com/3" },
    { title: "Q1 plan", start: "2026-12-29T19:00:00Z", people: "Ana and Davi", url: "https://meet.example.com/2" },
    { title: "Tomorrow", start: "2026-12-30T19:00:00Z", people: "Ana", url: "https://meet.example.com/4" },
  ],
  total: 4,
};

const nextMeeting = {
  type: "next",
  lead: "{start|time}",
  title: "{title}",
  detail: "{people}",
  button: { label: "Join", link: "{url}" },
};

function recipe(changes: Record<string, unknown> = {}): WidgetRecipe {
  return WidgetRecipe.parse({
    schemaVersion: 1,
    title: "Meetings today",
    note: "{#count} left",
    reading: {
      tool: "calendar__list",
      items: "meetings",
      where: [
        { field: "start", is: "equal", value: "{today}" },
        { field: "start", is: "after", value: "{now}" },
      ],
      sort: { by: "start" },
    },
    faces: {
      small: [nextMeeting],
      medium: [nextMeeting, { type: "list", lead: "{start|time}", title: "{title}" }],
      large: [nextMeeting, { type: "list", lead: "{start|time}", title: "{title}", detail: "{people}" }],
    },
    whenEmpty: { title: "Nothing left today" },
    ...changes,
  });
}

describe("fillWidget", () => {
  it("keeps today's rows that are still to come, in order, and lists the ones after the next", () => {
    const { view, problems, rows } = fillWidget(recipe(), JSON.stringify(meetings), clock);
    expect(problems).toEqual([]);
    expect(rows).toBe(2);
    expect(view?.note).toBe("2 left");
    expect(view?.faces.medium).toEqual([
      {
        type: "next",
        lead: "02:00 PM",
        title: "Q1 plan",
        detail: "Ana and Davi",
        button: { label: "Join", link: "https://meet.example.com/2" },
      },
      { type: "list", rows: [{ lead: "03:30 PM", title: "Vendor call", detail: null, link: null }] },
    ]);
  });

  it("shows what the recipe says when no row is left", () => {
    const late = { ...clock, now: Date.parse("2026-12-30T04:00:00Z") };
    const { view, problems } = fillWidget(recipe(), JSON.stringify(meetings), late);
    expect(problems).toEqual([]);
    expect(view?.note).toBeNull();
    expect(view?.faces.small).toEqual([{ type: "text", text: "Nothing left today", tone: "strong" }]);
  });

  it("asks for the empty text when the data can run out", () => {
    const late = { ...clock, now: Date.parse("2026-12-30T04:00:00Z") };
    const { problems } = fillWidget(recipe({ whenEmpty: undefined }), JSON.stringify(meetings), late);
    expect(problems.join(" ")).toContain("whenEmpty");
  });

  it("counts, sums and measures progress over the rows", () => {
    const deals = {
      goal: 4,
      deals: [
        { stage: "won", value: 1200 },
        { stage: "won", value: 800.4 },
        { stage: "open", value: 50 },
      ],
    };
    const pieces = [
      { type: "number", value: "{#count stage=won}", label: "of {goal} this month" },
      { type: "progress", value: "{#count stage=won}", total: "{goal}" },
    ];
    const { view, problems } = fillWidget(
      recipe({
        note: "{#sum value|money:USD}",
        reading: { tool: "crm__deals", items: "deals" },
        faces: { small: pieces, medium: pieces, large: pieces },
      }),
      JSON.stringify(deals),
      clock,
    );
    expect(problems).toEqual([]);
    expect(view?.note).toBe("$2,050");
    expect(view?.faces.small).toEqual([
      { type: "number", value: "2", label: "of 4 this month" },
      { type: "progress", share: 0.5 },
    ]);
  });

  const filledWith = (pieces: unknown[], rows: unknown, changes: Record<string, unknown> = {}) =>
    fillWidget(
      recipe({
        note: undefined,
        reading: { tool: "crm__deals", items: "deals" },
        faces: { small: pieces, medium: pieces, large: pieces },
        ...changes,
      }),
      JSON.stringify(rows),
      clock,
    );

  it("draws how much of a goal is done, with the count inside while it is short", () => {
    const ring = [{ type: "ring", value: "{#sum value}", total: "{goal}", label: "of the month" }];
    const short = filledWith(ring, { goal: 8, deals: [{ value: 4 }, { value: 2 }] });
    expect(short.view?.faces.small).toEqual([{ type: "ring", share: 0.75, center: "6/8", label: "of the month" }]);
    const long = filledWith(ring, { goal: 80_000, deals: [{ value: 20_000 }] });
    expect(long.view?.faces.small).toEqual([{ type: "ring", share: 0.25, center: "25%", label: "of the month" }]);
    expect(filledWith(ring, { goal: null, deals: [{ value: 1 }] }).problems).toContain(
      "ring needs a number in value and in total.",
    );
  });

  it("divides one bar by category, the biggest first, and joins what does not fit", () => {
    const stages = { open: 5, proposal: 3, contract: 2, visit: 1, lost: 1, closed: 1 };
    const deals = Object.entries(stages).flatMap(([stage, count]) => Array.from({ length: count }, () => ({ stage })));
    const { view, problems } = filledWith(
      [{ type: "split", by: "stage", rest: "Others" }],
      { deals },
      { words: { open: "Open deals" } },
    );
    const slices = (size: "small" | "large") => {
      const [piece] = view?.faces[size] ?? [];
      return piece?.type === "split" ? piece.slices : [];
    };
    expect(problems).toEqual([]);
    expect(slices("small").map(({ label, value }) => `${label} ${value}`)).toEqual([
      "Open deals 5",
      "proposal 3",
      "contract 2",
      "Others 3",
    ]);
    expect(slices("large")).toHaveLength(5);
    expect(slices("large").reduce((total, slice) => total + slice.share, 0)).toBeCloseTo(1);
  });

  it("adds a field by category and gives fewer parts when a number is above", () => {
    const deals = [
      { stage: "Open", total: 60 },
      { stage: "Proposal", total: 30 },
      { stage: "Contract", total: 10 },
      { stage: null, total: 5 },
    ];
    const pieces = [
      { type: "number", value: "{#sum total}" },
      { type: "split", by: "stage", sum: "total", rest: "Others" },
    ];
    const { view, leftOut } = filledWith(pieces, { deals });
    expect(leftOut).toEqual([]);
    expect(view?.faces.small.at(1)).toMatchObject({
      type: "split",
      slices: [
        { label: "Open", value: "60" },
        { label: "Others", value: "45" },
      ],
    });
    expect(view?.faces.medium.at(1)).toMatchObject({ slices: [{}, {}, {}, { label: "Others", value: "5" }] });
    expect(filledWith([{ type: "split", by: "stage", sum: "price", rest: "Others" }], { deals }).problems).toContain(
      'The field "price" is not in the data.',
    );
  });

  it("lets go of the words under a number when more parts of a split then fit", () => {
    const deals = ["Open", "Proposal", "Contract", "Visit", "Lost"].map((stage, index) => ({
      stage,
      total: 50 - index,
    }));
    const pieces = [
      { type: "number", value: "{#sum total}", label: "open deals" },
      { type: "split", by: "stage", sum: "total", rest: "Others" },
    ];
    const { view, leftOut } = filledWith(pieces, { deals });
    expect(view?.faces.medium).toMatchObject([
      { type: "number", value: "240", label: null },
      { type: "split", slices: [{ label: "Open" }, { label: "Proposal" }, { label: "Contract" }, { label: "Others" }] },
    ]);
    expect(view?.faces.small).toEqual([{ type: "number", value: "240", label: "open deals" }]);
    expect(leftOut).toEqual(["split in small"]);
    expect(view?.faces.large).toMatchObject([{ label: "open deals" }, { type: "split" }]);

    const two = filledWith(pieces, { deals: deals.slice(0, 2) });
    expect(two.view?.faces.medium).toMatchObject([{ label: "open deals" }, { slices: [{}, {}] }]);
  });

  it("groups rows into days and marks today", () => {
    const requests = [
      { id: 1, createdAt: "2026-12-29T14:00:00Z" },
      { id: 2, createdAt: "2026-12-28T14:00:00Z" },
      { id: 3, createdAt: "2026-12-28T15:00:00Z" },
      { id: 4, createdAt: "2026-12-01T15:00:00Z" },
    ];
    const pieces = [{ type: "bars_by_date", date: "createdAt", last: 3 }];
    const { view } = fillWidget(
      recipe({
        note: undefined,
        reading: { tool: "requests__list" },
        faces: { small: pieces, medium: pieces, large: pieces },
      }),
      JSON.stringify(requests),
      clock,
    );
    expect(view?.faces.small).toEqual([
      {
        type: "bars",
        bars: [
          { label: "Sun", value: "0", share: 0, marked: false },
          { label: "Mon", value: "2", share: 1, marked: false },
          { label: "Tue", value: "1", share: 0.5, marked: true },
        ],
      },
    ]);
  });

  it("keeps the latest bars that fit the small size", () => {
    const pieces = [{ type: "bars_by_date", date: "at", last: 7 }];
    const { view } = fillWidget(
      recipe({
        note: undefined,
        reading: { tool: "requests__list" },
        faces: { small: pieces, medium: pieces, large: pieces },
      }),
      JSON.stringify([{ at: "2026-12-29" }]),
      clock,
    );
    const bars = (size: "small" | "medium") => {
      const [piece] = view?.faces[size] ?? [];
      return piece?.type === "bars" ? piece.bars : [];
    };
    expect(bars("small").map((bar) => bar.label)).toEqual(["Fri", "Sat", "Sun", "Mon", "Tue"]);
    expect(bars("small").at(-1)?.marked).toBe(true);
    expect(bars("medium")).toHaveLength(7);
  });

  it("puts the person's words in place of the app's", () => {
    const pieces = [{ type: "list", title: "{title}", detail: "{status|word} · {due|day}" }];
    const { view } = fillWidget(
      recipe({
        note: undefined,
        reading: { tool: "tasks__list" },
        words: { in_progress: "Doing" },
        faces: { small: pieces, medium: pieces, large: pieces },
      }),
      JSON.stringify([
        { title: "Print proof", status: "in_progress", due: "2026-12-30" },
        { title: "Guide", status: "in_progress" },
      ]),
      clock,
    );
    expect(view?.faces.medium).toEqual([
      {
        type: "list",
        rows: [
          { lead: null, title: "Print proof", detail: "Doing · tomorrow", link: null },
          { lead: null, title: "Guide", detail: "Doing", link: null },
        ],
      },
    ]);
  });

  it("names the fields and the lists that are not in the data", () => {
    const pieces = [{ type: "list", title: "{name}" }];
    const wrongField = fillWidget(
      recipe({ faces: { small: pieces, medium: pieces, large: pieces } }),
      JSON.stringify(meetings),
      clock,
    );
    expect(wrongField.problems).toContain('The field "name" is not in the data.');
    expect(wrongField.fields).toEqual(["title", "start", "people", "url"]);
    const wrongList = fillWidget(
      recipe({ reading: { tool: "calendar__list", items: "events" } }),
      JSON.stringify(meetings),
      clock,
    );
    expect(wrongList.view).toBeNull();
    expect(wrongList.problems.join(" ")).toContain("Lists there: meetings.");
    const wrongRule = fillWidget(
      recipe({
        reading: { tool: "calendar__list", items: "meetings", where: [{ field: "state", is: "equal", value: "open" }] },
      }),
      JSON.stringify(meetings),
      clock,
    );
    expect(wrongRule.problems).toContain('The field "state" is not in the data.');
  });

  it("leaves out what has no room and says so", () => {
    const pieces = [
      { type: "number", value: "{#count}", label: "meetings" },
      { type: "bars_by_date", date: "start", last: 3 },
      { type: "list", title: "{title}" },
    ];
    const { view, problems, leftOut } = fillWidget(
      recipe({ faces: { small: pieces, medium: pieces, large: pieces } }),
      JSON.stringify(meetings),
      clock,
    );
    expect(problems).toEqual([]);
    expect(leftOut).toEqual(["bars in small", "bars in medium"]);
    expect(view?.faces.small.map((piece) => piece.type)).toEqual(["number", "list"]);
    expect(view?.faces.large.map((piece) => piece.type)).toEqual(["number", "bars", "list"]);
  });

  it("only keeps https links and escapes what goes into an address", () => {
    const linked = (link: string) =>
      fillWidget(
        recipe({ link, reading: { tool: "crm__deal" }, note: undefined }),
        JSON.stringify({ id: "a/b?c", page: "javascript:alert(1)", title: "One", start: "2026-12-29T19:00:00Z" }),
        clock,
      );
    expect(linked("https://crm.example.com/deals/{id}").view?.link).toBe("https://crm.example.com/deals/a%2Fb%3Fc");
    expect(linked("{page}").view?.link).toBeNull();
    expect(linked("{page}").problems).toContain("A link in a widget must start with https.");
  });

  it("refuses an answer that is not data", () => {
    const { view, problems } = fillWidget(recipe(), "There are no meetings.", clock);
    expect(view).toBeNull();
    expect(problems).toHaveLength(1);
  });
});
