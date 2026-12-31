import { z } from "zod";
import { ApprovalPlace } from "./approvals.ts";
import type { Message, MessagePart } from "./chat.ts";
import { LocalTime } from "./tasks.ts";

export const PersonalAgentStatus = z.enum(["off", "on", "paused"]);
export type PersonalAgentStatus = z.infer<typeof PersonalAgentStatus>;

export const AgentWeekend = z.enum(["rest", "same"]);
export type AgentWeekend = z.infer<typeof AgentWeekend>;

export const AgentSchedule = z.object({
  briefTime: LocalTime,
  everyHours: z.number().int().min(1).max(12),
  lastTime: LocalTime,
  weekend: AgentWeekend,
});
export type AgentSchedule = z.infer<typeof AgentSchedule>;

export const defaultAgentSchedule: AgentSchedule = {
  briefTime: "08:00",
  everyHours: 3,
  lastTime: "17:00",
  weekend: "rest",
};

export const AgentCallChoices = z
  .object({ enabled: z.boolean(), from: LocalTime, until: LocalTime, onlyPressing: z.boolean() })
  .refine((choices) => choices.from < choices.until);
export type AgentCallChoices = z.infer<typeof AgentCallChoices>;

export const defaultAgentCallChoices: AgentCallChoices = {
  enabled: false,
  from: "08:00",
  until: "19:00",
  onlyPressing: true,
};

export const agentCallReasons = ["asked", "due", "stuck", "finished"] as const;
export const AgentCallReason = z.enum(agentCallReasons);
export type AgentCallReason = z.infer<typeof AgentCallReason>;

export const maxAgentCallTopicChars = 80;

export type AgentCallRequest = { topic: string; reason: AgentCallReason; subjectId: string | null };

export const AgentPostPlace = ApprovalPlace.extend({ app: z.string().max(120) });
export type AgentPostPlace = z.infer<typeof AgentPostPlace>;

export const maxAgentPostPlaces = 50;

export const defaultAgentCapMicros = 20_000_000;
export const maxAgentCapMicros = 1_000_000_000;

export const AgentRunKind = z.enum(["brief", "check"]);
export type AgentRunKind = z.infer<typeof AgentRunKind>;

export type AgentRunTime = { kind: AgentRunKind; time: string };

function minutesOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function timeOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function agentRunTimes(schedule: AgentSchedule): AgentRunTime[] {
  const brief = minutesOf(schedule.briefTime);
  const last = minutesOf(schedule.lastTime);
  const runs: AgentRunTime[] = [{ kind: "brief", time: schedule.briefTime }];
  for (let at = brief + schedule.everyHours * 60; at < last && at < 24 * 60; at += schedule.everyHours * 60)
    runs.push({ kind: "check", time: timeOf(at) });
  if (last > brief) runs.push({ kind: "check", time: schedule.lastTime });
  return runs;
}

export const agentTriggers = {
  brief: "[agent:brief]",
  check: "[agent:check]",
} as const satisfies Record<AgentRunKind, string>;

export function agentTriggerOf(text: string): AgentRunKind | null {
  const trimmed = text.trim();
  if (trimmed === agentTriggers.brief) return "brief";
  if (trimmed === agentTriggers.check) return "check";
  return null;
}

export const agentOpenTrigger = "[agent:open]";

export const agentEventTrigger = "[agent:event]";
export const agentStartTrigger = "[agent:start]";

export function agentStartMessage(suggestion: { title: string; reason: string }): string {
  return [agentStartTrigger, suggestion.title, suggestion.reason].filter(Boolean).join("\n");
}

export function agentStartTitle(text: string): string | null {
  const [trigger, title] = text.trim().split("\n");
  return trigger === agentStartTrigger && title?.trim() ? title.trim() : null;
}

export const agentMemoryTrigger = "[agent:memory]";
export const agentMemoryPassTime = "03:00";

export const agentUnsentTrigger = "[agent:unsent]";
export const agentWakeTrigger = "[agent:wake]";
export const agentDecidedTrigger = "[agent:decided]";

export const maxAgentWakes = 5;
export const maxAgentWakeDays = 30;
export const maxAgentWakeReasonChars = 300;
export const maxAgentNotebookChars = 6000;

export function agentWakeMessage(reason: string): string {
  return [agentWakeTrigger, reason.replace(/\s+/g, " ").trim()].join("\n");
}

export function agentWakeReason(text: string): string | null {
  const [trigger, reason] = text.trim().split("\n");
  return trigger === agentWakeTrigger && reason?.trim() ? reason.trim() : null;
}

