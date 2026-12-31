import { z } from "zod";
import { HtmlDeckTransition } from "../deck/deck.ts";
import { newHtmlDeckSlideId } from "../editable/deck.ts";
import { VideoDataError, videoDataLimits, videoDataView, VideoTableName, type VideoTable } from "./data.ts";
import {
  VideoSoundInput,
  placedSounds,
  videoSoundFrom,
  videoSoundLimits,
  videoSoundProblems,
  VideoSoundError,
  type PlacedSound,
  type VideoSound,
  type VideoSoundFile,
} from "./sound.ts";
import {
  SceneSeconds,
  Video,
  VideoFormat,
  sceneStarts,
  videoLimits,
  videoSchemaVersion,
  videoSeconds,
  videoSize,
  type VideoScene,
} from "./video.ts";

export type VideoImageResolver = (text: string) => Promise<string>;
export type VideoDataReader = (input: VideoDataInput) => Promise<VideoTable>;
export type VideoSoundReader = (file: string) => Promise<VideoSoundFile>;

const sceneHtml = z
  .string()
  .max(videoLimits.sceneHtml)
  .describe(
    'The scene\'s HTML for the whole canvas: any elements, inline SVG, classes from the css and style attributes. Its CSS and SVG animations start when the scene starts. No scripts, no external URLs. Images: src="polen-image:art_…" with an image artifact of this conversation, or src="moss-file:file_…" with an image file id you were given. It may be empty when draw paints the whole scene.',
  );

const draw = z
  .string()
  .max(videoLimits.draw)
  .describe(
    "JavaScript that paints this scene on a canvas behind its html, for particles, data, maps, morphs and camera moves. It is the body of (ctx, t, scene) => { … }, called for every frame: ctx is a 2D context at the size of the canvas, t the seconds since the scene started, scene has seconds, part (0 to 1), time (seconds in the whole video), index, width and height. Everything it paints comes from t: it keeps nothing from one frame to the next. It sees what code declares and the drawing helpers in the video guide, and no page or network.",
  );

const code = z
  .string()
  .max(videoLimits.code)
  .describe(
    "JavaScript shared by the draw of every scene, run once: the data, the colors, the positions of the points and the functions that more than one scene uses. Declare them with const and function.",
  );

export const VideoDataInput = z.object({
  name: VideoTableName.describe("What the drawings call it: its rows are data.<name>, a list of objects by column."),
  file: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe(
      "The name of a CSV, Excel or JSON file of this conversation: one the person attached, or one your analysis wrote to /output.",
    ),
  sheet: z.string().trim().max(100).optional().describe("The sheet of an Excel file. The first one when left out."),
  columns: z
    .array(z.string().max(videoDataLimits.value))
    .max(videoDataLimits.columns)
    .optional()
    .describe(
      "The columns to keep, by their header. Keep only the ones the film uses, and leave out names, emails and anything else about a person that the film does not show.",
    ),
});
export type VideoDataInput = z.infer<typeof VideoDataInput>;

const css = z
  .string()
  .max(videoLimits.css)
  .describe(
    "One stylesheet for every scene. Each scene is a .polen-slide element that fills the canvas; style it for the background and type, and define the classes and keyframes the scenes use.",
  );

const name = z
  .string()
  .trim()
  .max(videoLimits.name)
  .describe("One or two words for the scene, in the person's language, shown under it in the timeline.");

const seconds = SceneSeconds.describe("How long the scene stays, in seconds.");

const transition = HtmlDeckTransition.describe(
  "How the scene comes in over the one before: none (a cut), fade, push, wipe or zoom. It takes half a second.",
);

const sceneSounds = z.array(VideoSoundInput).max(videoSoundLimits.list);

