import type { ArtifactKind } from "@polen/shared";
import { boardKindView } from "./board/kind-view.ts";
import { deckView } from "./deck/index.ts";
import { designView } from "./design/index.ts";
import { documentView } from "./document/view.ts";
import type { EditableKindEntry } from "./kind-view.tsx";
import { presentationView } from "./presentation/index.ts";
import { spreadsheetKindView } from "./spreadsheet/view.ts";
import { videoView } from "./video/index.ts";

export const editableKindViews: EditableKindEntry[] = [
  documentView,
  boardKindView,
  presentationView,
  deckView,
  designView,
  videoView,
  spreadsheetKindView,
];

export function editableKindViewFor(kind: ArtifactKind): EditableKindEntry | null {
  return editableKindViews.find((entry) => entry.kind === kind) ?? null;
}
