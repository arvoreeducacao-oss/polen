import { z } from "zod";
import { DriveItemStatus, DriveRole } from "./drive.ts";

export const driveSlackAccessPath = "/drive/internal/slack/access";
export const driveSlackGrantPath = "/drive/internal/slack/grant";
export const driveSlackPreviewImagePath = "/gateway/drive/slack-preview.png";
export const driveSlackPreviewImageUpstreamPath = "/drive/slack/preview.png";
export const maxSlackLinkMembers = 200;
export const maxSlackPreviewSummaryChars = 200;
export const maxSlackPreviewPathSegments = 4;

const Email = z.string().trim().toLowerCase().email().max(320);
const ItemId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const DriveSlackAccessRequest = z.object({
  itemId: ItemId,
  sharerEmail: Email,
  memberEmails: z.array(Email).max(maxSlackLinkMembers),
});
export type DriveSlackAccessRequest = z.infer<typeof DriveSlackAccessRequest>;

export const DriveSlackGrantRequest = DriveSlackAccessRequest.extend({ role: DriveRole.default("viewer") });
export type DriveSlackGrantRequest = z.infer<typeof DriveSlackGrantRequest>;

export const DriveSlackMissingPerson = z.object({ email: z.string(), name: z.string().nullable() });
export type DriveSlackMissingPerson = z.infer<typeof DriveSlackMissingPerson>;

export const DriveSlackAccessAnswer = z.discriminatedUnion("found", [
  z.object({ found: z.literal(false) }),
  z.object({
    found: z.literal(true),
    title: z.string(),
    kind: z.string(),
    mayShare: z.boolean(),
    missing: z.array(DriveSlackMissingPerson).max(maxSlackLinkMembers),
    everyoneCanOpen: z.boolean().optional(),
    status: DriveItemStatus.optional(),
    path: z.array(z.string()).optional(),
    summary: z.string().optional(),
    image: z.url().max(2000).optional(),
  }),
]);
export type DriveSlackAccessAnswer = z.infer<typeof DriveSlackAccessAnswer>;

export const DriveSlackGrantAnswer = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(false), error: z.enum(["not_found", "forbidden"]) }),
  z.object({ ok: z.literal(true), title: z.string(), granted: z.number().int().min(0) }),
]);
export type DriveSlackGrantAnswer = z.infer<typeof DriveSlackGrantAnswer>;
