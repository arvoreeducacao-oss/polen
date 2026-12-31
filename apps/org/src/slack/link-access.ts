import { z } from "zod";
import type { Sql } from "@polen/service";
import { MailLocale, driveRoles, maxSlackLinkMembers, type DriveRole } from "@polen/shared";
import { translate, translatePlural } from "@polen/shared/i18n";
import { authorVerdict } from "./author.ts";
import type { SlackDriveAccess } from "./drive-access.ts";
import { linkPreviewBlocks, type FoundAccessAnswer, type PreviewPicture } from "./link-preview.ts";
import { slackLink, slackPlain } from "./text.ts";
import { SlackApiError } from "./socket-mode.ts";
import { SlackRateLimited, SlackWebApi, respondToSlack, type SlackUser } from "./web-api.ts";

export const grantActionIds: Record<DriveRole, string> = {
  viewer: "polen.link.grant",
  commenter: "polen.link.grant.commenter",
  editor: "polen.link.grant.editor",
};
export const dismissActionId = "polen.link.dismiss";

const SlackId = z.string().regex(/^[A-Z0-9]{1,32}$/);
const SlackTs = z.string().regex(/^\d{1,12}\.\d{1,8}$/);
const ItemId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const maxItemsPerMessage = 3;
const maxUploadedPictures = 64;
const freshPictureRetryDelaysMs = [3_000, 6_000];
const maxNamesShown = 5;
const maxSingleLookups = 20;
const directoryTtlMs = 60 * 60_000;
const seenTtlMs = 10 * 60_000;

const LinkShared = z.object({
  team_id: SlackId,
  event: z.object({
    type: z.literal("link_shared"),
    channel: z.string().max(64),
    user: SlackId,
    message_ts: z.string().max(64),
    thread_ts: SlackTs.optional(),
    source: z.string().max(64).optional(),
    links: z.array(z.object({ url: z.string().max(4096) })).max(50),
  }),
});

const BlockActions = z.object({
  type: z.literal("block_actions"),
  team: z.object({ id: SlackId }).nullish(),
  user: z.object({ id: SlackId }),
  response_url: z.string().max(2048),
  actions: z
    .array(z.object({ action_id: z.string().max(255), value: z.string().max(2000).optional() }))
    .min(1)
    .max(5),
});

const OfferValue = z.object({ i: ItemId, c: SlackId, m: SlackTs.optional(), u: z.string().max(2000).optional() });

const LocaleRow = z.object({ locale: MailLocale.nullable() });

function roleOfAction(actionId: string): DriveRole | null {
  return driveRoles.find((role) => grantActionIds[role] === actionId) ?? null;
}

export type SlackLinkApp = { botToken: string; teamId: string; botUserId: string };

export type SlackLinkTargets = { items: string[]; chats: boolean };

export function linkTargets(urls: readonly string[], publicUrl: string): SlackLinkTargets {
  const items = new Set<string>();
  let chats = false;
  for (const text of urls) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      continue;
    }
    if (url.origin !== publicUrl) continue;
    const item = /^\/drive\/[if]\/([A-Za-z0-9_-]{1,64})\/?$/.exec(url.pathname);
    if (item?.[1]) items.add(item[1]);
    else if (/^\/c\/[^/]+\/?$/.test(url.pathname)) chats = true;
  }
  return { items: [...items].slice(0, maxItemsPerMessage), chats };
}

function itemUrlsById(urls: readonly string[], publicUrl: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const text of urls) {
    const [item] = linkTargets([text], publicUrl).items;
    if (item) found.set(item, [...(found.get(item) ?? []), text]);
  }
  return found;
}

function slackIdOf(text: string): string | null {
  return SlackId.safeParse(text).success ? text : null;
}

type ChannelMembers = { emails: string[]; complete: boolean; blocked: number };

