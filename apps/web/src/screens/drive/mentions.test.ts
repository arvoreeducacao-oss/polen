import { describe, expect, it } from "vitest";
import { bodyParts, insertMention, mentionAt, mentionedIds } from "./mentions.ts";

describe("mentions in a comment", () => {
  it("open while an @ word is being typed, and not inside an e-mail or after a space", () => {
    expect(mentionAt("Can you check @ra", 17)).toEqual({ start: 14, query: "ra" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("ask rafael@northwind.example", 28)).toBeNull();
    expect(mentionAt("@ra and", 7)).toBeNull();
  });

  it("put the whole name in place of what was typed and keep the rest", () => {
    const text = "Can you check @ra with Lia?";
    const match = mentionAt(text, 17);
    if (!match) throw new Error("no match");
    expect(insertMention(text, 17, match, "Rafael Lima")).toEqual({
      text: "Can you check @Rafael Lima with Lia?",
      caret: 27,
    });
  });

  it("send only the people still named in the text, once each", () => {
    const picked = [
      { id: "person_rafa_01", name: "Rafael Lima" },
      { id: "person_lia_001", name: "Lia Moreno" },
      { id: "person_rafa_01", name: "Rafael Lima" },
    ];
    expect(mentionedIds("@Rafael Lima can you check?", picked)).toEqual(["person_rafa_01"]);
  });
});

describe("bodyParts", () => {
  const grace = { id: "person_grace_01", name: "Grace Hall" };
  const gra = { id: "person_gra_0001", name: "Grace" };

  it("cuts the mentioned names out of the text, the longest name first", () => {
    expect(bodyParts("@Grace Hall, I think it lives in the settings.", [gra, grace])).toEqual([
      { mention: grace },
      { text: ", I think it lives in the settings." },
    ]);
    expect(bodyParts("Ask @Grace.", [gra, grace])).toEqual([{ text: "Ask " }, { mention: gra }, { text: "." }]);
  });

  it("leaves a name typed without picking the person, and an e-mail, as text", () => {
    expect(bodyParts("@Lin Park take a look", [grace])).toEqual([{ text: "@Lin Park take a look" }]);
    expect(bodyParts("send to ada@Grace Hall", [grace])).toEqual([{ text: "send to ada@Grace Hall" }]);
    expect(bodyParts("@Grace Hallway", [grace])).toEqual([{ text: "@Grace Hallway" }]);
  });
});
