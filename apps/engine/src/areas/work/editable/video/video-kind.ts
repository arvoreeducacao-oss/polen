import { Script } from "node:vm";
import type { Video, VideoDataInput, VideoSceneMaterial, VideoSoundFile, VideoTable } from "@polen/shared";
import {
  applyVideoOperation,
  applyVideoOperations,
  buildVideo,
  checkedVideo,
  newHtmlDeckSlideId,
  readVideoSounds,
  sceneDrawingBody,
  videoCodeBody,
  VideoDataError,
  VideoCreateInput,
  VideoEditError,
  videoLimits,
  videoModelView,
  VideoOperation,
  VideoSceneInput,
  VideoSoundError,
  videoSoundProblems,
  videoSpec,
} from "@polen/shared";
import { resolveDeckImages } from "../deck/deck-kind.ts";
import { mp3Seconds } from "../../../../files/sound-length.ts";
import type { LiveFocus } from "../document/live-document.ts";
import { defineEditableKind, type EditableKindContext, type LiveDraft } from "../kind-module.ts";
import { videoTableFromFile } from "./video-data.ts";
import { videoGuideTool, videoGuideToolName } from "./video-guide.ts";

function touchedScene(video: Video, operation: VideoOperation): number | null {
  if (["set_css", "set_code", "replace_in_code", "set_data", "set_format"].includes(operation.op)) return null;
  const last = video.scenes.length;
  if (operation.op === "move_scene") return operation.to ? Math.min(operation.to, last) : null;
  if (operation.op === "set_sounds" && operation.index === undefined) return null;
  if (operation.op === "insert_scene") return Math.min(operation.index ?? last, last);
  return operation.index ? Math.min(operation.index, last) : null;
}

