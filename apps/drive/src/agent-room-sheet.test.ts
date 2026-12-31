import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { liveRoomSnapshot, readLiveRoom, writeLiveRoom, writeLiveRoomChange } from "@polen/shared/live-room";
import { Workbook, applySpreadsheetOps, emptyWorkbook } from "@polen/shared/spreadsheet";
import { AgentEdit } from "./agent-edit.ts";
import { applyAgentEditToRoom } from "./agent-room-save.ts";

function applied(workbook: Workbook, operations: unknown[]): Workbook {
  const result = applySpreadsheetOps(workbook, operations);
  if (!result.ok) throw new Error(result.message);
  return result.workbook;
}

function budget(): Workbook {
  return applied(emptyWorkbook("Budget"), [
    {
      op: "set_range",
      range: "A1",
      values: [
        ["Item", "Cost"],
        ["Books", 120],
        ["Paper", 30],
        ["Ink", 45],
        ["Total", "=SUM(B2:B4)"],
      ],
    },
    { op: "merge_range", range: "A7:B8" },
  ]);
}

function sync(from: Y.Doc, to: Y.Doc) {
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
}

function roomWorkbook(doc: Y.Doc): Workbook {
  return Workbook.parse(readLiveRoom(doc)?.content);
}

function personTypes(doc: Y.Doc, operations: unknown[]) {
  const shown = liveRoomSnapshot(doc);
  if (!shown) throw new Error("no room");
  writeLiveRoomChange(doc, shown, applied(Workbook.parse(shown.content), operations));
}

async function agentEdits(doc: Y.Doc, operations: unknown[]) {
  await applyAgentEditToRoom(doc, AgentEdit.parse({ kind: "spreadsheet", operations }));
}

describe("an AI tool changing rows of a spreadsheet someone has open", () => {
  it("inserts rows as new lines, so a cell a person types at the same time stays on its row", async () => {
    const room = new Y.Doc();
    writeLiveRoom(room, "spreadsheet", budget());
    const person = new Y.Doc();
    sync(room, person);
    personTypes(person, [{ op: "set_range", range: "B4", values: [[50]] }]);
    await agentEdits(room, [{ op: "insert_rows", before: 3 }]);
    sync(person, room);
    sync(room, person);
    const sheet = roomWorkbook(room).sheets[0]!;
    expect(sheet.cells.A5).toEqual({ value: "Ink" });
    expect(sheet.cells.B5).toEqual({ value: 50 });
    expect(sheet.cells.B4).toEqual({ value: 30 });
    expect(sheet.cells.B6).toEqual({ formula: "=SUM(B2:B5)" });
    expect(sheet.merges).toEqual(["A8:B9"]);
    expect(roomWorkbook(person)).toEqual(roomWorkbook(room));
  });

  it("deletes rows as lines, so a cell a person types below them moves up with its row", async () => {
    const room = new Y.Doc();
    writeLiveRoom(room, "spreadsheet", budget());
    const person = new Y.Doc();
    sync(room, person);
    personTypes(person, [{ op: "set_range", range: "A4", values: [["Ink cartridges"]] }]);
    await agentEdits(room, [{ op: "delete_rows", rows: "2:3" }]);
    sync(person, room);
    sync(room, person);
    const sheet = roomWorkbook(room).sheets[0]!;
    expect(sheet.cells.A2).toEqual({ value: "Ink cartridges" });
    expect(sheet.cells.B3).toEqual({ formula: "=SUM(B2:B2)" });
    expect(sheet.cells.A4).toBeUndefined();
  });

  it("lands the same workbook the operations make on their own", async () => {
    const operations = [
      { op: "set_range", range: "C1", values: [["Note"]] },
      { op: "freeze_panes", rows: 2, columns: 0 },
      { op: "insert_rows", before: 2, count: 2 },
      { op: "delete_columns", columns: "C" },
      { op: "insert_columns", before: "B" },
      { op: "delete_rows", rows: "8" },
      { op: "set_borders", range: "A1:C1", edges: "bottom" },
    ];
    const room = new Y.Doc();
    writeLiveRoom(room, "spreadsheet", budget());
    await agentEdits(room, operations);
    expect(roomWorkbook(room)).toEqual(applied(budget(), operations));
  });
});
