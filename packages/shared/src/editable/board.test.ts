import { describe, expect, it } from "vitest";
import { editableArtifactText, editableFileIds, editableKindSpecs, renameEditableFiles } from "../editable.ts";
import { boardKindSpec } from "./board.ts";
import { boardFromModelInput } from "../board/model-input.ts";
import { serializeBoardScene } from "../board/scene.ts";
import { seededIdentity } from "../board/test-support.ts";

describe("board kind spec", () => {
  it("is the registered spec for boards and starts empty", () => {
    expect(editableKindSpecs.board).toBe(boardKindSpec);
    expect(boardKindSpec.content.safeParse(boardKindSpec.empty()).success).toBe(true);
  });

  it("gives the Drive and search the words on the board", () => {
    const built = boardFromModelInput(
      { elements: [{ id: "q", type: "sticky", text: "Who owns the Northwind import?" }] },
      seededIdentity(),
    );
    if (!built.ok) throw new Error(built.error);
    expect(editableArtifactText("board", serializeBoardScene(built.scene))).toBe("Who owns the Northwind import?");
    expect(editableArtifactText("board", "{}")).toBeNull();
  });

  it("lists the stored files of a board's pictures and renames them, leaving embedded ones as they are", () => {
    const board = {
      ...boardKindSpec.empty(),
      files: {
        photo: { id: "photo", mimeType: "image/jpeg", fileId: "file_0123456789abcdef", created: 1 },
        icon: { id: "icon", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zy8+", created: 1 },
      },
    };
    const raw = JSON.stringify(board);
    expect(editableFileIds("board", raw)).toEqual(["file_0123456789abcdef"]);
    const renamed = JSON.parse(
      renameEditableFiles("board", raw, new Map([["file_0123456789abcdef", "file_fedcba9876543210"]])),
    );
    expect(renamed.files.photo.fileId).toBe("file_fedcba9876543210");
    expect(renamed.files.icon).toEqual(board.files.icon);
  });

  it("does not count the editor's drawing order or an empty list of bound shapes as a change", () => {
    const entries = boardKindSpec.changes?.entries;
    if (!entries) throw new Error("boards list their changes");
    const built = boardFromModelInput({ elements: [{ id: "q", type: "sticky", text: "Kickoff" }] }, seededIdentity());
    if (!built.ok) throw new Error(built.error);
    const opened = {
      ...built.scene,
      elements: built.scene.elements.map((element, position) => ({
        ...element,
        index: `a${position}`,
        version: element.version + 1,
        boundElements: element.boundElements ?? [],
      })),
    };
    expect(entries(opened)).toEqual(entries(built.scene));
  });
});
