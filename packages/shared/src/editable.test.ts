import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  editableArtifactText,
  editableKindSpecs,
  parseEditableContent,
  serializeEditableContent,
  type EditableKindSpec,
} from "./editable.ts";
import {
  ArtifactAuthor,
  ArtifactKind,
  ArtifactSelection,
  artifactFileName,
  editableArtifactKinds,
  isEditableArtifactKind,
  maxArtifactBytes,
  maxBytesForArtifactKind,
  maxEditableArtifactBytes,
} from "./work.ts";

const NoteContent = z.object({ schemaVersion: z.literal(1), lines: z.array(z.string().max(200)).max(50) }).strict();

const noteSpec: EditableKindSpec<z.infer<typeof NoteContent>> = {
  kind: "document",
  content: NoteContent,
  empty: () => ({ schemaVersion: 1, lines: [] }),
  searchText: (content) => content.lines.join(" "),
};

const registeredSpecs = { ...editableKindSpecs };

afterEach(() => {
  for (const kind of editableArtifactKinds) delete editableKindSpecs[kind];
  Object.assign(editableKindSpecs, registeredSpecs);
});

describe("editable artifact kinds", () => {
  it("adds the editable kinds to the artifact kinds", () => {
    for (const kind of ["document", "presentation", "spreadsheet", "board", "deck"]) {
      expect(ArtifactKind.safeParse(kind).success).toBe(true);
      expect(isEditableArtifactKind(kind)).toBe(true);
    }
    expect(isEditableArtifactKind("markdown")).toBe(false);
    expect(isEditableArtifactKind("image")).toBe(false);
  });

  it("gives editable kinds the larger size limit and a json file name", () => {
    expect(maxBytesForArtifactKind("presentation")).toBe(maxEditableArtifactBytes);
    expect(maxBytesForArtifactKind("html")).toBe(maxArtifactBytes);
    expect(artifactFileName("Q3 kickoff deck", "presentation", null)).toBe("q3-kickoff-deck.json");
  });
});

describe("ArtifactAuthor", () => {
  it("accepts a person or an AI with its model", () => {
    expect(ArtifactAuthor.parse({ type: "person" })).toEqual({ type: "person" });
    expect(ArtifactAuthor.parse({ type: "ai", model: "claude-sonnet-5-5" })).toEqual({
      type: "ai",
      model: "claude-sonnet-5-5",
    });
  });

  it("refuses an AI without a model and extra fields", () => {
    expect(ArtifactAuthor.safeParse({ type: "ai" }).success).toBe(false);
    expect(ArtifactAuthor.safeParse({ type: "person", model: "x" }).success).toBe(false);
  });
});

describe("ArtifactSelection", () => {
  it("carries the targets and a label people can read", () => {
    const selection = { artifactId: "art_1", version: 3, targets: ["slide_b2"], label: "slide 3" };
    expect(ArtifactSelection.parse(selection)).toEqual(selection);
    expect(ArtifactSelection.safeParse({ ...selection, targets: [] }).success).toBe(false);
  });
});

describe("parseEditableContent", () => {
  it("round-trips content through its stored text", () => {
    const content = { schemaVersion: 1 as const, lines: ["Goals", "Close $2.4M"] };
    expect(parseEditableContent(noteSpec, serializeEditableContent(content))).toEqual({ ok: true, content });
  });

  it("explains broken JSON and content in the wrong shape", () => {
    expect(parseEditableContent(noteSpec, "{nope")).toEqual({ ok: false, message: "The content is not valid JSON." });
    const wrong = parseEditableContent(noteSpec, JSON.stringify({ schemaVersion: 2, lines: [] }));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.message).toContain("document format");
  });
});

describe("editableArtifactText", () => {
  it("is null until the kind registers its spec", () => {
    delete editableKindSpecs.document;
    expect(editableArtifactText("document", JSON.stringify({ schemaVersion: 1, lines: ["a"] }))).toBeNull();
  });

  it("uses the registered spec for search text", () => {
    editableKindSpecs.document = noteSpec;
    expect(editableArtifactText("document", JSON.stringify({ schemaVersion: 1, lines: ["Goals", "Plays"] }))).toBe(
      "Goals Plays",
    );
    expect(editableArtifactText("document", "{nope")).toBeNull();
  });

  it("ignores the kinds that are not editable", () => {
    expect(editableArtifactText("markdown", "# Title")).toBeNull();
  });
});
