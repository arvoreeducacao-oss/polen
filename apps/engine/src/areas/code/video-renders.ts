import { createHash } from "node:crypto";
import type { VideoRender, VideoRenderBody } from "@polen/shared";
import { newId } from "../../ids.ts";
import { MissingVideoImage } from "./video-folder.ts";
import { videoFileName } from "./video-tools.ts";
import type { RecordedVideo, VideoStudio } from "./video-studio.ts";

export const keepRenderMs = 60 * 60_000;
export const maxRenders = 12;
export const maxKept = 12;

type Job = {
  render: VideoRender;
  key: string;
  title: string;
  recorded: RecordedVideo | null;
  controller: AbortController;
  expires: ReturnType<typeof setTimeout> | null;
};

export type FinishedRender = {
  name: string;
  size: number;
  read: (start: number, length: number) => Promise<Buffer>;
};

const unfinished = (job: Job) => job.render.state === "waiting" || job.render.state === "running";

function keyOf(body: VideoRenderBody): string {
  return createHash("sha256")
    .update(JSON.stringify([body.format, body.video, Object.entries(body.pictures).sort()]))
    .digest("hex");
}

export class VideoRenders {
  private readonly studio: Pick<VideoStudio, "record" | "read" | "forget">;
  private readonly jobs = new Map<string, Job>();
  private readonly finishedJobs = new Set<Job>();

  constructor(studio: Pick<VideoStudio, "record" | "read" | "forget">) {
    this.studio = studio;
  }

  start(body: VideoRenderBody): VideoRender | null {
    const key = keyOf(body);
    for (const job of this.jobs.values()) {
      if (job.key !== key || job.render.state === "failed") continue;
      job.title = body.title;
      return job.render;
    }
    if ([...this.jobs.values()].filter(unfinished).length >= maxRenders) return null;
    const job: Job = {
      render: { id: newId("render"), format: body.format, state: "waiting", percent: 0, problem: null },
      key,
      title: body.title,
      recorded: null,
      controller: new AbortController(),
      expires: null,
    };
    this.jobs.set(job.render.id, job);
    void this.run(job, body);
    return job.render;
  }

  get(id: string): VideoRender | null {
    return this.jobs.get(id)?.render ?? null;
  }

  finished(id: string): FinishedRender | null {
    const job = this.jobs.get(id);
    const recorded = job?.recorded;
    if (!job || !recorded) return null;
    return {
      name: `${videoFileName(job.title)}.${job.render.format}`,
      size: recorded.size,
      read: (start, length) => this.studio.read(recorded, start, length),
    };
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;
    this.drop(job);
    return true;
  }

  busy(): boolean {
    return [...this.jobs.values()].some(unfinished);
  }

  close(): void {
    for (const job of this.jobs.values()) this.drop(job);
  }

  private async run(job: Job, body: VideoRenderBody): Promise<void> {
    try {
      const recorded = await this.studio.record(body.video, body.format, {
        pictures: body.pictures,
        signal: job.controller.signal,
        onStart: () => {
          job.render = { ...job.render, state: "running" };
        },
        onPercent: (percent) => {
          job.render = { ...job.render, percent };
        },
      });
      if (job.controller.signal.aborted) {
        await this.studio.forget(recorded);
        return;
      }
      job.recorded = recorded;
      job.render = { ...job.render, state: "done", percent: 100 };
    } catch (error) {
      if (job.controller.signal.aborted) return;
      console.error("A video was not recorded:", error instanceof Error ? error.message : error);
      job.render = {
        ...job.render,
        state: "failed",
        problem: error instanceof MissingVideoImage ? "missing_picture" : "not_recorded",
      };
    }
    job.expires = setTimeout(() => this.drop(job), keepRenderMs);
    job.expires.unref();
    this.finishedJobs.add(job);
    for (const oldest of [...this.finishedJobs].slice(0, -maxKept)) this.drop(oldest);
  }

  private drop(job: Job): void {
    this.jobs.delete(job.render.id);
    this.finishedJobs.delete(job);
    if (job.expires) clearTimeout(job.expires);
    job.controller.abort();
    if (job.recorded) void this.studio.forget(job.recorded);
  }
}
