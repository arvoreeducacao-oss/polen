import { connectorCatalog } from "@polen/shared";

export type ConnectedConnector = { name: string; catalogId: string | null; url: string | null };

type SiteRule = { host: string; path?: RegExp };

const googleFile = (kind: string) => new RegExp(`^/(?:u/\\d+/)?${kind}(?:/|$)`);

const sitesByCatalogId: Record<string, SiteRule[]> = {
  "google-sheets": [{ host: "docs.google.com", path: googleFile("spreadsheets") }, { host: "sheets.google.com" }],
  "google-docs": [{ host: "docs.google.com", path: googleFile("document") }],
  "google-slides": [{ host: "docs.google.com", path: googleFile("presentation") }, { host: "slides.google.com" }],
  "google-drive": [{ host: "drive.google.com" }, { host: "docs.google.com" }],
  gmail: [{ host: "mail.google.com" }],
  "google-calendar": [{ host: "calendar.google.com" }],
  github: [{ host: "github.com" }],
  linear: [{ host: "linear.app" }],
  notion: [{ host: "notion.so" }, { host: "notion.site" }],
  slack: [{ host: "slack.com" }],
  figma: [{ host: "figma.com" }],
  sentry: [{ host: "sentry.io" }],
  vercel: [{ host: "vercel.com" }],
  stripe: [{ host: "dashboard.stripe.com" }],
  atlassian: [{ host: "atlassian.net" }],
  asana: [{ host: "app.asana.com" }],
  hubspot: [{ host: "app.hubspot.com" }],
  canva: [{ host: "canva.com" }],
  supabase: [{ host: "supabase.com" }],
  monday: [{ host: "monday.com" }],
  box: [{ host: "box.com" }],
  intercom: [{ host: "app.intercom.com" }],
  webflow: [{ host: "webflow.com" }],
  huggingface: [{ host: "huggingface.co" }],
  paypal: [{ host: "paypal.com" }],
};

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

function catalogIdOf(connector: ConnectedConnector): string | null {
  if (connector.catalogId && connector.catalogId in sitesByCatalogId) return connector.catalogId;
  const host = hostOf(connector.url);
  const byUrl = host ? connectorCatalog.find((entry) => hostOf(entry.url) === host) : undefined;
  if (byUrl) return byUrl.id;
  const name = connector.name.trim().toLowerCase();
  return connectorCatalog.find((entry) => entry.name.toLowerCase() === name)?.id ?? null;
}

function hostMatches(host: string, ruleHost: string): boolean {
  return host === ruleHost || host.endsWith(`.${ruleHost}`);
}

function coverage(site: URL, rules: SiteRule[]): number {
  const host = site.host.toLowerCase();
  let best = 0;
  for (const rule of rules) {
    if (!hostMatches(host, rule.host)) continue;
    if (rule.path && !rule.path.test(site.pathname)) continue;
    best = Math.max(best, rule.path ? 2 : 1);
  }
  return best;
}

export function connectorForSite(site: URL, connectors: readonly ConnectedConnector[]): ConnectedConnector | null {
  let chosen: ConnectedConnector | null = null;
  let chosenScore = 0;
  for (const connector of connectors) {
    const id = catalogIdOf(connector);
    const rules = id ? sitesByCatalogId[id] : undefined;
    if (!rules) continue;
    const score = coverage(site, rules);
    if (score > chosenScore) {
      chosen = connector;
      chosenScore = score;
    }
  }
  return chosen;
}
