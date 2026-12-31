import { describe, expect, it } from "vitest";
import type { MentionCandidate } from "./mention.tsx";
import { rankCandidates } from "./mention-rank.ts";

function person(name: string, reachable: boolean | null = true, email: string | null = null): MentionCandidate {
  return { personId: name, name, email, picture: null, reachable };
}

const names = (candidates: MentionCandidate[]) => candidates.map((candidate) => candidate.name);

describe("rankCandidates", () => {
  it("puts a name that starts with the query before one that only contains it", () => {
    const found = rankCandidates([person("Bea Martins"), person("Ana Duarte"), person("Arturo Silva")], "art");
    expect(names(found)).toEqual(["Arturo Silva", "Bea Martins", "Ana Duarte"]);
  });

  it("puts a surname that starts with the query before a name that only contains it", () => {
    const found = rankCandidates([person("Ana Duarte"), person("Lia Artigas")], "art");
    expect(names(found)).toEqual(["Lia Artigas", "Ana Duarte"]);
  });

  it("ranks an e-mail that starts with the query after names that start with it", () => {
    const found = rankCandidates(
      [person("Ana Duarte"), person("Kim Lee", true, "art.kim@northwind.example.com"), person("Arturo Silva")],
      "art",
    );
    expect(names(found)).toEqual(["Arturo Silva", "Kim Lee", "Ana Duarte"]);
  });

  it("ignores accents and case", () => {
    const found = rankCandidates([person("Ana Duarte"), person("Ártemis Lopes")], "ART");
    expect(names(found)).toEqual(["Ártemis Lopes", "Ana Duarte"]);
  });

  it("keeps people who can open the item first within the same rank, and the server order after that", () => {
    const found = rankCandidates(
      [person("Arturo Silva", false), person("Arlene Ruiz", true), person("Arnold Kim", true)],
      "ar",
    );
    expect(names(found)).toEqual(["Arlene Ruiz", "Arnold Kim", "Arturo Silva"]);
  });

  it("keeps the server order when there is no query", () => {
    const found = rankCandidates([person("Zoe Park"), person("Ana Duarte")], " ");
    expect(names(found)).toEqual(["Zoe Park", "Ana Duarte"]);
  });
});
