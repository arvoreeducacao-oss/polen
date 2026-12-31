import type { IncomingMessage, ServerResponse } from "node:http";
import { brandHeadTags, rastroGrain, rastroStroke, rastroTrail } from "@polen/shared/brand";
import type { DriveAppWriteAudience, DriveAppWriteHistory, DriveAppWriteSummary, DriveItemStatus } from "@polen/shared";
import {
  resolveLocale,
  translate,
  translatePlural,
  type Locale,
  type MessageKey,
  type PluralKey,
  type Vars,
} from "@polen/shared/i18n";
import { gatewayFontPath } from "./brand-route.ts";
import type { LinkPageInput } from "./relay/link.ts";

export type PageKind = "starting" | "refused" | "failed" | "unavailable" | "download";

const pageContentSecurityPolicy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'";
const linkPageContentSecurityPolicy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self' http://127.0.0.1:*; frame-ancestors 'none'";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function localeOf(request: IncomingMessage): Locale {
  const header = request.headers["accept-language"] ?? "";
  return resolveLocale(header.split(",").map((part) => part.split(";")[0]?.trim() ?? ""));
}

const styles = `@font-face { font-family: "Figtree Variable"; font-style: normal; font-weight: 300 900; font-display: swap; src: url("${gatewayFontPath}") format("woff2"); }
:root { color-scheme: light dark; --bg: #f4f4f2; --surface: #fefefc; --line: #ecebe6; --text: #1f1d18; --muted: #66635b; --faint: #75726a; --accent: #ffc21a; --accent-ink: #1f1d18; --accent-soft: #fff3cc; --accent-text: #805800; --accent-line: #e2a500; --seal: #1f1d18; --seal-ring: transparent; --hover: #efeeea; --avatar: #ffe7a3; --avatar-ink: #5c3f00; --bad-soft: #fdede8; --bad-ink: #b4381e; --dur-fast: 120ms; --ease-out: cubic-bezier(0.16, 1, 0.3, 1); --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1); }
@media (prefers-color-scheme: dark) { :root { --bg: #121210; --surface: #1c1b18; --line: #2a2823; --text: #f2f0e9; --muted: #a8a49a; --faint: #8c887e; --accent-soft: rgba(255, 194, 26, 0.16); --accent-text: #ffd15c; --seal: #2a2823; --seal-ring: #3a3832; --hover: #24221e; --avatar: rgba(255, 194, 26, 0.2); --avatar-ink: #ffd15c; --bad-soft: rgba(224, 88, 58, 0.22); --bad-ink: #f3a08c; } }
@media (prefers-reduced-motion: reduce) { :root { --dur-fast: 0ms; } }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; background: var(--bg); color: var(--text); font: 15px/1.5 "Figtree Variable", Figtree, system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
main { width: 100%; max-width: 400px; box-sizing: border-box; padding: 32px 20px; text-align: center; }
h1 { font-size: 22px; font-weight: 700; line-height: 1.25; letter-spacing: -0.01em; margin: 20px 0 6px; text-wrap: balance; }
p { color: var(--muted); margin: 0; text-wrap: pretty; }
.seal { width: 56px; height: 56px; margin: 0 auto; display: grid; place-items: center; border-radius: 17px; background: var(--seal); box-shadow: 0 0 0 1px var(--seal-ring); }
.seal svg { display: block; width: 41px; height: 41px; }
.seal .trail { fill: none; stroke: #fefefc; stroke-linecap: round; stroke-linejoin: round; }
.seal .grain { fill: var(--accent); }
.working .trail { stroke-dasharray: 200; animation: draw 1.8s var(--ease-in-out) infinite; }
.working .grain { animation: grain 1.8s ease-in-out infinite; }
@keyframes draw { 0% { stroke-dashoffset: 200; } 70%, 100% { stroke-dashoffset: 0; } }
@keyframes grain { 0%, 40% { opacity: 0.35; } 70%, 100% { opacity: 1; } }
.bar { width: 200px; max-width: 100%; height: 5px; margin: 24px auto 0; border-radius: 999px; background: var(--line); overflow: hidden; }
.bar span { display: block; width: 46%; height: 100%; border-radius: 999px; background: var(--accent); animation: slide 1.6s ease-in-out infinite; }
@keyframes slide { from { transform: translateX(-100%); } to { transform: translateX(220%); } }
@media (prefers-reduced-motion: reduce) { .working .trail, .working .grain, .bar span { animation: none; } }
.actions { margin: 22px 0 0; display: flex; gap: 10px; justify-content: center; align-items: center; flex-wrap: wrap; }
button, a { box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 9px; min-height: 44px; padding: 0 20px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); color: var(--text); font: inherit; font-size: 14.5px; font-weight: 600; text-decoration: none; cursor: pointer; transition: background-color var(--dur-fast) var(--ease-out), filter var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out); }
button:hover, a:hover { background-color: var(--hover); }
button.primary, a.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 650; }
button.primary:hover, a.primary:hover { background: var(--accent); filter: brightness(1.06); }
button:active, a:active { transform: scale(0.97); }
button:focus-visible, a:focus-visible { outline: 2px solid var(--accent-line); outline-offset: 2px; }
form { margin: 0; display: flex; }
.code { margin: 20px auto 0; font: 600 26px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.12em; color: var(--text); }
.lead { margin-top: 6px; }
.steps { list-style: none; margin: 20px 0 0; padding: 4px 16px; text-align: left; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; }
.steps li { display: flex; align-items: center; gap: 10px; padding: 10px 0; font-size: 14px; color: var(--text); }
.steps li + li { border-top: 1px solid var(--line); }
.steps svg { flex: none; }
.note { margin-top: 16px; font-size: 13px; color: var(--faint); }
.sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
main.consent { max-width: 440px; }
.pair { display: flex; align-items: center; justify-content: center; gap: 10px; }
.pair .seal { margin: 0; flex: none; width: 44px; height: 44px; border-radius: 13px; }
.pair .seal svg { width: 32px; height: 32px; }
.tile { flex: none; width: 44px; height: 44px; box-sizing: border-box; display: grid; place-items: center; border-radius: 13px; background: var(--surface); border: 1px solid var(--line); color: var(--text); font-weight: 700; font-size: 17px; }
.pair .link { width: 28px; border-top: 2px dotted var(--faint); }
.account { margin: 12px auto 0; display: inline-flex; align-items: center; gap: 8px; max-width: 100%; box-sizing: border-box; padding: 4px 12px 4px 4px; border: 1px solid var(--line); border-radius: 999px; background: var(--surface); text-align: left; }
.avatar { flex: none; width: 26px; height: 26px; display: grid; place-items: center; border-radius: 50%; background: var(--avatar); color: var(--avatar-ink); font-size: 13px; font-weight: 700; }
.account .who { min-width: 0; font-size: 13.5px; line-height: 1.3; color: var(--text); overflow-wrap: anywhere; }
.account .email { color: var(--muted); }
.request { margin-top: 20px; text-align: left; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; }
.action { display: flex; gap: 12px; align-items: flex-start; padding: 16px; }
.action .icon { flex: none; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 10px; background: var(--accent-soft); color: var(--accent-text); }
.action p { margin: 0; color: var(--text); font-weight: 600; line-height: 1.4; padding-top: 5px; overflow-wrap: anywhere; }
.quote { margin: -4px 16px 16px; padding: 10px 12px; border-radius: 10px; background: var(--bg); color: var(--text); font-size: 14px; overflow-wrap: anywhere; }
.facts { margin: 0; padding: 4px 16px; border-top: 1px solid var(--line); }
.facts div { display: flex; gap: 12px; padding: 8px 0; font-size: 14px; }
.facts div + div { border-top: 1px solid var(--line); }
.facts dt { flex: none; width: 104px; color: var(--muted); }
.facts dd { margin: 0; min-width: 0; color: var(--text); overflow-wrap: anywhere; }
.choices { margin-top: 20px; display: grid; gap: 10px; }
.choices form, .choices button { width: 100%; }
.consent .note { margin-top: 16px; }
`;

