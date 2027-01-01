import { describe, expect, it } from "vitest";
import { knownItemIn, listedItemIn } from "./known-item.ts";

const roadmap = {
  id: "doc_1",
  kind: "artifact",
  artifactKind: "spreadsheet",
  title: "Northwind roadmap",
  parentId: "folder_1",
  currentVersion: 4,
  access: { owner: true, role: null },
};

describe("what is already known about a Drive item", () => {
  it("finds the item in a folder list, in a search result and among the recent ones", () => {
    const known = { kind: "artifact", artifactKind: "spreadsheet", title: "Northwind roadmap" };
    expect(knownItemIn([[roadmap]], "doc_1")).toMatchObject({ ...known, parentId: "folder_1", currentVersion: 4 });
    expect(knownItemIn([{ items: [roadmap] }], "doc_1")).toMatchObject(known);
    expect(knownItemIn([{ results: [{ item: roadmap, snippet: "" }] }], "doc_1")).toMatchObject(known);
    const opened = { itemId: "doc_1", kind: "artifact", artifactKind: "spreadsheet", title: "Northwind roadmap" };
    expect(knownItemIn([{ pins: [], recent: [opened], frequent: [] }], "doc_1")).toMatchObject({
      ...known,
      currentVersion: null,
    });
    expect(knownItemIn([roadmap], "doc_1")).toMatchObject(known);
  });

  it("joins what each place knows and keeps the newest version", () => {
    const opened = { itemId: "doc_1", kind: "artifact", artifactKind: "spreadsheet", title: "Northwind roadmap" };
    const { artifactKind: _kind, ...withoutKind } = roadmap;
    expect(knownItemIn([[withoutKind], { recent: [opened] }, [{ ...roadmap, currentVersion: 6 }]], "doc_1")).toEqual({
      kind: "artifact",
      artifactKind: "spreadsheet",
      title: "Northwind roadmap",
      parentId: "folder_1",
      currentVersion: 6,
    });
  });

  it("answers nothing when the item was never listed or the data has another shape", () => {
    expect(knownItemIn([[{ id: "doc_2", kind: "page" }]], "doc_1")).toBeNull();
    expect(knownItemIn([undefined, null, "x", 3, { status: "ok" }, [null, 4]], "doc_1")).toBeNull();
    expect(knownItemIn([[{ id: "doc_1" }]], "doc_1")).toBeNull();
  });

  it("only hands over an item that came whole from a list", () => {
    const opened = { itemId: "doc_1", kind: "artifact", title: "Northwind roadmap" };
    expect(listedItemIn([{ recent: [opened] }], "doc_1")).toBeUndefined();
    expect(listedItemIn([{ recent: [opened] }, { items: [roadmap] }], "doc_1")).toEqual(roadmap);
  });
});
