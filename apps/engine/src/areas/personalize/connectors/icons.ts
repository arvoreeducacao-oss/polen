import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { brand } from "@polen/shared/brand";
import { guardedFetch, type OutboundFetch } from "../../../net/outbound-fetch.ts";
import { readPrefix, readUpTo } from "../../../net/read-up-to.ts";

export type ConnectorIcon = { bytes: Uint8Array; contentType: string };

export type DeclaredIconSink = { rememberDeclared: (serverUrl: string, serverInfo: unknown) => Promise<void> };

export const maxIconBytes = 100 * 1024;
export const maxPageBytes = 256 * 1024;
const requestTimeoutMs = 5_000;
const maxRedirects = 3;
const hitLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const missLifetimeMs = 24 * 60 * 60 * 1000;
const maxDeclaredIcons = 4;
const maxDeclaredFetches = 2;
const maxRemoteSrcChars = 2_000;
const maxDataSrcChars = 140_000;

const acceptedTypes = new Set([
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/svg+xml",
  "image/webp",
  "image/jpeg",
  "image/gif",
]);
const genericTypes = new Set(["", "application/octet-stream", "binary/octet-stream", "text/plain"]);
const pageTypes = new Set(["text/html", "application/xhtml+xml"]);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

const publicSuffixes = new Set([
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "edu.br",
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "me.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "ne.jp",
  "or.jp",
  "co.za",
  "co.in",
  "com.mx",
  "com.ar",
  "com.co",
  "com.cn",
  "com.hk",
  "com.sg",
  "com.tr",
  "co.kr",
  "com.pt",
  "github.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "web.app",
  "firebaseapp.com",
  "appspot.com",
  "run.app",
  "herokuapp.com",
  "onrender.com",
  "fly.dev",
  "railway.app",
  "deno.dev",
  "azurewebsites.net",
  "cloudfront.net",
  "amazonaws.com",
  "ngrok.io",
  "ngrok-free.app",
  "ngrok.app",
  "replit.app",
  "modal.run",
]);

const DeclaredIcon = z.object({
  src: z.string().min(1).max(maxDataSrcChars),
  mimeType: z.string().max(100).optional(),
  sizes: z.array(z.string().max(30)).max(20).optional(),
  theme: z.enum(["light", "dark"]).optional(),
});
type DeclaredIcon = z.infer<typeof DeclaredIcon>;

const ServerInfoIcons = z.object({ icons: z.array(z.unknown()).max(50).optional() });

const DeclaredFile = z.object({ icons: z.array(DeclaredIcon).max(maxDeclaredIcons) });

const ResolvedFile = z.object({
  checkedAt: z.number(),
  declared: z.string().default(""),
  icon: z.object({ contentType: z.string(), data: z.string() }).nullable(),
});

function mimeOf(header: string | null | undefined): string {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

export function sniffImageType(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x00, 0x00, 0x01, 0x00])) return "image/x-icon";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return "image/webp";
  const head = new TextDecoder().decode(bytes.subarray(0, 4096)).trimStart();
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(head))
    return "image/svg+xml";
  return null;
}

function unsafeSvg(bytes: Uint8Array): boolean {
  const text = new TextDecoder().decode(bytes);
  return /<script|<foreignobject|<iframe|<embed|<object|javascript:|\son[a-z]+\s*=/i.test(text);
}

export function imageOf(bytes: Uint8Array, declaredType: string | null): ConnectorIcon | null {
  if (bytes.byteLength === 0 || bytes.byteLength > maxIconBytes) return null;
  const declared = mimeOf(declaredType);
  if (!acceptedTypes.has(declared) && !genericTypes.has(declared)) return null;
  const contentType = sniffImageType(bytes);
  if (!contentType) return null;
  if (contentType === "image/svg+xml" && unsafeSvg(bytes)) return null;
  return { bytes, contentType };
}

export function decodeDataUri(src: string): ConnectorIcon | null {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/is.exec(src);
  if (!match) return null;
  const [, type = "", parameters = "", payload = ""] = match;
  let bytes: Uint8Array;
  try {
    bytes = /;base64/i.test(parameters)
      ? new Uint8Array(Buffer.from(payload, "base64"))
      : new TextEncoder().encode(decodeURIComponent(payload));
  } catch {
    return null;
  }
  return imageOf(bytes, type);
}