export function videoLiveFocus(video: Video, operation: VideoOperation): LiveFocus | null {
  const position = touchedScene(video, operation);
  const scene = position === null ? undefined : video.scenes[position - 1];
  return scene ? { slide: { slideId: scene.id, selected: [] } } : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function liveIds(): () => string {
  let next = 0;
  return () => `s_live${(next += 1)}`;
}

const pendingImagePattern = /(?:polen|moss)-image:art_[0-9a-z]{0,40}/g;

function withoutPendingImages(text: string): string {
  return text.replace(pendingImagePattern, "data:,");
}

function scriptProblem(script: string): string | null {
  try {
    new Script(script);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "it does not parse";
  }
}

function withDrawingsThatParse(video: Video, dataIsRead = true): Video {
  const { code, ...rest } = video;
  const broken = !dataIsRead || (code !== undefined && scriptProblem(videoCodeBody(code)) !== null);
  const scenes = video.scenes.map(({ draw, ...scene }) =>
    draw === undefined || broken || scriptProblem(sceneDrawingBody(draw)) ? scene : { ...scene, draw },
  );
  const started = scenes.filter((scene) => scene.html.trim() || "draw" in scene);
  return { ...(broken ? rest : video), scenes: started.length > 0 ? started : scenes };
}

function withCheckedDrawings(video: Video): Video {
  const problem = video.code === undefined ? null : scriptProblem(videoCodeBody(video.code));
  if (problem) throw new VideoEditError(`The code does not parse: ${problem}.`);
  video.scenes.forEach((scene, index) => {
    const found = scene.draw === undefined ? null : scriptProblem(sceneDrawingBody(scene.draw));
    if (found) throw new VideoEditError(`The draw of scene ${index + 1} does not parse: ${found}.`);
  });
  return video;
}

async function readVideoData(input: VideoDataInput, context: EditableKindContext): Promise<VideoTable> {
  const file = await context.dataFile?.(input.file);
  if (file && "bytes" in file) return videoTableFromFile(input, file);
  const names = file?.missing.join(", ");
  throw new VideoDataError(
    `There is no file ${JSON.stringify(input.file)} in this conversation. ${names ? `The files are: ${names}.` : "Ask the person to attach it."}`,
  );
}

async function readVideoSound(id: string, context: EditableKindContext): Promise<VideoSoundFile> {
  const bytes = await context.soundFile?.(id);
  const seconds = bytes ? mp3Seconds(bytes) : null;
  if (seconds === null) {
    throw new VideoSoundError(`There is no sound ${JSON.stringify(id)}. Use a file id that create_sound gave you.`);
  }
  return { file: id, seconds };
}

const DraftInput = VideoCreateInput.partial({ css: true }).omit({ scenes: true, sounds: true });

export function previewVideoCreate(content: unknown): LiveDraft<Video> | null {
  if (!isRecord(content) || !Array.isArray(content.scenes)) return null;
  const scenes: VideoSceneMaterial[] = [];
  for (const value of content.scenes.slice(0, videoLimits.scenes)) {
    const scene = VideoSceneInput.safeParse(value);
    if (!scene.success) break;
    const { sounds: _heard, ...drawn } = scene.data;
    const { html, draw } = drawn;
    if (!html.trim() && !draw?.trim()) break;
    scenes.push({
      ...drawn,
      html: withoutPendingImages(html),
      ...(draw === undefined ? {} : { draw: withoutPendingImages(draw) }),
    });
  }
  if (scenes.length === 0) return null;
  const rest = DraftInput.safeParse(content);
  try {
    const code = rest.success ? rest.data.code : undefined;
    const built = buildVideo(
      {
        css: withoutPendingImages(rest.success ? (rest.data.css ?? "") : ""),
        ...(code === undefined ? {} : { code: withoutPendingImages(code) }),
        format: rest.success ? rest.data.format : undefined,
        scenes,
      },
      liveIds(),
    );
    const video = withDrawingsThatParse(built, !Array.isArray(content.data) || content.data.length === 0);
    return {
      content: video,
      focus: video.scenes.at(-1)?.id ?? null,
      activity: { code: "making_scene", current: scenes.length, total: null },
    };
  } catch {
    return null;
  }
}

export function previewVideoEdit(current: Video, operations: unknown[]): LiveDraft<Video> | null {
  const ids = liveIds();
  let video = current;
  let position: number | null = null;
  let applied = 0;
  for (const value of operations) {
    const parsed = VideoOperation.safeParse(value);
    if (!parsed.success) break;
    const { css, code, html, draw, replace } = parsed.data;
    try {
      video = applyVideoOperation(
        video,
        {
          ...parsed.data,
          ...(css === undefined ? {} : { css: withoutPendingImages(css) }),
          ...(code === undefined ? {} : { code: withoutPendingImages(code) }),
          ...(html === undefined ? {} : { html: withoutPendingImages(html) }),
          ...(draw === undefined ? {} : { draw: withoutPendingImages(draw) }),
          ...(replace === undefined ? {} : { replace: withoutPendingImages(replace) }),
        },
        ids,
      );
      position = touchedScene(video, parsed.data) ?? position;
      applied += 1;
    } catch {
      break;
    }
  }
  if (applied === 0) return null;
  try {
    const checked = withDrawingsThatParse(checkedVideo(video));
    return {
      content: checked,
      focus: position === null ? null : (checked.scenes[position - 1]?.id ?? null),
      activity: { code: "making_scene", current: position, total: null },
    };
  } catch {
    return null;
  }
}

export async function videoFromInput(
  input: VideoCreateInput,
  context: EditableKindContext,
  newId: () => string = newHtmlDeckSlideId,
): Promise<Video> {
  const readSound = (id: string) => readVideoSound(id, context);
  const scenes: VideoSceneMaterial[] = [];
  for (const [index, scene] of input.scenes.entries()) {
    try {
      scenes.push({
        ...scene,
        html: await resolveDeckImages(scene.html, context),
        ...(scene.draw === undefined ? {} : { draw: await resolveDeckImages(scene.draw, context) }),
        sounds: await readVideoSounds(scene.sounds ?? [], readSound, newId),
      });
    } catch (error) {
      throw new VideoEditError(`Scene ${index + 1}: ${error instanceof Error ? error.message : "it did not work."}`);
    }
  }
  const data: VideoTable[] = [];
  for (const each of input.data ?? []) data.push(await readVideoData(each, context));
  const css = await resolveDeckImages(input.css, context);
  const code = input.code === undefined ? undefined : await resolveDeckImages(input.code, context);
  const sounds = await readVideoSounds(input.sounds ?? [], readSound, newId);
  return withCheckedDrawings(buildVideo({ ...input, css, code, data, scenes, sounds }, newId));
}

export const videoInstructions = [
  `Videos: when the person asks for a video, an animation, a GIF, an animated figure or a clip, call ${videoGuideToolName}, then create_video. It works from anything: an idea, a text, numbers, a photo or a figure they sent. A video is a list of scenes that you draw freely in HTML and CSS, and in code on a canvas when a scene needs particles, data or shapes that turn into others; the person plays it next to the chat, changes any scene, and downloads it as MP4 or GIF. Never say you cannot make a video, and do not stand in for it with a page or a presentation.`,
  "Read a video with read_artifact and change it with edit_video: replace_in_scene for a small change, update_scene to rewrite a scene or change its time, positions start at 1. When the person selects part of a scene, a target names the scene id, the element as tag.class and its text: change that element with replace_in_scene and keep the rest of the scene as it is. The person can also stop the video and draw on it: a target then says how many seconds into the scene they stopped and the box their drawing covers, in percent of the canvas. Work out what is on screen there at that moment, in the html or in the draw code, and change that; their drawing only points, so never add it to the scene.",
].join("\n");

export const videoKind = defineEditableKind({
  spec: videoSpec,
  noun: "video",
  instructions: videoInstructions,
  design: true,
  createInput: VideoCreateInput,
  operation: VideoOperation,
  create: (input, context) => videoFromInput(input, context),
  apply: async (content, operations, context) => {
    try {
      const changed = withCheckedDrawings(
        await applyVideoOperations(
          content,
          operations,
          (text) => resolveDeckImages(text, context),
          newHtmlDeckSlideId,
          (input) => readVideoData(input, context),
          (id) => readVideoSound(id, context),
        ),
      );
      const done = operations.length === 1 ? "1 change applied." : `${operations.length} changes applied.`;
      return { ok: true, content: changed, summary: [done, ...videoSoundProblems(changed)].join(" ") };
    } catch (error) {
      if (error instanceof VideoEditError) return { ok: false, message: error.message };
      throw error;
    }
  },
  liveFocus: videoLiveFocus,
  modelView: videoModelView,
  previewCreate: previewVideoCreate,
  previewEdit: previewVideoEdit,
  extraTools: () => [videoGuideTool],
});
