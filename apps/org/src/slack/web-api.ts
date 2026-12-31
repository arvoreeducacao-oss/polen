import { z } from "zod";
import { SlackApiError, slackApiOrigin } from "./socket-mode.ts";

const callTimeoutMs = 15_000;
const maxAnswerChars = 2_000_000;
const threadPageSize = 50;

export class SlackRateLimited extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("slack_rate_limited");
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const SlackId = z.string().regex(/^[A-Z0-9]{1,32}$/);
const SlackTs = z.string().regex(/^\d{1,12}\.\d{1,8}$/);

const Base = z.object({ ok: z.boolean(), error: z.string().max(100).optional() });
const UploadTicket = z.object({ upload_url: z.url().max(2000), file_id: z.string().regex(/^F[A-Z0-9]{1,31}$/) });

const UserAnswer = z.object({
  user: z.object({
    id: SlackId,
    team_id: SlackId.optional(),
    deleted: z.boolean().optional(),
    is_bot: z.boolean().optional(),
    is_app_user: z.boolean().optional(),
    is_restricted: z.boolean().optional(),
    is_ultra_restricted: z.boolean().optional(),
    is_stranger: z.boolean().optional(),
    name: z.string().max(200).optional(),
    real_name: z.string().max(200).optional(),
    profile: z
      .object({
        email: z.string().max(320).optional(),
        display_name: z.string().max(200).optional(),
        real_name: z.string().max(200).optional(),
      })
      .optional(),
  }),
});

const RepliesAnswer = z.object({
  messages: z.array(
    z.object({
      ts: SlackTs,
      user: SlackId.optional(),
      bot_id: z.string().max(64).optional(),
      subtype: z.string().max(64).optional(),
      text: z.string().optional(),
    }),
  ),
});

const PostAnswer = z.object({ ts: SlackTs });
const LookupAnswer = z.object({ user: z.object({ id: SlackId }) });
const OpenAnswer = z.object({ channel: z.object({ id: SlackId }) });
const ChannelAnswer = z.object({ channel: z.object({ name: z.string().max(200).optional() }) });
const PermalinkAnswer = z.object({ permalink: z.string().max(2048) });
const PageCursor = z
  .object({ next_cursor: z.string().max(500).optional() })
  .optional()
  .transform((meta) => meta?.next_cursor || null);
const MembersAnswer = z.object({ members: z.array(SlackId), response_metadata: PageCursor });
const UsersAnswer = z.object({ members: z.array(z.unknown()), response_metadata: PageCursor });
const membersPageSize = 200;
const usersPageSize = 200;
const maxUserPages = 25;

export type SlackUser = {
  id: string;
  teamId: string | null;
  deleted: boolean;
  bot: boolean;
  guest: boolean;
  stranger: boolean;
  email: string | null;
  name: string;
};

function slackUserOf(user: z.infer<typeof UserAnswer>["user"]): SlackUser {
  const name = user.profile?.display_name || user.profile?.real_name || user.real_name || user.name || user.id;
  return {
    id: user.id,
    teamId: user.team_id ?? null,
    deleted: user.deleted ?? false,
    bot: (user.is_bot ?? false) || (user.is_app_user ?? false),
    guest: (user.is_restricted ?? false) || (user.is_ultra_restricted ?? false),
    stranger: user.is_stranger ?? false,
    email: user.profile?.email?.toLowerCase() ?? null,
    name,
  };
}

export function slackResponseUrlAllowed(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "https:" && !url.username && !url.password && url.hostname === "hooks.slack.com";
  } catch {
    return false;
  }
}

export async function respondToSlack(
  responseUrl: string,
  body: Record<string, unknown>,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  if (!slackResponseUrlAllowed(responseUrl)) return;
  await fetchFn(responseUrl, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(callTimeoutMs),
  });
}

export type SlackThreadEntry = { ts: string; userId: string | null; bot: boolean; text: string };

export class SlackWebApi {
  private readonly botToken: string;
  private readonly fetchFn: typeof fetch;

  constructor(botToken: string, fetchFn: typeof fetch = fetch) {
    this.botToken = botToken;
    this.fetchFn = fetchFn;
  }

  async user(userId: string): Promise<SlackUser> {
    return slackUserOf(UserAnswer.parse(await this.call("users.info", { user: userId })).user);
  }

  async users(): Promise<SlackUser[]> {
    const found: SlackUser[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < maxUserPages; page += 1) {
      const answer = UsersAnswer.parse(
        await this.call("users.list", { limit: String(usersPageSize), ...(cursor ? { cursor } : {}) }),
      );
      for (const raw of answer.members) {
        const parsed = UserAnswer.shape.user.safeParse(raw);
        if (parsed.success) found.push(slackUserOf(parsed.data));
      }
      cursor = answer.response_metadata;
      if (!cursor) break;
    }
    return found;
  }

  async members(channel: string, max: number): Promise<string[] | null> {
    const found: string[] = [];
    let cursor: string | null = null;
    do {
      const answer = MembersAnswer.parse(
        await this.call("conversations.members", {
          channel,
          limit: String(membersPageSize),
          ...(cursor ? { cursor } : {}),
        }),
      );
      found.push(...answer.members);
      if (found.length > max) return null;
      cursor = answer.response_metadata;
    } while (cursor);
    return found;
  }