export const VideoSceneInput = z.object({
  name,
  seconds,
  html: sceneHtml,
  draw: draw.optional(),
  transition: transition.optional(),
  sounds: sceneSounds
    .optional()
    .describe("What is heard in this scene: its voice and its effects. They move and go away with the scene."),
});
export type VideoSceneInput = z.infer<typeof VideoSceneInput>;
export type VideoSceneMaterial = Omit<VideoSceneInput, "sounds"> & { sounds?: VideoSound[] | undefined };

export const VideoCreateInput = z.object({
  format: VideoFormat.optional(),
  css,
  data: z
    .array(VideoDataInput)
    .max(videoDataLimits.tables)
    .optional()
    .describe("Files whose rows the drawings read, so you never copy data into code."),
  code: code.optional(),
  scenes: z.array(VideoSceneInput).min(1).max(videoLimits.scenes),
  sounds: sceneSounds.optional().describe("What is heard over the whole video, such as the music."),
});
export type VideoCreateInput = z.infer<typeof VideoCreateInput>;

export const videoOperationNames = [
  "set_css",
  "set_code",
  "replace_in_code",
  "set_data",
  "set_format",
  "insert_scene",
  "update_scene",
  "replace_in_scene",
  "delete_scene",
  "move_scene",
  "set_sounds",
] as const;

export const VideoOperation = z.object({
  op: z
    .enum(videoOperationNames)
    .describe(
      "set_css: replace the css. set_code: replace the code the drawings share. replace_in_code: replace one exact piece of it. set_data: read a file of this conversation into data, or read it again under the same name. set_format: change the canvas; lay the scenes out again for it with update_scene. insert_scene: add a scene. update_scene: replace a scene's html, draw, name, seconds or transition; an empty draw takes the drawing out. replace_in_scene: replace one exact piece of a scene's html or draw, for a small change. delete_scene, move_scene. set_sounds: replace the list of sounds of the scene at index, or of the whole video when index is left out; an empty list takes them out.",
    ),
  index: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "Position of the scene, starting at 1. For insert_scene, the position the new scene takes; leave it out to add at the end.",
    ),
  to: z.number().int().min(1).optional().describe("move_scene: the new position, starting at 1."),
  format: VideoFormat.optional(),
  css: css.optional(),
  code: code.optional(),
  data: VideoDataInput.optional(),
  html: sceneHtml.optional(),
  draw: draw.optional(),
  name: name.optional(),
  seconds: seconds.optional(),
  transition: transition.optional(),
  sounds: sceneSounds
    .optional()
    .describe("set_sounds, insert_scene, update_scene: every sound of the scene, the ones that stay included."),
  find: z
    .string()
    .min(1)
    .max(videoLimits.sceneHtml)
    .optional()
    .describe("replace_in_scene, replace_in_code: the exact text to replace. It must appear once."),
  replace: z
    .string()
    .max(videoLimits.sceneHtml)
    .optional()
    .describe("replace_in_scene, replace_in_code: the text that takes its place."),
});
export type VideoOperation = z.infer<typeof VideoOperation>;

export class VideoEditError extends Error {
  override name = "VideoEditError";
}

function sceneAt(video: Video, index: number | undefined, op: string): number {
  if (index === undefined) throw new VideoEditError(`${op} needs index.`);
  if (index < 1 || index > video.scenes.length) {
    throw new VideoEditError(`There is no scene ${index}; the video has ${video.scenes.length}.`);
  }
  return index - 1;
}

function needsPicture({ html, draw: drawing }: Pick<VideoScene, "html" | "draw">): void {
  if (!html.trim() && !drawing?.trim()) throw new VideoEditError("A scene needs html or draw.");
}

export function withScene(video: Video, at: number, change: Partial<VideoScene>): Video {
  return { ...video, scenes: video.scenes.map((scene, index) => (index === at ? { ...scene, ...change } : scene)) };
}