export type AgentMessageTrigger = AgentRunKind | "open" | "event" | "start" | "unsent" | "wake" | "decided";

export function agentMessageTriggerOf(text: string): AgentMessageTrigger | null {
  const trimmed = text.trim();
  if (trimmed === agentOpenTrigger) return "open";
  if (trimmed === agentEventTrigger) return "event";
  if (trimmed === agentUnsentTrigger) return "unsent";
  if (trimmed === agentDecidedTrigger) return "decided";
  if (agentStartTitle(trimmed) !== null) return "start";
  if (agentWakeReason(trimmed) !== null) return "wake";
  return agentTriggerOf(text);
}

const ownRunTriggers: ReadonlySet<AgentMessageTrigger> = new Set([
  "brief",
  "check",
  "event",
  "unsent",
  "wake",
  "decided",
]);

export function isAgentOwnRun(trigger: AgentMessageTrigger | null): boolean {
  return trigger !== null && ownRunTriggers.has(trigger);
}

function writtenText(message: Pick<Message, "parts">): string {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
}

export function agentRunOf(
  messages: readonly Pick<Message, "id" | "role" | "parts">[],
  answerId: string,
): AgentMessageTrigger | null {
  const at = messages.findIndex((message) => message.id === answerId);
  let trigger: AgentMessageTrigger | null = null;
  for (let index = at - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user") break;
    const own = agentMessageTriggerOf(writtenText(message));
    if (own === null) return null;
    trigger ??= own;
  }
  return trigger;
}

export const AgentEventSource = z.enum(["mail", "calendar", "chat", "code"]);
export type AgentEventSource = z.infer<typeof AgentEventSource>;

export const AgentEventCheck = z.object({
  source: AgentEventSource,
  title: z.string(),
  from: z.string(),
  at: z.string(),
  url: z.string().nullable(),
  scores: z.record(z.string(), z.number()),
  matched: z.array(z.string()),
  wakes: z.boolean(),
});
export type AgentEventCheck = z.infer<typeof AgentEventCheck>;

export const AgentEventPreview = z.object({
  sources: z.array(AgentEventSource),
  classifier: z.enum(["jev", "fallback", "unavailable"]),
  events: z.array(AgentEventCheck),
});
export type AgentEventPreview = z.infer<typeof AgentEventPreview>;

export const maxDecisionInputChars = 6000;
export const maxDecisionQuestions = 8;

export const DecisionQuestion = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
    instructions: z.string().trim().min(1).max(600),
  })
  .strict();
export type DecisionQuestion = z.infer<typeof DecisionQuestion>;

export const DecisionsBody = z
  .object({
    input: z.string().trim().min(1).max(maxDecisionInputChars),
    questions: z.array(DecisionQuestion).min(1).max(maxDecisionQuestions),
  })
  .strict();
export type DecisionsBody = z.infer<typeof DecisionsBody>;

export const DecisionAnswer = z.object({
  name: z.string(),
  probability: z.number().min(0).max(1).nullable(),
});
export type DecisionAnswer = z.infer<typeof DecisionAnswer>;

export const DecisionsResult = z.object({
  answers: z.array(DecisionAnswer),
  via: z.enum(["jev", "fallback"]),
});
export type DecisionsResult = z.infer<typeof DecisionsResult>;

export const AgentPushKind = z.enum(["brief", "needs_you", "news", "answered", "called"]);
export type AgentPushKind = z.infer<typeof AgentPushKind>;

export type AgentPushEvent = {
  kind: AgentPushKind;
  messageId: string;
  titles: string[];
  path: string;
  call?: AgentCallRequest;
};

export const agentSubjectPath = "/agents/me/subjects/";

export function agentSubjectLink(subjectId: string): string {
  return `${agentSubjectPath}${encodeURIComponent(subjectId)}`;
}

