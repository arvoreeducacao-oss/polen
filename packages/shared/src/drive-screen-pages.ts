import { z } from "zod";
import { ScreenKey } from "./drive-screens.ts";

export const maxScreenPages = 100;
export const maxScreenPageNameLength = 60;
export const maxScreenBoardOps = 400;
export const maxScreenBoardBytes = 8_000_000;

export const ScreenPageKind = z.enum(["screens", "board"]);
export type ScreenPageKind = z.infer<typeof ScreenPageKind>;

export const ScreenPageName = z.string().trim().min(1).max(maxScreenPageNameLength);

export const ScreenPage = z.object({
  key: ScreenKey,
  name: z.string(),
  kind: ScreenPageKind,
  sections: z.array(ScreenKey),
});
export type ScreenPage = z.infer<typeof ScreenPage>;

export const ScreenPageList = z.object({ pages: z.array(ScreenPage).max(maxScreenPages) });
export type ScreenPageList = z.infer<typeof ScreenPageList>;

export const CreatePageBody = z.object({ name: ScreenPageName, kind: ScreenPageKind.optional() }).strict();
export type CreatePageBody = z.infer<typeof CreatePageBody>;

export const CreatedPage = ScreenPageList.extend({ page: ScreenPage });
export type CreatedPage = z.infer<typeof CreatedPage>;

export const UpdatePageBody = z
  .object({ name: ScreenPageName.optional(), index: z.number().int().min(0).max(maxScreenPages).optional() })
  .strict()
  .refine((body) => body.name !== undefined || body.index !== undefined);
export type UpdatePageBody = z.infer<typeof UpdatePageBody>;

export const DeletedPage = ScreenPageList.extend({ movedTo: ScreenKey });
export type DeletedPage = z.infer<typeof DeletedPage>;

export const MoveSectionBody = z.object({ page: ScreenKey }).strict();
export type MoveSectionBody = z.infer<typeof MoveSectionBody>;

export const ScreenBoard = z.object({
  page: ScreenKey,
  name: z.string(),
  rev: z.number().int().nonnegative(),
  items: z.record(z.string(), z.record(z.string(), z.unknown())),
});
export type ScreenBoard = z.infer<typeof ScreenBoard>;

export const ScreenBoardSame = z.object({
  page: ScreenKey,
  rev: z.number().int().nonnegative(),
  same: z.literal(true),
});
export type ScreenBoardSame = z.infer<typeof ScreenBoardSame>;

export const WriteBoardBody = z
  .object({ ops: z.array(z.record(z.string(), z.unknown())).min(1).max(maxScreenBoardOps) })
  .strict();
export type WriteBoardBody = z.infer<typeof WriteBoardBody>;

export const ScreenBoardChange = z.object({
  page: ScreenKey,
  rev: z.number().int().nonnegative(),
  ops: z.array(z.record(z.string(), z.unknown())),
  refs: z.record(z.string(), z.string()),
  copies: z.record(z.string(), z.string()).optional(),
});
export type ScreenBoardChange = z.infer<typeof ScreenBoardChange>;
