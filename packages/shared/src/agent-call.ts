import { z } from "zod";
import { AgentVoiceCard, AgentVoiceErrorCode, StartAgentVoiceBody } from "./agent-voice.ts";
import { ComputerNoticePath, NoticeComputer } from "./notifications.ts";
import { AgentCardReaction, maxAgentCallTopicChars } from "./personal-agent.ts";

export const agentCallPath = "/gateway/agent-call";
export const agentCallPassPath = "/gateway/agent-call/pass";
export const agentCallEnginePath = "/api/agent/voice/call";
export const agentCallRingPath = "/gateway/internal/agent-call";
export const orgAgentCallPath = "/org/internal/agent-calls";
export const agentCallStartMs = 3 * 60_000;
export const agentCallRingsMs = 45_000;
export const agentCallReturnMs = 20_000;

export const AgentCallId = z.string().regex(/^[A-Za-z0-9_-]{22}$/);

export const AgentCallPassBody = StartAgentVoiceBody;
export type AgentCallPassBody = z.infer<typeof AgentCallPassBody>;

export const AgentCallPass = z.object({ id: AgentCallId, url: z.string(), token: z.string() });
export type AgentCallPass = z.infer<typeof AgentCallPass>;

export const AgentCallArrival = StartAgentVoiceBody.extend({
  call: AgentCallId,
  at: z.coerce.number().int().positive(),
});
export type AgentCallArrival = z.infer<typeof AgentCallArrival>;

const AgentCallTopic = z.string().trim().min(1).max(maxAgentCallTopicChars);

const StopAgentCall = z.object({ do: z.literal("stop"), id: AgentCallId }).strict();

export const AgentCallRingBody = z.discriminatedUnion("do", [
  z
    .object({
      do: z.literal("ring"),
      topic: AgentCallTopic,
      messageId: z.string().min(1).max(64),
      locale: z.enum(["en", "pt-BR"]),
      path: ComputerNoticePath,
    })
    .strict(),
  StopAgentCall,
]);
export type AgentCallRingBody = z.infer<typeof AgentCallRingBody>;

export const AgentCallRinging = z.object({ id: AgentCallId, ringing: z.boolean() });
export type AgentCallRinging = z.infer<typeof AgentCallRinging>;

export const OrgAgentCall = z.discriminatedUnion("do", [
  z
    .object({
      do: z.literal("ring"),
      computer: NoticeComputer,
      id: AgentCallId,
      topic: AgentCallTopic,
      path: ComputerNoticePath,
      line: z.object({ url: z.url({ protocol: /^wss?$/ }), token: z.string().min(1).max(3500) }).strict(),
    })
    .strict(),
  StopAgentCall.extend({ computer: NoticeComputer }).strict(),
]);
export type OrgAgentCall = z.infer<typeof OrgAgentCall>;

export const OrgAgentCallAnswer = z.object({ ringing: z.boolean() });
export type OrgAgentCallAnswer = z.infer<typeof OrgAgentCallAnswer>;

export const AgentCallPhase = z.enum(["calling", "speaking", "listening", "working"]);
export type AgentCallPhase = z.infer<typeof AgentCallPhase>;

export const AgentCallShown = z.object({
  phase: AgentCallPhase,
  words: z.string(),
  said: z.string(),
  cards: z.array(AgentVoiceCard),
  error: AgentVoiceErrorCode.optional(),
});
export type AgentCallShown = z.infer<typeof AgentCallShown>;

export const AgentCallAnswer = z.discriminatedUnion("do", [
  z
    .object({
      do: z.literal("decide"),
      id: z.string().min(1).max(64),
      reaction: AgentCardReaction,
      always: z.boolean().optional(),
    })
    .strict(),
  z.object({ do: z.literal("say"), text: z.string().trim().min(1).max(4000) }).strict(),
]);
export type AgentCallAnswer = z.infer<typeof AgentCallAnswer>;
