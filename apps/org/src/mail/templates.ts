import {
  companyWarningPercent,
  type CommentNotificationReason,
  type DriveRole,
  type LinkedDeviceKind,
  type MailLocale,
  type NotificationActor,
  type NotifiedDriveItem,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { translate, type MessageKey, type Vars } from "@polen/shared/i18n";

export type MailView = {
  subject: string;
  heading: string;
  body: string;
  item: { title: string; detail: string } | null;
  action: { label: string; url: string };
};

export type MailFrame = { locale: MailLocale; company: string; settingsUrl: string };

export type RenderedMail = { subject: string; text: string; html: string };

const deviceKeys: Record<LinkedDeviceKind, { subject: MessageKey; kind: MessageKey }> = {
  desktop: { subject: "mail.device.desktop.subject", kind: "mail.device.desktop" },
  phone: { subject: "mail.device.phone.subject", kind: "mail.device.phone" },
  browser: { subject: "mail.device.browser.subject", kind: "mail.device.browser" },
};

const fontStack = "Figtree,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

export const mailSealCid = "polen-seal";

const light = {
  bg: "#F4F4F2",
  surface: "#FEFEFC",
  line: "#ECEBE6",
  ink: "#1F1D18",
  ink2: "#66635B",
  ink3: "#726F67",
  action: "#FFC21A",
  onAction: "#1F1D18",
  actionText: "#805800",
};

const narrowStyles = `@media (max-width: 480px) {
  .polen-outer { padding: 16px 8px !important; }
  .polen-card { padding: 24px 16px !important; }
}`;

const darkStyles = `@media (prefers-color-scheme: dark) {
  .polen-page { background: #121210 !important; }
  .polen-card { background: #1C1B18 !important; border-color: #2A2823 !important; }
  .polen-text { color: #F2F0E9 !important; }
  .polen-body { color: #A8A49A !important; }
  .polen-muted { color: #8C887E !important; }
  .polen-item { background: #121210 !important; border-color: #2A2823 !important; }
  .polen-link { color: #FFD15C !important; }
}
[data-ogsc] .polen-page { background: #121210 !important; }
[data-ogsc] .polen-card { background: #1C1B18 !important; border-color: #2A2823 !important; }
[data-ogsc] .polen-text { color: #F2F0E9 !important; }
[data-ogsc] .polen-body { color: #A8A49A !important; }
[data-ogsc] .polen-muted { color: #8C887E !important; }
[data-ogsc] .polen-item { background: #121210 !important; border-color: #2A2823 !important; }
[data-ogsc] .polen-link { color: #FFD15C !important; }`;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function plainLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ").trim();
}

function t(locale: MailLocale, key: MessageKey, vars?: Vars): string {
  return translate(locale, key, vars);
}

export function displayName(actor: NotificationActor): string {
  return actor.name ?? actor.email.slice(0, actor.email.indexOf("@"));
}

function footerParts(frame: MailFrame): { why: string; before: string; after: string; settings: string } {
  const choose = t(frame.locale, "mail.footer.choose");
  const at = choose.indexOf("{settings}");
  return {
    why: t(frame.locale, "mail.footer.why", { company: frame.company }),
    before: at >= 0 ? choose.slice(0, at) : `${choose} `,
    after: at >= 0 ? choose.slice(at + "{settings}".length) : "",
    settings: t(frame.locale, "mail.footer.settings"),
  };
}

function renderText(view: MailView, frame: MailFrame): string {
  const footer = footerParts(frame);
  const lines = [
    t(frame.locale, "mail.brand", { company: frame.company }),
    "",
    plainLine(view.heading),
    "",
    plainLine(view.body),
    "",
  ];
  if (view.item) lines.push(plainLine(view.item.title), plainLine(view.item.detail), "");
  lines.push(
    `${view.action.label}: ${view.action.url}`,
    "",
    "--",
    footer.why,
    `${footer.before}${footer.settings}${footer.after}`,
    frame.settingsUrl,
    "",
  );
  return lines.join("\n");
}

