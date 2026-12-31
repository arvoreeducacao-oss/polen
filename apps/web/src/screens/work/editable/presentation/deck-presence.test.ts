import { describe, expect, it } from "vitest";
import { deckPeople, presenceSlideField, slidePresence } from "./deck-presence.ts";

const ana = { name: "Ana Souza", personId: "p_ana", hue: "sky" };
const bruno = { name: "Bruno Lima", personId: "p_bruno", hue: "rose" };
const model = { name: "Northwind assistant", personId: "p_model", model: true };

describe("deckPeople", () => {
  it("lists everyone else on a slide with what they selected, the model included", () => {
    const states = new Map<number, unknown>([
      [1, { user: ana, [presenceSlideField]: slidePresence("s_mine", ["heading"]) }],
      [2, { user: bruno, [presenceSlideField]: slidePresence("s_plan", ["e_chart", "body"]) }],
      [3, { user: model, [presenceSlideField]: slidePresence("s_plan", []) }],
    ]);
    const people = deckPeople(states, { clientId: 1, personId: "p_ana" });
    expect(people.map((person) => [person.user.name, person.slideId, person.selected])).toEqual([
      ["Bruno Lima", "s_plan", ["e_chart", "body"]],
      ["Northwind assistant", "s_plan", []],
    ]);
    expect(people[1]?.user.model).toBe(true);
  });

  it("leaves out the same person in another tab, someone with no slide, and a malformed slide", () => {
    const states = new Map<number, unknown>([
      [2, { user: ana, [presenceSlideField]: slidePresence("s_plan", []) }],
      [3, { user: bruno }],
      [4, { user: { ...bruno, personId: "p_carla" }, [presenceSlideField]: { slideId: "", selected: [] } }],
      [5, { user: { ...bruno, personId: "p_davi" }, [presenceSlideField]: { slideId: "s_plan", selected: "body" } }],
    ]);
    expect(deckPeople(states, { clientId: 1, personId: "p_ana" })).toEqual([]);
  });

  it("caps how many pieces one person shares", () => {
    const many = Array.from({ length: 80 }, (_, at) => `e_${at}`);
    expect(slidePresence("s_plan", many).selected).toHaveLength(50);
  });
});
