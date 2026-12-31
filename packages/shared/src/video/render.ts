import { z } from "zod";
import { Video } from "./video.ts";

export const videoRendersPath = "/api/videos/renders";

export const videoRenderFormats = ["mp4", "gif"] as const;
export const VideoRenderFormat = z.enum(videoRenderFormats);
export type VideoRenderFormat = z.infer<typeof VideoRenderFormat>;

export const VideoRenderPicture = z.object({
  itemId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type VideoRenderPicture = z.infer<typeof VideoRenderPicture>;

export const VideoRenderBody = z.object({
  title: z.string().trim().min(1).max(200),
  format: VideoRenderFormat,
  video: Video,
  pictures: z.record(z.string(), VideoRenderPicture).default({}),
});
export type VideoRenderBody = z.infer<typeof VideoRenderBody>;

export const videoRenderStates = ["waiting", "running", "done", "failed"] as const;
export const videoRenderProblems = ["missing_picture", "not_recorded"] as const;
export const VideoRenderProblem = z.enum(videoRenderProblems);
export type VideoRenderProblem = z.infer<typeof VideoRenderProblem>;

export const VideoRender = z.object({
  id: z.string(),
  format: VideoRenderFormat,
  state: z.enum(videoRenderStates),
  percent: z.number().min(0).max(100),
  problem: VideoRenderProblem.nullable().default(null),
});
export type VideoRender = z.infer<typeof VideoRender>;

export const VideoRenderAnswer = z.object({ render: VideoRender });
export type VideoRenderAnswer = z.infer<typeof VideoRenderAnswer>;

export function videoRenderFileUrl(id: string): string {
  return `${videoRendersPath}/${encodeURIComponent(id)}/file`;
}
