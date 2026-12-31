import {
  designPictureLargestWidth,
  designPictureSize,
  designPictureWidths,
  htmlDeckFileIds,
  type Design,
  type DesignFrame,
} from "@polen/shared";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { DeckExportAssets } from "../../../deck/deck-export.ts";
import { imageLoaderFor } from "../../../slides/images.ts";
import { useEditableImageSource, type EditableImageSource } from "../images.tsx";
import { serverFramePicture, useFramePictureServer } from "./frame-picture-server.ts";
import { frameDeck } from "./frames.ts";

export const frameThumbnailTiers = designPictureWidths;
export const frameThumbnailLargestTier = designPictureLargestWidth;
export const frameThumbnailLimit = 400;

type ThumbnailFrame = Pick<DesignFrame, "html" | "width" | "height">;

type PictureSize = { width: number; height: number };

export type ThumbnailJob = {
  key: string;
  size?: PictureSize | undefined;
  ready?: (() => Promise<Blob | null>) | undefined;
  render: () => Promise<Blob>;
};

export const frameThumbnailQuietMs = 150;
export const readyPictureLanes = 8;

export type FrameThumbnailsOptions = {
  makeUrl?: (blob: Blob) => string;
  dropUrl?: (url: string) => void;
  decode?: (url: string) => Promise<unknown>;
  limit?: number;
  pause?: () => Promise<void>;
  clock?: () => number;
  wait?: (ms: number) => Promise<void>;
};

