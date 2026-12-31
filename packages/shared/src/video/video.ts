import { z } from "zod";
import {
  htmlDeckFileIds,
  htmlDeckLimits,
  htmlDeckSchemaVersion,
  htmlDeckSlideIdPattern,
  htmlDeckSlideText,
  HtmlDeckTransition,
  renameHtmlDeckFiles,
  type HtmlDeck,
} from "../deck/deck.ts";
import type { HtmlDeckFrameSize } from "../deck/frame.ts";
import { VideoTable, videoDataLimits } from "./data.ts";
import { VideoSounds, videoSoundIds, videoSoundLimits, videoSoundList } from "./sound.ts";

export const videoSchemaVersion = 1;

export const videoLimits = {
  scenes: 40,
  sceneHtml: htmlDeckLimits.slideHtml,
  css: htmlDeckLimits.css,
  code: 200_000,
  draw: 40_000,
  name: 60,
  sceneSeconds: { min: 0.5, max: 60 },
  totalSeconds: 180,
} as const;

export const videoFormats = ["landscape", "portrait", "square"] as const;
export const VideoFormat = z
  .enum(videoFormats)
  .describe(
    "landscape: 1920 x 1080, for a screen, a talk or a chat. portrait: 1080 x 1920, for a phone, a status or a story. square: 1080 x 1080, for a feed.",
  );
export type VideoFormat = z.infer<typeof VideoFormat>;

const sizes: Record<VideoFormat, HtmlDeckFrameSize> = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
};

export function videoSize(video: Pick<Video, "format">): HtmlDeckFrameSize {
  return sizes[video.format];
}

export const SceneSeconds = z.number().min(videoLimits.sceneSeconds.min).max(videoLimits.sceneSeconds.max);

export const VideoScene = z.object({
  id: z.string().regex(htmlDeckSlideIdPattern),
  name: z.string().trim().max(videoLimits.name).default(""),
  seconds: SceneSeconds,
  html: z.string().max(videoLimits.sceneHtml),
  draw: z.string().max(videoLimits.draw).optional(),
  transition: HtmlDeckTransition.default("none"),
  sounds: VideoSounds.optional(),
});
export type VideoScene = z.infer<typeof VideoScene>;

export function videoSeconds(video: { scenes: readonly Pick<VideoScene, "seconds">[] }): number {
  return Math.round(video.scenes.reduce((sum, scene) => sum + scene.seconds, 0) * 1000) / 1000;
}

export const Video = z
  .object({
    schemaVersion: z.literal(videoSchemaVersion),
    format: VideoFormat.default("landscape"),
    css: z.string().max(videoLimits.css).default(""),
    code: z.string().max(videoLimits.code).optional(),
    data: z.array(VideoTable).max(videoDataLimits.tables).optional(),
    scenes: z.array(VideoScene).min(1).max(videoLimits.scenes),
    sounds: VideoSounds.optional(),
  })
  .superRefine((video, context) => {
    const seen = new Set<string>();
    video.scenes.forEach((scene, index) => {
      if (seen.has(scene.id)) {
        context.addIssue({ code: "custom", path: ["scenes", index, "id"], message: "is used by another scene" });
      }
      seen.add(scene.id);
    });
    if (videoSoundList(video).length > videoSoundLimits.total) {
      context.addIssue({ code: "custom", path: ["sounds"], message: `are more than ${videoSoundLimits.total}` });
    }
    if (videoSeconds(video) > videoLimits.totalSeconds) {
      context.addIssue({
        code: "custom",
        path: ["scenes"],
        message: `add up to more than ${videoLimits.totalSeconds} seconds`,
      });
    }
  });
export type Video = z.infer<typeof Video>;

export function videoDeck(video: Pick<Video, "css" | "scenes">): HtmlDeck {
  return {
    schemaVersion: htmlDeckSchemaVersion,
    css: video.css,
    slides: video.scenes.map(({ id, html, transition }) => ({ id, html, notes: "", transition })),
  };
}

const drawingFont = "Figtree";

export function videoMaterial(video: Pick<Video, "css" | "code" | "scenes">): HtmlDeck {
  const draws = video.scenes.flatMap((scene) => scene.draw ?? []);
  const deck = videoDeck(video);
  return draws.length === 0 ? deck : { ...deck, css: [deck.css, video.code ?? "", ...draws, drawingFont].join("\n") };
}

export function videoPictureIds(video: Pick<Video, "css" | "code" | "scenes">): string[] {
  return htmlDeckFileIds(videoMaterial(video));
}

export function videoFileIds(video: Pick<Video, "css" | "code" | "scenes" | "sounds">): string[] {
  return [...new Set([...videoPictureIds(video), ...videoSoundIds(video)])];
}

export function renameVideoFiles(video: Video, renamed: ReadonlyMap<string, string>): Video {
  const heard = (sounds: Video["sounds"]) =>
    sounds ? { sounds: sounds.map((sound) => ({ ...sound, file: renamed.get(sound.file) ?? sound.file })) } : {};
  return {
    ...video,
    ...heard(video.sounds),
    css: renameHtmlDeckFiles(video.css, renamed),
    ...(video.code === undefined ? {} : { code: renameHtmlDeckFiles(video.code, renamed) }),
    scenes: video.scenes.map((scene) => ({
      ...scene,
      ...heard(scene.sounds),
      html: renameHtmlDeckFiles(scene.html, renamed),
      ...(scene.draw === undefined ? {} : { draw: renameHtmlDeckFiles(scene.draw, renamed) }),
    })),
  };
}

export function videoSceneName(scene: Pick<VideoScene, "name" | "html">): string {
  return scene.name || htmlDeckSlideText(scene.html).replace(/\s+/g, " ").slice(0, videoLimits.name);
}

export function videoSearchText(video: Video): string {
  return video.scenes
    .flatMap((scene) => [scene.name, htmlDeckSlideText(scene.html)])
    .filter(Boolean)
    .join("\n");
}

export function sceneStarts(video: { scenes: readonly Pick<VideoScene, "seconds">[] }): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const scene of video.scenes) {
    starts.push(Math.round(at * 1000) / 1000);
    at += scene.seconds;
  }
  return starts;
}

export type VideoMoment = { index: number; at: number };

export function momentAt(video: { scenes: readonly Pick<VideoScene, "seconds">[] }, time: number): VideoMoment {
  const starts = sceneStarts(video);
  const last = video.scenes.length - 1;
  let index = last;
  while (index > 0 && time < (starts[index] ?? 0)) index -= 1;
  const length = video.scenes[index]?.seconds ?? 0;
  return { index, at: Math.max(0, Math.min(length, time - (starts[index] ?? 0))) };
}

export function blankVideo(id: string): Video {
  return {
    schemaVersion: videoSchemaVersion,
    format: "landscape",
    css: ".polen-slide{display:grid;place-items:center;background:#fbfaf7;color:#16191a;font-family:Geist,sans-serif}h1{font-size:140px;letter-spacing:-0.03em;margin:0;animation:rise .7s .2s cubic-bezier(.16,1,.3,1) both}@keyframes rise{from{opacity:0;transform:translateY(48px)}}",
    scenes: [{ id, name: "", seconds: 4, html: "<h1>Untitled</h1>", transition: "none" }],
  };
}
