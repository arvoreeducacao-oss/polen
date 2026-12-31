import {
  agentBubbles,
  agentMessageTriggerOf,
  agentToolNames,
  isAgentOwnRun,
  type AgentBubbleReaction,
  type AgentMessageTrigger,
} from "@polen/shared";
import { roundTokens } from "../../chat/context-size.ts";
import type { StoredMessage } from "../../chat/repository.ts";
import type { ProviderToolCall } from "../../providers/types.ts";
import { connectorPrefix } from "../personalize/connectors/tool-names.ts";

export const saidWindowMs = 7 * 24 * 60 * 60_000;
export const maxSaidExchanges = 12;
export const alwaysKeptExchanges = 2;
export const workBudgetTokens = 40_000;
const maxOutcomes = 8;
export const maxOpenedApps = 8;

type Exchange = { asked: StoredMessage[]; answers: StoredMessage[] };

function writtenText(message: StoredMessage): string {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
}

function triggerOf(message: StoredMessage): AgentMessageTrigger | null {
  return agentMessageTriggerOf(writtenText(message));
}

function exchangesOf(history: StoredMessage[]): Exchange[] {
  const exchanges: Exchange[] = [];
  for (const message of history) {
    const last = exchanges.at(-1);
    if (message.role === "assistant") {
      if (last) last.answers.push(message);
      else exchanges.push({ asked: [], answers: [message] });
    } else if (last && last.answers.length === 0) last.asked.push(message);
    else exchanges.push({ asked: [message], answers: [] });
  }
  return exchanges;
}

function isOwn(exchange: Exchange): boolean {
  return exchange.asked.length > 0 && exchange.asked.every((message) => isAgentOwnRun(triggerOf(message)));
}

function askedOnce(asked: StoredMessage[]): StoredMessage[] {
  const latest = new Map<AgentMessageTrigger, string>();
  for (const message of asked) {
    const trigger = triggerOf(message);
    if (isAgentOwnRun(trigger) && trigger !== "wake" && trigger !== null) latest.set(trigger, message.id);
  }
  return asked.filter((message) => {
    const trigger = triggerOf(message);
    const kept = trigger === null ? undefined : latest.get(trigger);
    return kept === undefined || kept === message.id;
  });
}

function reactionCalls(message: StoredMessage): unknown[] {
  return message.parts.flatMap((part) =>
    part.type === "tool" && part.name === agentToolNames.react && part.status === "done" ? [part.input] : [],
  );
}

function saidOnly(message: StoredMessage): StoredMessage[] {
  const sent = [
    ...agentBubbles(message)
      .filter((bubble) => bubble.text.trim())
      .map((bubble) => ({ name: agentToolNames.message, input: { text: bubble.text } as unknown })),
    ...reactionCalls(message).map((input) => ({ name: agentToolNames.react, input })),
  ];
  const made = message.parts.flatMap((part) =>
    part.type === "artifact" ? [`I made the ${part.kind} ${JSON.stringify(part.title)} (${part.artifactId}).`] : [],
  );
  if (sent.length === 0 && made.length === 0) return [];
  const toolCalls: ProviderToolCall[] = sent.map((call, index) => ({ id: `said_${message.seq}_${index}`, ...call }));
  return [
    {
      ...message,
      parts: message.parts.filter((part) => part.type !== "compaction"),
      rounds: [
        {
          text: made.join(" "),
          toolCalls,
          toolResults: toolCalls.map((call) => ({ toolCallId: call.id, output: "Sent.", isError: false })),
          native: null,
        },
      ],
    },
  ];
}

function keepsItsWork(message: StoredMessage): boolean {
  return message.rounds.some((round) => round.toolCalls.length > 0) || !message.parts.some(isSentPart);
}

function isSentPart(part: StoredMessage["parts"][number]): boolean {
  return part.type === "tool" && part.name === agentToolNames.message;
}

function workTokens(exchange: Exchange): number {
  return exchange.answers.flatMap((message) => message.rounds).reduce((sum, round) => sum + roundTokens(round), 0);
}

