import { z } from "zod";
import type { AgentEventSource } from "@polen/shared";

export type WatchedEvent = {
  key: string;
  source: AgentEventSource;
  kind: string;
  title: string;
  from: string;
  fromAddress: string | null;
  at: string;
  url: string | null;
  text: string;
  ref?: string | undefined;
  audience?: MailAudience | undefined;
  sentTo?: string | undefined;
};

export type MailAudience = "direct" | "copy" | "group";

export type WatchConnector = {
  id: string;
  url: string | null;
  tools: { name: string; description: string }[];
};

export type WatchTools = {
  connectors: () => Promise<WatchConnector[]>;
  usable: (connectorId: string, tool: string) => Promise<boolean>;
  call: (
    connectorId: string,
    tool: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<{ output: string; isError: boolean }>;
};

export type CalendarSnapshot = Record<string, string>;

export type PollInput = {
  since: number;
  now: number;
  selfEmail: string | null;
  calendar: CalendarSnapshot | null;
  signal: AbortSignal;
};

export type PollResult = {
  source: AgentEventSource;
  events: WatchedEvent[];
  calendar?: CalendarSnapshot;
};

export type EventSourceReader = {
  source: AgentEventSource;
  host: string;
  tool: string;
  poll: (
    call: (input: Record<string, unknown>) => Promise<string | null>,
    input: PollInput,
    connector: WatchConnector,
  ) => Promise<PollResult>;
};

const maxText = 1200;
const maxEventsPerSource = 25;

export function clip(text: string, max = maxText): string {
  const flat = text.replace(/\s+\n/g, "\n").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^https:\/\/[^\s]+$/i.test(value) ? value : null;
}

export function timeOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value !== "string" || !value.trim()) return null;
  if (/^\d{9,13}$/.test(value.trim())) return timeOf(Number(value.trim()));
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function jsonOf(output: string): unknown {
  const start = output.search(/[[{]/);
  if (start < 0) return null;
  try {
    return JSON.parse(output.slice(start));
  } catch {
    return null;
  }
}

export function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function arrayAt(value: unknown, keys: string[]): unknown[] {
  if (Array.isArray(value)) return value;
  const object = record(value);
  if (!object) return [];
  for (const key of keys) if (Array.isArray(object[key])) return object[key] as unknown[];
  return [];
}

export function emailIn(value: string): string | null {
  const match = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(value);
  return match ? match[0].toLowerCase() : null;
}

function isoDay(at: number): string {
  return new Date(at).toISOString().slice(0, 19).concat("Z");
}

export const GmailMessage = z.object({
  id: z.string(),
  subject: z.string().optional(),
  snippet: z.string().optional(),
  sender: z.string().optional(),
  toRecipients: z.array(z.string()).optional(),
  ccRecipients: z.array(z.string()).optional(),
  date: z.union([z.string(), z.number()]).optional(),
  labelIds: z.array(z.string()).optional(),
  viewUrl: z.string().optional(),
});

function mailAudience(
  to: string[],
  cc: string[],
  selfEmail: string | null,
): { audience?: MailAudience; sentTo?: string } {
  if (to.length === 0 && cc.length === 0) return {};
  const sentTo = clip([...to, ...cc].join(", "), 200);
  if (!selfEmail) return { sentTo };
  const self = selfEmail.toLowerCase();
  const has = (list: string[]) => list.some((entry) => emailIn(entry) === self);
  return { audience: has(to) ? "direct" : has(cc) ? "copy" : "group", sentTo };
}

export function gmailEvents(output: string, input: Pick<PollInput, "since" | "selfEmail">): WatchedEvent[] {
  const events: WatchedEvent[] = [];
  for (const thread of arrayAt(jsonOf(output), ["threads"])) {
    const threadObject = record(thread);
    if (!threadObject) continue;
    const messages = arrayAt(threadObject, ["messages"]);
    const latest = GmailMessage.safeParse(messages[messages.length - 1]);
    if (!latest.success) continue;
    const message = latest.data;
    const labels = message.labelIds ?? [];
    if (labels.includes("SENT") || labels.includes("DRAFT") || labels.includes("SPAM")) continue;
    const at = timeOf(message.date);
    if (at === null || at <= input.since) continue;
    const sender = message.sender ?? "";
    const address = emailIn(sender);
    if (address && input.selfEmail && address === input.selfEmail.toLowerCase()) continue;
    events.push({
      key: `mail:${message.id}`,
      source: "mail",
      kind: "mail",
      title: clip(message.subject ?? "", 200),
      from: clip(sender, 200),
      fromAddress: address,
      at: new Date(at).toISOString(),
      url: httpsUrl(message.viewUrl) ?? httpsUrl(threadObject.viewUrl),
      text: clip(message.snippet ?? ""),
      ref: message.id,
      ...mailAudience(message.toRecipients ?? [], message.ccRecipients ?? [], input.selfEmail),
    });
  }
  return events.slice(0, maxEventsPerSource);
}

type SlackMessage = {
  channelId: string;
  channel: string;
  fromId: string;
  from: string;
  bot: boolean;
  ts: number;
  url: string | null;
  text: string;
};

function slackField(block: string, name: string): string {
  const match = new RegExp(`^${name}:[ \\t]*(.*)$`, "m").exec(block);
  return match?.[1]?.trim() ?? "";
}

function slackNameAndId(value: string): { name: string; id: string } {
  const match = /^(.*?)\s*\(ID:\s*([A-Z0-9]+)\)/.exec(value);
  return match ? { name: (match[1] ?? "").trim(), id: match[2] ?? "" } : { name: value.trim(), id: "" };
}

export function slackMessages(output: string): SlackMessage[] {
  const json = record(jsonOf(output));
  const body = json && typeof json.results === "string" ? json.results : output;
  const messages: SlackMessage[] = [];
  for (const block of body.split(/^### /m).slice(1)) {
    const channel = slackNameAndId(slackField(block, "Channel"));
    const fromLine = slackField(block, "From");
    const from = slackNameAndId(fromLine);
    const ts = Number(slackField(block, "Message_ts"));
    if (!channel.id || !Number.isFinite(ts) || ts <= 0) continue;
    const link = /^Permalink:.*?\((https:\/\/[^)\s]+)\)/m.exec(block)?.[1] ?? null;
    const textStart = block.search(/^Text:/m);
    const body = textStart < 0 ? "" : (block.slice(textStart + 5).split(/^---\s*$/m)[0] ?? "");
    messages.push({
      channelId: channel.id,
      channel: channel.name,
      fromId: from.id,
      from: from.name.replace(/\s*<[^>]*>\s*$/, "").trim(),
      bot: /\[bot\]/i.test(fromLine),
      ts: ts * 1000,
      url: httpsUrl(link),
      text: body
        .split("\n")
        .map((line) => line.replace(/^>\s?/, ""))
        .join("\n")
        .trim(),
    });
  }
  return messages;
}

export function slackSelfId(connector: WatchConnector): string | null {
  for (const tool of connector.tools) {
    const match = /user_id is ([A-Z0-9]{5,20})/.exec(tool.description);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function slackEvents(
  messages: SlackMessage[],
  input: Pick<PollInput, "since">,
  selfId: string | null,
): WatchedEvent[] {
  const byChannel = new Map<string, SlackMessage[]>();
  const seenTs = new Set<number>();
  for (const message of messages) {
    if (message.ts <= input.since || seenTs.has(message.ts)) continue;
    if (selfId && message.fromId === selfId) continue;
    seenTs.add(message.ts);
    byChannel.set(message.channelId, [...(byChannel.get(message.channelId) ?? []), message]);
  }
  const events: WatchedEvent[] = [];
  for (const [channelId, list] of byChannel) {
    const sorted = [...list].sort((a, b) => a.ts - b.ts).slice(-6);
    const last = sorted[sorted.length - 1];
    if (!last) continue;
    const people = [...new Set(sorted.map((message) => message.from).filter(Boolean))];
    const direct = channelId.startsWith("D") || /^(DM|Group DM)$/i.test(last.channel);
    events.push({
      key: `chat:${channelId}:${last.ts}`,
      source: "chat",
      kind: direct ? "direct" : "mention",
      title: direct ? people.join(", ") : last.channel,
      from: people.join(", "),
      fromAddress: null,
      at: new Date(last.ts).toISOString(),
      url: last.url,
      text: clip(sorted.map((message) => `${message.from}${message.bot ? " (bot)" : ""}: ${message.text}`).join("\n")),
    });
  }
  return events.slice(0, maxEventsPerSource);
}

type CalendarItem = {
  id: string;
  title: string;
  organizer: string;
  organizerSelf: boolean;
  start: string;
  updated: number | null;
  status: string;
  mine: string;
  url: string | null;
  description: string;
};

function calendarItems(output: string): CalendarItem[] {
  const items: CalendarItem[] = [];
  for (const raw of arrayAt(jsonOf(output), ["events", "items"])) {
    const event = record(raw);
    if (!event) continue;
    const id = text(event.id) || text(event.eventId);
    if (!id) continue;
    const organizer = record(event.organizer);
    const start = record(event.start);
    const attendees = arrayAt(event, ["attendees"]).map(record);
    const self = attendees.find((attendee) => attendee?.self === true);
    items.push({
      id,
      title: text(event.summary) || text(event.title),
      organizer: text(organizer?.displayName) || text(organizer?.email),
      organizerSelf: organizer?.self === true,
      start: text(start?.dateTime) || text(start?.date) || text(event.startTime),
      updated: timeOf(event.updated ?? event.updateTime),
      status: text(event.status),
      mine: text(self?.responseStatus),
      url: httpsUrl(event.htmlLink) ?? httpsUrl(event.viewUrl),
      description: text(event.description),
    });
  }
  return items;
}

function calendarFingerprint(item: CalendarItem): string {
  return JSON.stringify([item.title, item.start, item.status, item.mine]);
}

export function calendarEvents(
  output: string,
  input: Pick<PollInput, "since" | "calendar">,
): { events: WatchedEvent[]; calendar: CalendarSnapshot } {
  const items = calendarItems(output);
  const calendar: CalendarSnapshot = {};
  const events: WatchedEvent[] = [];
  for (const item of items) {
    const fingerprint = calendarFingerprint(item);
    calendar[item.id] = fingerprint;
    if (item.organizerSelf) continue;
    const before = input.calendar ? input.calendar[item.id] : undefined;
    const touched = item.updated !== null && item.updated > input.since;
    const fresh = before === undefined ? touched : before !== fingerprint;
    if (!fresh) continue;
    const kind =
      item.status === "cancelled"
        ? "cancelled"
        : before === undefined && (item.mine === "needsAction" || item.mine === "")
          ? "invite"
          : "changed";
    events.push({
      key: `calendar:${item.id}:${fingerprint}`,
      source: "calendar",
      kind,
      title: clip(item.title, 200),
      from: clip(item.organizer, 200),
      fromAddress: emailIn(item.organizer),
      at: new Date(item.updated ?? input.since).toISOString(),
      url: item.url,
      text: clip(
        [`Starts: ${item.start}`, item.mine ? `Recipient's answer: ${item.mine}` : "", item.description]
          .filter(Boolean)
          .join("\n"),
      ),
    });
  }
  return { events: events.slice(0, maxEventsPerSource), calendar };
}

const PullRequest = z.object({
  number: z.number().optional(),
  title: z.string().optional(),
  html_url: z.string().optional(),
  updated_at: z.string().optional(),
  repository_url: z.string().optional(),
  user: z.object({ login: z.string().optional() }).nullable().optional(),
});

export function pullRequestEvents(output: string, kind: string, input: Pick<PollInput, "since">): WatchedEvent[] {
  const events: WatchedEvent[] = [];
  for (const raw of arrayAt(jsonOf(output), ["items", "pull_requests", "results"])) {
    const parsed = PullRequest.safeParse(raw);
    if (!parsed.success) continue;
    const pull = parsed.data;
    const url = httpsUrl(pull.html_url);
    const updated = timeOf(pull.updated_at);
    if (!url || updated === null) continue;
    if (updated <= input.since) continue;
    const repository = (pull.repository_url ?? "").split("/").slice(-2).join("/");
    events.push({
      key: kind === "review" ? `code:review:${url}` : `code:${kind}:${url}:${pull.updated_at ?? ""}`,
      source: "code",
      kind,
      title: clip(`${repository}#${pull.number ?? ""} ${pull.title ?? ""}`.trim(), 200),
      from: pull.user?.login ?? "",
      fromAddress: null,
      at: new Date(updated).toISOString(),
      url,
      text: "",
    });
  }
  return events.slice(0, maxEventsPerSource);
}

export const eventSources: EventSourceReader[] = [
  {
    source: "mail",
    host: "gmailmcp.googleapis.com",
    tool: "search_threads",
    poll: async (call, input) => {
      const output = await call({
        query: "in:inbox newer_than:2d -category:promotions -category:social",
        pageSize: 25,
        view: "THREAD_VIEW_SUMMARY",
      });
      return { source: "mail", events: output ? gmailEvents(output, input) : [] };
    },
  },
  {
    source: "calendar",
    host: "calendarmcp.googleapis.com",
    tool: "list_events",
    poll: async (call, input) => {
      const output = await call({ pageSize: 100 });
      if (!output) return { source: "calendar", events: [] };
      const found = calendarEvents(output, input);
      return { source: "calendar", events: found.events, calendar: found.calendar };
    },
  },
  {
    source: "chat",
    host: "mcp.slack.com",
    tool: "slack_search_public_and_private",
    poll: async (call, input, connector) => {
      const selfId = slackSelfId(connector);
      const after = String(Math.floor(input.since / 1000));
      const base = { after, sort: "timestamp", limit: 20, include_bots: true, include_context: false };
      const outputs = await Promise.all([
        call({ ...base, query: "to:me" }),
        selfId ? call({ ...base, query: `<@${selfId}>` }) : Promise.resolve(null),
      ]);
      const messages = outputs.flatMap((output) => (output ? slackMessages(output) : []));
      return { source: "chat", events: slackEvents(messages, input, selfId) };
    },
  },
  {
    source: "code",
    host: "api.githubcopilot.com",
    tool: "search_pull_requests",
    poll: async (call, input) => {
      const since = isoDay(input.since);
      const fields = ["number", "title", "html_url", "user", "updated_at", "repository_url"];
      const base = { sort: "updated", order: "desc", perPage: 20, fields };
      const [review, mention] = await Promise.all([
        call({ ...base, query: `is:open review-requested:@me updated:>=${since}` }),
        call({ ...base, query: `is:open mentions:@me -author:@me updated:>=${since}` }),
      ]);
      return {
        source: "code",
        events: [
          ...(review ? pullRequestEvents(review, "review", input) : []),
          ...(mention ? pullRequestEvents(mention, "mention", input) : []),
        ],
      };
    },
  },
];

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export type SourceRun = {
  source: AgentEventSource;
  events: WatchedEvent[];
  calendar?: CalendarSnapshot;
  failed: boolean;
};

export async function mailReader(
  tools: WatchTools,
  signal: AbortSignal,
): Promise<((input: Record<string, unknown>) => Promise<string | null>) | null> {
  const reader = eventSources.find((source) => source.source === "mail");
  const connector = (await tools.connectors()).find(
    (item) => hostOf(item.url) === reader?.host && item.tools.some((tool) => tool.name === reader.tool),
  );
  if (!reader || !connector || !(await tools.usable(connector.id, reader.tool).catch(() => false))) return null;
  return async (input) => {
    const result = await tools.call(connector.id, reader.tool, input, signal).catch(() => null);
    return result && !result.isError ? result.output : null;
  };
}

export async function pollSources(tools: WatchTools, input: PollInput): Promise<SourceRun[]> {
  const connectors = await tools.connectors();
  const runs = await Promise.all(
    eventSources.map(async (reader): Promise<SourceRun | null> => {
      const connector = connectors.find(
        (item) => hostOf(item.url) === reader.host && item.tools.some((tool) => tool.name === reader.tool),
      );
      if (!connector || !(await tools.usable(connector.id, reader.tool).catch(() => false))) return null;
      let failed = false;
      const call = async (args: Record<string, unknown>) => {
        const result = await tools.call(connector.id, reader.tool, args, input.signal).catch(() => null);
        if (!result || result.isError) {
          failed = true;
          return null;
        }
        return result.output;
      };
      try {
        const result = await reader.poll(call, input, connector);
        return { ...result, failed };
      } catch {
        return { source: reader.source, events: [], failed: true };
      }
    }),
  );
  return runs.filter((run): run is SourceRun => run !== null);
}