export function textKey(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}.${text.length.toString(36)}`;
}

export function frameThumbnailKey(cssKey: string, frame: ThumbnailFrame): string {
  return `${cssKey}:${frame.width}x${frame.height}:${textKey(frame.html)}`;
}

export function frameImagesKey(css: string, frame: Pick<DesignFrame, "html">, source: EditableImageSource): string {
  const ids = htmlDeckFileIds(frameDeck(css, frame));
  return ids.length === 0 ? "" : textKey(ids.sort().map(source).join(" "));
}

export function frameThumbnailTier(screenWidth: number, pixelRatio: number): number {
  const needed = screenWidth * pixelRatio;
  return frameThumbnailTiers.find((tier) => tier >= needed) ?? frameThumbnailLargestTier;
}

export function frameThumbnailSize(
  frame: Pick<DesignFrame, "width" | "height">,
  tier: number = frameThumbnailTiers[0],
): { width: number; height: number } {
  return designPictureSize(frame, tier);
}

export function frameThumbnailTierKey(key: string, tier: number): string {
  return `${key}@${tier}`;
}

export function byDistanceTo<T extends Pick<DesignFrame, "x" | "y" | "width" | "height">>(
  frames: readonly T[],
  point: { x: number; y: number },
): T[] {
  const distance = (frame: T) => Math.hypot(frame.x + frame.width / 2 - point.x, frame.y + frame.height / 2 - point.y);
  return [...frames].sort((a, b) => distance(a) - distance(b));
}

function sameShape(picture: unknown, size: PictureSize): boolean {
  if (typeof picture !== "object" || picture === null || !("naturalWidth" in picture)) return true;
  const { naturalWidth, naturalHeight } = picture as HTMLImageElement;
  return Math.abs(naturalHeight - (size.height * naturalWidth) / size.width) <= 2;
}

async function decodedPicture(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export class FrameThumbnails {
  private readonly urls = new Map<string, string>();
  private readonly decoded = new Map<string, unknown>();
  private readonly failed = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly missed = new Set<string>();
  private readonly busy = new Set<string>();
  private queue: ThumbnailJob[] = [];
  private drawing = false;
  private asking = 0;

  private readonly makeUrl: (blob: Blob) => string;
  private readonly dropUrl: (url: string) => void;
  private readonly decode: (url: string) => Promise<unknown>;
  private readonly limit: number;
  private readonly pause: () => Promise<void>;
  private readonly clock: () => number;
  private readonly wait: (ms: number) => Promise<void>;
  private heldUntil = 0;
  private failures = 0;

  constructor(options: FrameThumbnailsOptions = {}) {
    this.makeUrl = options.makeUrl ?? ((blob) => URL.createObjectURL(blob));
    this.dropUrl = options.dropUrl ?? ((url) => URL.revokeObjectURL(url));
    this.decode = options.decode ?? decodedPicture;
    this.limit = options.limit ?? frameThumbnailLimit;
    this.wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.pause = options.pause ?? (() => this.wait(0));
    this.clock = options.clock ?? (() => performance.now());
  }

  hold(): void {
    this.heldUntil = this.clock() + frameThumbnailQuietMs;
  }

  url(key: string): string | undefined {
    return this.urls.get(key);
  }

  best(key: string, tier: number): string | undefined {
    const larger = frameThumbnailTiers.filter((each) => each >= tier);
    const smaller = frameThumbnailTiers.filter((each) => each < tier).reverse();
    for (const each of [...larger, ...smaller]) {
      const url = this.urls.get(frameThumbnailTierKey(key, each));
      if (url) return url;
    }
    return undefined;
  }

  failureCount = (): number => this.failures;

  hasFailed(key: string): boolean {
    if (this.best(key, frameThumbnailTiers[0])) return false;
    return frameThumbnailTiers.some((tier) => this.failed.has(frameThumbnailTierKey(key, tier)));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  request(jobs: readonly ThumbnailJob[]): void {
    const seen = new Set<string>();
    this.queue = jobs.filter((job) => {
      if (seen.has(job.key) || this.urls.has(job.key) || this.failed.has(job.key)) return false;
      seen.add(job.key);
      return true;
    });
    this.fill();
  }

  private fill(): void {
    if (!this.drawing && this.queue.some((job) => this.drawable(job))) void this.draw();
    const lanes = Math.min(readyPictureLanes, this.asking + this.queue.filter((job) => this.askable(job)).length);
    while (this.asking < lanes) void this.ask();
  }

  private open(job: ThumbnailJob): boolean {
    return !this.urls.has(job.key) && !this.failed.has(job.key) && !this.busy.has(job.key);
  }

  private askable(job: ThumbnailJob): boolean {
    return job.ready !== undefined && !this.missed.has(job.key) && this.open(job);
  }

  private drawable(job: ThumbnailJob): boolean {
    return (job.ready === undefined || this.missed.has(job.key)) && this.open(job);
  }

  private settle(key: string): void {
    this.queue = this.queue.filter((job) => job.key !== key);
  }

  private async ask(): Promise<void> {
    this.asking += 1;
    for (;;) {
      while (this.heldUntil > this.clock()) await this.wait(this.heldUntil - this.clock());
      const job = this.queue.find((each) => this.askable(each));
      if (!job?.ready) break;
      this.busy.add(job.key);
      try {
        const blob = await job.ready();
        if (blob) {
          await this.store(job, blob);
          this.settle(job.key);
        } else this.missed.add(job.key);
      } catch {
        this.missed.add(job.key);
      }
      this.busy.delete(job.key);
      this.fill();
    }
    this.asking -= 1;
  }

  private async draw(): Promise<void> {
    this.drawing = true;
    for (;;) {
      while (this.heldUntil > this.clock()) await this.wait(this.heldUntil - this.clock());
      const job = this.queue.find((each) => this.drawable(each));
      if (!job) break;
      this.busy.add(job.key);
      try {
        await this.store(job, await job.render());
      } catch {
        this.failed.add(job.key);
        this.failures += 1;
        this.notify();
      }
      this.settle(job.key);
      this.missed.delete(job.key);
      this.busy.delete(job.key);
      await this.pause();
    }
    this.drawing = false;
  }

  private async store({ key, size }: ThumbnailJob, blob: Blob): Promise<void> {
    const made = this.makeUrl(blob);
    try {
      const picture = await this.decode(made);
      if (size && !sameShape(picture, size)) throw new Error("another_size");
      this.decoded.set(key, picture);
    } catch (error) {
      this.dropUrl(made);
      throw error;
    }
    this.urls.set(key, made);
    while (this.urls.size > this.limit) {
      const [oldest, url] = this.urls.entries().next().value as [string, string];
      this.urls.delete(oldest);
      this.decoded.delete(oldest);
      this.dropUrl(url);
    }
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

export const frameThumbnails = new FrameThumbnails();

export type FramePictureRequest = { frame: DesignFrame; tier: number };

export function useFrameThumbnails(
  content: Design,
  wanted: readonly FramePictureRequest[],
  view: unknown,
  store: FrameThumbnails = frameThumbnails,
): (frame: DesignFrame) => string {
  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current !== null && view !== lastView.current) store.hold();
    lastView.current = view;
  }, [store, view]);
  const source = useEditableImageSource();
  const server = useFramePictureServer();
  const cssKey = useMemo(
    () => `${textKey(content.css)}${frameImagesKey(content.css, { html: "" }, source)}`,
    [content.css, source],
  );
  const keys = useMemo(() => {
    const byId = new Map<string, string>();
    for (const frame of content.frames) {
      byId.set(frame.id, `${frameThumbnailKey(cssKey, frame)}${frameImagesKey("", frame, source)}`);
    }
    return byId;
  }, [cssKey, content.frames, source]);
  const assets = useRef<{ content: Design; source: EditableImageSource; promise: Promise<DeckExportAssets> } | null>(
    null,
  );

  useEffect(() => {
    if (wanted.length === 0) return;
    const assetsFor = async () => {
      const exports = await import("./design-export.ts");
      if (assets.current?.content !== content || assets.current.source !== source) {
        assets.current = {
          content,
          source,
          promise: exports.designExportAssets(content, { loadImage: imageLoaderFor(source) }),
        };
      }
      return { exports, assets: await assets.current.promise };
    };
    store.request(
      wanted.map(({ frame, tier }) => ({
        key: frameThumbnailTierKey(keys.get(frame.id) ?? frameThumbnailKey(cssKey, frame), tier),
        size: frameThumbnailSize(frame, tier),
        ready: server ? () => serverFramePicture(server, content.css, frame, tier) : undefined,
        render: async () => {
          const ready = await assetsFor();
          return ready.exports.frameImage(content, frame, ready.assets, {
            width: frameThumbnailSize(frame, tier).width,
            type: "image/webp",
            quality: 0.8,
          });
        },
      })),
    );
  }, [store, content, wanted, keys, cssKey, source, server]);

  return (frame) => keys.get(frame.id) ?? frameThumbnailKey(cssKey, frame);
}

export function useFrameThumbnail(
  key: string,
  tier: number,
  store: FrameThumbnails = frameThumbnails,
): string | undefined {
  return useSyncExternalStore(
    store.subscribe,
    () => store.best(key, tier),
    () => undefined,
  );
}

export function useBrokenFramePictures(
  frames: readonly DesignFrame[],
  keyOf: (frame: DesignFrame) => string,
  store: FrameThumbnails = frameThumbnails,
): ReadonlySet<string> {
  const failures = useSyncExternalStore(store.subscribe, store.failureCount, () => 0);
  const broken = new Set<string>();
  if (failures === 0) return broken;
  for (const frame of frames) if (store.hasFailed(keyOf(frame))) broken.add(frame.id);
  return broken;
}
