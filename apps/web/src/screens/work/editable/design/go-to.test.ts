import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { findInText, goToResults } from "./go-to.ts";

const frame = (id: string, name: string, number: number, section: string | null, route?: string) => ({
  id,
  name,
  number,
  section,
  route,
  device: "desktop",
  x: 0,
  y: 0,
  width: 1440,
  height: 900,
  html: "",
});

const design = Design.parse({
  schemaVersion: 2,
  css: "",
  start: null,
  sections: [
    { id: "s_classes", name: "Turmas" },
    { id: "s_empty", name: "Turmas antigas" },
  ],
  frames: [
    frame("f_list", "Lista de turmas", 3, "s_classes", "/classes"),
    frame("f_class", "Turma", 4, "s_classes", "/classes/:id"),
    frame("f_report", "Relatório", 12, null, "/reports/turma"),
    frame("f_sign", "Entrar", 1, null),
  ],
});

describe("go to", () => {
  it("finds frames by name, then by address, with the name that starts with the words first", () => {
    const results = goToResults(design, "turma");
    expect(results.frames.map((hit) => hit.frame.id)).toEqual(["f_class", "f_list", "f_report"]);
    expect(results.frames[0]?.section).toBe("Turmas");
    expect(results.frames[2]?.route).toEqual([[9, 14]]);
  });

  it("puts the frame with that number first, with or without #", () => {
    expect(goToResults(design, "12").frames[0]?.frame.id).toBe("f_report");
    expect(goToResults(design, "#4").frames[0]?.frame.id).toBe("f_class");
  });

  it("finds sections with frames, and lists everything in number order when the search is empty", () => {
    expect(goToResults(design, "turma").sections).toEqual([
      { id: "s_classes", name: "Turmas", count: 2, match: [[0, 5]] },
    ]);
    expect(goToResults(design, "").frames.map((hit) => hit.number)).toEqual([1, 3, 4, 12]);
  });

  it("ignores accents and case, and marks the original letters", () => {
    expect(findInText("Relatório", "RELATORIO")).toEqual([[0, 9]]);
    expect(findInText("Página da turma", "pagina")).toEqual([[0, 6]]);
    expect(findInText("Entrar", "sair")).toBeNull();
  });

  it("needs every word, in any order, and marks each one", () => {
    expect(findInText("Lista de turmas", "turma lis")).toEqual([
      [0, 3],
      [9, 14],
    ]);
    expect(findInText("Lista de turmas", "turma aluno")).toBeNull();
    expect(goToResults(design, "lista turma").frames.map((hit) => hit.frame.id)).toEqual(["f_list"]);
  });
});