export function sceneFromInput(input: VideoSceneMaterial, id: string): VideoScene {
  const { name: named, seconds: length, html, draw: drawing, transition: entrance = "none", sounds } = input;
  needsPicture(input);
  return {
    id,
    name: named,
    seconds: length,
    html,
    transition: entrance,
    ...(drawing?.trim() ? { draw: drawing } : {}),
    ...(sounds?.length ? { sounds } : {}),
  };
}

function countOf(text: string, find: string): number {
  const first = text.indexOf(find);
  if (first < 0) return 0;
  return text.indexOf(find, first + 1) < 0 ? 1 : 2;
}

function replaceIn(texts: readonly string[], operation: VideoOperation, where: string): string[] {
  const { op, find, replace } = operation;
  if (find === undefined || replace === undefined) throw new VideoEditError(`${op} needs find and replace.`);
  const found = texts.reduce((sum, text) => sum + countOf(text, find), 0);
  if (found === 0) throw new VideoEditError(`${where} has nothing matching find. Read the video again.`);
  if (found > 1) throw new VideoEditError(`find appears more than once in ${where}. Send a longer piece.`);
  return texts.map((text) => text.split(find).join(replace));
}

export function applyVideoOperation(
  video: Video,
  operation: VideoOperation,
  newId: () => string = newHtmlDeckSlideId,
): Video {
  switch (operation.op) {
    case "set_css": {
      if (operation.css === undefined) throw new VideoEditError("set_css needs css.");
      return { ...video, css: operation.css };
    }
    case "set_code": {
      if (operation.code === undefined) throw new VideoEditError("set_code needs code.");
      return { ...video, code: operation.code };
    }
    case "replace_in_code": {
      const [changed] = replaceIn([video.code ?? ""], operation, "the code");
      return { ...video, code: changed };
    }
    case "set_data": {
      if (!operation.data) throw new VideoEditError("set_data needs data.");
      return video;
    }
    case "set_format": {
      if (!operation.format) throw new VideoEditError("set_format needs format.");
      return { ...video, format: operation.format };
    }
    case "insert_scene": {
      if ((operation.html === undefined && operation.draw === undefined) || operation.seconds === undefined) {
        throw new VideoEditError("insert_scene needs seconds, and html or draw.");
      }
      if (video.scenes.length >= videoLimits.scenes) {
        throw new VideoEditError(`A video holds at most ${videoLimits.scenes} scenes.`);
      }
      const at = Math.min((operation.index ?? video.scenes.length + 1) - 1, video.scenes.length);
      const scene = sceneFromInput(
        {
          name: operation.name ?? "",
          seconds: operation.seconds,
          html: operation.html ?? "",
          draw: operation.draw,
          transition: operation.transition,
        },
        newId(),
      );
      return { ...video, scenes: [...video.scenes.slice(0, at), scene, ...video.scenes.slice(at)] };
    }
    case "update_scene": {
      const at = sceneAt(video, operation.index, "update_scene");
      const { html, draw: drawing, name: named, seconds: length, transition: entrance } = operation;
      if ([html, drawing, named, length, entrance, operation.sounds].every((value) => value === undefined)) {
        throw new VideoEditError("update_scene needs html, draw, name, seconds, transition or sounds.");
      }
      const scene = video.scenes[at];
      if (html !== undefined || drawing !== undefined) {
        needsPicture({ html: html ?? scene?.html ?? "", draw: drawing ?? scene?.draw });
      }
      return withScene(video, at, {
        ...(html === undefined ? {} : { html }),
        ...(drawing === undefined ? {} : { draw: drawing.trim() ? drawing : undefined }),
        ...(named === undefined ? {} : { name: named }),
        ...(length === undefined ? {} : { seconds: length }),
        ...(entrance === undefined ? {} : { transition: entrance }),
      });
    }
    case "replace_in_scene": {
      const at = sceneAt(video, operation.index, "replace_in_scene");
      const scene = video.scenes[at];
      const [html = "", drawing] = replaceIn([scene?.html ?? "", scene?.draw ?? ""], operation, `scene ${at + 1}`);
      needsPicture({ html, draw: drawing });
      return withScene(video, at, { html, draw: drawing?.trim() ? drawing : undefined });
    }
    case "delete_scene": {
      const at = sceneAt(video, operation.index, "delete_scene");
      if (video.scenes.length === 1) throw new VideoEditError("A video keeps at least one scene.");
      return { ...video, scenes: video.scenes.filter((_, index) => index !== at) };
    }
    case "move_scene": {
      const from = sceneAt(video, operation.index, "move_scene");
      if (operation.to === undefined) throw new VideoEditError("move_scene needs to.");
      const scenes = [...video.scenes];
      const [moved] = scenes.splice(from, 1);
      if (moved) scenes.splice(Math.min(operation.to, video.scenes.length) - 1, 0, moved);
      return { ...video, scenes };
    }
    case "set_sounds": {
      if (!operation.sounds) throw new VideoEditError("set_sounds needs sounds.");
      if (operation.index !== undefined) sceneAt(video, operation.index, "set_sounds");
      return video;
    }
  }
}

