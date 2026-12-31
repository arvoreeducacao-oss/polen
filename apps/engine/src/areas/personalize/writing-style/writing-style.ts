import { Hono } from "hono";
import { z } from "zod";
import {
  WritingStyleCheckChannel,
  WritingStyleFeedback,
  WritingStyleSourceId,
  WritingStyleState,
  WritingStyleTrait,
  writingStyleApprovalSource,
  writingStyleCheckSteps,
  writingStyleToolNames,
  type WritingStyleCheckReason,
  type WritingStyle,
  type WritingStyleCard,
} from "@polen/shared";
import type { ApprovalService } from "../../../approvals/service.ts";
import type { PromptContributor } from "../../../chat/chat-service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import type { ProviderTool } from "../../../providers/types.ts";
import type { SettingsService } from "../../../settings/service.ts";

export const writingStyleKey = "writing_style";

const OfferInput = z.object({
  sources: z
    .array(WritingStyleSourceId)
    .min(1)
    .max(4)
    .describe("The apps you can read the person's own sent messages from: gmail, slack, whatsapp."),
});

const SaveInput = z.object({
  traits: z
    .array(WritingStyleTrait)
    .min(2)
    .max(6)
    .describe(
      "3 to 5 traits of how the person writes, in their language. title is the trait in a few words; detail is a concrete example of it, like their usual greeting or sign off.",
    ),
  example: z
    .string()
    .trim()
    .max(800)
    .optional()
    .describe(
      "A short message the person could send now, written in their way. Never copy a message from someone else.",
    ),
  emails: z.number().int().min(0).max(100000).describe("How many of their sent e-mails you read."),
  messages: z.number().int().min(0).max(100000).describe("How many of their own chat messages you read."),
  sources: z
    .array(WritingStyleSourceId)
    .min(1)
    .max(4)
    .describe("The apps you actually read their writing from: gmail, slack, whatsapp."),
});

const CheckInput = z.object({
  step: z.number().int().min(1).max(writingStyleCheckSteps).describe("Which message this is, from 1."),
  total: z.number().int().min(1).max(writingStyleCheckSteps).describe("How many messages you will check in all."),
  channel: WritingStyleCheckChannel.describe("email for an e-mail, chat for a chat message."),
  context: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe("Who it is for and what it is about, in a few words and in the person's language."),
  text: z.string().trim().min(1).max(1200).describe("The message you would write for them, in their way."),
});

const offering = new WeakSet<SettingsService>();
const maxStoredFeedback = 50;
const feedbackByApproval = new Map<string, WritingStyleFeedback>();

function keepFeedback(feedback: WritingStyleFeedback): void {
  feedbackByApproval.delete(feedback.approvalId);
  feedbackByApproval.set(feedback.approvalId, feedback);
  while (feedbackByApproval.size > maxStoredFeedback) {
    const oldest = feedbackByApproval.keys().next().value;
    if (oldest === undefined) break;
    feedbackByApproval.delete(oldest);
  }
}

function takeFeedback(approvalId: string | null): WritingStyleFeedback | null {
  if (!approvalId) return null;
  const feedback = feedbackByApproval.get(approvalId) ?? null;
  feedbackByApproval.delete(approvalId);
  return feedback;
}

const reasonText: Record<WritingStyleCheckReason, string> = {
  formal: "too formal",
  long: "too long",
  short: "too short",
  words: "words they would not use",
};

function definition(name: string, description: string, schema: z.ZodObject): ProviderTool {
  const {
    $schema: _schema,
    type: _type,
    ...inputSchema
  } = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
  return { name, description, inputSchema };
}

function invalid(error: z.ZodError): string {
  return `Invalid input. ${error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
    .join("; ")}`;
}

function escapeText(value: string): string {
  return value.replace(/[<>&]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? character);
}

export async function readWritingStyle(settings: SettingsService): Promise<WritingStyleState> {
  return settings.read(writingStyleKey, WritingStyleState);
}

export function writingStylePrompt(style: WritingStyle | null): string[] {
  if (!style) return [];
  const traits = style.traits
    .map((trait) => `- ${escapeText(trait.title)}${trait.detail ? `: ${escapeText(trait.detail)}` : ""}`)
    .join("\n");
  return [
    `When you write something the person will send as their own to someone else (an e-mail, a chat message, a reply, a draft), write it the way they write. This never changes how you talk to the person.\n<writing_style>\n${traits}\n</writing_style>`,
  ];
}

