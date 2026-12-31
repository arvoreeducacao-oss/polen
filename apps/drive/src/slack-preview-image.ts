import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  DocumentContent,
  DriveManifest,
  documentBlockText,
  driveSlackPreviewImagePath,
  type DocumentBlock,
  type DriveBlobRef,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { BlobStore } from "./blob-store.ts";
import { designFontCss } from "./design-fonts.ts";
import type { ScreenRenderer } from "./screen-render.ts";
import { maxIndexedBlobBytes, visibleText } from "./search-text.ts";

export const slackPreviewImageWidth = 800;
export const slackPreviewImageHeight = 420;
const lifetimeMs = 30 * 24 * 60 * 60_000;
const maxShownBlocks = 14;
const maxCachedImages = 32;

const TokenPayload = z.object({
  i: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  v: z.number().int().positive(),
  e: z.number().int().positive(),
});
type TokenPayload = z.infer<typeof TokenPayload>;

const ManifestRow = z.object({ manifest: z.unknown(), title: z.string() });

export type SlackPreviewSource = { itemId: string; version: number };

const htmlEscapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeText(text: string): string {
  return text.replace(/[&<>"']/g, (char) => htmlEscapes[char] ?? char);
}

function blockHtml(block: DocumentBlock): string {
  const text = escapeText(documentBlockText(block).trim());
  if (!text) return "";
  switch (block.type) {
    case "heading": {
      const level = block.props?.level === 1 ? 1 : block.props?.level === 2 ? 2 : 3;
      return `<h${level}>${text}</h${level}>`;
    }
    case "paragraph":
      return `<p>${text}</p>`;
    case "quote":
      return `<blockquote>${text}</blockquote>`;
    case "bulletListItem":
    case "numberedListItem":
    case "checkListItem":
    case "toggleListItem":
      return `<p class="item">${text}</p>`;
    case "codeBlock":
      return `<pre>${text}</pre>`;
    default:
      return "";
  }
}

export function documentPreviewHtml(title: string, content: DocumentContent, fontCss = ""): string {
  return previewPage(title, content.blocks.map(blockHtml), content.blocks[0]?.type === "heading", fontCss);
}

const htmlBlockTags: Record<string, (text: string) => string> = {
  h1: (text) => `<h1>${text}</h1>`,
  h2: (text) => `<h2>${text}</h2>`,
  h3: (text) => `<h3>${text}</h3>`,
  p: (text) => `<p>${text}</p>`,
  li: (text) => `<p class="item">${text}</p>`,
  blockquote: (text) => `<blockquote>${text}</blockquote>`,
  pre: (text) => `<pre>${text}</pre>`,
};

export function htmlPreviewHtml(title: string, source: string, fontCss = ""): string {
  const shown = source
    .replace(/<(script|style|noscript|template|svg|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const parts: string[] = [];
  for (const match of shown.matchAll(/<(h[1-3]|p|li|blockquote|pre)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const tag = htmlBlockTags[(match[1] ?? "").toLowerCase()];
    const text = visibleText(match[2] ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (tag && text) parts.push(tag(escapeText(text)));
    if (parts.length >= maxShownBlocks) break;
  }
  return previewPage(title, parts, parts[0]?.startsWith("<h1>") === true, fontCss);
}

function previewPage(title: string, blocks: readonly string[], opensWithTitle: boolean, fontCss: string): string {
  const parts = blocks.filter(Boolean).slice(0, maxShownBlocks);
  const body = `${opensWithTitle ? "" : `<h1>${escapeText(title)}</h1>`}${parts.join("")}`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${fontCss}
html,body{margin:0;background:#1c1b18;}
body{box-sizing:border-box;height:${slackPreviewImageHeight}px;overflow:hidden;position:relative;padding:44px 64px;color:#f2f0e9;font:19px/1.5 Figtree,"Liberation Sans",Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased;}
body::after{content:"";position:absolute;left:0;right:0;bottom:0;height:110px;background:linear-gradient(rgba(28,27,24,0),#1c1b18);}
h1{font-size:36px;line-height:1.3;margin:0 0 12px;font-weight:700;letter-spacing:-0.01em;}
h2{font-size:26px;line-height:1.4;margin:22px 0 6px;font-weight:700;letter-spacing:-0.01em;}
h3{font-size:21.5px;line-height:1.4;margin:18px 0 6px;font-weight:700;}
p{margin:0 0 8px;}
p.item{padding-left:30px;position:relative;}
p.item::before{content:"•";position:absolute;left:10px;}
blockquote{margin:0 0 8px;padding-left:16px;border-left:3px solid #3d3b35;color:#a8a49a;}
pre{margin:0 0 8px;padding:10px 14px;background:#26251f;border-radius:8px;font:16px/1.45 "Liberation Mono",monospace;white-space:pre-wrap;}
</style></head><body>${body}</body></html>`;
}

export function deriveSlackPreviewKey(driveMasterKey: Buffer): Buffer {
  return createHmac("sha256", driveMasterKey).update("moss-slack-preview-key.v1").digest();
}

function sign(key: Buffer, payload: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export class SlackPreviewImages {
  private readonly sql: Sql;
  private readonly blobs: BlobStore;
  private readonly renderer: ScreenRenderer;
  private readonly key: Buffer;
  private readonly publicUrl: string;
  private readonly now: () => number;
  private readonly cache = new Map<string, Uint8Array>();

  constructor(options: {
    sql: Sql;
    blobs: BlobStore;
    renderer: ScreenRenderer;
    key: Buffer;
    publicUrl: string;
    now?: () => number;
  }) {
    this.sql = options.sql;
    this.blobs = options.blobs;
    this.renderer = options.renderer;
    this.key = options.key;
    this.publicUrl = new URL(options.publicUrl).origin;
    this.now = options.now ?? Date.now;
  }

  urlFor(source: SlackPreviewSource): string {
    const payload: TokenPayload = {
      i: source.itemId,
      v: source.version,
      e: Math.floor((this.now() + lifetimeMs) / 1000),
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const token = `${encoded}.${sign(this.key, encoded)}`;
    return `${this.publicUrl}${driveSlackPreviewImagePath}?t=${token}`;
  }

  verify(token: string): TokenPayload | null {
    const [encoded, signature, extra] = token.split(".");
    if (!encoded || !signature || extra !== undefined) return null;
    const expected = Buffer.from(sign(this.key, encoded));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    } catch {
      return null;
    }
    const parsed = TokenPayload.safeParse(json);
    if (!parsed.success || parsed.data.e * 1000 < this.now()) return null;
    return parsed.data;
  }

  async image(token: string): Promise<Uint8Array | null> {
    const source = this.verify(token);
    if (!source) return null;
    const cacheKey = `${source.i}:${source.v}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    const html = await this.htmlOf(source, await designFontCss(["Figtree"]));
    if (!html) return null;
    const rendered = await this.renderer.render({
      html,
      width: slackPreviewImageWidth,
      height: slackPreviewImageHeight,
    });
    if (this.cache.size >= maxCachedImages) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(cacheKey, rendered.png);
    return rendered.png;
  }

  private async htmlOf(source: TokenPayload, fontCss: string): Promise<string | null> {
    const result = await this.sql.query(
      `SELECT v.manifest, i.title FROM versions v JOIN items i ON i.id = v.item_id
       WHERE v.item_id = $1 AND v.number = $2 AND i.trashed_at IS NULL`,
      [source.i, source.v],
    );
    const row = result.rows[0] ? ManifestRow.parse(result.rows[0]) : null;
    if (!row) return null;
    const manifest = DriveManifest.safeParse(row.manifest);
    if (!manifest.success) return null;
    if (manifest.data.kind === "artifact") {
      const text = await this.sourceOf(manifest.data.content);
      if (text === null) return null;
      if (manifest.data.artifactKind === "html") return htmlPreviewHtml(row.title, text, fontCss);
      if (manifest.data.artifactKind !== "document") return null;
      const content = documentOf(text);
      return content ? documentPreviewHtml(row.title, content, fontCss) : null;
    }
    if (manifest.data.kind !== "page") return null;
    const latest = manifest.data.tabs.document?.at(-1);
    if (!latest || latest.content.type !== "html") return null;
    const text = await this.sourceOf(latest.content.blob);
    return text === null ? null : htmlPreviewHtml(row.title, text, fontCss);
  }

  private async sourceOf(ref: DriveBlobRef): Promise<string | null> {
    if (ref.size > maxIndexedBlobBytes) return null;
    try {
      const stored = await this.blobs.get(ref.sha256);
      if (!stored) return null;
      if (stored.size > maxIndexedBlobBytes) {
        await stored.body.cancel();
        return null;
      }
      return new TextDecoder("utf-8", { fatal: false }).decode(await new Response(stored.body).arrayBuffer());
    } catch {
      return null;
    }
  }
}

function documentOf(source: string): DocumentContent | null {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return null;
  }
  const parsed = DocumentContent.safeParse(json);
  return parsed.success ? parsed.data : null;
}

export function slackPreviewSourceOf(manifest: unknown, itemId: string, version: number): SlackPreviewSource | null {
  const parsed = DriveManifest.safeParse(manifest);
  if (!parsed.success) return null;
  if (parsed.data.kind === "artifact") {
    return parsed.data.artifactKind === "document" || parsed.data.artifactKind === "html" ? { itemId, version } : null;
  }
  if (parsed.data.kind !== "page") return null;
  const latest = parsed.data.tabs.document?.at(-1);
  return latest?.content.type === "html" ? { itemId, version } : null;
}
