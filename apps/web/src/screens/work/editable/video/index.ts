import { videoSpec, type Video } from "@polen/shared";
import { defineEditableKindView } from "../kind-view.tsx";
import { changedScenes } from "./changed-scenes.ts";

export const videoView = defineEditableKindView<Video>({
  spec: videoSpec,
  editor: () => import("./editor.tsx"),
  presenter: () => import("./full-screen.tsx"),
  download: () => import("./download.tsx"),
  watched: true,
  exporters: [],
  changedTargets: changedScenes,
});
