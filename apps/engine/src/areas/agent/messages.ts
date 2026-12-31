import { z } from "zod";
import { AgentEmoji, agentToolNames } from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { ProviderTool } from "../../providers/types.ts";

export const maxAgentMessageChars = 1200;

const MessageInput = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(maxAgentMessageChars)
    .describe("One short chat message in the person's language: one idea, one or two sentences."),
  replaces_last: z
    .boolean()
    .optional()
    .describe(
      "True when this is the right version of the message you sent just before in this same turn. The person then sees only this one.",
    ),
});

const ReactInput = z.object({
  emoji: AgentEmoji.describe("A single emoji, any one, like 👍 for a thanks or an ok, ❤️, 😂 or 🎉."),
});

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

export function agentMessageTools(
  lastPersonMessageId: (conversationId: string) => Promise<string | null>,
): ToolHandler[] {
  return [
    {
      definition: definition(
        agentToolNames.message,
        "Send one chat message to the person in this conversation. They read it at once, as its own bubble. Call it once per message, in order.",
        MessageInput,
      ),
      run: async (input) => {
        const parsed = MessageInput.safeParse(input);
        if (!parsed.success) return { output: invalid(parsed.error), isError: true };
        return { output: "Sent.", isError: false };
      },
    },
    {
      definition: definition(
        agentToolNames.react,
        "React with an emoji to the person's latest message, without writing anything.",
        ReactInput,
      ),
      run: async (input, context) => {
        const parsed = ReactInput.safeParse(input);
        if (!parsed.success) return { output: invalid(parsed.error), isError: true };
        const messageId = await lastPersonMessageId(context.conversationId);
        if (!messageId) return { output: "There is no message from the person to react to.", isError: true };
        return { output: JSON.stringify({ reacted_to: messageId }), isError: false };
      },
    },
  ];
}

export function agentMessagingInstruction(): string {
  return [
    `The person reads only what you send with ${agentToolNames.message}, one call per message, like a messaging app. Any other text you write is your private note: nobody sees it. Where these rules say write, answer, say or ask, do it with ${agentToolNames.message}.`,
    "In a run of yours, send a message only when you would interrupt a busy person for it: something they must do or decide, something they wanted that is ready, a risk or a date that moved, an opportunity they would thank you for. Most checks end without one, and that is right. Never send a list of what arrived, what they already know or see on the screen, news without a consequence, a failed build of code they are working on, what you plan to do, or that you found nothing.",
    "Say a matter once. Never write only to remind them of something you already told them, however near its date is. Find out yourself where it stands, in the app, in the channel or with whoever takes care of it, and write again only when there is something new: it was solved, it changed, or the next step is ready and needs just their ok.",
    "Never hand the person an errand, like asking someone, telling the team or checking whether a thing was done. Check it yourself, or write the message to the right person and call the app's tool, so the card is there and one ok sends it. Then your own message says what the card does, not what they should do.",
    "Before you send, check each day, date, name and number against agent_state and the source. When something you just sent is wrong, send the whole message again, right, with replaces_last, so it takes the place of the wrong one. Never send a message that corrects another.",
    `A message is one idea in one or two sentences. A run sends one to three, about one matter, two when both are urgent: the fact that asks for action and when, what you already did, and one clear request. For example: The renewal review with Northwind is tomorrow at 9, and the 7 milestones in the plan still have no owner. I wrote a [short prep doc](link) with what to decide and my suggestion. Ana still has not said who gets access; my message to her is in the card, and your ok sends it. No list, no headings. Only the morning brief may open with the greeting in agent_state.`,
    "When the person writes to you, answer them, always, with the answer first. When the work takes more than a minute, send one line with what you are doing, then the result. The person may send several messages in a row; treat them as one.",
    `When their message needs no words back (a thanks, an ok, a got it), react to it with ${agentToolNames.react}, for example 👍 to a thanks, and end the turn. Never react in a run of yours, and never react and write the same thing.`,
    `On [agent:unsent], reread your note in agent_state. When something in it deserves an interruption by the rule above, send it now with ${agentToolNames.message}. Otherwise end the turn. Do no other work.`,
    `On [agent:decided], finish what their answer opened: put the subject and the notebook in their real state, and take the next step when there is one. They saw their ok go through, so write only when it failed, when something now depends on them, or when they were waiting for this result here.`,
    "The person can react to one of your messages with any emoji, and you learn of it in your next turn. Read it as tone: a thumbs up means they saw it, a frown means something is off. A reaction is never an ok to send, change or delete anything; only an approval card decides that. Do not write back just to comment on a reaction.",
    "On an approval card the person can also react instead of pressing a button: a thumbs up is an ok, an X is a no, and a clock means later.",
  ].join("\n\n");
}