export function leanHistory(history: StoredMessage[], input: { now: number; ownRun: boolean }): StoredMessage[] {
  const exchanges = exchangesOf(history);
  const current = exchanges.at(-1)?.answers.length === 0 ? exchanges.pop() : undefined;
  const spoken = exchanges
    .filter((exchange) => !isOwn(exchange) || exchange.answers.some((message) => saidOnly(message).length > 0))
    .slice(-maxSaidExchanges);
  const recent = spoken.filter((exchange, index) => {
    const last = exchange.answers.at(-1) ?? exchange.asked.at(-1);
    return (
      index >= spoken.length - alwaysKeptExchanges ||
      (last !== undefined && input.now - Date.parse(last.createdAt) < saidWindowMs)
    );
  });
  let budget = input.ownRun ? 0 : workBudgetTokens;
  const kept: StoredMessage[][] = [];
  for (const exchange of [...recent].reverse()) {
    const cost = workTokens(exchange);
    const whole = !input.ownRun && cost <= budget;
    budget = whole ? budget - cost : 0;
    kept.unshift([
      ...askedOnce(exchange.asked),
      ...exchange.answers.flatMap((message) => (whole && keepsItsWork(message) ? [message] : saidOnly(message))),
    ]);
  }
  return [...kept.flat(), ...(current ? askedOnce(current.asked) : [])];
}

export type OwnMessageOutcome = {
  at: string;
  text: string;
  emoji: string | null;
  answer: string | null;
};

export type OpenedApp = { name: string; openedAt: string };

const twinSuffix = /^_[a-z0-9]{4}(?=__)/i;

function belongsTo(tool: string, prefix: string, prefixes: ReadonlySet<string>): boolean {
  if (!tool.startsWith(prefix)) return false;
  const rest = tool.slice(prefix.length);
  const twin = twinSuffix.exec(rest)?.[0];
  return rest.startsWith("__") || (twin !== undefined && !prefixes.has(`${prefix}${twin}`));
}

export function openedApps(history: StoredMessage[], connected: string[]): OpenedApp[] {
  const prefixes = new Set(connected.map(connectorPrefix));
  return [...new Set(connected)]
    .flatMap((name) => {
      const prefix = connectorPrefix(name);
      const opened = history.findLast(
        (message) =>
          message.role === "assistant" &&
          message.parts.some(
            (part) => part.type === "tool" && part.status === "done" && belongsTo(part.name, prefix, prefixes),
          ),
      );
      return opened ? [{ name, openedAt: opened.createdAt }] : [];
    })
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt))
    .slice(-maxOpenedApps);
}

export function ownMessageOutcomes(
  history: StoredMessage[],
  reactions: AgentBubbleReaction[],
  now: number,
): OwnMessageOutcome[] {
  const exchanges = exchangesOf(history);
  const outcomes: OwnMessageOutcome[] = [];
  for (const [index, exchange] of exchanges.entries()) {
    if (!isOwn(exchange)) continue;
    const bubbles = exchange.answers.flatMap((message) => agentBubbles(message));
    const at = exchange.answers.at(-1)?.createdAt;
    if (bubbles.length === 0 || !at || now - Date.parse(at) >= saidWindowMs) continue;
    const ids = new Set(exchange.answers.map((message) => message.id));
    outcomes.push({
      at,
      text: bubbles.map((bubble) => bubble.text).join(" "),
      emoji: reactions.findLast((reaction) => ids.has(reaction.messageId))?.emoji ?? null,
      answer: answerAfter(exchanges.slice(index + 1)),
    });
  }
  return outcomes.slice(-maxOutcomes);
}

function answerAfter(later: Exchange[]): string | null {
  for (const exchange of later) {
    const answer = exchange.asked.find((message) => triggerOf(message) === null);
    if (answer) return writtenText(answer).trim() || null;
    if (exchange.answers.some((message) => agentBubbles(message).length > 0)) return null;
  }
  return null;
}
