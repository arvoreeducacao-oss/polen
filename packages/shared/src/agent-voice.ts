import { z } from "zod";
import { AgentCardReaction, AgentPushKind } from "./personal-agent.ts";

export const agentVoiceModel = "gemini-4-live";
export const agentVoicePath = "/agents/voice";
export const agentVoiceSilenceMs = 30_000;

export const agentVoiceFunctionNames = {
  ask: "ask_agent",
  answerApproval: "answer_approval",
  end: "end_conversation",
} as const;

export function agentVoiceLink(messageId: string): string {
  return `${agentVoicePath}?say=${encodeURIComponent(messageId)}`;
}

export const AgentVoiceSettings = z.object({ enabled: z.boolean().default(false) });
export type AgentVoiceSettings = z.infer<typeof AgentVoiceSettings>;

export const AgentVoiceStatus = z.object({
  allowed: z.boolean(),
  available: z.boolean(),
  enabled: z.boolean(),
  agentOn: z.boolean(),
  model: z.string(),
});
export type AgentVoiceStatus = z.infer<typeof AgentVoiceStatus>;

export const agentVoiceTokenPath = "/engine/agent-voice/token";

export const AgentVoiceTokenBody = z.object({ instructions: z.string().min(1).max(60_000) }).strict();
export type AgentVoiceTokenBody = z.infer<typeof AgentVoiceTokenBody>;

export const AgentVoiceToken = z.object({ token: z.string().min(1) });
export type AgentVoiceToken = z.infer<typeof AgentVoiceToken>;

export const UpdateAgentVoiceBody = z.object({ enabled: z.boolean() }).strict();
export type UpdateAgentVoiceBody = z.infer<typeof UpdateAgentVoiceBody>;

export const StartAgentVoiceBody = z
  .object({
    messageId: z.string().min(1).max(64).optional(),
    locale: z.enum(["en", "pt-BR"]).default("en"),
  })
  .strict();
export type StartAgentVoiceBody = z.infer<typeof StartAgentVoiceBody>;

export const AgentVoiceSession = z.object({ token: z.string(), model: z.string() });
export type AgentVoiceSession = z.infer<typeof AgentVoiceSession>;

export const AgentVoiceAskBody = z.object({ text: z.string().trim().min(1).max(4000) }).strict();
export type AgentVoiceAskBody = z.infer<typeof AgentVoiceAskBody>;

export const AgentVoiceDecisionBody = z
  .object({ reaction: AgentCardReaction, always: z.boolean().optional() })
  .strict();
export type AgentVoiceDecisionBody = z.infer<typeof AgentVoiceDecisionBody>;

export const AgentVoiceCard = z.object({
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  needsScreen: z.boolean().optional(),
  offersAlways: z.boolean().optional(),
});
export type AgentVoiceCard = z.infer<typeof AgentVoiceCard>;

export function agentVoiceCardLine(card: AgentVoiceCard): string {
  const line = `- id ${card.id}: ${card.title}. ${card.detail}`;
  if (card.offersAlways) {
    return `${line} This card can also be allowed for good, so it is not asked again: offer that when you read it back, and pass always true to ${agentVoiceFunctionNames.answerApproval} only when the person chooses it.`;
  }
  if (!card.needsScreen) return line;
  return `${line} Only the person can answer this card, on its own screen in the app: tell them to open it there, and never call ${agentVoiceFunctionNames.answerApproval} with ok for it.`;
}

export const AgentVoiceOutcome = z.object({
  messages: z.array(z.string()),
  cards: z.array(AgentVoiceCard),
  working: z.boolean(),
});
export type AgentVoiceOutcome = z.infer<typeof AgentVoiceOutcome>;

export const AgentVoiceNews = z.object({
  kind: AgentPushKind,
  messageId: z.string(),
  titles: z.array(z.string()),
  messages: z.array(z.string()),
  cards: z.array(AgentVoiceCard),
});
export type AgentVoiceNews = z.infer<typeof AgentVoiceNews>;

export const AgentVoiceErrorCode = z.enum([
  "no_connection",
  "auth",
  "unavailable",
  "agent_off",
  "not_allowed",
  "needs_screen",
  "busy",
  "not_found",
  "unknown",
]);
export type AgentVoiceErrorCode = z.infer<typeof AgentVoiceErrorCode>;
