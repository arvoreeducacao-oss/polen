import { describe, expect, it } from "vitest";
import type { DocumentInline } from "@polen/shared";
import { cellPeople, toggledPerson } from "./person-cell-people.ts";

const mention = (personId: string, name: string): DocumentInline => ({
  type: "mention",
  props: { personId, name, variant: "person" },
});
const ana = { personId: "person_ana_01", name: "Ana Lima" };
const caio = { personId: "person_caio_01", name: "Caio Lemos" };

describe("people in a person cell", () => {
  it("adds a person after the ones already in the cell", () => {
    expect(toggledPerson([mention(ana.personId, ana.name)], caio)).toEqual([
      mention(ana.personId, ana.name),
      mention(caio.personId, caio.name),
    ]);
  });

  it("removes a person who is already in the cell and keeps the others", () => {
    const content = [mention(ana.personId, ana.name), mention(caio.personId, caio.name)];
    expect(toggledPerson(content, ana)).toEqual([mention(caio.personId, caio.name)]);
  });

  it("drops loose text and repeated people from the cell", () => {
    const content: DocumentInline[] = [
      { type: "text", text: "Ana and ", styles: {} },
      mention(ana.personId, ana.name),
      mention(ana.personId, ana.name),
    ];
    expect(cellPeople(content)).toEqual([ana]);
    expect(toggledPerson(content, caio)).toEqual([mention(ana.personId, ana.name), mention(caio.personId, caio.name)]);
  });

  it("leaves the cell empty when the last person is removed", () => {
    expect(toggledPerson([mention(ana.personId, ana.name)], ana)).toEqual([]);
  });
});