export function agentSubjectIdOfLink(href: string): string | null {
  if (!href.startsWith(agentSubjectPath)) return null;
  const rest = href.slice(agentSubjectPath.length);
  if (!rest || rest.includes("/")) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

export const agentThemePath = "/agents/me/themes/";

export function agentThemeLink(themeId: string): string {
  return `${agentThemePath}${encodeURIComponent(themeId)}`;
}

const emojiElement =
  "(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})*(?:[\\u{E0020}-\\u{E007E}]+\\u{E007F})?)";

export const agentReactionPattern = new RegExp(`^${emojiElement}(?:\\u200D${emojiElement})*$`, "u");

export const AgentEmoji = z
  .string()
  .trim()
  .max(40)
  .refine((value) => agentReactionPattern.test(value), "one emoji");

export const maxAgentThemes = 20;
export const maxThemeInstructionsChars = 2000;

const AgentThemeFields = z.object({
  name: z.string().trim().min(1).max(60),
  emoji: AgentEmoji,
  instructions: z.string().trim().max(maxThemeInstructionsChars).default(""),
});

export const AgentTheme = z.object({
  id: z.string(),
  conversationId: z.string(),
  name: z.string(),
  emoji: z.string(),
  instructions: z.string(),
  position: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentTheme = z.infer<typeof AgentTheme>;

export const AgentThemeDraft = AgentThemeFields.extend({
  subjectIds: z.array(z.string().max(64)).max(200).default([]),
});
export type AgentThemeDraft = z.infer<typeof AgentThemeDraft>;

export const AgentThemeProposal = z.object({
  id: z.string(),
  conversationId: z.string(),
  themes: z.array(AgentThemeDraft),
  createdAt: z.string(),
});
export type AgentThemeProposal = z.infer<typeof AgentThemeProposal>;

export const CreateAgentThemeBody = AgentThemeDraft.strict();
export type CreateAgentThemeBody = z.infer<typeof CreateAgentThemeBody>;

export const UpdateAgentThemeBody = z
  .object({
    name: z.string().trim().min(1).max(60),
    emoji: AgentEmoji,
    instructions: z.string().trim().max(maxThemeInstructionsChars),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0);
export type UpdateAgentThemeBody = z.infer<typeof UpdateAgentThemeBody>;

export const AnswerThemeProposalBody = z.discriminatedUnion("answer", [
  z.object({ answer: z.literal("accept"), themes: z.array(AgentThemeDraft).min(1).max(maxAgentThemes) }).strict(),
  z.object({ answer: z.literal("decline") }).strict(),
]);
export type AnswerThemeProposalBody = z.infer<typeof AnswerThemeProposalBody>;

export const AgentSubjectState = z.enum(["needs_you", "working", "waiting", "done"]);
export type AgentSubjectState = z.infer<typeof AgentSubjectState>;

export const AgentSubjectIcon = z.enum([
  "mail",
  "calendar",
  "chat",
  "table",
  "file",
  "task",
  "travel",
  "people",
  "money",
  "other",
]);
export type AgentSubjectIcon = z.infer<typeof AgentSubjectIcon>;

export const AgentSource = z.object({
  app: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(140),
  detail: z.string().trim().max(140).default(""),
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((value) => /^https:\/\//i.test(value))
    .nullable()
    .default(null),
});
export type AgentSource = z.infer<typeof AgentSource>;

export const AgentPerson = z.object({
  name: z.string().trim().min(1).max(80),
  detail: z.string().trim().max(80).default(""),
});
export type AgentPerson = z.infer<typeof AgentPerson>;

export const AgentSubject = z.object({
  id: z.string(),
  conversationId: z.string(),
  title: z.string(),
  icon: AgentSubjectIcon,
  state: AgentSubjectState,
  statusLine: z.string(),
  sources: z.array(AgentSource),
  people: z.array(AgentPerson),
  waitingApprovals: z.number().int(),
  themeId: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  doneAt: z.string().nullable(),
});
export type AgentSubject = z.infer<typeof AgentSubject>;

export const maxAgentSuggestions = 3;

export const AgentSuggestionDraft = z.object({
  title: z.string().trim().min(1).max(120),
  reason: z.string().trim().min(1).max(240),
  subjectId: z.string().max(64).nullable().default(null),
  themeId: z.string().max(64).nullable().default(null),
});
export type AgentSuggestionDraft = z.infer<typeof AgentSuggestionDraft>;

export const AgentSuggestion = AgentSuggestionDraft.extend({ id: z.string(), createdAt: z.string() });
export type AgentSuggestion = z.infer<typeof AgentSuggestion>;

export const AgentDoneKind = z.enum(["action", "memory", "theme"]);
export type AgentDoneKind = z.infer<typeof AgentDoneKind>;

export const AgentDone = z.object({
  id: z.string(),
  subjectId: z.string().nullable(),
  conversationId: z.string(),
  kind: AgentDoneKind.default("action"),
  text: z.string(),
  at: z.string(),
  undoneAt: z.string().nullable(),
});
export type AgentDone = z.infer<typeof AgentDone>;

export const AgentNote = z.object({
  id: z.string(),
  subjectId: z.string(),
  text: z.string(),
  at: z.string(),
});
export type AgentNote = z.infer<typeof AgentNote>;

export const AgentNow = z.object({
  conversationId: z.string(),
  subjectId: z.string().nullable(),
  title: z.string(),
  step: z.string().nullable(),
  done: z.number().int().nullable(),
  total: z.number().int().nullable(),
  startedAt: z.string(),
});
export type AgentNow = z.infer<typeof AgentNow>;

export const AgentUpcomingKind = z.enum(["brief", "check", "task"]);
export type AgentUpcomingKind = z.infer<typeof AgentUpcomingKind>;

export const AgentUpcoming = z.object({
  at: z.string(),
  kind: AgentUpcomingKind,
  title: z.string(),
  subjectId: z.string().nullable(),
  taskId: z.string().nullable(),
});
export type AgentUpcoming = z.infer<typeof AgentUpcoming>;

export const PersonalAgentState = z.object({
  status: PersonalAgentStatus,
  schedule: AgentSchedule,
  wakeOnEvents: z.boolean().default(false),
  calls: AgentCallChoices.default(defaultAgentCallChoices),
  timeZone: z.string(),
  homeConversationId: z.string().nullable(),
  capMicros: z.number().int(),
  spentMicros: z.number().int(),
  postsAlone: z.array(AgentPostPlace).default([]),
  overCap: z.boolean(),
  subjects: z.array(AgentSubject),
  themes: z.array(AgentTheme).default([]),
  themeProposal: AgentThemeProposal.nullable().default(null),
  suggestions: z.array(AgentSuggestion).default([]),
  done: z.array(AgentDone),
  now: z.array(AgentNow),
  upcoming: z.array(AgentUpcoming),
});
export type PersonalAgentState = z.infer<typeof PersonalAgentState>;

export const AgentMailSide = z.object({ name: z.string(), at: z.string() });

export const AgentMailExchange = z.object({
  threadId: z.string(),
  title: z.string(),
  url: z.string().nullable(),
  messages: z.number().int().nonnegative(),
  readAt: z.string(),
  sent: AgentMailSide.nullable(),
  received: AgentMailSide.nullable(),
  waitsFor: z.enum(["person", "others"]),
});
export type AgentMailExchange = z.infer<typeof AgentMailExchange>;

export const AgentSubjectDetail = z.object({
  subject: AgentSubject,
  notes: z.array(AgentNote),
  approvalIds: z.array(z.string()),
  upcoming: z.array(AgentUpcoming),
});
export type AgentSubjectDetail = z.infer<typeof AgentSubjectDetail>;

export const UpdatePersonalAgentBody = z
  .object({
    status: z.enum(["on", "paused"]),
    schedule: AgentSchedule,
    capMicros: z.number().int().min(1_000_000).max(maxAgentCapMicros),
    wakeOnEvents: z.boolean(),
    calls: AgentCallChoices,
    postsAlone: z.array(ApprovalPlace.pick({ connector: true, channelId: true })).max(maxAgentPostPlaces),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0);
export type UpdatePersonalAgentBody = z.infer<typeof UpdatePersonalAgentBody>;

export const maxTaskRequestChars = 4000;

export const CreateAgentSubjectBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    themeId: z.string().max(64).nullable().default(null),
    request: z.string().trim().min(1).max(maxTaskRequestChars).optional(),
  })
  .strict();
export type CreateAgentSubjectBody = z.input<typeof CreateAgentSubjectBody>;

export const UpdateAgentSubjectBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    state: AgentSubjectState,
    themeId: z.string().max(64).nullable(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0);
export type UpdateAgentSubjectBody = z.infer<typeof UpdateAgentSubjectBody>;

export const UpdateAgentDoneBody = z.object({ undone: z.literal(true) }).strict();

export const lockedAgentToolWords = [
  "delete",
  "trash",
  "purge",
  "destroy",
  "erase",
  "wipe",
  "pay",
  "payment",
  "payout",
  "charge",
  "refund",
  "transfer",
  "purchase",
  "buy",
  "checkout",
  "sign",
  "signature",
  "esign",
] as const;

const lockedWords = new Set<string>(lockedAgentToolWords);

export function isLockedAgentTool(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return words.some((word) => lockedWords.has(word));
}

export const agentBrowserViewport = { width: 1280, height: 800 } as const;

export const agentBrowserKeys = [
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
  "Home",
  "End",
] as const;

export const AgentBrowserSession = z.object({
  conversationId: z.string(),
  held: z.boolean(),
});
export type AgentBrowserSession = z.infer<typeof AgentBrowserSession>;

export const AgentBrowserFrame = z.object({
  image: z.string().startsWith("data:image/jpeg;base64,"),
  url: z.string(),
  title: z.string(),
  held: z.boolean(),
});
export type AgentBrowserFrame = z.infer<typeof AgentBrowserFrame>;

export const AgentBrowserInput = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("click"),
      x: z.number().min(0).max(agentBrowserViewport.width),
      y: z.number().min(0).max(agentBrowserViewport.height),
    })
    .strict(),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(2000) }).strict(),
  z.object({ kind: z.literal("key"), key: z.enum(agentBrowserKeys) }).strict(),
  z.object({ kind: z.literal("scroll"), dy: z.number().int().min(-4000).max(4000) }).strict(),
]);
export type AgentBrowserInput = z.infer<typeof AgentBrowserInput>;

