import { z } from "zod";
import type { Sql } from "@polen/service";

export const maxSlackEventTextChars = 12_000;
const keptDays = 7;

const SlackId = z.string().regex(/^[A-Z0-9]{1,32}$/);
const SlackTs = z.string().regex(/^\d{1,12}\.\d{1,8}$/);

const EventsApiPayload = z.object({
  team_id: SlackId,
  event_id: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
  event: z.object({
    type: z.string().max(64),
    subtype: z.string().max(64).optional(),
    user: SlackId.optional(),
    bot_id: z.string().max(64).optional(),
    text: z.string().optional(),
    ts: SlackTs,
    thread_ts: SlackTs.optional(),
    channel: SlackId,
    channel_type: z.string().max(32).optional(),
    user_team: SlackId.optional(),
  }),
});

export type SlackEventKind = "mention" | "direct";

export type SlackIncoming = {
  eventId: string;
  teamId: string;
  kind: SlackEventKind;
  channelId: string;
  userId: string;
  userTeamId: string | null;
  messageTs: string;
  threadTs: string | null;
  text: string;
};

export type SlackAppIdentity = { teamId: string; botUserId: string };

function kindOf(type: string, channelType: string | undefined): SlackEventKind | null {
  if (type === "app_mention") return "mention";
  if (type === "message" && channelType === "im") return "direct";
  return null;
}

export function incomingFrom(payload: unknown, app: SlackAppIdentity): SlackIncoming | null {
  const parsed = EventsApiPayload.safeParse(payload);
  if (!parsed.success) return null;
  const { event } = parsed.data;
  if (parsed.data.team_id !== app.teamId) return null;
  const kind = kindOf(event.type, event.channel_type);
  if (!kind || event.subtype !== undefined || event.bot_id !== undefined) return null;
  if (!event.user || event.user === app.botUserId) return null;
  const text = (event.text ?? "").trim();
  if (!text) return null;
  return {
    eventId: parsed.data.event_id,
    teamId: parsed.data.team_id,
    kind,
    channelId: event.channel,
    userId: event.user,
    userTeamId: event.user_team ?? null,
    messageTs: event.ts,
    threadTs: event.thread_ts ?? null,
    text: text.slice(0, maxSlackEventTextChars),
  };
}

export type SlackChannelMessage = {
  eventId: string;
  teamId: string;
  channelId: string;
  userId: string;
  userTeamId: string | null;
  messageTs: string;
  threadTs: string | null;
  text: string;
  mentionsBot: boolean;
};

const channelSubtypes: ReadonlySet<string> = new Set(["file_share", "thread_broadcast"]);

export function eventChannelOf(payload: unknown): string | null {
  const parsed = EventsApiPayload.safeParse(payload);
  return parsed.success ? parsed.data.event.channel : null;
}

export function channelMessageFrom(payload: unknown, app: SlackAppIdentity): SlackChannelMessage | null {
  const parsed = EventsApiPayload.safeParse(payload);
  if (!parsed.success) return null;
  const { event } = parsed.data;
  if (parsed.data.team_id !== app.teamId) return null;
  if (event.type !== "message" || (event.channel_type !== "channel" && event.channel_type !== "group")) return null;
  if (event.subtype !== undefined && !channelSubtypes.has(event.subtype)) return null;
  if (event.bot_id !== undefined || !event.user || event.user === app.botUserId) return null;
  const text = (event.text ?? "").trim();
  if (!text) return null;
  return {
    eventId: parsed.data.event_id,
    teamId: parsed.data.team_id,
    channelId: event.channel,
    userId: event.user,
    userTeamId: event.user_team ?? null,
    messageTs: event.ts,
    threadTs: event.thread_ts ?? null,
    text: text.slice(0, maxSlackEventTextChars),
    mentionsBot: text.includes(`<@${app.botUserId}>`),
  };
}

export function directMessageFrom(payload: unknown, app: SlackAppIdentity): SlackChannelMessage | null {
  const parsed = EventsApiPayload.safeParse(payload);
  if (!parsed.success) return null;
  const { event } = parsed.data;
  if (event.type === "app_mention") {
    if (parsed.data.team_id !== app.teamId || event.subtype !== undefined || event.bot_id !== undefined) return null;
    if (!event.user || event.user === app.botUserId) return null;
    const text = (event.text ?? "").trim();
    if (!text) return null;
    return {
      eventId: parsed.data.event_id,
      teamId: parsed.data.team_id,
      channelId: event.channel,
      userId: event.user,
      userTeamId: event.user_team ?? null,
      messageTs: event.ts,
      threadTs: event.thread_ts ?? null,
      text: text.slice(0, maxSlackEventTextChars),
      mentionsBot: true,
    };
  }
  return channelMessageFrom(payload, app);
}

export async function enqueueSlackEvent(sql: Sql, incoming: SlackIncoming): Promise<boolean> {
  const inserted = await sql.query(
    `INSERT INTO org_slack_events (id, team_id, kind, channel_id, user_id, user_team_id, message_ts, thread_ts, text)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      incoming.eventId,
      incoming.teamId,
      incoming.kind,
      incoming.channelId,
      incoming.userId,
      incoming.userTeamId,
      incoming.messageTs,
      incoming.threadTs,
      incoming.text,
    ],
  );
  return inserted.rows.length > 0;
}

export async function pruneSlackEvents(sql: Sql, now: Date): Promise<void> {
  await sql.query("DELETE FROM org_slack_events WHERE created_at < $1", [
    new Date(now.getTime() - keptDays * 24 * 60 * 60_000).toISOString(),
  ]);
}