export const writingStyleRecipe = [
  `When the person asks you to create or redo their writing style, read only what they themselves sent: their sent e-mails in the mail app (the sent folder, the last 6 months, up to about 300) their own messages in the chat app (only messages they wrote, up to about 900) and, when WhatsApp is connected, the messages they sent there (only the ones they sent, up to about 300). Never read or keep what other people wrote. Show your progress with agent_status when you have it, with done and total.`,
  `Before proposing, check your read with the person: call ${writingStyleToolNames.check} with one message you would write for them, one at a time, ${writingStyleCheckSteps} in all, mixing e-mail and chat and drawn from their own recent subjects. After each answer, change the next message to what they said. Stop early when they skip.`,
  `Then call ${writingStyleToolNames.save} with 3 to 5 traits, adjusted to their answers, that tell how they write: how they open and close, how long their messages are, words they use and words they never use, and how mail differs from chat. Give each trait a concrete example from their own writing. Add one short example message in their way. Never quote a message from someone else and never include a name, address or number that is not the person's own.`,
  `The person sees the proposal on a card and saves it, asks for changes or discards it. When they ask for changes, apply them and call ${writingStyleToolNames.save} again. Nothing is saved before their ok.`,
].join(" ");

export function writingStyleOfferInstruction(state: WritingStyleState): string | null {
  if (state.style || state.offeredAt) return null;
  return `The person has no writing style saved yet. Once, in a run where you show the person a draft to send (an e-mail or a message), and only when you have a tool that reads their sent e-mail or their own chat messages, call ${writingStyleToolNames.offer} right after your text, with the apps you can read. It shows a card where the person agrees or says not now. Never offer it again after that, and never in a run with nothing to send.`;
}