export const agentToolNames = {
  subject: "agent_subject",
  status: "agent_status",
  done: "agent_done",
  message: "agent_message",
  react: "agent_react",
  theme: "agent_theme",
  suggest: "agent_suggest",
  notebook: "agent_notebook",
  wake: "agent_wake",
  withdraw: "agent_withdraw",
  call: "agent_call",
} as const;

export type AgentBubble = { id: string; text: string };

export function agentSentText(part: MessagePart): string | null {
  if (part.type !== "tool" || part.name !== agentToolNames.message || part.status === "error") return null;
  const input = part.input;
  if (!input || typeof input !== "object" || !("text" in input)) return null;
  return typeof input.text === "string" && input.text.trim() ? input.text : null;
}

function replacesLast(part: MessagePart): boolean {
  const input = part.type === "tool" ? part.input : null;
  return Boolean(input) && typeof input === "object" && (input as Record<string, unknown>).replaces_last === true;
}

export function agentStandingParts(parts: MessagePart[]): MessagePart[] {
  const standing: MessagePart[] = [];
  for (const part of parts) {
    if (agentSentText(part) !== null && replacesLast(part)) {
      const last = standing.findLastIndex((kept) => agentSentText(kept) !== null);
      if (last >= 0) standing.splice(last, 1);
    }
    standing.push(part);
  }
  return standing;
}

