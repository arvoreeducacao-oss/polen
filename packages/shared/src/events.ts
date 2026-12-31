import { z } from "zod";
import { Approval } from "./approvals.ts";
import { ArtifactPreview, ArtifactPreviewResult } from "./artifact-activity.ts";
import { Message, MessagePart, Usage } from "./chat.ts";
import { WaitingMac } from "./executor.ts";

export const StreamEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("message"), message: Message }),
  z.object({ type: z.literal("message_removed"), messageId: z.string() }),
  z.object({ type: z.literal("part"), messageId: z.string(), index: z.number().int(), part: MessagePart }),
  z.object({ type: z.literal("delta"), messageId: z.string(), index: z.number().int(), text: z.string() }),
  z.object({ type: z.literal("usage"), messageId: z.string(), usage: Usage }),
  z.object({
    type: z.literal("done"),
    messageId: z.string(),
    status: z.enum(["done", "error", "stopped"]),
    errorCode: z.string().nullable(),
  }),
  z.object({ type: z.literal("title"), conversationId: z.string(), title: z.string() }),
  z.object({ type: z.literal("mac_waiting"), mac: WaitingMac.nullable() }),
  z.object({ type: z.literal("approval"), approval: Approval }),
  z.object({
    type: z.literal("artifact_preview"),
    messageId: z.string(),
    toolCallId: z.string(),
    preview: ArtifactPreview.nullable(),
    result: ArtifactPreviewResult.nullable(),
  }),
]);
export type StreamEvent = z.infer<typeof StreamEvent>;