function shortPreviewReason(members: ChannelMembers | null, answer: FoundAccessAnswer): string | null {
  if (!members) return "the channel's member list could not be read";
  if (members.blocked > 0) return `guests or people outside the company in the channel: ${members.blocked}`;
  if (answer.everyoneCanOpen === true) return null;
  return `members who cannot open the item: ${answer.missing.length}`;
}

export class SlackLinkAccess {
  private readonly sql: Sql;
  private readonly app: () => Promise<SlackLinkApp | null>;
  private readonly drive: SlackDriveAccess;
  private readonly publicUrl: string;
  private readonly allowedDomains: readonly string[];
  private readonly defaultLocale: MailLocale;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly seen = new Map<string, number>();
  private readonly uploadedPictures = new Map<string, string>();
  private directory: { at: number; byId: Map<string, SlackUser> } | null = null;

  constructor(options: {
    sql: Sql;
    app: () => Promise<SlackLinkApp | null>;
    drive: SlackDriveAccess;
    publicUrl: string;
    allowedDomains: readonly string[];
    defaultLocale: MailLocale;
    fetch?: typeof fetch;
    now?: () => number;
    log?: (line: string) => void;
    wait?: (ms: number) => Promise<void>;
  }) {
    this.sql = options.sql;
    this.app = options.app;
    this.drive = options.drive;
    this.publicUrl = new URL(options.publicUrl).origin;
    this.allowedDomains = options.allowedDomains.map((domain) => domain.toLowerCase());
    this.defaultLocale = options.defaultLocale;
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
    this.wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  isLinkShared(payload: unknown): boolean {
    return LinkShared.safeParse(payload).success;
  }

  async shared(payload: unknown): Promise<void> {
    const parsed = LinkShared.safeParse(payload);
    if (!parsed.success) return;
    const { event } = parsed.data;
    const channel = slackIdOf(event.channel);
    if (!channel || event.source === "composer") return;
    const targets = linkTargets(
      event.links.map((link) => link.url),
      this.publicUrl,
    );
    if (targets.items.length === 0 && !targets.chats) return;
    if (!this.firstTime(`${channel}:${event.message_ts}`)) return;
    const app = await this.app();
    if (!app || parsed.data.team_id !== app.teamId) return;
    const api = new SlackWebApi(app.botToken, this.fetchFn);
    const sharer = await api.user(event.user);
    if (!sharer.email || authorVerdict(sharer, app, null, this.allowedDomains) !== "ok") return;
    const locale = await this.localeOf(sharer.email);
    const threadTs = event.thread_ts ?? null;
    if (targets.chats) {
      await api
        .postToPerson({ channel, userId: sharer.id, text: translate(locale, "slack.link.chatOnlyYou"), threadTs })
        .catch(() => undefined);
    }
    if (targets.items.length === 0) return;
    const members = await this.channelMembers(api, app, channel, sharer.id);
    const memberEmails = members?.emails ?? [];
    const checked: { itemId: string; answer: FoundAccessAnswer }[] = [];
    for (const itemId of targets.items) {
      const answer = await this.drive.access({ itemId, sharerEmail: sharer.email, memberEmails });
      if (answer.found) checked.push({ itemId, answer });
    }
    const urls = itemUrlsById(
      event.links.map((link) => link.url),
      this.publicUrl,
    );
    const shown = await this.unfurl(api, {
      channel,
      messageTs: event.message_ts,
      checked,
      urls,
      everyoneCanOpen: members?.complete === true,
    });
    for (const { answer } of shown ? checked : []) {
      const reason = shortPreviewReason(members, answer);
      if (reason) this.log(`polen-org: a Slack link preview stayed short (${reason})`);
    }
    if (!members || memberEmails.length === 0) return;
    for (const { itemId, answer } of checked) {
      if (answer.missing.length === 0) continue;
      const count = answer.missing.length;
      const names = this.namesOf(
        locale,
        answer.missing.map((person) => person.name?.trim() || person.email),
      );
      const title = slackPlain(answer.title);
      if (!answer.mayShare) {
        const link = slackLink(this.itemUrl(itemId), answer.title);
        const text = translatePlural(locale, "slack.link.cannotShare", count, { names, title, link });
        await this.deliver(api, locale, { channel, userId: sharer.id, threadTs, text, blocks: null });
        continue;
      }
      const text = translatePlural(locale, "slack.link.missing", count, { names, title });
      const value = JSON.stringify({ i: itemId, c: channel, m: event.message_ts, u: urls.get(itemId)?.[0] });
      const blocks = [
        { type: "section", text: { type: "mrkdwn", text } },
        {
          type: "actions",
          elements: [
            ...driveRoles.map((role) => ({
              type: "button",
              ...(role === "viewer" ? { style: "primary" } : {}),
              action_id: grantActionIds[role],
              text: { type: "plain_text", text: translate(locale, `slack.link.grant.${role}`) },
              value,
            })),
            {
              type: "button",
              action_id: dismissActionId,
              text: { type: "plain_text", text: translate(locale, "slack.link.dismiss") },
              value,
            },
          ],
        },
      ];
      await this.deliver(api, locale, { channel, userId: sharer.id, threadTs, text, blocks });
    }
  }

  async action(payload: unknown): Promise<void> {
    const parsed = BlockActions.safeParse(payload);
    if (!parsed.success) return;
    const [action] = parsed.data.actions;
    if (!action) return;
    const role = roleOfAction(action.action_id);
    if (!role && action.action_id !== dismissActionId) return;
    const app = await this.app();
    if (!app || (parsed.data.team && parsed.data.team.id !== app.teamId)) return;
    const responseUrl = parsed.data.response_url;
    if (!role) {
      await respondToSlack(responseUrl, { delete_original: true }, this.fetchFn);
      return;
    }
    let offer: z.infer<typeof OfferValue>;
    try {
      offer = OfferValue.parse(JSON.parse(action.value ?? ""));
    } catch {
      return;
    }
    const api = new SlackWebApi(app.botToken, this.fetchFn);
    const clicker = await api.user(parsed.data.user.id);
    if (!clicker.email || authorVerdict(clicker, app, null, this.allowedDomains) !== "ok") return;
    const locale = await this.localeOf(clicker.email);
    const itemUrl = this.itemUrl(offer.i);
    const failed = translate(locale, "slack.link.grantFailed", { link: slackLink(itemUrl, itemUrl) });
    const members = await this.channelMembers(api, app, offer.c, clicker.id).catch(() => null);
    if (!members) {
      await respondToSlack(responseUrl, { replace_original: true, text: failed }, this.fetchFn);
      return;
    }
    const result = await this.drive
      .grant({ itemId: offer.i, sharerEmail: clicker.email, memberEmails: members.emails, role })
      .catch(() => null);
    if (!result?.ok) {
      await respondToSlack(responseUrl, { replace_original: true, text: failed }, this.fetchFn);
      return;
    }
    if (result.granted > 0) await this.previewAgain(api, offer, clicker.email, members);
    const title = slackPlain(result.title);
    const text =
      result.granted === 0
        ? translate(locale, "slack.link.nothingMissing", { title })
        : translate(locale, `slack.link.granted.${role}`, { title });
    await respondToSlack(responseUrl, { replace_original: true, text }, this.fetchFn);
  }

  private async previewAgain(
    api: SlackWebApi,
    offer: z.infer<typeof OfferValue>,
    sharerEmail: string,
    members: ChannelMembers,
  ): Promise<void> {
    if (!offer.m || !offer.u || itemUrlsById([offer.u], this.publicUrl).get(offer.i) === undefined) return;
    const answer = await this.drive
      .access({ itemId: offer.i, sharerEmail, memberEmails: members.emails })
      .catch(() => null);
    if (!answer?.found) return;
    await this.unfurl(api, {
      channel: offer.c,
      messageTs: offer.m,
      checked: [{ itemId: offer.i, answer }],
      urls: new Map([[offer.i, [offer.u]]]),
      everyoneCanOpen: members.complete,
    });
  }

  private itemUrl(itemId: string): string {
    return `${this.publicUrl}/drive/i/${itemId}`;
  }

  private firstTime(key: string): boolean {
    const now = this.now();
    for (const [seenKey, at] of this.seen) if (now - at > seenTtlMs) this.seen.delete(seenKey);
    if (this.seen.has(key)) return false;
    this.seen.set(key, now);
    return true;
  }

  private namesOf(locale: MailLocale, names: readonly string[]): string {
    const shown = names.slice(0, maxNamesShown).map(slackPlain).join(", ");
    const rest = names.length - maxNamesShown;
    return rest > 0 ? translate(locale, "slack.link.andMore", { names: shown, count: rest }) : shown;
  }

  private async unfurl(
    api: SlackWebApi,
    input: {
      channel: string;
      messageTs: string;
      checked: readonly { itemId: string; answer: FoundAccessAnswer }[];
      urls: ReadonlyMap<string, readonly string[]>;
      everyoneCanOpen: boolean;
    },
  ): Promise<boolean> {
    const messageTs = SlackTs.safeParse(input.messageTs);
    if (!messageTs.success) return false;
    const found = await Promise.all(
      input.checked
        .filter(({ answer }) => input.everyoneCanOpen && answer.everyoneCanOpen === true && answer.image)
        .map(async ({ itemId, answer }) => ({ itemId, ...(await this.pictureOf(api, answer)) })),
    );
    const pictures = new Map(found.map(({ itemId, picture }) => [itemId, picture]));
    const justUploaded = found.some(({ fresh }) => fresh);
    const entriesFor = (withPictures: boolean) =>
      input.checked.flatMap(({ itemId, answer }) =>
        (input.urls.get(itemId) ?? []).map((url) => {
          const blocks = linkPreviewBlocks({
            answer,
            url,
            locale: this.defaultLocale,
            everyoneCanOpen: input.everyoneCanOpen,
            picture: withPictures ? (pictures.get(itemId) ?? null) : null,
          });
          return [url, { blocks }] as const;
        }),
      );
    if (entriesFor(false).length === 0) return false;
    const hasPicture = [...pictures.values()].some((picture) => picture !== null);
    const pictureRetries = justUploaded ? freshPictureRetryDelaysMs : [];
    const attempts = hasPicture
      ? [{ withPictures: true, delayMs: 0 }, ...pictureRetries.map((delayMs) => ({ withPictures: true, delayMs }))]
      : [];
    attempts.push({ withPictures: false, delayMs: 0 });
    for (const [index, { withPictures, delayMs }] of attempts.entries()) {
      if (delayMs > 0) await this.wait(delayMs);
      try {
        const unfurls = Object.fromEntries(entriesFor(withPictures));
        await api.unfurl({ channel: input.channel, ts: messageTs.data, unfurls });
        return true;
      } catch (error) {
        const reason =
          error instanceof SlackApiError ? error.code : error instanceof SlackRateLimited ? "rate_limited" : "failed";
        const slackRefused = error instanceof SlackApiError;
        const retriesWithPicture = slackRefused && attempts[index + 1]?.withPictures === true;
        if (!retriesWithPicture) {
          const what = withPictures ? " with its picture" : "";
          this.log(`polen-org: a Slack link preview could not be shown${what} (${reason})`);
        }
        if (!slackRefused) return false;
      }
    }
    return false;
  }

  private async pictureOf(
    api: SlackWebApi,
    answer: FoundAccessAnswer,
  ): Promise<{ picture: PreviewPicture | null; fresh: boolean }> {
    if (!answer.image) return { picture: null, fresh: false };
    let token: string | null;
    try {
      token = new URL(answer.image).searchParams.get("t");
    } catch {
      return { picture: null, fresh: false };
    }
    const byUrl = { picture: { url: answer.image }, fresh: false };
    if (!token) return byUrl;
    const uploaded = this.uploadedPictures.get(token);
    if (uploaded) return { picture: { fileId: uploaded }, fresh: false };
    try {
      const bytes = await this.drive.previewImage(token);
      if (!bytes) return byUrl;
      const fileId = await api.uploadImage({ bytes, filename: "preview.png", title: answer.title });
      if (this.uploadedPictures.size >= maxUploadedPictures) {
        const oldest = this.uploadedPictures.keys().next().value;
        if (oldest !== undefined) this.uploadedPictures.delete(oldest);
      }
      this.uploadedPictures.set(token, fileId);
      return { picture: { fileId }, fresh: true };
    } catch (error) {
      const reason =
        error instanceof SlackApiError ? error.code : error instanceof SlackRateLimited ? "rate_limited" : "failed";
      this.log(`polen-org: a Slack preview picture could not be uploaded (${reason})`);
      return byUrl;
    }
  }

  private async deliver(
    api: SlackWebApi,
    locale: MailLocale,
    message: { channel: string; userId: string; threadTs: string | null; text: string; blocks: unknown[] | null },
  ): Promise<void> {
    const blocks = message.blocks ? { blocks: message.blocks } : {};
    try {
      await api.postToPerson({
        channel: message.channel,
        userId: message.userId,
        text: message.text,
        threadTs: message.threadTs,
        ...blocks,
      });
      return;
    } catch (error) {
      if (error instanceof SlackRateLimited) throw error;
    }
    const header = translate(locale, "slack.link.fromChannel", { channel: `<#${message.channel}>` });
    const direct = await api.directChannel(message.userId);
    await api.post({
      channel: direct,
      text: `${header}\n${message.text}`,
      threadTs: null,
      ...(message.blocks
        ? { blocks: [{ type: "section", text: { type: "mrkdwn", text: header } }, ...message.blocks] }
        : {}),
    });
  }

  private async channelMembers(
    api: SlackWebApi,
    app: SlackLinkApp,
    channel: string,
    sharerId: string,
  ): Promise<ChannelMembers | null> {
    let members: string[] | null;
    try {
      members = await api.members(channel, maxSlackLinkMembers);
    } catch (error) {
      if (error instanceof SlackRateLimited) throw error;
      return null;
    }
    if (!members) return null;
    const others = members.filter((id) => id !== sharerId && id !== app.botUserId);
    const directory = await this.directoryFor(api);
    const emails: string[] = [];
    let complete = true;
    let blocked = 0;
    let lookups = 0;
    for (const id of others) {
      let user = directory.get(id) ?? null;
      if (!user && lookups < maxSingleLookups) {
        lookups += 1;
        user = await api.user(id).catch((error: unknown) => {
          if (error instanceof SlackRateLimited) throw error;
          return null;
        });
        if (user) directory.set(id, user);
      }
      if (!user) return null;
      const verdict = authorVerdict(user, app, null, this.allowedDomains);
      if (verdict === "ok" && user.email) emails.push(user.email);
      else if (verdict !== "ignored") {
        complete = false;
        blocked += 1;
      }
    }
    return { emails, complete, blocked };
  }

  private async directoryFor(api: SlackWebApi): Promise<Map<string, SlackUser>> {
    const now = this.now();
    if (this.directory && now - this.directory.at < directoryTtlMs) return this.directory.byId;
    try {
      const users = await api.users();
      this.directory = { at: now, byId: new Map(users.map((user) => [user.id, user])) };
    } catch (error) {
      if (error instanceof SlackRateLimited) throw error;
      this.log("polen-org: the Slack member list could not be read");
      return this.directory?.byId ?? new Map();
    }
    return this.directory.byId;
  }

  private async localeOf(email: string): Promise<MailLocale> {
    const result = await this.sql.query(
      `SELECT s.locale FROM org_people p LEFT JOIN org_notification_settings s ON s.person_id = p.id
       WHERE lower(p.email) = $1 LIMIT 1`,
      [email.toLowerCase()],
    );
    const row = result.rows[0] ? LocaleRow.safeParse(result.rows[0]) : null;
    return (row?.success ? row.data.locale : null) ?? this.defaultLocale;
  }
}
