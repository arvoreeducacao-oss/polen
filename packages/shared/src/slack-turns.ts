import { z } from "zod";
import { maxAttachmentBytes } from "./attachments.ts";

export const gatewaySlackTurnsPath = "/gateway/internal/slack/turns";
export const engineSlackTurnsPath = "/api/slack/turns";
export const engineSlackPathPrefix = "/api/slack/";

export const maxSlackRequestChars = 8000;
export const maxSlackThreadMessages = 30;
export const maxSlackThreadMessageChars = 3000;
export const maxSlackAnswerChars = 30_000;
export const maxSlackTitleChars = 120;

export const SlackPlace = z.enum(["direct", "channel", "meeting"]);
export type SlackPlace = z.infer<typeof SlackPlace>;

export const SlackRequestId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export const SlackThreadKey = z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/);

export const SlackThreadMessage = z
  .object({
    author: z.string().trim().min(1).max(120),
    text: z.string().max(maxSlackThreadMessageChars),
  })
  .strict();
export type SlackThreadMessage = z.infer<typeof SlackThreadMessage>;

export const maxTurnFiles = 10;

export const TurnFile = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    name: z.string().trim().min(1).max(200),
    mime: z.string().trim().min(1).max(200),
    size: z.number().int().nonnegative().max(maxAttachmentBytes),
  })
  .strict();
export type TurnFile = z.infer<typeof TurnFile>;

export const SlackTurnStart = z
  .object({
    requestId: SlackRequestId,
    threadKey: SlackThreadKey,
    place: SlackPlace,
    text: z.string().trim().min(1).max(maxSlackRequestChars),
    title: z.string().trim().min(1).max(maxSlackTitleChars).optional(),
    thread: z.array(SlackThreadMessage).max(maxSlackThreadMessages).default([]),
    files: z.array(TurnFile).max(maxTurnFiles).optional(),
  })
  .strict();
export type SlackTurnStart = z.infer<typeof SlackTurnStart>;

export const SlackTurnState = z.enum(["running", "waiting_approval", "done", "failed"]);
export type SlackTurnState = z.infer<typeof SlackTurnState>;

export const maxSlackApprovalDetailChars = 2000;
export const SlackApprovalId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const SlackTurnApproval = z
  .object({
    id: SlackApprovalId,
    kind: z.string().max(32),
    title: z.string().max(300),
    detail: z.string().max(maxSlackApprovalDetailChars),
    createdAt: z.string().max(40),
  })
  .strict();
export type SlackTurnApproval = z.infer<typeof SlackTurnApproval>;

export const maxTurnReportTools = 200;
export const maxTurnReportToolNameChars = 120;

export const SlackTurnTool = z
  .object({
    name: z.string().min(1).max(maxTurnReportToolNameChars),
    failed: z.boolean(),
  })
  .strict();
export type SlackTurnTool = z.infer<typeof SlackTurnTool>;

export const SlackTurnReport = z
  .object({
    model: z.string().max(200).nullable(),
    tools: z.array(SlackTurnTool).max(maxTurnReportTools),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
    costMicros: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type SlackTurnReport = z.infer<typeof SlackTurnReport>;

export const maxTurnProgressChars = 200;

export const SlackTurnStatus = z
  .object({
    requestId: SlackRequestId,
    state: SlackTurnState,
    answer: z.string().max(maxSlackAnswerChars).nullable(),
    usedData: z.boolean(),
    conversationPath: z.string().regex(/^\/c\/[A-Za-z0-9_-]{1,64}$/),
    errorCode: z.string().max(64).nullable(),
    progress: z.string().max(maxTurnProgressChars).optional(),
    approvals: z.array(SlackTurnApproval).max(10).optional(),
    files: z.array(TurnFile).max(maxTurnFiles).optional(),
    report: SlackTurnReport.optional(),
  })
  .strict();
export type SlackTurnStatus = z.infer<typeof SlackTurnStatus>;

export const SlackPerson = z.object({ sub: z.string().min(1).max(255), email: z.email().max(320) }).strict();
export type SlackPerson = z.infer<typeof SlackPerson>;

export const GatewaySlackTurnBody = z.discriminatedUnion("op", [
  z.object({ op: z.literal("start"), person: SlackPerson, turn: SlackTurnStart }).strict(),
  z.object({ op: z.enum(["status", "stop"]), person: SlackPerson, requestId: SlackRequestId }).strict(),
]);
export type GatewaySlackTurnBody = z.infer<typeof GatewaySlackTurnBody>;
