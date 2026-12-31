import type { Context, Env, Hono } from "hono";
import { DriveItem, canDo } from "@polen/shared";
import { resolveLocale, translate, type Locale } from "@polen/shared/i18n";
import { screensViewerSecurityPolicy } from "../../http/static.ts";
import type { DriveClient } from "./client.ts";

type ScreenbookHost = {
  viewerForHost(input: {
    cookie: string;
    base: string;
    assets: string;
    home: string;
    head: string;
    capabilities?: ViewerCapability[];
  }): Promise<{ html: string; beta: boolean }>;
  fileForHost(path: string, asked: string): Promise<{ body: Uint8Array; type: string; cache: string } | null>;
  withBridges(html: string): string;
};

export type ViewerCapability = "edit" | "comment";
export type ViewerCapabilities = (file: string) => Promise<ViewerCapability[] | null>;

const capabilityTimeoutMs = 5_000;

export function personCapabilities(drive: () => DriveClient | null): ViewerCapabilities {
  return async (file) => {
    const client = drive();
    if (!client) return null;
    const item = await client.request("GET", `/items/${file}`, DriveItem, undefined, {
      timeoutMs: capabilityTimeoutMs,
    });
    if (!item.ok) return item.status === 403 || item.status === 404 ? [] : null;
    const { access, kind, readOnly } = item.data;
    if (readOnly) return [];
    const granted: ViewerCapability[] = [];
    if (canDo(access, "write", kind)) granted.push("edit");
    if (canDo(access, "comment", kind)) granted.push("comment");
    return granted;
  };
}

const screenbookHostModule = "@arvoreeducacao/screenbook/src/host.js";
let loaded: Promise<ScreenbookHost> | null = null;

export function screenbookHost(): Promise<ScreenbookHost> {
  loaded ??= import(screenbookHostModule) as Promise<ScreenbookHost>;
  return loaded;
}

export const screensViewerPath = "/screens-viewer";
export const screensViewerHome = "/drive";
export const screensViewerHostScripts = ["polen-theme.js", "drive-fetch.js", "live-stream.js", "own-face.js"] as const;
export const screensViewerHostStyles = ["fonts.css", "polen-theme.css"] as const;
export const screensViewerHead = [
  ...screensViewerHostStyles.map((style) => `  <link rel="stylesheet" href="/screens-viewer-host/${style}">\n`),
  ...screensViewerHostScripts.map((script) => `  <script src="/screens-viewer-host/${script}"></script>\n`),
].join("");

const FileId = /^[A-Za-z0-9_-]{1,64}$/;
const productNamePlaceholder = /(<span class="proj" id="project-name">)[^<]*(<\/span>)/;
const emptyCard =
  /(<div class="empty" id="empty" hidden>\s*<div class="fl card">)[\s\S]*?(<h1>[^<]*<\/h1>)\s*<p>[\s\S]*?<\/p>/;

function viewerLocale(acceptLanguage: string): Locale {
  return resolveLocale(acceptLanguage.split(",").map((part) => part.split(";")[0]?.trim() ?? ""));
}

function withPolenEmptyCard(html: string, locale: Locale): string {
  const help = translate(locale, "drive.screens.emptyHelp");
  return html.replace(
    emptyCard,
    (_match, open: string, heading: string) => `${open}\n      ${heading}\n      <p>${help}</p>`,
  );
}

async function viewerPage(c: Context, capabilitiesOf: ViewerCapabilities | null): Promise<Response> {
  const file = c.req.query("file") ?? "";
  if (!FileId.test(file)) return c.text("Not found", 404);
  const [host, capabilities] = await Promise.all([screenbookHost(), capabilitiesOf ? capabilitiesOf(file) : null]);
  const { html } = await host.viewerForHost({
    cookie: c.req.header("cookie") ?? "",
    base: `/api/drive/screens-view/${file}`,
    assets: screensViewerPath,
    home: screensViewerHome,
    head: screensViewerHead,
    ...(capabilities ? { capabilities } : {}),
  });
  const locale = viewerLocale(c.req.header("accept-language") ?? "");
  return c.body(withPolenEmptyCard(html.replace(productNamePlaceholder, "$1$2"), locale), 200, {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": screensViewerSecurityPolicy,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
}

async function viewerFile(c: Context, capabilitiesOf: ViewerCapabilities | null): Promise<Response> {
  const path = c.req.path.slice(screensViewerPath.length + 1);
  if (path === "" || path === "index.html") return viewerPage(c, capabilitiesOf);
  const found = await (await screenbookHost()).fileForHost(path, c.req.query("v") ?? "");
  if (!found) return c.text("Not found", 404);
  return c.body(new Uint8Array(found.body), 200, {
    "content-type": found.type,
    "cache-control": found.cache,
    "x-content-type-options": "nosniff",
  });
}

export function mountScreensViewer<E extends Env>(
  app: Hono<E>,
  capabilitiesOf: ViewerCapabilities | null = null,
): void {
  app.get(screensViewerPath, (c) => c.redirect(`${screensViewerPath}/${new URL(c.req.url).search}`));
  app.get(`${screensViewerPath}/*`, (c) => viewerFile(c, capabilitiesOf));
}