export function parentDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (isIP(host.replace(/^\[|\]$/g, ""))) return host;
  let labels = host.split(".");
  while (labels.length > 2) {
    const rest = labels.slice(1);
    if (publicSuffixes.has(rest.join("."))) break;
    labels = rest;
  }
  return labels.join(".");
}

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function attributesOf(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of tag.matchAll(/([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const name = match[1]?.toLowerCase();
    if (name && !found.has(name)) found.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return found;
}

export function iconHrefOf(html: string): string | null {
  let touchIcon: string | null = null;
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const attributes = attributesOf(tag);
    const href = attributes.get("href")?.trim();
    if (!href) continue;
    const rels = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);
    if (rels.includes("icon")) return href;
    if (!touchIcon && (rels.includes("apple-touch-icon") || rels.includes("apple-touch-icon-precomposed")))
      touchIcon = href;
  }
  return touchIcon;
}

export function iconKey(serverUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(serverUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  return `${url.protocol}//${url.host}${url.pathname}`;
}

export function declaredIconsOf(serverInfo: unknown): DeclaredIcon[] {
  const parsed = ServerInfoIcons.safeParse(serverInfo);
  if (!parsed.success) return [];
  const icons: DeclaredIcon[] = [];
  for (const item of parsed.data.icons ?? []) {
    const icon = DeclaredIcon.safeParse(item);
    if (!icon.success) continue;
    const remote = icon.data.src.startsWith("https://") && icon.data.src.length <= maxRemoteSrcChars;
    if (!remote && !/^data:/i.test(icon.data.src)) continue;
    if (icon.data.mimeType && !acceptedTypes.has(mimeOf(icon.data.mimeType))) continue;
    icons.push(icon.data);
  }
  const rank = (icon: DeclaredIcon) => (icon.theme === undefined ? 0 : icon.theme === "light" ? 1 : 2);
  return icons.sort((left, right) => rank(left) - rank(right)).slice(0, maxDeclaredIcons);
}

function fingerprintOf(icons: DeclaredIcon[]): string {
  return icons.length === 0 ? "" : createHash("sha256").update(JSON.stringify(icons)).digest("hex");
}

function discard(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

export class ConnectorIcons implements DeclaredIconSink {
  private readonly folder: string;
  private readonly fetch: OutboundFetch;
  private readonly now: () => number;
  private readonly declared = new Map<string, DeclaredIcon[]>();
  private readonly resolving = new Map<string, Promise<ConnectorIcon | null>>();

  constructor(options: { folder: string; fetch?: OutboundFetch; now?: () => number }) {
    this.folder = options.folder;
    this.fetch = options.fetch ?? guardedFetch();
    this.now = options.now ?? Date.now;
  }

  async rememberDeclared(serverUrl: string, serverInfo: unknown): Promise<void> {
    const key = iconKey(serverUrl);
    if (!key) return;
    const icons = declaredIconsOf(serverInfo);
    const before = await this.declaredFor(key);
    if (JSON.stringify(before) === JSON.stringify(icons)) return;
    this.declared.set(key, icons);
    await rm(this.resolvedPath(key), { force: true }).catch(() => undefined);
    if (icons.length === 0) await rm(this.declaredPath(key), { force: true }).catch(() => undefined);
    else await this.writeJson(this.declaredPath(key), { icons });
  }

  resolve(serverUrl: string): Promise<ConnectorIcon | null> {
    const key = iconKey(serverUrl);
    if (!key) return Promise.resolve(null);
    const running = this.resolving.get(key);
    if (running) return running;
    const work = this.resolveKey(key).finally(() => this.resolving.delete(key));
    this.resolving.set(key, work);
    return work;
  }

  private async resolveKey(key: string): Promise<ConnectorIcon | null> {
    const declared = await this.declaredFor(key);
    for (const icon of declared) {
      if (!/^data:/i.test(icon.src)) continue;
      const decoded = decodeDataUri(icon.src);
      if (decoded) return decoded;
    }
    const cached = await this.readResolved(key, declared);
    if (cached !== undefined) return this.declared.get(key) === declared ? cached : this.resolveKey(key);
    const url = new URL(key);
    const remote = declared.filter((icon) => icon.src.startsWith("https://")).slice(0, maxDeclaredFetches);
    let found: ConnectorIcon | null = null;
    for (const icon of remote) {
      found = await this.fetchImage(new URL(icon.src));
      if (found) break;
    }
    if (!found && url.protocol === "https:") found = await this.siteIcon(url);
    await this.writeJson(this.resolvedPath(key), {
      checkedAt: this.now(),
      declared: fingerprintOf(declared),
      icon: found ? { contentType: found.contentType, data: Buffer.from(found.bytes).toString("base64") } : null,
    });
    if (this.declared.get(key) === declared) return found;
    await rm(this.resolvedPath(key), { force: true }).catch(() => undefined);
    return this.resolveKey(key);
  }

  private async siteIcon(server: URL): Promise<ConnectorIcon | null> {
    const own = await this.fetchImage(new URL(`https://${server.host}/favicon.ico`));
    if (own) return own;
    const parent = parentDomain(server.hostname);
    if (parent !== server.hostname.toLowerCase()) {
      const inherited = await this.fetchImage(new URL(`https://${parent}/favicon.ico`));
      if (inherited) return inherited;
    }
    return this.pageIcon(parent);
  }

  private async pageIcon(domain: string): Promise<ConnectorIcon | null> {
    let home: URL;
    try {
      home = new URL(`https://${domain}/`);
    } catch {
      return null;
    }
    const got = await this.follow(home, "text/html,application/xhtml+xml");
    if (!got) return null;
    if (!got.response.ok || !pageTypes.has(mimeOf(got.response.headers.get("content-type")))) {
      discard(got.response);
      return null;
    }
    const html = new TextDecoder().decode(
      await readPrefix(got.response.body, maxPageBytes).catch(() => new Uint8Array()),
    );
    const href = iconHrefOf(html);
    if (!href) return null;
    let target: URL;
    try {
      target = new URL(href, got.url);
    } catch {
      return null;
    }
    return target.protocol === "https:" ? this.fetchImage(target) : null;
  }

  private async fetchImage(url: URL): Promise<ConnectorIcon | null> {
    const got = await this.follow(url, "image/*");
    if (!got) return null;
    const { response } = got;
    const declared = response.headers.get("content-type");
    const length = Number(response.headers.get("content-length") ?? "0");
    if (
      !response.ok ||
      length > maxIconBytes ||
      (!acceptedTypes.has(mimeOf(declared)) && !genericTypes.has(mimeOf(declared)))
    ) {
      discard(response);
      return null;
    }
    const bytes = await readUpTo(response.body, maxIconBytes).catch(() => null);
    return bytes ? imageOf(bytes, declared) : null;
  }

  private async follow(start: URL, accept: string): Promise<{ response: Response; url: URL } | null> {
    let url = start;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (url.protocol !== "https:") return null;
      const response = await this.fetch(url, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        headers: { accept, "user-agent": brand.slug },
        signal: AbortSignal.timeout(requestTimeoutMs),
      }).catch(() => null);
      if (!response) return null;
      const location = redirectStatuses.has(response.status) ? response.headers.get("location") : null;
      if (location === null) return { response, url };
      discard(response);
      try {
        url = new URL(location, url);
      } catch {
        return null;
      }
    }
    return null;
  }

  private async declaredFor(key: string): Promise<DeclaredIcon[]> {
    const known = this.declared.get(key);
    if (known) return known;
    const stored = await this.readJson(this.declaredPath(key), DeclaredFile);
    const meanwhile = this.declared.get(key);
    if (meanwhile) return meanwhile;
    const icons = stored?.icons ?? [];
    this.declared.set(key, icons);
    return icons;
  }

  private async readResolved(key: string, declared: DeclaredIcon[]): Promise<ConnectorIcon | null | undefined> {
    const stored = await this.readJson(this.resolvedPath(key), ResolvedFile);
    if (!stored || stored.declared !== fingerprintOf(declared)) return undefined;
    const age = this.now() - stored.checkedAt;
    if (age < 0 || age > (stored.icon ? hitLifetimeMs : missLifetimeMs)) return undefined;
    if (!stored.icon) return null;
    return imageOf(new Uint8Array(Buffer.from(stored.icon.data, "base64")), stored.icon.contentType) ?? undefined;
  }

  private fileName(key: string): string {
    return createHash("sha256").update(key).digest("hex");
  }

  private declaredPath(key: string): string {
    return join(this.folder, "declared", `${this.fileName(key)}.json`);
  }

  private resolvedPath(key: string): string {
    return join(this.folder, "resolved", `${this.fileName(key)}.json`);
  }

  private async readJson<T extends z.ZodType>(path: string, schema: T): Promise<z.infer<T> | null> {
    try {
      const parsed = schema.safeParse(JSON.parse(await readFile(path, "utf8")));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private async writeJson(path: string, value: unknown): Promise<void> {
    try {
      await mkdir(join(path, ".."), { recursive: true });
      const temporary = `${path}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(value));
      await rename(temporary, path);
    } catch {
      return;
    }
  }
}
