import type { EditableKindSpec } from "../editable.ts";
import { signatureOf } from "../artifact-change.ts";
import { boardToSearchText } from "../board/model-view.ts";
import { BoardScene, emptyBoardScene, renameStoredBoardFiles, storedBoardFileIds } from "../board/scene.ts";

export const boardKindSpec: EditableKindSpec<BoardScene> = {
  kind: "board",
  content: BoardScene,
  empty: emptyBoardScene,
  searchText: boardToSearchText,
  files: {
    ids: storedBoardFileIds,
    rename: renameStoredBoardFiles,
  },
  changes: {
    unit: "shape",
    entries: (scene) => {
      const live = scene.elements.filter((element) => !element.isDeleted);
      const labels = new Map(
        live.flatMap((element) =>
          element.type === "text" && element.containerId ? [[element.containerId, element.text] as const] : [],
        ),
      );
      return live
        .filter((element) => !(element.type === "text" && element.containerId))
        .map(
          (element) =>
            [
              element.id,
              `${signatureOf(element, ["version", "versionNonce", "updated", "seed", "boundElements", "index"])}${labels.get(element.id) ?? ""}`,
            ] as const,
        );
    },
  },
};
