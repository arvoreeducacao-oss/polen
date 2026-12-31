import { describe, expect, it } from "vitest";
import { roomUserOf } from "../document/document-room.ts";
import { firstName, presenceCellAt, sheetPeople, type ShownLines } from "./sheet-presence.ts";

const lines: ShownLines = new Map([["sheet-1", { rows: ["r1", "r2", "r3"], columns: ["c1", "c2"] }]]);
const self = { clientId: 1, personId: "ada" };
const bruno = roomUserOf("bruno", "Bruno Tavares");
const lia = roomUserOf("lia", "Lia Campos");

describe("presenceCellAt", () => {
  it("names the row and column the screen shows by their room ids", () => {
    expect(presenceCellAt("sheet-1", 1, 1, lines)).toEqual({
      sheetId: "sheet-1",
      row: 1,
      column: 1,
      rowId: "r2",
      columnId: "c2",
    });
  });

  it("keeps only the position for a cell past the lines the room has", () => {
    expect(presenceCellAt("sheet-1", 9, 4, lines)).toEqual({ sheetId: "sheet-1", row: 9, column: 4 });
    expect(presenceCellAt("sheet-2", 0, 0, lines)).toEqual({ sheetId: "sheet-2", row: 0, column: 0 });
  });
});

describe("sheetPeople", () => {
  it("places another person's cell by its row id after a row was inserted above it", () => {
    const states = new Map<number, unknown>([
      [2, { user: bruno, cell: { sheetId: "sheet-1", row: 1, column: 0, rowId: "r2", columnId: "c1" } }],
    ]);
    const shown: ShownLines = new Map([["sheet-1", { rows: ["r1", "new", "r2", "r3"], columns: ["c1", "c2"] }]]);
    expect(sheetPeople(states, self, shown)).toEqual([{ key: "2", user: bruno, target: "sheet-1!A3" }]);
  });

  it("hides a person whose row this screen no longer has", () => {
    const states = new Map<number, unknown>([
      [2, { user: bruno, cell: { sheetId: "sheet-1", row: 1, column: 0, rowId: "gone", columnId: "c1" } }],
    ]);
    expect(sheetPeople(states, self, lines)).toEqual([]);
  });

  it("uses the position for a cell past the lines the room has", () => {
    const states = new Map<number, unknown>([[3, { user: lia, cell: { sheetId: "sheet-1", row: 11, column: 4 } }]]);
    expect(sheetPeople(states, self, lines)).toEqual([{ key: "3", user: lia, target: "sheet-1!E12" }]);
  });

  it("leaves out this screen, the same person in another tab and states it cannot read", () => {
    const cell = { sheetId: "sheet-1", row: 0, column: 0 };
    const states = new Map<number, unknown>([
      [1, { user: roomUserOf("ada", "Ada"), cell }],
      [4, { user: roomUserOf("ada", "Ada"), cell }],
      [5, { cell }],
      [6, { user: bruno }],
      [7, { user: bruno, cell: { ...cell, row: -1 } }],
      [8, { user: bruno, cell: { ...cell, rowId: "x".repeat(65) } }],
      [9, null],
    ]);
    expect(sheetPeople(states, self, lines)).toEqual([]);
  });

  it("shows the model's cell like any other person's", () => {
    const states = new Map<number, unknown>([
      [
        10,
        {
          user: { name: "Assistant", personId: "model", model: true },
          cell: { sheetId: "sheet-1", row: 0, column: 1 },
        },
      ],
    ]);
    const [person] = sheetPeople(states, self, lines);
    expect(person?.user.model).toBe(true);
    expect(person?.target).toBe("sheet-1!B1");
  });
});

describe("firstName", () => {
  it("shows only the first name over the cell", () => {
    expect(firstName("  Bruno Tavares ")).toBe("Bruno");
    expect(firstName("   ")).toBe("");
  });
});
