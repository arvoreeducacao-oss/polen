import { z } from "zod";

export const maxHintsPerTurn = 2;

export const TurnHintCode = z.enum(["use_connector", "approval_wait", "tool_failing"]);
export type TurnHintCode = z.infer<typeof TurnHintCode>;

export const ToolFix = z.enum(["user_browser", "browser", "connector", "other"]);
export type ToolFix = z.infer<typeof ToolFix>;

const Count = z.number().int().min(0);

export const TurnHint = z.discriminatedUnion("code", [
  z.object({
    code: z.literal("use_connector"),
    connector: z.string().min(1).max(120),
    site: z.string().min(1).max(253),
    uses: Count,
  }),
  z.object({ code: z.literal("approval_wait"), minutes: Count }),
  z.object({
    code: z.literal("tool_failing"),
    tool: z.string().min(1).max(200),
    failures: Count,
    fix: ToolFix,
  }),
]);
export type TurnHint = z.infer<typeof TurnHint>;

export const MessageHint = z.intersection(TurnHint, z.object({ dismissed: z.boolean() }));
export type MessageHint = z.infer<typeof MessageHint>;
