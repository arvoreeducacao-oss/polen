import { z } from "zod";
import { ApprovalKind } from "./approvals.ts";

export const CommandGrantName = z
  .string()
  .min(1)
  .max(320)
  .refine((value) => [...value].every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127));

export const CommandGrant = z.object({
  grant: CommandGrantName,
  label: z.string().max(300).optional(),
  kind: ApprovalKind.optional(),
  conversationTitle: z.string().nullable(),
  at: z.string(),
});
export type CommandGrant = z.infer<typeof CommandGrant>;

export const ForgetCommandGrants = z.union([
  z.object({ grant: CommandGrantName }).strict(),
  z.object({ all: z.literal(true) }).strict(),
]);
export type ForgetCommandGrants = z.infer<typeof ForgetCommandGrants>;
