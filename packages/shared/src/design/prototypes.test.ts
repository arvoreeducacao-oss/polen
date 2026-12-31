import { describe, expect, it } from "vitest";
import { Design } from "./design.ts";
import { designModelView, editDesign } from "./edit.ts";
import { mergeDesignChange } from "./merge.ts";

const design = Design.parse({
  schemaVersion: 2,
  css: "",
  frames: [{ id: "f_menu", name: "Menu", device: "phone", x: 0, y: 0, width: 375, height: 812, html: "<p>Hi</p>" }],
});
const link = "https://polen.example.com/drive/i/drivepage1?tab=document";

describe("linked prototypes", () => {
  it("links a Drive page by its link or id, renames it and takes it off", () => {
    const linked = editDesign(design, [{ op: "add_prototype", prototype: link, name: "Phone" }]);
    expect(linked.prototypes).toEqual([{ id: "drivepage1", name: "Phone" }]);
    expect(designModelView(linked)).toContain("Linked prototypes: Phone (drivepage1).");
    const renamed = editDesign(linked, [{ op: "add_prototype", prototype: "drivepage1", name: "Menu on a phone" }]);
    expect(renamed.prototypes).toEqual([{ id: "drivepage1", name: "Menu on a phone" }]);
    expect(editDesign(renamed, [{ op: "remove_prototype", prototype: "drivepage1" }]).prototypes).toEqual([]);
  });

  it("refuses what is not a Drive item, a missing name and a page that is not linked", () => {
    expect(() => editDesign(design, [{ op: "add_prototype", prototype: "https://example.com", name: "Menu" }])).toThrow(
      "not a Drive item id",
    );
    expect(() => editDesign(design, [{ op: "add_prototype", prototype: link }])).toThrow("needs name");
    expect(() => editDesign(design, [{ op: "remove_prototype", prototype: link }])).toThrow("No prototype drivepage1");
  });

  it("keeps pages two people linked at the same time", () => {
    const mine = editDesign(design, [{ op: "add_prototype", prototype: "drivepage1", name: "Phone" }]);
    const theirs = editDesign(design, [{ op: "add_prototype", prototype: "drivepage2", name: "Computer" }]);
    expect(mergeDesignChange(design, mine, theirs)?.prototypes?.map((entry) => entry.id)).toEqual([
      "drivepage2",
      "drivepage1",
    ]);
  });
});
