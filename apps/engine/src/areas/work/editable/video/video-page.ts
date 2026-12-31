import {
  htmlDeckLimits,
  placeHtmlDeckFiles,
  placedSounds,
  sceneStarts,
  videoDrawing,
  videoDrawingPainter,
  videoPictureIds,
  videoSeconds,
  videoSize,
  videoSoundLoudness,
  voiceSpans,
  type HtmlDeckFrameRender,
  type HtmlDeckFrameShow,
  type Video,
} from "@polen/shared";
import { jsonForScript } from "../../artifacts/preview.ts";
import { deckFrameDocument } from "../../deck-frame/frame-page.ts";

export type VideoPageFont = { family: string; weight: string; style: "normal" | "italic"; path: string };

type Moment = { at: number; show: Omit<HtmlDeckFrameShow, "clock"> };

const player = `(plan) => {
  const tell = (data) => dispatchEvent(new MessageEvent("message", { data, source: window }));
  tell(plan.render);
  const open = (show) => tell({ ...show, clock: { at: 0, running: true, since: Date.now() } });
  for (const { at, show } of plan.moments) {
    if (at === 0) open(show);
    else setTimeout(() => open(show), at);
  }
}`;

const artist = `(source, painter, pictures) => {
  const failed = new Set();
  const later = new Map();
  let skipping = false;
  const shown = (name) => {
    const id = (/file_[0-9a-z]{16}/.exec(String(name)) || [])[0];
    if (!pictures[id]) throw new Error("there is no picture " + name);
    return document.querySelector('[data-picture="' + id + '"]');
  };
  const paint = (0, eval)(painter)((0, eval)(source), shown);
  const paintNow = (canvas, job) => {
    try {
      paint(canvas, canvas.getContext("2d"), job);
    } catch (error) {
      if (failed.has(job.index)) return;
      failed.add(job.index);
      console.error("Scene " + (job.index + 1) + ", at " + job.t.toFixed(1) + " s, draw stopped: " + ((error && error.message) || error));
    }
  };
  window.polenPaint = (canvas, job) => {
    if (skipping) later.set(canvas, job);
    else paintNow(canvas, job);
  };
  const recorder = window.__polenVideo;
  if (!recorder) return;
  const advance = recorder.advance;
  recorder.advance = async (times, last) => {
    skipping = true;
    if (times.length > 0) await advance(times, null);
    skipping = false;
    for (const [canvas, job] of later) if (canvas.isConnected) paintNow(canvas, job);
    later.clear();
    await advance([], last);
  };
}`;

function fontRule({ family, weight, style, path }: VideoPageFont): string {
  return `@font-face{font-family:${JSON.stringify(family)};font-style:${style};font-weight:${weight};src:url(${path})}`;
}

function soundTags(video: Video, files: ReadonlyMap<string, string>): string {
  const placed = placedSounds(video);
  const duck = voiceSpans(placed)
    .map(({ from, to }) => `${from}-${to}`)
    .join(" ");
  return placed
    .flatMap((sound) => {
      const path = files.get(sound.file);
      if (!path) return [];
      const under = sound.kind === "music" && duck ? ` data-duck="${duck}"` : "";
      return [
        `<audio preload="none" src="${path}" data-start="${sound.start}" data-from="${sound.from}" data-length="${sound.seconds}" data-volume="${sound.volume}" data-level="${videoSoundLoudness[sound.kind]}" data-fade-out="${sound.fadeOut}"${under}></audio>`,
      ];
    })
    .join("");
}

export function videoPage(
  video: Video,
  images: ReadonlyMap<string, string>,
  fonts: readonly VideoPageFont[],
  sounds: ReadonlyMap<string, string> = new Map(),
): string {
  const size = videoSize(video);
  const starts = sceneStarts(video);
  const drawing = videoDrawing(video);
  const render: HtmlDeckFrameRender = {
    type: "polen:deck:render",
    css: placeHtmlDeckFiles(video.css, images),
    slides: video.scenes.map((scene) => ({ html: placeHtmlDeckFiles(scene.html, images) })),
    images: {},
    fonts: [],
    size,
    ...(drawing ? { drawing: { source: "", places: drawing.places } } : {}),
  };
  const joins = video.scenes.flatMap(({ transition }, index) =>
    index > 0 && transition === "none" ? (starts[index] ?? []) : [],
  );
  const moments = video.scenes.map(({ transition }, index): Moment => ({
    at: (starts[index] ?? 0) * 1000,
    show: {
      type: "polen:deck:show",
      index,
      step: htmlDeckLimits.steps,
      play: true,
      mode: "slide",
      editable: false,
      badges: false,
      transition: index > 0 && transition !== "none" ? { name: transition, direction: "forward" } : null,
    },
  }));
  const used = videoPictureIds(video).flatMap((id) => {
    const path = images.get(id);
    return path ? [{ id, path }] : [];
  });
  const pictures = Object.fromEntries(used.map(({ id }) => [id, true]));
  const drawer = drawing
    ? `\n<script>(${artist})(${[drawing.source, videoDrawingPainter, pictures].map(jsonForScript).join(",")})</script>`
    : "";
  return deckFrameDocument({
    title: "Video",
    attributes: ` data-seconds="${videoSeconds(video)}" data-width="${size.width}" data-height="${size.height}" data-joins="${joins.join(" ")}"`,
    head: `\n<style>${fonts.map(fontRule).join("\n")}</style>${drawer}`,
    end: `
<div hidden>${used.map(({ id, path }) => `<img src="${path}" data-picture="${id}" alt="">`).join("")}${soundTags(video, sounds)}</div>
<script>(${player})(${jsonForScript({ render, moments })})</script>`,
  });
}