const soundingOps: ReadonlySet<VideoOperation["op"]> = new Set(["set_sounds", "insert_scene", "update_scene"]);

function withSounds(video: Video, operation: VideoOperation, sounds: VideoSound[]): Video {
  const heard = sounds.length > 0 ? sounds : undefined;
  if (operation.op === "set_sounds" && operation.index === undefined) return { ...video, sounds: heard };
  const last = video.scenes.length;
  return withScene(video, Math.min(operation.index ?? last, last) - 1, { sounds: heard });
}

export async function readVideoSounds(
  inputs: readonly VideoSoundInput[],
  read: VideoSoundReader,
  newId: () => string,
): Promise<VideoSound[]> {
  const sounds: VideoSound[] = [];
  for (const input of inputs) sounds.push(videoSoundFrom(input, await read(input.file), newId()));
  return sounds;
}

export function withVideoTable(video: Video, table: VideoTable): Video {
  const others = (video.data ?? []).filter(({ name: taken }) => taken !== table.name);
  if (others.length >= videoDataLimits.tables) {
    throw new VideoEditError(`A video reads at most ${videoDataLimits.tables} files.`);
  }
  return { ...video, data: [...others, table] };
}

export function checkedVideo(video: Video): Video {
  const total = videoSeconds(video);
  if (total > videoLimits.totalSeconds) {
    throw new VideoEditError(
      `The scenes add up to ${total} seconds, and a video has at most ${videoLimits.totalSeconds}.`,
    );
  }
  const checked = Video.safeParse(video);
  if (!checked.success) throw new VideoEditError("The video came out in the wrong shape.");
  return checked.data;
}

const noSounds: VideoSoundReader = async (file) => {
  throw new VideoSoundError(`There is no sound ${file}.`);
};

export async function applyVideoOperations(
  video: Video,
  operations: readonly VideoOperation[],
  resolveImages: VideoImageResolver,
  newId: () => string,
  readData: VideoDataReader,
  readSound: VideoSoundReader = noSounds,
): Promise<Video> {
  let next = video;
  for (const [index, operation] of operations.entries()) {
    try {
      next = applyVideoOperation(
        next,
        {
          ...operation,
          ...(operation.css === undefined ? {} : { css: await resolveImages(operation.css) }),
          ...(operation.code === undefined ? {} : { code: await resolveImages(operation.code) }),
          ...(operation.html === undefined ? {} : { html: await resolveImages(operation.html) }),
          ...(operation.draw === undefined ? {} : { draw: await resolveImages(operation.draw) }),
          ...(operation.replace === undefined ? {} : { replace: await resolveImages(operation.replace) }),
        },
        newId,
      );
      if (operation.op === "set_data" && operation.data) next = withVideoTable(next, await readData(operation.data));
      if (operation.sounds && soundingOps.has(operation.op)) {
        next = withSounds(next, operation, await readVideoSounds(operation.sounds, readSound, newId));
      }
    } catch (error) {
      if (
        error instanceof VideoEditError ||
        error instanceof VideoDataError ||
        error instanceof VideoSoundError ||
        (error instanceof Error && error.name === "DeckEditError")
      ) {
        throw new VideoEditError(`Op ${index + 1} (${operation.op}): ${error.message}`);
      }
      throw error;
    }
  }
  return checkedVideo(next);
}

