import { z } from "zod";
import { agentVoiceCardLine, type AgentVoiceNews, type AgentVoiceOutcome } from "./agent-voice.ts";
import { AgentCardReaction } from "./personal-agent.ts";

export const liveSocketUrl =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained";
export const liveInputRate = 16_000;
export const liveOutputRate = 24_000;
export const liveOpening = "Start the conversation now.";

export const LiveServerMessage = z.object({
  setupComplete: z.unknown().optional(),
  serverContent: z
    .object({
      modelTurn: z
        .object({
          parts: z
            .array(z.object({ inlineData: z.object({ mimeType: z.string().optional(), data: z.string() }).optional() }))
            .default([]),
        })
        .optional(),
      inputTranscription: z.object({ text: z.string().optional() }).optional(),
      outputTranscription: z.object({ text: z.string().optional() }).optional(),
      interrupted: z.boolean().optional(),
      turnComplete: z.boolean().optional(),
    })
    .optional(),
  toolCall: z
    .object({
      functionCalls: z
        .array(z.object({ id: z.string(), name: z.string(), args: z.record(z.string(), z.unknown()).optional() }))
        .default([]),
    })
    .optional(),
  goAway: z.unknown().optional(),
});
export type LiveServerMessage = z.infer<typeof LiveServerMessage>;
export type LiveFunctionCall = NonNullable<LiveServerMessage["toolCall"]>["functionCalls"][number];

export const AgentVoiceAskArgs = z.object({ request: z.string().trim().min(1).max(4000) });
export const AgentVoiceApprovalArgs = z.object({
  id: z.string().min(1).max(64),
  reaction: AgentCardReaction,
  always: z.boolean().optional(),
});

export const readBackRequest =
  "Not sent yet. Repeat exactly what this card will do, with its details, and ask the person for a clear yes. When they say yes, call answer_approval with ok again: nothing is sent until you do.";
export const needsScreenAnswer =
  "Nothing was decided. Only the person can answer this card, on its own screen in the app. Tell them to open it there.";
export const agentUnreachableAnswer = "The agent could not be reached. Tell the person to try again in a moment.";

export class ApprovalGate {
  private readonly askedAt = new Map<string, number>();
  private utterances = 0;

  heard(): void {
    this.utterances += 1;
  }

  allows(approvalId: string): boolean {
    const askedAt = this.askedAt.get(approvalId);
    if (askedAt !== undefined && this.utterances > askedAt) {
      this.askedAt.delete(approvalId);
      return true;
    }
    this.askedAt.set(approvalId, this.utterances);
    return false;
  }
}

export function outcomeForModel(outcome: AgentVoiceOutcome): Record<string, unknown> {
  return { agent_said: outcome.messages, approval_cards: outcome.cards, still_working: outcome.working };
}

export function newsForModel(news: AgentVoiceNews): string {
  const said = news.messages.length > 0 ? news.messages.join(" ") : news.cards.length > 0 ? "" : news.titles.join("; ");
  const lines = said ? [`Your agent just wrote this to the person. Tell them now, in your own words: ${said}`] : [];
  if (news.cards.length > 0) {
    lines.push(
      "Your agent needs the person's ok on these approval cards. Say what it prepared and ask whether they want you to go ahead:",
      ...news.cards.map(agentVoiceCardLine),
    );
  }
  return lines.join("\n");
}
