import type { EditableKindSpec } from "../editable.ts";
import { Video, blankVideo, renameVideoFiles, videoFileIds, videoSearchText } from "../video/video.ts";
import { newHtmlDeckSlideId } from "./deck.ts";

export const videoSpec: EditableKindSpec<Video> = {
  kind: "video",
  content: Video,
  empty: () => blankVideo(newHtmlDeckSlideId()),
  searchText: videoSearchText,
  changes: {
    unit: "scene",
    entries: (video) =>
      video.scenes.map(
        (scene) =>
          [
            scene.id,
            JSON.stringify([scene.name, scene.seconds, scene.html, scene.transition, scene.draw, scene.sounds]),
          ] as const,
      ),
  },
  files: { ids: videoFileIds, rename: renameVideoFiles },
};