function sealSvg(working = false): string {
  return `<span class="seal${working ? " working" : ""}" aria-hidden="true"><svg viewBox="0 0 100 100"><path class="trail" d="${rastroTrail}" stroke-width="${rastroStroke}"/><circle class="grain" cx="${rastroGrain.cx}" cy="${rastroGrain.cy}" r="${rastroGrain.r}"/></svg></span>`;
}

const mark = sealSvg();

function shell(input: {
  locale: Locale;
  role: "status" | "alert" | "main";
  body: string;
  refresh?: boolean;
  className?: string;
  top?: string;
}): string {
  return `<!doctype html>
<html lang="${input.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${input.refresh ? '<meta http-equiv="refresh" content="3">' : ""}
${brandHeadTags()}
<style>
${styles}</style>
</head>
<body>
<main${input.className ? ` class="${input.className}"` : ""}${input.role === "main" ? "" : ` role="${input.role}"`}>
${input.top ?? mark}
${input.body}
</main>
</body>
</html>`;
}

const googleMark =
  '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';

export function renderPage(input: {
  kind: PageKind;
  locale: Locale;
  domains: string[];
  retryHref: string;
  signInHref: string;
}): string {
  const t = (key: MessageKey, vars?: Record<string, string>) => escapeHtml(translate(input.locale, key, vars));
  const domains = input.domains.map((domain) => `@${domain}`).join(", ");
  const title = t(`gateway.${input.kind}.title`);
  const help = t(`gateway.${input.kind}.help`, { domains });
  if (input.kind === "starting") {
    return shell({
      locale: input.locale,
      role: "status",
      refresh: true,
      top: sealSvg(true),
      body: `<h1>${title}</h1>
<p>${help}</p>
<div class="bar" aria-hidden="true"><span></span></div>`,
    });
  }
  if (input.kind === "refused") {
    return shell({
      locale: input.locale,
      role: "alert",
      body: `<h1>${title}</h1>
<p>${help}</p>
<p class="actions"><a href="${escapeHtml(input.signInHref)}">${googleMark}${t("gateway.otherAccount")}</a></p>`,
    });
  }
  return shell({
    locale: input.locale,
    role: "alert",
    body: `<h1>${title}</h1>
<p>${help}</p>
<p class="actions"><a class="primary" href="${escapeHtml(input.retryHref)}">${t("gateway.tryAgain")}</a></p>`,
  });
}

