import { z } from "zod";

export const writingStyleToolNames = {
  offer: "writing_style_offer",
  save: "writing_style_save",
  check: "writing_style_check",
} as const;

export const writingStyleCheckSteps = 6;

export const writingStyleApprovalSource = "writing-style";

export const writingStyleSourceIds = ["gmail", "slack", "whatsapp"] as const;
export const WritingStyleSourceId = z.enum(writingStyleSourceIds);
export type WritingStyleSourceId = z.infer<typeof WritingStyleSourceId>;

export const WritingStyleTrait = z.object({
  title: z.string().trim().min(1).max(120),
  detail: z.string().trim().max(200).default(""),
});
export type WritingStyleTrait = z.infer<typeof WritingStyleTrait>;

export const WritingStyle = z.object({
  traits: z.array(WritingStyleTrait).min(2).max(6),
  example: z.string().trim().max(800).nullable().default(null),
  emails: z.number().int().min(0).max(100000).default(0),
  messages: z.number().int().min(0).max(100000).default(0),
  sources: z.array(WritingStyleSourceId).max(writingStyleSourceIds.length).default([]),
  createdAt: z.string(),
});
export type WritingStyle = z.infer<typeof WritingStyle>;

export const WritingStyleState = z.object({
  style: WritingStyle.nullable().default(null),
  offeredAt: z.string().nullable().default(null),
});
export type WritingStyleState = z.infer<typeof WritingStyleState>;

export const WritingStyleOfferCard = z.object({
  card: z.literal("offer"),
  sources: z.array(WritingStyleSourceId).max(writingStyleSourceIds.length),
});
export type WritingStyleOfferCard = z.infer<typeof WritingStyleOfferCard>;

export const WritingStyleSaveCard = z.object({
  card: z.literal("save"),
  traits: z.array(WritingStyleTrait).min(1).max(6),
  example: z.string().nullable(),
  emails: z.number().int(),
  messages: z.number().int(),
  sources: z.array(WritingStyleSourceId).max(writingStyleSourceIds.length).default([]),
});
export type WritingStyleSaveCard = z.infer<typeof WritingStyleSaveCard>;

export const WritingStyleCheckChannel = z.enum(["email", "chat"]);
export type WritingStyleCheckChannel = z.infer<typeof WritingStyleCheckChannel>;

export const writingStyleCheckReasons = ["formal", "long", "short", "words"] as const;
export const WritingStyleCheckReason = z.enum(writingStyleCheckReasons);
export type WritingStyleCheckReason = z.infer<typeof WritingStyleCheckReason>;

export const WritingStyleCheckCard = z.object({
  card: z.literal("check"),
  step: z.number().int().min(1).max(writingStyleCheckSteps),
  total: z.number().int().min(1).max(writingStyleCheckSteps),
  channel: WritingStyleCheckChannel,
  context: z.string().max(160),
  text: z.string().max(1200),
});
export type WritingStyleCheckCard = z.infer<typeof WritingStyleCheckCard>;

export const WritingStyleFeedback = z.object({
  approvalId: z.string().min(1).max(100),
  skip: z.boolean().default(false),
  reasons: z.array(WritingStyleCheckReason).max(writingStyleCheckReasons.length).default([]),
  rewrite: z.string().trim().max(1200).default(""),
});
export type WritingStyleFeedback = z.infer<typeof WritingStyleFeedback>;

export const WritingStyleCard = z.discriminatedUnion("card", [
  WritingStyleOfferCard,
  WritingStyleSaveCard,
  WritingStyleCheckCard,
]);
export type WritingStyleCard = z.infer<typeof WritingStyleCard>;

export function writingStyleCardOf(detail: string): WritingStyleCard | null {
  try {
    const parsed = WritingStyleCard.safeParse(JSON.parse(detail));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
