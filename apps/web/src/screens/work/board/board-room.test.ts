import { describe, expect, it } from "vitest";
import { boardCollaborators, boardPresence, presenceBoardField, removedInRoom } from "./board-room.ts";

const ada = { name: "Ada Lovelace", personId: "person_ada", hue: "lilac" };
const grace = { name: "Grace Hopper", personId: "person_grace", hue: "coral" };

describe("people on a live board", () => {
  it("shows each other person's pointer and selection in their color", () => {
    const states = new Map<number, unknown>([
      [1, { user: ada, [presenceBoardField]: boardPresence({ x: 40, y: 12 }, "down", ["plan"]) }],
      [2, { user: grace, [presenceBoardField]: boardPresence({ x: 5, y: 5 }, "up", []) }],
    ]);
    const collaborators = boardCollaborators(states, { clientId: 2, personId: "person_grace" });
    expect([...collaborators.entries()]).toEqual([
      [
        "1",
        {
          id: "person_ada",
          username: "Ada Lovelace",
          color: { background: "#6c55e0", stroke: "#6c55e0" },
          pointer: { x: 40, y: 12, tool: "pointer" },
          button: "down",
          selectedElementIds: { plan: true },
        },
      ],
    ]);
  });

  it("lists a person who has not moved the pointer yet, and ignores what it cannot read", () => {
    const states = new Map<number, unknown>([
      [1, { user: ada }],
      [3, { user: { ...grace, personId: "person_other" }, [presenceBoardField]: { pointer: { x: "far" } } }],
      [4, { user: { name: "No color", personId: "person_x" } }],
      [5, null],
    ]);
    const collaborators = boardCollaborators(states, { clientId: 9, personId: "person_me" });
    expect([...collaborators.keys()]).toEqual(["1", "3"]);
    expect(collaborators.get("1")).toMatchObject({ button: "up", selectedElementIds: {} });
    expect(collaborators.get("1")).not.toHaveProperty("pointer");
  });

  it("finds the shapes someone else deleted since the board was last shown", () => {
    expect(removedInRoom([{ id: "a" }, { id: "b" }, { id: "c" }], [{ id: "a" }, { id: "c" }, { id: "d" }])).toEqual(
      new Set(["b"]),
    );
  });
});
