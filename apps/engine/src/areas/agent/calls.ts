import { z } from "zod";
import {
  AgentCallReason,
  agentCallRingsMs,
  agentToolNames,
  agentVoiceLink,
  maxAgentCallTopicChars,
  type AgentCallChoices,
  type AgentCallRequest,
  type AgentPushEvent,
} from "@polen/shared";
import type { Locale } from "@polen/shared/i18n";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { AgentRinger } from "../../notify/agent-ringer.ts";
import type { SettingsService } from "../../settings/service.ts";

export const agentCallsKey = "personal_agent_calls";
const maxKeptCalls = 20;
const callsShown = 6;
const sameMatterMs = 3 * 24 * 60 * 60_000;

const KeptCall = z.object({
  at: z.string(),
  topic: z.string(),
  reason: AgentCallReason,
  subjectId: z.string().nullable(),
  answered: z.boolean().nullable(),
});
type KeptCall = z.infer<typeof KeptCall>;
const KeptCalls = z.object({ calls: z.array(KeptCall).catch([]).default([]) });

export type RingBook = {
  expect: (id: string, forMs: number, over: (answered: boolean) => void) => void;
};

function matterOf(call: Pick<KeptCall, "subjectId" | "topic">): string {
  return call.subjectId ?? call.topic.trim().toLowerCase();
}