export function writingStyleTools(deps: {
  settings: SettingsService;
  approvals: ApprovalService;
  now?: () => number;
  offers: boolean;
}): ToolHandler[] {
  const now = deps.now ?? Date.now;
  const save: ToolHandler = {
    definition: definition(
      writingStyleToolNames.save,
      `Propose the person's writing style. The person approves it on a card before it is saved; it then shapes every e-mail and message you write for them. ${writingStyleRecipe}`,
      SaveInput,
    ),
    run: async (input, context) => {
      const parsed = SaveInput.safeParse(input);
      if (!parsed.success) return { output: invalid(parsed.error), isError: true };
      const card: WritingStyleCard = {
        card: "save",
        traits: parsed.data.traits,
        example: parsed.data.example ?? null,
        emails: parsed.data.emails,
        messages: parsed.data.messages,
        sources: [...new Set(parsed.data.sources)],
      };
      const decision = await deps.approvals.request(
        {
          conversationId: context.conversationId,
          messageId: null,
          kind: "tool",
          title: "Save your writing style",
          message: { key: "writingStyle.approval.save", params: {} },
          detail: JSON.stringify(card),
          source: writingStyleApprovalSource,
          scopeKey: writingStyleToolNames.save,
          label: writingStyleToolNames.save,
          needsPerson: true,
        },
        context.signal,
      );
      if (decision === "deny")
        return {
          output:
            "The person did not save it. Nothing was saved. If they say what to change, apply it and call this tool again; otherwise stop.",
          isError: false,
        };
      const state = await readWritingStyle(deps.settings);
      const style: WritingStyle = {
        traits: parsed.data.traits,
        example: parsed.data.example ?? null,
        emails: parsed.data.emails,
        messages: parsed.data.messages,
        sources: card.sources,
        createdAt: new Date(now()).toISOString(),
      };
      await deps.settings.write(writingStyleKey, { ...state, style });
      return {
        output:
          "Saved. From now on every e-mail and message you write for the person follows it. Tell them in one short line, and that they can change it in Settings, Instructions and style.",
        isError: false,
      };
    },
  };
  const check: ToolHandler = {
    definition: definition(
      writingStyleToolNames.check,
      `Show the person one message you would write for them and ask on a card whether it sounds like them. Call it once per message, while creating their writing style, before ${writingStyleToolNames.save}.`,
      CheckInput,
    ),
    run: async (input, context) => {
      const parsed = CheckInput.safeParse(input);
      if (!parsed.success) return { output: invalid(parsed.error), isError: true };
      const card: WritingStyleCard = {
        card: "check",
        step: Math.min(parsed.data.step, parsed.data.total),
        total: parsed.data.total,
        channel: parsed.data.channel,
        context: parsed.data.context,
        text: parsed.data.text,
      };
      let approvalId: string | null = null;
      const decision = await deps.approvals.request(
        {
          conversationId: context.conversationId,
          messageId: null,
          kind: "tool",
          title: "Does this sound like you?",
          message: { key: "writingStyle.check.title", params: {} },
          detail: JSON.stringify(card),
          source: writingStyleApprovalSource,
          scopeKey: writingStyleToolNames.check,
          label: writingStyleToolNames.check,
          needsPerson: true,
        },
        context.signal,
        (approval) => {
          approvalId = approval.id;
        },
      );
      const feedback = takeFeedback(approvalId);
      if (decision !== "deny")
        return {
          output: "It sounds like them. Keep what worked in the next message, or propose the style after the last one.",
          isError: false,
        };
      if (context.signal.aborted) return { output: "The card was closed. Stop here.", isError: false };
      if (feedback?.skip)
        return {
          output: `The person wants to stop checking. Call ${writingStyleToolNames.save} now with what you learned.`,
          isError: false,
        };
      const reasons = (feedback?.reasons ?? []).map((reason) => reasonText[reason]);
      const said = reasons.length ? ` They said it was ${reasons.join(", ")}.` : "";
      const rewrite = feedback?.rewrite
        ? ` This is how they would write it:\n<their_version>\n${escapeText(feedback.rewrite)}\n</their_version>`
        : "";
      return {
        output: `It does not sound like them.${said}${rewrite} Change that in the next message and in the traits you propose.`,
        isError: false,
      };
    },
  };
  if (!deps.offers) return [save, check];
  const offer: ToolHandler = {
    definition: definition(
      writingStyleToolNames.offer,
      "Offer, once, to learn how the person writes from what they sent. Shows a card where the person agrees or says not now.",
      OfferInput,
    ),
    run: async (input, context) => {
      const parsed = OfferInput.safeParse(input);
      if (!parsed.success) return { output: invalid(parsed.error), isError: true };
      if (offering.has(deps.settings))
        return { output: "The offer is already on screen. Do not offer it again.", isError: false };
      const state = await readWritingStyle(deps.settings);
      if (state.style) return { output: "The person already has a writing style. Do not offer it.", isError: false };
      if (state.offeredAt) return { output: "You already offered it once. Do not offer it again.", isError: false };
      offering.add(deps.settings);
      const card: WritingStyleCard = { card: "offer", sources: [...new Set(parsed.data.sources)] };
      let decision: Awaited<ReturnType<ApprovalService["request"]>> | null = null;
      try {
        decision = await deps.approvals.request(
          {
            conversationId: context.conversationId,
            messageId: null,
            kind: "tool",
            title: "Create your writing style",
            message: { key: "writingStyle.approval.offer", params: {} },
            detail: JSON.stringify(card),
            source: writingStyleApprovalSource,
            scopeKey: writingStyleToolNames.offer,
            label: writingStyleToolNames.offer,
            needsPerson: true,
          },
          context.signal,
        );
      } finally {
        offering.delete(deps.settings);
        if (decision !== null && !context.signal.aborted) {
          const latest = await readWritingStyle(deps.settings);
          await deps.settings.write(writingStyleKey, { ...latest, offeredAt: new Date(now()).toISOString() });
        }
      }
      if (decision === "deny")
        return { output: "The person said not now. Do not offer it again and do not mention it.", isError: false };
      return {
        output: `The person agreed. Tell them in one short line that it takes a few minutes, then do it now. ${writingStyleRecipe}`,
        isError: false,
      };
    },
  };
  return [save, check, offer];
}

export function writingStyleContributor(deps: {
  settings: SettingsService;
  approvals: ApprovalService;
  isPersonalAgent: (conversationId: string) => Promise<boolean>;
  off: (conversationId: string) => Promise<boolean>;
  now?: () => number;
}): PromptContributor {
  return async (conversationId) => {
    if (await deps.off(conversationId)) return { instructions: [], tools: [] };
    const state = await readWritingStyle(deps.settings);
    const agent = await deps.isPersonalAgent(conversationId);
    const offer = agent ? writingStyleOfferInstruction(state) : null;
    return {
      instructions: [...writingStylePrompt(state.style), ...(offer ? [offer] : [])],
      tools: writingStyleTools({
        settings: deps.settings,
        approvals: deps.approvals,
        offers: offer !== null,
        ...(deps.now ? { now: deps.now } : {}),
      }),
    };
  };
}

export function writingStyleRoutes(settings: SettingsService): Hono {
  const app = new Hono();
  app.get("/", async (c) => c.json(await readWritingStyle(settings)));
  app.post("/feedback", async (c) => {
    const parsed = WritingStyleFeedback.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid" }, 400);
    keepFeedback(parsed.data);
    return c.json({ ok: true });
  });
  app.delete("/", async (c) => {
    const state = await readWritingStyle(settings);
    const next = { ...state, style: null };
    await settings.write(writingStyleKey, next);
    return c.json(next);
  });
  return app;
}
