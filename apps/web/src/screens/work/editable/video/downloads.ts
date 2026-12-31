import { useSyncExternalStore } from "react";
import {
  VideoRenderAnswer,
  videoFileIds,
  videoRenderFileUrl,
  videoRendersPath,
  type Video,
  type VideoRender,
  type VideoRenderBody,
  type VideoRenderFormat,
} from "@polen/shared";
import { ApiError, request } from "../../../../lib/api.ts";
import { driveBlobOf } from "../../../drive/drive-blobs.ts";
import type { EditableImageSource } from "../images.tsx";

export type VideoDownloadProblem = "missing_picture" | "cloud_only" | "busy" | "offline" | "not_recorded";

export type VideoDownload = {
  format: VideoRenderFormat;
  state: "preparing" | "ready" | "failed";
  percent: number;
  url: string | null;
  problem: VideoDownloadProblem | null;
};

export type VideoOnScreen = { title: string; video: Video; imageSource: EditableImageSource };

export type VideoRenderServer = {
  start: (body: VideoRenderBody) => Promise<VideoRender>;
  check: (id: string) => Promise<VideoRender>;
  cancel: (id: string) => Promise<unknown>;
  save: (url: string) => void;
  wait: (milliseconds: number) => Promise<void>;
};

const checkEveryMs = 800;
const missesAllowed = 8;
const readyNoteMs = 10_000;

const renderPath = (id: string) => `${videoRendersPath}/${encodeURIComponent(id)}`;
const renderOf = (answer: unknown) => VideoRenderAnswer.parse(answer).render;

function saveFrom(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

const server: VideoRenderServer = {
  start: async (body) =>
    renderOf(await request<unknown>(videoRendersPath, { method: "POST", body: JSON.stringify(body) })),
  check: async (id) => renderOf(await request<unknown>(renderPath(id))),
  cancel: (id) => request<unknown>(renderPath(id), { method: "DELETE" }),
  save: saveFrom,
  wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

export function videoRenderBody(shown: VideoOnScreen, format: VideoRenderFormat): VideoRenderBody {
  const pictures: VideoRenderBody["pictures"] = {};
  for (const id of videoFileIds(shown.video)) {
    const blob = driveBlobOf(shown.imageSource(id));
    if (blob) pictures[id] = blob;
  }
  return { title: shown.title.trim().slice(0, 200) || "Video", format, video: shown.video, pictures };
}

function problemOf(error: unknown): VideoDownloadProblem {
  if (!(error instanceof ApiError)) return "not_recorded";
  if (error.code === "cloud_only" || error.code === "busy" || error.code === "offline") return error.code;
  return "not_recorded";
}

const passing = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500);

export class VideoDownloads {
  private readonly server: VideoRenderServer;
  private readonly shown = new Map<string, () => VideoOnScreen>();
  private readonly asked = new Map<string, VideoRenderFormat>();
  private readonly downloads = new Map<string, VideoDownload>();
  private readonly runs = new Map<string, { renderId: string | null }>();
  private readonly listeners = new Set<() => void>();

  constructor(from: VideoRenderServer = server) {
    this.server = from;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly get = (videoId: string): VideoDownload | null => this.downloads.get(videoId) ?? null;

  show(videoId: string, read: () => VideoOnScreen): () => void {
    this.shown.set(videoId, read);
    const format = this.asked.get(videoId);
    this.asked.delete(videoId);
    if (format) void this.start(videoId, format);
    return () => {
      if (this.shown.get(videoId) === read) this.shown.delete(videoId);
    };
  }

  whenShown(videoId: string, format: VideoRenderFormat): void {
    if (this.shown.has(videoId)) void this.start(videoId, format);
    else this.asked.set(videoId, format);
  }

  async start(videoId: string, format: VideoRenderFormat): Promise<void> {
    const shown = this.shown.get(videoId)?.();
    if (!shown || this.downloads.get(videoId)?.state === "preparing") return;
    const run: { renderId: string | null } = { renderId: null };
    this.runs.set(videoId, run);
    const current = () => this.runs.get(videoId) === run;
    this.set(videoId, { format, state: "preparing", percent: 0, url: null, problem: null });
    try {
      let render = await this.server.start(videoRenderBody(shown, format));
      run.renderId = render.id;
      if (!current()) {
        await this.server.cancel(render.id).catch(() => undefined);
        return;
      }
      let misses = 0;
      while (render.state === "waiting" || render.state === "running") {
        this.set(videoId, { format, state: "preparing", percent: render.percent, url: null, problem: null });
        await this.server.wait(checkEveryMs);
        if (!current()) return;
        try {
          render = await this.server.check(render.id);
          misses = 0;
        } catch (error) {
          misses += 1;
          if (!passing(error) || misses > missesAllowed) throw error;
        }
        if (!current()) return;
      }
      if (render.state === "failed") {
        this.fail(videoId, format, render.problem ?? "not_recorded");
        return;
      }
      const url = videoRenderFileUrl(render.id);
      this.set(videoId, { format, state: "ready", percent: 100, url, problem: null });
      this.server.save(url);
      await this.server.wait(readyNoteMs);
      if (current()) this.close(videoId);
    } catch (error) {
      if (current()) this.fail(videoId, format, problemOf(error));
    }
  }

  cancel(videoId: string): void {
    const renderId = this.runs.get(videoId)?.renderId;
    if (renderId) void this.server.cancel(renderId).catch(() => undefined);
    this.close(videoId);
  }

  close(videoId: string): void {
    this.runs.delete(videoId);
    if (this.downloads.delete(videoId)) this.tell();
  }

  private fail(videoId: string, format: VideoRenderFormat, problem: VideoDownloadProblem): void {
    this.set(videoId, { format, state: "failed", percent: 0, url: null, problem });
  }

  private set(videoId: string, download: VideoDownload): void {
    this.downloads.set(videoId, download);
    this.tell();
  }

  private tell(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

export const videoDownloads = new VideoDownloads();

export function useVideoDownload(videoId: string): VideoDownload | null {
  return useSyncExternalStore(
    videoDownloads.subscribe,
    () => videoDownloads.get(videoId),
    () => null,
  );
}
