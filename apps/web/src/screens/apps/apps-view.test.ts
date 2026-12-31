import { describe, expect, it } from "vitest";
import type { DriveOpened, DrivePin, DriveShortcutList } from "@polen/shared";
import { appsView, type LibraryApp } from "./apps-view.ts";

const base = {
  kind: "artifact" as const,
  artifactKind: "html" as const,
  parentId: null,
  parentTitle: null,
  owner: true,
  company: false,
  made: true,
};

const pin = (itemId: string, title: string, extra: Partial<DrivePin> = {}): DrivePin => ({
  ...base,
  itemId,
  title,
  pinnedAt: "2026-12-16T12:00:00.000Z",
  ...extra,
});

const open = (itemId: string, title: string, extra: Partial<DriveOpened> = {}): DriveOpened => ({
  ...base,
  itemId,
  title,
  openedAt: "2026-12-16T12:00:00.000Z",
  opens: 2,
  ...extra,
});

const library: LibraryApp[] = [
  {
    key: "a:1",
    itemId: "item_queue_0001",
    title: "Request queue",
    href: "/drive/i/item_queue_0001",
    made: true,
    updatedAt: "2026-12-10T12:00:00.000Z",
  },
  {
    key: "a:2",
    itemId: null,
    title: "Readjustment calculator",
    href: "/files/local_calc",
    made: true,
    updatedAt: "2026-12-11T12:00:00.000Z",
  },
];

const data: DriveShortcutList = {
  pins: [
    pin("item_sales_0001", "Weekly sales board"),
    pin("item_notes_0001", "One-on-one notes", { kind: "page", artifactKind: null }),
  ],
  recent: [
    open("item_queue_0001", "Request queue"),
    open("item_goals_0001", "Sales team goals", { owner: false, company: true }),
    open("item_doc_00001", "Renewal notes", { artifactKind: "markdown" }),
  ],
  frequent: [open("item_queue_0001", "Request queue", { opens: 9 })],
};

describe("apps page", () => {
  it("keeps only apps, and lists the person's own apps that are not already shown", () => {
    const view = appsView(data, library, { filter: "all", query: "" });
    expect(view.pins.map((entry) => entry.itemId)).toEqual(["item_sales_0001"]);
    expect(view.recent.map((entry) => entry.itemId)).toEqual(["item_queue_0001", "item_goals_0001"]);
    expect(view.library.map((app) => app.key)).toEqual(["a:2"]);
    expect(view.none).toBe(false);
  });

  it("filters by who owns the app and finds it by name without accents", () => {
    expect(appsView(data, library, { filter: "company", query: "" }).recent.map((entry) => entry.itemId)).toEqual([
      "item_goals_0001",
    ]);
    expect(appsView(data, library, { filter: "shared", query: "" }).library).toEqual([]);
    expect(appsView(data, library, { filter: "all", query: "réquest" }).frequent.map((entry) => entry.itemId)).toEqual([
      "item_queue_0001",
    ]);
  });

  it("is empty only when there is no app at all", () => {
    expect(appsView({ pins: [], recent: [], frequent: [] }, [], { filter: "all", query: "" }).none).toBe(true);
    expect(appsView({ pins: [], recent: [], frequent: [] }, library, { filter: "all", query: "" }).none).toBe(false);
  });
});
