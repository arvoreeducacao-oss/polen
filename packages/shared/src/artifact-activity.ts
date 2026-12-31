import { z } from "zod";
import { ArtifactKind } from "./work.ts";

export const ArtifactActivityCode = z.enum([
  "writing_document",
  "writing_section",
  "drawing_board",
  "drawing_shape",
  "filling_sheet",
  "filling_row",
  "building_slides",
  "building_slide",
  "drawing_frame",
  "making_scene",
  "saving",
]);
export type ArtifactActivityCode = z.infer<typeof ArtifactActivityCode>;

export const ArtifactActivity = z
  .object({
    code: ArtifactActivityCode,
    current: z.number().int().positive().nullable(),
    total: z.number().int().positive().nullable(),
  })
  .strict();
export type ArtifactActivity = z.infer<typeof ArtifactActivity>;

export function artifactActivityFraction(activity: ArtifactActivity): number | null {
  if (activity.current === null || activity.total === null) return null;
  const done = Math.min(activity.current, activity.total) - 0.5;
  return Math.max(0, Math.min(1, done / activity.total));
}

export const ArtifactPreview = z
  .object({
    artifactId: z.string().nullable(),
    kind: ArtifactKind,
    title: z.string().nullable(),
    baseVersion: z.number().int().positive().nullable(),
    content: z.string(),
    focus: z.string().nullable(),
    activity: ArtifactActivity.nullable(),
  })
  .strict();
export type ArtifactPreview = z.infer<typeof ArtifactPreview>;

export const ArtifactPreviewResult = z
  .object({ artifactId: z.string(), version: z.number().int().positive() })
  .strict();
export type ArtifactPreviewResult = z.infer<typeof ArtifactPreviewResult>;
