import { describe, expect, it } from "vitest";
import { translate } from "@polen/shared/i18n";
import { artifactHref } from "./artifacts/artifact-card.tsx";
import { workToolTitle } from "./tool-titles.ts";

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate("en", key, vars);

function toolPart(name: string, input: unknown, output: string | null) {
  return { type: "tool" as const, id: "call_1", name, title: null, input, output, status: "done" as const };
}

describe("workToolTitle", () => {
  it("names the artifact and its version once the tool answers", () => {
    const output = JSON.stringify({ artifactId: "art_1", version: 3, title: "Pricing calculator", kind: "react" });
    expect(workToolTitle(toolPart("update_artifact", { id: "art_1" }, output), t)).toEqual({
      verb: "Updated",
      detail: "Pricing calculator, version 3",
    });
  });

  it("uses the requested title while the tool runs, also through the plan bridge", () => {
    expect(workToolTitle(toolPart("mcp__moss__create_artifact", { title: "Board update" }, null), t)).toEqual({
      verb: "Created",
      detail: "Board update",
    });
  });

  it("names every tool that makes or changes an editable file", () => {
    const output = JSON.stringify({ artifactId: "art_2", version: 2, title: "Launch plan", kind: "document" });
    expect(workToolTitle(toolPart("mcp__moss__edit_document", { id: "art_2" }, output), t)).toEqual({
      verb: "Edited the document",
      detail: "Launch plan, version 2",
    });
    const pt = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate("pt-BR", key, vars);
    const verbs = [
      "create_document",
      "edit_document",
      "create_spreadsheet",
      "edit_spreadsheet",
      "read_spreadsheet",
      "import_spreadsheet",
      "create_presentation",
      "edit_presentation",
      "open_presentation",
      "create_deck",
      "edit_deck",
      "create_board",
      "edit_board",
      "create_design",
      "edit_design",
    ].map((name) => workToolTitle(toolPart(name, {}, null), pt)?.verb);
    expect(verbs).toEqual([
      "Escreveu o documento",
      "Editou o documento",
      "Criou a planilha",
      "Editou a planilha",
      "Leu a planilha",
      "Abriu o arquivo como planilha",
      "Criou a apresentação",
      "Editou a apresentação",
      "Abriu o PowerPoint",
      "Criou a apresentação",
      "Editou a apresentação",
      "Desenhou o quadro",
      "Editou o quadro",
      "Criou o design",
      "Editou o design",
    ]);
  });

  it("leaves other tools alone", () => {
    expect(workToolTitle(toolPart("web_search", { query: "x" }, null), t)).toBeNull();
  });
});

describe("artifactHref", () => {
  it("keeps the chat address and replaces the artifact", () => {
    expect(artifactHref("/c/chat_1", "?artifact=art_old&v=1&x=2", "art_new", 4)).toBe(
      "/c/chat_1?artifact=art_new&v=4&x=2",
    );
  });
});