export function renderLinkPage(input: LinkPageInput & { locale: Locale; formAction: string }): string {
  const t = (key: MessageKey, vars?: Record<string, string>) => escapeHtml(translate(input.locale, key, vars));
  if (input.kind !== "confirm") {
    return shell({
      locale: input.locale,
      role: "alert",
      body: `<h1>${t(`gateway.link.${input.kind}.title`)}</h1>
<p>${t(`gateway.link.${input.kind}.help`)}</p>
<p class="actions"><a class="primary" href="/">${t("gateway.link.openPolen")}</a></p>`,
    });
  }
  const fields = Object.entries(input.request)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join("");
  return shell({
    locale: input.locale,
    role: "main",
    body: `<h1>${t("gateway.link.title", { name: input.request.name })}</h1>
<p>${t("gateway.link.help")}</p>
<p class="code" aria-label="${t("gateway.link.codeLabel")}">${escapeHtml(input.code)}</p>
<div class="actions">
<form method="post" action="${escapeHtml(input.formAction)}">${fields}<button class="primary" type="submit">${t("gateway.link.confirm")}</button></form>
<a href="/">${t("gateway.link.cancel")}</a>
</div>`,
  });
}

export type AppConsentInput =
  | {
      kind: "confirm";
      app: string;
      email: string;
      returnsTo: string | null;
      scopes: readonly string[];
      fields: Record<string, string>;
      formAction: string;
    }
  | { kind: "invalid" | "unavailable" };