function localTime(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

export class AgentCaller {
  private readonly settings: Pick<SettingsService, "read" | "write">;
  private readonly choices: () => Promise<AgentCallChoices>;
  private readonly person: () => Promise<{ timeZone: string; locale: Locale }>;
  private readonly subjectOf: (conversationId: string) => Promise<string | null>;
  private readonly ringer: AgentRinger;
  private readonly book: RingBook;
  private readonly now: () => number;
  private readonly ringsMs: number;
  private readonly asked = new Map<string, AgentCallRequest>();
  private rings: Promise<unknown> = Promise.resolve();
  private changes: Promise<unknown> = Promise.resolve();

  constructor(options: {
    settings: Pick<SettingsService, "read" | "write">;
    choices: () => Promise<AgentCallChoices>;
    person: () => Promise<{ timeZone: string; locale: Locale }>;
    subjectOf: (conversationId: string) => Promise<string | null>;
    ringer: AgentRinger;
    book: RingBook;
    now: () => number;
    ringsMs?: number;
  }) {
    this.settings = options.settings;
    this.choices = options.choices;
    this.person = options.person;
    this.subjectOf = options.subjectOf;
    this.ringer = options.ringer;
    this.book = options.book;
    this.now = options.now;
    this.ringsMs = options.ringsMs ?? agentCallRingsMs;
  }

  async ask(conversationId: string, call: Omit<AgentCallRequest, "subjectId">): Promise<string | null> {
    const asked = { ...call, subjectId: await this.subjectOf(conversationId) };
    const refusal = await this.refusal(asked);
    if (!refusal) this.asked.set(conversationId, asked);
    return refusal;
  }

  take(conversationId: string): AgentCallRequest | null {
    const asked = this.asked.get(conversationId);
    this.asked.delete(conversationId);
    return asked ?? null;
  }

  ring(event: AgentPushEvent, missed: (event: AgentPushEvent) => Promise<void>): Promise<boolean> {
    const next = this.rings.then(() => this.ringOnce(event, missed));
    this.rings = next.catch(() => undefined);
    return next;
  }

  private async ringOnce(event: AgentPushEvent, missed: (event: AgentPushEvent) => Promise<void>): Promise<boolean> {
    const { call, messageId } = event;
    if (!call || (await this.refusal(call))) return false;
    const { locale } = await this.person();
    const answer = await this.ringer.ring({ topic: call.topic, messageId, locale, path: agentVoiceLink(messageId) });
    if (!answer?.ringing) return false;
    const at = new Date(this.now()).toISOString();
    await this.keep({ ...call, at, answered: null }).catch(() => undefined);
    this.book.expect(answer.id, this.ringsMs, (answered) => {
      void this.settle(at, answered).catch(() => undefined);
      if (answered) return;
      void this.ringer.stop(answer.id).catch(() => undefined);
      void missed({ ...event, kind: "called", titles: [call.topic] }).catch(() => undefined);
    });
    return true;
  }

  async context(): Promise<string | null> {
    const { enabled, from, until, onlyPressing } = await this.choices();
    if (!enabled) return null;
    const { timeZone } = await this.person();
    const { calls } = await this.settings.read(agentCallsKey, KeptCalls);
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const outcome = ({ answered, at }: KeptCall) => {
      if (answered) return "they answered";
      const isRinging = answered === null && this.now() - Date.parse(at) <= this.ringsMs;
      return isRinging ? "still ringing" : "they did not answer";
    };
    const lately = calls
      .slice(-callsShown)
      .map((call) => `- ${day.format(new Date(call.at))} · ${call.topic} · ${outcome(call)}`);
    return [
      "<agent_calls>",
      `The person lets you call their phone, ${from} to ${until}${onlyPressing ? ", and only when something is due today or you are stuck without them" : ", also when something they asked for is ready"}. A call they asked for can come at any time.`,
      lately.length > 0 ? `Your last calls:\n${lately.join("\n")}` : "You did not call them yet.",
      "</agent_calls>",
    ].join("\n");
  }

  private async refusal(call: AgentCallRequest): Promise<string | null> {
    const { enabled, from, until, onlyPressing } = await this.choices();
    if (!enabled) return "The person did not turn on calls. Write to them instead.";
    if (call.reason === "asked") return null;
    const { timeZone } = await this.person();
    const time = localTime(this.now(), timeZone);
    if (time < from || time >= until) return `Calls go from ${from} to ${until}. Write to them instead.`;
    if (call.reason === "finished" && onlyPressing) {
      return "The person takes calls only for what is due today or stuck without them. Write to them instead.";
    }
    const { calls } = await this.settings.read(agentCallsKey, KeptCalls);
    const since = this.now() - sameMatterMs;
    const again = calls.some((kept) => matterOf(kept) === matterOf(call) && Date.parse(kept.at) >= since);
    return again ? "You already called about this matter. Write to them instead." : null;
  }

  private async keep(call: KeptCall): Promise<void> {
    await this.change((calls) => [...calls, call].slice(-maxKeptCalls));
  }

  private async settle(at: string, answered: boolean): Promise<void> {
    await this.change((calls) => calls.map((call) => (call.at === at ? { ...call, answered } : call)));
  }

  private change(edit: (calls: KeptCall[]) => KeptCall[]): Promise<void> {
    const next = this.changes.then(async () => {
      const { calls } = await this.settings.read(agentCallsKey, KeptCalls);
      await this.settings.write(agentCallsKey, { calls: edit(calls) });
    });
    this.changes = next.catch(() => undefined);
    return next;
  }
}

const CallInput = z.object({
  topic: z
    .string()
    .trim()
    .min(1)
    .max(maxAgentCallTopicChars)
    .describe(
      "What the call is about, in the person's language, in a few words that fit on the screen of a ringing phone, like the proposal expires at 11.",
    ),
  reason: AgentCallReason.describe(
    "asked: they asked you to call, now or at this time. due: it is due today and only they can decide. stuck: work you are doing stopped and only they can unblock it. finished: something they asked for is ready.",
  ),
});

export function agentCallTool(caller: AgentCaller): ToolHandler {
  const {
    $schema: _schema,
    type: _type,
    ...inputSchema
  } = z.toJSONSchema(CallInput, { io: "input" }) as Record<string, unknown>;
  return {
    definition: {
      name: agentToolNames.call,
      description: [
        `Call the person on their phone when this turn ends. The phone rings with the topic, and when they answer, your voice opens by telling what you sent with ${agentToolNames.message} in this same turn, so send that first, with the card ready when there is one.`,
        `A call interrupts much more than a message: it is for what they would thank you for interrupting. Look at the calendar first, and when they are in a meeting, come back when it ends with ${agentToolNames.wake}.`,
        "When they do not answer, they get a notice with the topic and find your message here.",
      ].join(" "),
      inputSchema,
    },
    run: async (input, context) => {
      const parsed = CallInput.safeParse(input);
      if (!parsed.success) {
        const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`);
        return { output: `Invalid input. ${problems.join("; ")}`, isError: true };
      }
      const refusal = await caller.ask(context.conversationId, parsed.data);
      return refusal
        ? { output: refusal, isError: true }
        : { output: "Their phone rings when this turn ends.", isError: false };
    },
  };
}
