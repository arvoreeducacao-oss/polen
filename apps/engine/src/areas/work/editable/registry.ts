import type { ArtifactKind } from "@polen/shared";
import { boardKind } from "./board/kind.ts";
import { deckKind } from "./deck/deck-kind.ts";
import { designKind } from "./design/design-kind.ts";
import { documentKind } from "./document/document-kind.ts";
import { createToolName, editToolName, type EditableKindEntry } from "./kind-module.ts";
import { presentationKind } from "./presentation/presentation.ts";
import { spreadsheetKindEntry } from "./spreadsheet/kind.ts";
import { videoKind } from "./video/video-kind.ts";

export const editableKinds: EditableKindEntry[] = [
  documentKind,
  boardKind,
  presentationKind,
  deckKind,
  designKind,
  videoKind,
  spreadsheetKindEntry,
];

export const gatedEditableTools: ReadonlySet<string> = new Set([
  createToolName("presentation"),
  editToolName("presentation"),
  editToolName("spreadsheet"),
  createToolName("board"),
  editToolName("board"),
]);

export function editableKindFor(kind: ArtifactKind): EditableKindEntry | null {
  return editableKinds.find((entry) => entry.kind === kind) ?? null;
}
