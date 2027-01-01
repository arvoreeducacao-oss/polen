import { describe, expect, it } from "vitest";
import { mentionChoices } from "./mention-choices.ts";
import type { FileCandidate } from "./mention-files.ts";
import type { MentionCandidate } from "./mention.tsx";

const people = Array.from({ length: 8 }, (_, at): MentionCandidate => {
  return { personId: `person_${at}`, name: `Person ${at}`, email: null, picture: null, reachable: true };
});
const file: FileCandidate = {
  id: "file_0001",
  title: "Launch plan",
  folder: false,
  category: "document",
  place: "mine",
};

describe("what @ offers", () => {
  it("lists people first and leaves room for the files", () => {
    const choices = mentionChoices(people, [file]);
    expect(choices).toHaveLength(6);
    expect(choices.at(4)?.person?.personId).toBe("person_4");
    expect(choices.at(-1)?.file).toEqual(file);
  });

  it("lists everyone found when there is no file, and files alone when there is no one", () => {
    expect(mentionChoices(people, [])).toHaveLength(8);
    expect(mentionChoices([], [file])).toEqual([{ file }]);
  });
});
