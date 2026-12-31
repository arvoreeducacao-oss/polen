import type { Context } from "hono";
import { brand, brandMarkSvg } from "@polen/shared/brand";
import { resolveLocale, translate, type MessageKey } from "@polen/shared/i18n";
import type { BrowserLinkOutcome } from "./client.ts";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export type ConnectorSignInOutcome = "connected" | "failed";

type PageCopy = { title: MessageKey; help: MessageKey; ok: boolean };

function renderPage(copy: PageCopy, acceptLanguage: string): string {
  const locale = resolveLocale(acceptLanguage.split(",").map((part) => part.split(";")[0]?.trim() ?? ""));
  const t = (key: MessageKey) => escapeHtml(translate(locale, key));
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${brand.name}</title>
<style>
:root { color-scheme: light dark; --bg: #f5f6f5; --text: #1b1f1d; --muted: #5d6661; }
@media (prefers-color-scheme: dark) { :root { --bg: #121514; --text: #e8ece9; --muted: #9aa49e; } }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 420px; padding: 32px 16px; text-align: center; }
h1 { font-size: 20px; font-weight: 600; margin: 16px 0 8px; }
p { color: var(--muted); margin: 0; }
.mark { width: 40px; height: 40px; }
</style>
</head>
<body>
<main role="${copy.ok ? "status" : "alert"}">
${brandMarkSvg({ className: "mark" })}
<h1>${t(copy.title)}</h1>
<p>${t(copy.help)}</p>
</main>
</body>
</html>`;
}

export function renderBrowserLinkPage(outcome: BrowserLinkOutcome, acceptLanguage: string): string {
  return renderPage(
    { title: `relay.browser.${outcome}.title`, help: `relay.browser.${outcome}.help`, ok: outcome === "linked" },
    acceptLanguage,
  );
}

function sendPage(c: Context, html: string, ok: boolean): Response {
  return c.html(html, ok ? 200 : 400, {
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
}

export function sendBrowserLinkPage(c: Context, outcome: BrowserLinkOutcome): Response {
  return sendPage(c, renderBrowserLinkPage(outcome, c.req.header("accept-language") ?? ""), outcome === "linked");
}

export function sendConnectorSignInPage(c: Context, outcome: ConnectorSignInOutcome): Response {
  const ok = outcome === "connected";
  const copy = { title: `relay.signIn.${outcome}.title`, help: `relay.signIn.${outcome}.help`, ok } as const;
  return sendPage(c, renderPage(copy, c.req.header("accept-language") ?? ""), ok);
}