  async userIdByEmail(email: string): Promise<string | null> {
    try {
      return LookupAnswer.parse(await this.call("users.lookupByEmail", { email })).user.id;
    } catch (error) {
      if (error instanceof SlackRateLimited) throw error;
      return null;
    }
  }

  async thread(channel: string, threadTs: string): Promise<SlackThreadEntry[]> {
    const answer = RepliesAnswer.parse(
      await this.call("conversations.replies", { channel, ts: threadTs, limit: String(threadPageSize) }),
    );
    return answer.messages
      .filter((message) => message.subtype === undefined || message.subtype === "bot_message")
      .map((message) => ({
        ts: message.ts,
        userId: message.user ?? null,
        bot: message.bot_id !== undefined,
        text: message.text ?? "",
      }));
  }

  async post(message: {
    channel: string;
    text: string;
    threadTs: string | null;
    as?: { name: string; iconUrl: string | null };
    blocks?: readonly unknown[];
  }): Promise<string> {
    const answer = PostAnswer.parse(
      await this.call("chat.postMessage", {
        channel: message.channel,
        text: message.text,
        ...(message.threadTs ? { thread_ts: message.threadTs } : {}),
        ...(message.as ? { username: message.as.name.slice(0, 80) } : {}),
        ...(message.as?.iconUrl ? { icon_url: message.as.iconUrl } : {}),
        ...(message.blocks ? { blocks: JSON.stringify(message.blocks) } : {}),
        unfurl_links: "false",
        unfurl_media: "false",
      }),
    );
    return answer.ts;
  }

  async update(message: { channel: string; ts: string; text: string }): Promise<void> {
    await this.call("chat.update", { channel: message.channel, ts: message.ts, text: message.text, blocks: "[]" });
  }

  async postToPerson(message: {
    channel: string;
    userId: string;
    text: string;
    threadTs: string | null;
    blocks?: readonly unknown[];
  }): Promise<void> {
    await this.call("chat.postEphemeral", {
      channel: message.channel,
      user: message.userId,
      text: message.text,
      ...(message.threadTs ? { thread_ts: message.threadTs } : {}),
      ...(message.blocks ? { blocks: JSON.stringify(message.blocks) } : {}),
      unfurl_links: "false",
    });
  }

  async unfurl(message: {
    channel: string;
    ts: string;
    unfurls: Readonly<Record<string, { blocks: readonly unknown[] }>>;
  }): Promise<void> {
    await this.call("chat.unfurl", {
      channel: message.channel,
      ts: message.ts,
      unfurls: JSON.stringify(message.unfurls),
    });
  }

  async uploadImage(image: { bytes: Uint8Array; filename: string; title: string }): Promise<string> {
    const ticket = UploadTicket.parse(
      await this.call("files.getUploadURLExternal", {
        filename: image.filename,
        length: String(image.bytes.byteLength),
      }),
    );
    const target = new URL(ticket.upload_url);
    if (target.protocol !== "https:" || !target.hostname.endsWith(".slack.com"))
      throw new SlackApiError("invalid_answer");
    const uploaded = await this.fetchFn(target, {
      method: "POST",
      body: image.bytes,
      redirect: "error",
      signal: AbortSignal.timeout(callTimeoutMs),
    });
    if (!uploaded.ok) throw new SlackApiError("upload_failed");
    await this.call("files.completeUploadExternal", {
      files: JSON.stringify([{ id: ticket.file_id, title: image.title }]),
    });
    return ticket.file_id;
  }

  async directChannel(userId: string): Promise<string> {
    return OpenAnswer.parse(await this.call("conversations.open", { users: userId })).channel.id;
  }

  async permalink(channel: string, ts: string): Promise<string | null> {
    try {
      const { permalink } = PermalinkAnswer.parse(await this.call("chat.getPermalink", { channel, message_ts: ts }));
      return permalink.startsWith("https://") ? permalink : null;
    } catch {
      return null;
    }
  }

  async channelName(channel: string): Promise<string | null> {
    try {
      return ChannelAnswer.parse(await this.call("conversations.info", { channel })).channel.name ?? null;
    } catch (error) {
      if (error instanceof SlackRateLimited) throw error;
      return null;
    }
  }

  async react(channel: string, ts: string, name: string, on: boolean): Promise<void> {
    try {
      await this.call(on ? "reactions.add" : "reactions.remove", { channel, timestamp: ts, name });
    } catch {
      return;
    }
  }

  private async call(method: string, params: Record<string, string>): Promise<unknown> {
    const response = await this.fetchFn(`${slackApiOrigin}/api/${method}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.botToken}`,
        "content-type": "application/x-www-form-urlencoded; charset=utf-8",
      },
      body: new URLSearchParams(params).toString(),
      redirect: "error",
      signal: AbortSignal.timeout(callTimeoutMs),
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      throw new SlackRateLimited(Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 600) : 30);
    }
    const text = await response.text();
    if (text.length > maxAnswerChars) throw new SlackApiError("invalid_answer");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new SlackApiError("invalid_answer");
    }
    const base = Base.safeParse(body);
    if (!base.success) throw new SlackApiError("invalid_answer");
    if (!base.data.ok) throw new SlackApiError(base.data.error ?? "refused");
    return body;
  }
}