function renderHtml(view: MailView, frame: MailFrame): string {
  const footer = footerParts(frame);
  const cell = `font-family:${fontStack}`;
  const item = view.item
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="polen-item" style="background:${light.bg};border:1px solid ${light.line};border-radius:12px;margin:0 0 24px">
<tr><td style="padding:12px 16px;${cell}">
<div class="polen-text" style="font-size:15px;line-height:1.4;font-weight:600;color:${light.ink}">${escapeHtml(plainLine(view.item.title))}</div>
<div class="polen-muted" style="margin-top:2px;font-size:13px;line-height:1.4;color:${light.ink3}">${escapeHtml(plainLine(view.item.detail))}</div>
</td></tr></table>`
    : "";
  return `<!doctype html>
<html lang="${frame.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(plainLine(view.subject))}</title>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
${narrowStyles}
${darkStyles}
</style>
</head>
<body class="polen-page" style="margin:0;padding:0;background:${light.bg}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="polen-page" style="background:${light.bg}">
<tr><td align="center" class="polen-outer" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 8px 16px;${cell}">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="width:28px;padding:0 10px 0 0;vertical-align:middle"><img src="cid:${mailSealCid}" width="28" height="28" alt="" style="display:block;width:28px;height:28px;border:0;border-radius:8px"></td>
<td style="vertical-align:middle;${cell}"><span class="polen-text" style="font-size:18px;line-height:28px;font-weight:800;letter-spacing:-0.02em;color:${light.ink}">${escapeHtml(brand.name)}</span><span class="polen-muted" style="font-size:14px;line-height:28px;color:${light.ink3}">&nbsp;&nbsp;${escapeHtml(frame.company)}</span></td>
</tr></table>
</td></tr>
<tr><td class="polen-card" style="background:${light.surface};border:1px solid ${light.line};border-radius:22px;padding:32px;${cell}">
<h1 class="polen-text" style="margin:0 0 8px;font-size:22px;line-height:1.3;font-weight:700;letter-spacing:-0.01em;color:${light.ink}">${escapeHtml(plainLine(view.heading))}</h1>
<p class="polen-body" style="margin:0 0 24px;font-size:15px;line-height:1.55;color:${light.ink2}">${escapeHtml(plainLine(view.body))}</p>
${item}
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${light.action};border-radius:999px">
<a href="${escapeHtml(view.action.url)}" style="display:inline-block;padding:11px 20px;font-family:${fontStack};font-size:14px;font-weight:700;line-height:18px;color:${light.onAction};text-decoration:none;border-radius:999px">${escapeHtml(view.action.label)}</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:16px 8px 0;${cell}">
<p class="polen-muted" style="margin:0;font-size:12px;line-height:1.6;color:${light.ink3}">${escapeHtml(footer.why)}<br>${escapeHtml(footer.before)}<a class="polen-link" href="${escapeHtml(frame.settingsUrl)}" style="color:${light.actionText};text-decoration:underline">${escapeHtml(footer.settings)}</a>${escapeHtml(footer.after)}</p>
</td></tr>
</table>
</td></tr></table>
</body>
</html>
`;
}

export function renderMail(view: MailView, frame: MailFrame): RenderedMail {
  return { subject: plainLine(view.subject), text: renderText(view, frame), html: renderHtml(view, frame) };
}

const sharedHeading: Record<NotifiedDriveItem["kind"], MessageKey> = {
  folder: "mail.shared.heading.folder",
  conversation: "mail.shared.heading.conversation",
  artifact: "mail.shared.heading.artifact",
  project: "mail.shared.heading.project",
  file: "mail.shared.heading.file",
  page: "mail.shared.heading.page",
  screens: "mail.shared.heading.screens",
};

const kindLabel: Record<NotifiedDriveItem["kind"], MessageKey> = {
  folder: "drive.kind.folder",
  conversation: "drive.kind.conversation",
  artifact: "drive.kind.artifact",
  project: "drive.kind.project",
  file: "drive.kind.file",
  page: "drive.kind.page",
  screens: "drive.kind.screens",
};

const roleLabel: Record<DriveRole, MessageKey> = {
  viewer: "mail.role.viewer",
  commenter: "mail.role.commenter",
  editor: "mail.role.editor",
};

export function sharedView(
  locale: MailLocale,
  input: { actor: NotificationActor; item: NotifiedDriveItem; role: DriveRole; company: string; url: string },
): MailView {
  const actor = displayName(input.actor);
  return {
    subject: t(locale, "mail.shared.subject", { actor, title: input.item.title }),
    heading: t(locale, sharedHeading[input.item.kind], { actor }),
    body: t(locale, "mail.shared.body", { actor, email: input.actor.email, company: input.company }),
    item: {
      title: input.item.title,
      detail: `${t(locale, kindLabel[input.item.kind])} · ${t(locale, roleLabel[input.role])}`,
    },
    action: { label: t(locale, "mail.open"), url: input.url },
  };
}

export function accessRequestView(
  locale: MailLocale,
  input: { actor: NotificationActor; item: NotifiedDriveItem; role: DriveRole; company: string; url: string },
): MailView {
  const actor = displayName(input.actor);
  return {
    subject: t(locale, "mail.accessRequest.subject", { actor, title: input.item.title }),
    heading: t(locale, "mail.accessRequest.heading", { actor }),
    body: t(locale, "mail.accessRequest.body", { actor, email: input.actor.email, company: input.company }),
    item: {
      title: input.item.title,
      detail: `${t(locale, kindLabel[input.item.kind])} · ${t(locale, roleLabel[input.role])}`,
    },
    action: { label: t(locale, "mail.accessRequest.open"), url: input.url },
  };
}

export function commentView(
  locale: MailLocale,
  input: {
    actor: NotificationActor;
    item: NotifiedDriveItem;
    reason: CommentNotificationReason;
    at: Date;
    timeZone: string;
    url: string;
  },
): MailView {
  const actor = displayName(input.actor);
  const mention = input.reason === "mention";
  return {
    subject: t(locale, mention ? "mail.mention.subject" : "mail.reply.subject", { actor, title: input.item.title }),
    heading: t(locale, mention ? "mail.mention.heading" : "mail.reply.heading", { actor }),
    body: t(locale, "mail.comment.body"),
    item: {
      title: input.item.title,
      detail: `${t(locale, kindLabel[input.item.kind])} · ${formatDate(locale, input.at, input.timeZone, true)}`,
    },
    action: { label: t(locale, "mail.open"), url: input.url },
  };
}

export function documentMentionView(
  locale: MailLocale,
  input: { actor: NotificationActor; item: NotifiedDriveItem; at: Date; timeZone: string; url: string },
): MailView {
  const actor = displayName(input.actor);
  return {
    subject: t(locale, "mail.mention.subject", { actor, title: input.item.title }),
    heading: t(locale, "mail.documentMention.heading", { actor }),
    body: t(locale, "mail.documentMention.body"),
    item: {
      title: input.item.title,
      detail: `${t(locale, kindLabel[input.item.kind])} · ${formatDate(locale, input.at, input.timeZone, true)}`,
    },
    action: { label: t(locale, "mail.open"), url: input.url },
  };
}

function formatDate(locale: MailLocale, date: Date, timeZone: string, withTime: boolean): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    ...(withTime ? { timeStyle: "short" } : {}),
    timeZone,
  }).format(date);
}

export function spendView(
  locale: MailLocale,
  input: { state: "warning" | "blocked"; resetsAt: Date; timeZone: string; url: string },
): MailView {
  const date = formatDate(locale, input.resetsAt, input.timeZone, false);
  const warning = input.state === "warning";
  const subject = warning
    ? t(locale, "mail.spendWarning.subject", { percent: companyWarningPercent })
    : t(locale, "mail.spendReached.subject");
  return {
    subject,
    heading: subject,
    body: t(locale, warning ? "mail.spendWarning.body" : "mail.spendReached.body", { date }),
    item: null,
    action: { label: t(locale, "mail.spend.open"), url: input.url },
  };
}

export function deviceView(
  locale: MailLocale,
  input: { device: { kind: LinkedDeviceKind; name: string }; at: Date; timeZone: string; url: string },
): MailView {
  const keys = deviceKeys[input.device.kind];
  const subject = t(locale, keys.subject);
  const kind = t(locale, keys.kind);
  return {
    subject,
    heading: subject,
    body: t(locale, "mail.device.body"),
    item: {
      title: input.device.name || kind,
      detail: t(locale, "mail.device.when", { kind, date: formatDate(locale, input.at, input.timeZone, true) }),
    },
    action: { label: t(locale, "mail.device.open"), url: input.url },
  };
}
