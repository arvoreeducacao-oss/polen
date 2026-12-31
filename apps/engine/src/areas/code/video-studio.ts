import { dirname, join } from "node:path";
import type { Video, VideoRenderFormat } from "@polen/shared";
import { newId } from "../../ids.ts";
import type { CodePlace } from "./place.ts";
import { MissingVideoImage, writeVideoFolder, type VideoPictures, type VideoSources } from "./video-folder.ts";
import {
  lastAnswer,
  MadeVideo,
  makeTimeoutMs,
  PreviewedVideo,
  previewTimeoutMs,
  type VideoRecorder,
} from "./video-recorder.ts";

const leftoverMs = 24 * 60 * 60_000;
const pictureName = "moments.jpg";

export type LookedVideo = { picture: Buffer; moments: number[]; problems: string[] };
export type RecordedVideo = { path: string; size: number };

export class VideoStudio {
  private readonly place: CodePlace;
  private readonly recorder: VideoRecorder;
  private readonly sources: VideoSources;
  private readonly root: string;
  private cleaned: Promise<void> | null = null;

  constructor(options: { place: CodePlace; recorder: VideoRecorder; sources: VideoSources }) {
    this.place = options.place;
    this.recorder = options.recorder;
    this.sources = options.sources;
    this.root = join(dirname(options.place.scratch), "videos");
  }

  async look(video: Video, moments: number[], signal: AbortSignal): Promise<LookedVideo | string> {
    const folder = await this.newFolder();
    try {
      const written = await writeVideoFolder(video, folder, this.files, this.sources);
      const output = await this.recorder.record({
        args: ["preview", written.page, "--at", moments.join(","), "--out", pictureName],
        cwd: folder,
        processes: this.place.host.processes,
        timeoutMs: previewTimeoutMs,
        signal,
        consent: "engine",
        ...(written.before ? { before: written.before } : {}),
      });
      const answer = lastAnswer(output, PreviewedVideo);
      if (typeof answer === "string") return answer;
      const picture = await this.files.readFile(join(folder, pictureName));
      return { picture, moments: answer.moments, problems: answer.problems };
    } catch (error) {
      if (error instanceof MissingVideoImage) return error.message;
      throw error;
    } finally {
      await this.discard(folder);
    }
  }

  async record(
    video: Video,
    format: VideoRenderFormat,
    options: {
      pictures: VideoPictures;
      signal: AbortSignal;
      onStart: () => void;
      onPercent: (percent: number) => void;
    },
  ): Promise<RecordedVideo> {
    const folder = await this.newFolder();
    try {
      const written = await writeVideoFolder(video, folder, this.files, this.sources, {
        pictures: options.pictures,
        heard: format !== "gif",
      });
      const name = `video.${format}`;
      const output = await this.recorder.record({
        args: ["make", written.page, "--out", name],
        cwd: folder,
        processes: this.place.host.processes,
        timeoutMs: makeTimeoutMs,
        signal: options.signal,
        consent: "person",
        onStart: options.onStart,
        onOutput: (chunk) => {
          const told = [...chunk.matchAll(/^(\d{1,3})%$/gm)].at(-1)?.[1];
          if (told) options.onPercent(Math.min(99, Number(told)));
        },
        ...(written.before ? { before: written.before } : {}),
      });
      options.signal.throwIfAborted();
      const answer = lastAnswer(output, MadeVideo);
      const size = typeof answer === "string" ? 0 : (answer.files[0]?.bytes ?? 0);
      if (size === 0) throw new Error(typeof answer === "string" ? answer : "the recorder saved nothing");
      return { path: join(folder, name), size };
    } catch (error) {
      await this.discard(folder);
      throw error;
    }
  }

  async read(recorded: RecordedVideo, start: number, length: number): Promise<Buffer> {
    const { readPart, readFile } = this.files;
    if (readPart) return readPart(recorded.path, start, length);
    return (await readFile(recorded.path, { maxBytes: recorded.size })).subarray(start, start + length);
  }

  async forget(recorded: RecordedVideo): Promise<void> {
    await this.discard(dirname(recorded.path));
  }

  private get files() {
    return this.place.host.files;
  }

  private async newFolder(): Promise<string> {
    this.cleaned ??= this.cleanLeftovers();
    await this.cleaned;
    return join(this.root, newId("vid"));
  }

  private async cleanLeftovers(): Promise<void> {
    for (const entry of await this.files.readdir(this.root).catch(() => [])) {
      const path = join(this.root, entry.name);
      const info = await this.files.stat(path).catch(() => null);
      if (info && Date.now() - info.mtimeMs > leftoverMs) await this.discard(path);
    }
  }

  private async discard(folder: string): Promise<void> {
    await this.files.rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}
