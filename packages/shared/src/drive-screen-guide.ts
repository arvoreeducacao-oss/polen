import { z } from "zod";
import { DriveVersionMadeBy } from "./drive.ts";

export const maxScreenGuideChars = 12_000;
export const maxScreenGuideChangeChars = 200;
export const maxScreenGuideChanges = 30;
export const maxScreenGuideLessons = 20;
export const maxScreenGuideEdits = 100;

export const ScreenGuideChange = z.object({
  by: z.string(),
  at: z.string(),
  change: z.string().nullable(),
});
export type ScreenGuideChange = z.infer<typeof ScreenGuideChange>;

export const ScreenGuideLesson = z.object({
  kind: z.enum(["approved", "archived", "comment"]),
  at: z.string(),
  by: z.string().nullable(),
  proposal: z.string().optional(),
  screen: z.string().optional(),
  el: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  text: z.string().optional(),
});
export type ScreenGuideLesson = z.infer<typeof ScreenGuideLesson>;

export const ScreenGuide = z.object({
  text: z.string(),
  version: z.number().int().nonnegative(),
  updatedBy: z.string().nullable(),
  updatedAt: z.string().nullable(),
  changes: z.array(ScreenGuideChange).max(maxScreenGuideChanges),
  lessons: z.array(ScreenGuideLesson).max(maxScreenGuideLessons),
});
export type ScreenGuide = z.infer<typeof ScreenGuide>;

export const ScreenGuideEdit = z.object({ old_string: z.string().min(1), new_string: z.string() }).strict();
export type ScreenGuideEdit = z.infer<typeof ScreenGuideEdit>;

export const WriteGuideBody = z
  .object({
    text: z
      .string()
      .max(maxScreenGuideChars * 2)
      .optional(),
    edits: z.array(ScreenGuideEdit).min(1).max(maxScreenGuideEdits).optional(),
    change: z.string().trim().max(maxScreenGuideChangeChars).optional(),
    madeBy: DriveVersionMadeBy.optional(),
  })
  .strict()
  .refine((body) => (body.text === undefined) !== (body.edits === undefined));
export type WriteGuideBody = z.infer<typeof WriteGuideBody>;