const scopeMark =
  '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4L18 8" fill="none" stroke="var(--accent-text)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function renderAppConsentPage(input: AppConsentInput & { locale: Locale }): string {
  const t = (key: MessageKey, vars?: Record<string, string>) => escapeHtml(translate(input.locale, key, vars));
  if (input.kind !== "confirm") {
    return shell({
      locale: input.locale,
      role: "alert",
      body: `<h1>${t(`gateway.app.${input.kind}.title`)}</h1>
<p>${t(`gateway.app.${input.kind}.help`)}</p>`,
    });
  }
  const lines = [
    input.scopes.includes("drive:read") ? t("gateway.app.read") : null,
    input.scopes.includes("drive:write") ? t("gateway.app.write") : null,
    input.scopes.includes("offline_access") ? t("gateway.app.offline") : null,
  ].filter((line): line is string => line !== null);
  const fields = Object.entries(input.fields)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join("");
  return shell({
    locale: input.locale,
    role: "main",
    body: `<h1>${t("gateway.app.title", { app: input.app })}</h1>
<p class="lead"><!--email_off-->${t("gateway.app.as", { email: input.email })}<!--/email_off--></p>
<ul class="steps">${lines.map((line) => `<li>${scopeMark}${line}</li>`).join("")}</ul>
<p class="note">${t("gateway.app.unverified", { app: input.app })}${input.returnsTo ? ` ${t("gateway.app.returnsTo", { host: input.returnsTo })}` : ""}</p>
<div class="actions">
<form method="post" action="${escapeHtml(input.formAction)}">${fields}<input type="hidden" name="decision" value="allow"><button class="primary" type="submit">${t("gateway.app.allow")}</button></form>
<form method="post" action="${escapeHtml(input.formAction)}">${fields}<input type="hidden" name="decision" value="deny"><button type="submit">${t("gateway.app.cancel")}</button></form>
</div>`,
  });
}

