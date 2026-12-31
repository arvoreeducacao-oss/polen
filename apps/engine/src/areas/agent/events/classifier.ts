import { maxDecisionQuestions, type DecisionQuestion, type DecisionsBody, type DecisionsResult } from "@polen/shared";
import type { WatchedEvent } from "./sources.ts";

export const wakeQuestions = [
  {
    name: "direct_request",
    instructions:
      "Does the sender ask the recipient to do, review, approve, decide, confirm, share, release or prioritize something?",
  },
  {
    name: "question",
    instructions:
      "Does the sender ask the recipient a question that waits for the recipient's answer, even an informal one?",
  },
  {
    name: "needs_help",
    instructions:
      "Does the sender report a problem or something they cannot do and need the recipient's help, or hand the recipient a task, ticket, file or material to take further?",
  },
  {
    name: "outside_contact",
    instructions:
      "Is this written by a client, school, partner or supplier outside the recipient's company about their work together, rather than marketing, a newsletter or an automatic notice?",
  },
  {
    name: "deadline",
    instructions: "Does something the recipient must do or answer have a deadline or a due date, or is it urgent?",
  },
  {
    name: "meeting_change",
    instructions:
      "Is this a new meeting invitation for the recipient, or a change, reschedule or cancellation of a meeting the recipient attends?",
  },
  {
    name: "code_needs_recipient",
    instructions:
      "Does a person ask the recipient to review or merge code? A report that a check or build failed does not count.",
  },
  {
    name: "personal_ask",
    instructions:
      "Does the text speak to the recipient by name, or ask the recipient personally, rather than a team, a list or everyone who got it?",
  },
  {
    name: "automatic",
    instructions:
      "Was this sent automatically by a system or a bot rather than written by a person, like a sign-in or login link, a one-time or verification code, a password reset, a notification, an alert, a reminder or a receipt?",
  },
  {
    name: "no_action",
    instructions:
      "Is this a newsletter, marketing, receipt, digest, automatic report or alert, a daily agenda, small talk, a greeting, a thank you or an acknowledgment like ok, great or got it, that needs nothing from the recipient?",
  },
] as const satisfies readonly DecisionQuestion[];

export type WakeQuestion = (typeof wakeQuestions)[number]["name"];

export const wakeCut = { reason: 0.6, sure: 0.85, noAction: 0.6, automatic: 0.7, personal: 0.6 } as const;

const reasonsBySource: Record<WatchedEvent["source"], readonly WakeQuestion[]> = {
  mail: [
    "direct_request",
    "question",
    "needs_help",
    "outside_contact",
    "deadline",
    "meeting_change",
    "code_needs_recipient",
  ],
  calendar: ["meeting_change", "direct_request", "outside_contact", "deadline"],
  chat: ["direct_request", "question", "needs_help", "deadline", "code_needs_recipient"],
  code: ["code_needs_recipient", "direct_request", "question"],
};

export type Recipient = { name: string | null; domains: string[] };

const sourceLabels: Record<WatchedEvent["source"], Record<string, string>> = {
  mail: { mail: "E-mail in the recipient's inbox" },
  calendar: {
    invite: "Calendar: a new meeting invitation",
    changed: "Calendar: a meeting changed",
    cancelled: "Calendar: a meeting was cancelled",
  },
  chat: {
    direct: "Slack: direct message to the recipient",
    mention: "Slack: message that mentions the recipient in a channel",
  },
  code: {
    review: "GitHub: the recipient is asked to review a pull request",
    mention: "GitHub: a pull request mentions the recipient",
  },
};

function audienceLine(event: WatchedEvent): string {
  if (event.source !== "mail" || !event.sentTo) return "";
  if (event.audience === "direct") return `Sent to: ${event.sentTo}. The recipient is in To.`;
  if (event.audience === "copy") return `Sent to: ${event.sentTo}. The recipient is only in Cc.`;
  if (event.audience === "group")
    return `Sent to: ${event.sentTo}. The recipient is not named in To or Cc; it reached them through a group, list or shared address.`;
  return `Sent to: ${event.sentTo}.`;
}

function outsideLine(event: WatchedEvent, recipient: Recipient): string {
  if (event.source === "chat") return "Everyone in this Slack works at the recipient's company.";
  if (!event.fromAddress || recipient.domains.length === 0) return "";
  const domain = event.fromAddress.split("@")[1] ?? "";
  const inside = recipient.domains.some((item) => domain === item || domain.endsWith(`.${item}`));
  return inside ? "The sender works at the recipient's company." : "The sender is outside the recipient's company.";
}

export function decisionInput(event: WatchedEvent, recipient: Recipient): string {
  return [
    `Source: ${sourceLabels[event.source][event.kind] ?? event.source}`,
    recipient.name ? `Recipient: ${recipient.name}` : "",
    event.from ? `From: ${event.from}` : "",
    outsideLine(event, recipient),
    audienceLine(event),
    event.title ? `Title: ${event.title}` : "",
    event.text ? `Text:\n${event.text}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 5_500);
}

export type WakeDecision = {
  scores: Record<string, number>;
  matched: WakeQuestion[];
  wakes: boolean;
};

export function wakeDecision(
  event: Pick<WatchedEvent, "source" | "audience">,
  answers: DecisionsResult["answers"],
): WakeDecision {
  const scores: Record<string, number> = {};
  for (const answer of answers) if (answer.probability !== null) scores[answer.name] = answer.probability;
  const reasons = reasonsBySource[event.source];
  const matched = reasons.filter((name) => (scores[name] ?? 0) >= wakeCut.reason);
  const sure = reasons.some((name) => (scores[name] ?? 0) >= wakeCut.sure);
  const noAction = (scores.no_action ?? 0) >= wakeCut.noAction;
  const personal = (scores.personal_ask ?? 0) >= wakeCut.personal;
  const automatic =
    (event.source === "mail" || event.source === "chat") && (scores.automatic ?? 0) >= wakeCut.automatic && !personal;
  const notForThem = event.source === "mail" && event.audience === "group" && !personal;
  const wakes = !automatic && !notForThem && (sure || (matched.length > 0 && !noAction));
  return { scores, matched, wakes };
}

export type Decide = (body: DecisionsBody, signal?: AbortSignal) => Promise<DecisionsResult>;

export async function classifyEvent(
  decide: Decide,
  event: WatchedEvent,
  recipient: Recipient,
  signal?: AbortSignal,
): Promise<(WakeDecision & { via: DecisionsResult["via"] }) | null> {
  const input = decisionInput(event, recipient);
  const batches: DecisionQuestion[][] = [];
  for (let start = 0; start < wakeQuestions.length; start += maxDecisionQuestions)
    batches.push(wakeQuestions.slice(start, start + maxDecisionQuestions).map((question) => ({ ...question })));
  try {
    const results = await Promise.all(batches.map((questions) => decide({ input, questions }, signal)));
    const via: DecisionsResult["via"] = results.some((result) => result.via === "fallback") ? "fallback" : "jev";
    return {
      ...wakeDecision(
        event,
        results.flatMap((result) => result.answers),
      ),
      via,
    };
  } catch {
    return null;
  }
}