export function buildVideo(
  input: Omit<VideoCreateInput, "data" | "scenes" | "sounds"> & {
    data?: VideoTable[] | undefined;
    scenes: readonly VideoSceneMaterial[];
    sounds?: VideoSound[] | undefined;
  },
  newId: () => string = newHtmlDeckSlideId,
): Video {
  const names = (input.data ?? []).map((table) => table.name);
  const repeated = names.find((name, at) => names.indexOf(name) !== at);
  if (repeated) throw new VideoEditError(`Two files in data are named ${repeated}. Give each one its own name.`);
  return checkedVideo({
    schemaVersion: videoSchemaVersion,
    format: input.format ?? "landscape",
    css: input.css,
    ...(input.code?.trim() ? { code: input.code } : {}),
    ...(input.data?.length ? { data: input.data } : {}),
    scenes: input.scenes.map((scene) => sceneFromInput(scene, newId())),
    ...(input.sounds?.length ? { sounds: input.sounds } : {}),
  });
}

function soundView(sound: PlacedSound): string {
  const details = [
    `${sound.kind} ${sound.file}`,
    `at ${sound.at} s`,
    `plays ${sound.seconds} s, until ${Math.round((sound.start + sound.seconds) * 100) / 100} s of the video`,
    sound.from > 0 ? `from ${sound.from} s of the file` : "",
    `volume ${sound.volume}`,
    sound.fadeOut > 0 ? `fades out in ${sound.fadeOut} s` : "",
    sound.label ? JSON.stringify(sound.label) : "",
  ];
  return `- ${details.filter(Boolean).join(" · ")}`;
}

export function videoModelView(video: Video): string {
  const { width, height } = videoSize(video);
  const starts = sceneStarts(video);
  const placed = placedSounds(video);
  const problems = videoSoundProblems(video);
  const soundsOf = (scene: number | null) =>
    placed.filter((sound) => sound.scene === scene).map((sound) => soundView(sound));
  const whole = soundsOf(null);
  const lines = [
    `${video.scenes.length} ${video.scenes.length === 1 ? "scene" : "scenes"}, ${videoSeconds(video)} seconds, ${width} x ${height} (${video.format}).`,
    "CSS:",
    "```css",
    video.css,
    "```",
    ...(video.data?.length ? ["Data the drawings read:", ...video.data.map(videoDataView)] : []),
    ...(video.code ? ["Code the drawings share:", "```js", video.code, "```"] : []),
    ...(placed.length === 0 ? ["Nothing is heard in this video."] : []),
    ...(whole.length > 0 ? ["Sounds of the whole video:", ...whole] : []),
    ...(problems.length > 0 ? ["Sounds to fix:", ...problems.map((problem) => `- ${problem}`)] : []),
  ];
  video.scenes.forEach((scene, index) => {
    const details = [
      `id ${scene.id}`,
      scene.name,
      `starts at ${starts[index]} s`,
      `lasts ${scene.seconds} s`,
      scene.transition === "none" ? "" : `transition ${scene.transition}`,
    ].filter(Boolean);
    lines.push("", `Scene ${index + 1} · ${details.join(" · ")}`, "```html", scene.html, "```");
    if (scene.draw) lines.push("draw:", "```js", scene.draw, "```");
    const heard = soundsOf(index);
    if (heard.length > 0) lines.push("Sounds:", ...heard);
  });
  return lines.join("\n");
}