export function sendAppConsentPage(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  input: AppConsentInput & { redirectOrigin?: string | null },
): void {
  const body = renderAppConsentPage({ ...input, locale: localeOf(request) });
  const formTargets = ["'self'", ...(input.redirectOrigin ? [input.redirectOrigin] : [])].join(" ");
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action ${formTargets}; frame-ancestors 'none'`,
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "x-frame-options": "DENY",
  });
  response.end(body);
}

export type AppWriteInput =
  | {
      kind: "confirm";
      app: string;
      email: string;
      name: string | null;
      summary: DriveAppWriteSummary;
      fields: Record<string, string>;
      formAction: string;
    }
  | { kind: "allowed"; app: string }
  | { kind: "denied"; app: string }
  | { kind: "invalid" }
  | { kind: "unavailable" };

export function renderAppWritePage(input: AppWriteInput & { locale: Locale }): string {
  const t = (key: MessageKey, vars?: Record<string, string>) => escapeHtml(translate(input.locale, key, vars));
  if (input.kind === "invalid" || input.kind === "unavailable") {
    const prefix = input.kind === "invalid" ? "gateway.write.invalid" : "gateway.app.unavailable";
    return shell({
      locale: input.locale,
      role: "alert",
      body: `<h1>${t(`${prefix}.title`)}</h1>
<p>${t(`${prefix}.help`)}</p>`,
    });
  }
  if (input.kind === "allowed" || input.kind === "denied") {
    return shell({
      locale: input.locale,
      role: "status",
      body: `<h1>${t(`gateway.write.${input.kind}.title`)}</h1>
<p class="lead">${t(`gateway.write.${input.kind}.help`, { app: input.app })}</p>`,
    });
  }
  const { summary } = input;
  const text = (key: MessageKey, vars?: Vars) => translate(input.locale, key, vars);
  const count = (key: PluralKey, value: number, vars?: Vars) => translatePlural(input.locale, key, value, vars);
  const action =
    summary.tool === "set_status" && summary.status
      ? text("gateway.write.set_status_to", { title: summary.title, status: text(statusMessages[summary.status]) })
      : text(`gateway.write.${summary.tool}`, { title: summary.title });
  const facts: [MessageKey, string][] = [];
  if (createsSomething.has(summary.tool)) {
    facts.push(["gateway.write.where", summary.folder ?? text("files.title")]);
  }
  if (summary.audience) facts.push(["gateway.write.who", audienceText(input.locale, summary.audience)]);
  if (summary.history) {
    facts.push([
      "gateway.write.history",
      count("gateway.write.versions", summary.history.versions, { dates: historyDates(input.locale, summary.history) }),
    ]);
  }
  if (summary.tool === "import_page" && summary.status) {
    facts.push(["gateway.write.status", text(statusMessages[summary.status])]);
  }
  if (summary.bytes !== null) facts.push(["gateway.write.sizeLabel", sizeText(input.locale, summary.bytes)]);
  const quote =
    summary.tool === "comment" && summary.preview
      ? `<p class="quote"><span class="sr">${t("gateway.write.commentLabel")}: </span>${escapeHtml(summary.preview)}</p>`
      : "";
  const factList =
    facts.length > 0
      ? `<dl class="facts">${facts.map(([label, value]) => `<div><dt>${t(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`
      : "";
  const fields = Object.entries(input.fields)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join("");
  const button = (decision: string, label: string, primary: boolean) =>
    `<form method="post" action="${escapeHtml(input.formAction)}">${fields}<input type="hidden" name="decision" value="${decision}"><button${primary ? ' class="primary"' : ""} type="submit">${label}</button></form>`;
  const displayName = input.name?.trim() || input.email.split("@")[0] || input.email;
  return shell({
    locale: input.locale,
    role: "main",
    className: "consent",
    top: `<div class="pair" aria-hidden="true"><span class="tile">${escapeHtml(initialOf(input.app, input.locale))}</span><span class="link"></span>${mark}</div>`,
    body: `<h1>${t("gateway.write.title", { app: input.app })}</h1>
<div class="account"><span class="avatar" aria-hidden="true">${escapeHtml(initialOf(displayName, input.locale))}</span><span class="who"><span class="sr">${t("gateway.write.account")} </span>${escapeHtml(displayName)} <span class="email"><!--email_off-->${escapeHtml(input.email)}<!--/email_off--></span></span></div>
<section class="request" aria-labelledby="write-action">
<div class="action"><span class="icon" aria-hidden="true">${toolIcons[summary.tool]}</span><p id="write-action">${escapeHtml(action)}</p></div>
${quote}${factList}
</section>
<div class="choices" role="group" aria-label="${t("gateway.write.choices")}">
${button("allow_once", t("gateway.write.allowOnce"), true)}
${button("allow_always", t("gateway.write.allowAlways", { app: input.app }), false)}
${button("deny", t("gateway.write.deny"), false)}
</div>
<p class="note">${t("gateway.write.note", { app: input.app })}</p>`,
  });
}

const createsSomething: ReadonlySet<DriveAppWriteSummary["tool"]> = new Set([
  "create_folder",
  "create",
  "publish_page",
  "import_page",
]);

const statusMessages: Record<DriveItemStatus, MessageKey> = {
  draft: "drive.status.draft",
  "in-review": "drive.status.inReview",
  decided: "drive.status.decided",
  delivered: "drive.status.delivered",
  closed: "drive.status.closed",
};

const documentPath = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5';

const toolIcon = (paths: string) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

const toolIcons: Record<DriveAppWriteSummary["tool"], string> = {
  create_folder: toolIcon(
    '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  ),
  create: toolIcon(`${documentPath}"/>`),
  save_version: toolIcon(`${documentPath}M9 14h6M12 11v6"/>`),
  comment: toolIcon('<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>'),
  publish_page: toolIcon(`${documentPath}M9 13h6M9 17h4"/>`),
  set_status: toolIcon('<path d="M5 21V4h11l-2 4 2 4H5"/>'),
  rename: toolIcon(`${documentPath}"/><path d="M8 17h5l5-5-2-2-5 5z"/>`),
  edit_comment: toolIcon(
    '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="m9 13 5-5 1.5 1.5-5 5H9z"/>',
  ),
  delete_comment: toolIcon(
    '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="m10 9 4 4M14 9l-4 4"/>',
  ),
  import_page: toolIcon(`${documentPath}M12 11v6M9.5 14.5 12 17l2.5-2.5"/>`),
  reopen: toolIcon('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  update_parts: toolIcon('<path d="M10 3h4v4a2 2 0 1 0 0 4h4v10H6V11h4a2 2 0 1 0 0-4z"/><path d="m9 15 2 2 4-4"/>'),
  link_part_copies: toolIcon(
    '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  ),
  remove_note: toolIcon('<path d="M5 4h10l4 4v12H5z"/><path d="m10 12 4 4M14 12l-4 4"/>'),
  create_screens: toolIcon(
    '<rect x="3" y="4" width="8" height="7" rx="1"/><rect x="13" y="4" width="8" height="7" rx="1"/><rect x="3" y="13" width="8" height="7" rx="1"/><path d="M17 14v6M14 17h6"/>',
  ),
  create_proposal: toolIcon(
    '<path d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9"/>',
  ),
  write_screen: toolIcon('<rect x="3" y="4" width="18" height="14" rx="2"/><path d="m9 14 6-6 2 2-6 6H9z"/>'),
  write_part: toolIcon('<path d="M10 3h4v4a2 2 0 1 0 0 4v0h4v10H6V11h4a2 2 0 1 0 0-4z"/>'),
  link_screens: toolIcon(
    '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  ),
  annotate: toolIcon('<path d="M5 4h10l4 4v12H5z"/><path d="M9 12h6M9 16h4"/>'),
  resolve: toolIcon(
    '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="m9 11 2 2 4-4"/>',
  ),
  approve: toolIcon('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
  archive: toolIcon(
    '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  ),
  archive_screen: toolIcon(
    '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  ),
  arrange: toolIcon(
    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  ),
  write_guide: toolIcon(
    '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  ),
  create_board: toolIcon('<path d="M3 3h18v12l-6 6H3z"/><path d="M15 21v-6h6M9 8v6M6 11h6"/>'),
  write_board: toolIcon('<path d="M3 3h18v12l-6 6H3z"/><path d="M15 21v-6h6"/><path d="m7 13 4-4 2 2-4 4H7z"/>'),
};

function initialOf(value: string, locale: Locale): string {
  const first = Array.from(value.trim())[0];
  return first ? first.toLocaleUpperCase(locale) : "?";
}

function audienceText(locale: Locale, audience: DriveAppWriteAudience): string {
  if (audience.company) return translate(locale, "files.readers.company");
  if (audience.groups.length > 0) {
    const hidden = audience.groupCount - audience.groups.length;
    const names =
      hidden > 0
        ? [...audience.groups, translate(locale, "gateway.write.audience.moreGroups", { count: hidden })]
        : audience.groups;
    return translatePlural(locale, "gateway.write.audience.groups", audience.people, {
      groups: new Intl.ListFormat(locale, { type: "conjunction" }).format(names),
    });
  }
  if (audience.people <= 1) return translate(locale, "files.readers.onlyYou");
  return translatePlural(locale, "files.readers.more", audience.people - 1);
}

function historyDates(locale: Locale, history: DriveAppWriteHistory): string {
  const format = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return format.formatRange(new Date(history.from), new Date(history.to));
}

function sizeText(locale: Locale, bytes: number): string {
  const megabyte = 1024 * 1024;
  if (bytes >= megabyte) {
    return translate(locale, "gateway.write.sizeMb", {
      size: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / megabyte),
    });
  }
  return translate(locale, "gateway.write.size", {
    size: new Intl.NumberFormat(locale).format(Math.max(1, Math.ceil(bytes / 1024))),
  });
}

export function sendAppWritePage(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  input: AppWriteInput,
): void {
  const body = renderAppWritePage({ ...input, locale: localeOf(request) });
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "x-frame-options": "DENY",
  });
  response.end(body);
}

export function sendLinkPage(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  input: LinkPageInput & { formAction: string },
): void {
  const body = renderLinkPage({ ...input, locale: localeOf(request) });
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": linkPageContentSecurityPolicy,
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
  });
  response.end(body);
}

export function sendPage(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  input: { kind: PageKind; domains: string[]; retryHref: string; signInHref: string },
): void {
  const body = renderPage({ ...input, locale: localeOf(request) });
  response.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy": pageContentSecurityPolicy,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...(input.kind === "starting" ? { "retry-after": "3" } : {}),
  });
  response.end(body);
}