export function agentBubbles(message: Pick<Message, "role" | "status" | "parts">): AgentBubble[] {
  if (message.role !== "assistant") return [];
  const sent = agentStandingParts(message.parts).flatMap((part) => {
    const text = agentSentText(part);
    return part.type === "tool" && text !== null ? [{ id: part.id, text }] : [];
  });
  if (sent.length > 0 || message.status === "streaming") return sent;
  return message.parts
    .filter((part) => part.type === "text")
    .map((part, index) => ({ id: `text:${index}`, text: part.text }));
}

export const AgentBubbleReaction = z.object({
  messageId: z.string(),
  bubbleId: z.string(),
  emoji: z.string(),
  at: z.string(),
});
export type AgentBubbleReaction = z.infer<typeof AgentBubbleReaction>;

export const ReactToBubbleBody = z
  .object({
    conversationId: z.string().min(1).max(64),
    messageId: z.string().min(1).max(64),
    bubbleId: z.string().min(1).max(200),
    emoji: AgentEmoji.nullable(),
  })
  .strict();
export type ReactToBubbleBody = z.infer<typeof ReactToBubbleBody>;

export const AgentCardReaction = z.enum(["ok", "later", "no"]);
export type AgentCardReaction = z.infer<typeof AgentCardReaction>;

export const AgentCardReactionBody = z.object({ reaction: AgentCardReaction }).strict();
export type AgentCardReactionBody = z.infer<typeof AgentCardReactionBody>;

export const AgentTypingBody = z.object({ conversationId: z.string().min(1).max(64) }).strict();
export type AgentTypingBody = z.infer<typeof AgentTypingBody>;

export const agentConversationsToolName = "agent_conversations";

export const agentLearnToolName = "agent_learn";

export const agentMemoryToolNames = {
  read: "memory_read_conversation",
  revise: "memory_revise",
} as const;

const agentToolNameSet: ReadonlySet<string> = new Set(Object.values(agentToolNames));

export function isAgentBookkeepingTool(name: string): boolean {
  return agentToolNameSet.has(name);
}
