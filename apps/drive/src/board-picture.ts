import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { z } from "zod";
import { ScreenKey } from "@polen/shared";
import { brand } from "@polen/shared/brand";

const longSide = 1_600;
const shortSideMin = 560;
const framePad = 48;
const loadTimeoutMs = 20_000;
const imagesTimeoutMs = 8_000;
const maxPictureBytes = 24_000_000;

const Base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);

export const BoardPictureBox = z.object({
  left: z.number().finite(),
  top: z.number().finite(),
  right: z.number().finite(),
  bottom: z.number().finite(),
});
export type BoardPictureBox = z.infer<typeof BoardPictureBox>;

export const BoardPictureRequest = z
  .object({
    page: ScreenKey,
    overview: z.record(z.string(), z.unknown()),
    board: z.object({
      page: ScreenKey,
      name: z.string(),
      rev: z.number().int().nonnegative(),
      items: z.record(z.string(), z.record(z.string(), z.unknown())),
    }),
    images: z.record(z.string().regex(/^[a-f0-9]{32}\.(png|jpg|webp|gif)$/), Base64),
    thumbs: z.record(ScreenKey, Base64),
    box: BoardPictureBox,
    width: z.number().int().min(shortSideMin).max(longSide),
    height: z.number().int().min(shortSideMin).max(longSide),
  })
  .strict()
  .refine(
    (request) =>
      [...Object.values(request.images), ...Object.values(request.thumbs)].reduce(
        (total, value) => total + value.length,
        0,
      ) <=
      (maxPictureBytes * 4) / 3,
  );
export type BoardPictureRequest = z.infer<typeof BoardPictureRequest>;

export function paddedBoardBox([left, top, right, bottom]: readonly number[]): BoardPictureBox {
  return {
    left: (left ?? 0) - framePad,
    top: (top ?? 0) - framePad,
    right: (right ?? 0) + framePad,
    bottom: (bottom ?? 0) + framePad,
  };
}

export function boardPictureSize(box: BoardPictureBox): { width: number; height: number } {
  const width = Math.max(1, box.right - box.left);
  const height = Math.max(1, box.bottom - box.top);
  if (width >= height) {
    return {
      width: longSide,
      height: Math.max(shortSideMin, Math.min(longSide, Math.round((longSide * height) / width))),
    };
  }
  return { width: Math.max(shortSideMin, Math.round((longSide * width) / height)), height: longSide };
}

type ScreenbookHost = {
  viewerForHost(input: {
    cookie: string;
    base: string;
    assets: string;
    home: string;
    head: string;
  }): Promise<{ html: string; beta: boolean }>;
  fileForHost(path: string, asked: string): Promise<{ body: Uint8Array; type: string; cache: string } | null>;
};

const screenbookHostModule = "@arvoreeducacao/screenbook/src/host.js";
let host: Promise<ScreenbookHost> | null = null;

function screenbookHost(): Promise<ScreenbookHost> {
  host ??= import(screenbookHostModule) as Promise<ScreenbookHost>;
  return host;
}

const fontsFolder = fileURLToPath(new URL("../../web/public/screens-viewer-host/", import.meta.url));
const fontFile = /^fonts\/[\w-]+\.woff2$/;
const tokenPattern = /^[A-Za-z0-9_-]{32}$/;

type Prepared = {
  request: BoardPictureRequest;
  images: Map<string, Buffer>;
  thumbs: Map<string, Buffer>;
};

const viewerPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-src 'self'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const imageTypes: [readonly number[], string][] = [
  [[0x89, 0x50, 0x4e, 0x47], "image/png"],
  [[0xff, 0xd8, 0xff], "image/jpeg"],
  [[0x47, 0x49, 0x46, 0x38], "image/gif"],
];

function pictureType(bytes: Buffer): string | null {
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return imageTypes.find(([signature]) => signature.every((byte, index) => bytes[index] === byte))?.[1] ?? null;
}

function send(response: ServerResponse, status: number, body: string | Uint8Array, type: string): void {
  response.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...(type.startsWith("text/html") ? { "content-security-policy": viewerPolicy } : {}),
  });
  response.end(body);
}

const json = (response: ServerResponse, status: number, value: unknown) =>
  send(response, status, JSON.stringify(value), "application/json; charset=utf-8");

export class BoardPictureHost {
  private listening: Promise<string> | null = null;
  private readonly prepared = new Map<string, Prepared>();

  origin(): Promise<string> {
    this.listening ??= new Promise<string>((resolve, reject) => {
      const server = createServer((request, response) => {
        this.answer(request, response).catch(() => {
          if (!response.headersSent) json(response, 500, { error: "failed" });
          else response.end();
        });
      });
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.unref();
        resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      });
    }).catch((error: unknown) => {
      this.listening = null;
      throw error;
    });
    return this.listening;
  }

  async open(request: BoardPictureRequest): Promise<{ url: string; origin: string; close: () => void }> {
    const origin = await this.origin();
    const token = randomBytes(24).toString("base64url");
    const decode = (entries: Record<string, string>) =>
      new Map(Object.entries(entries).map(([key, value]) => [key, Buffer.from(value, "base64")]));
    this.prepared.set(token, { request, images: decode(request.images), thumbs: decode(request.thumbs) });
    return {
      origin,
      url: `${origin}/b/${token}/?page=${encodeURIComponent(request.page)}`,
      close: () => {
        this.prepared.delete(token);
      },
    };
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== "GET" && request.method !== "HEAD") return json(response, 405, { error: "read_only" });
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const path = decodeURIComponent(url.pathname);
    if (path.startsWith("/host/")) return this.font(response, path.slice("/host/".length));
    const match = /^\/b\/([^/]+)\/(.*)$/.exec(path);
    const prepared = match?.[1] && tokenPattern.test(match[1]) ? this.prepared.get(match[1]) : undefined;
    if (!match || !prepared) return json(response, 404, { error: "not_found" });
    const token = match[1] ?? "";
    const rest = match[2] ?? "";
    if (rest === "" || rest === "index.html") {
      const { html } = await (
        await screenbookHost()
      ).viewerForHost({
        cookie: "",
        base: `/b/${token}`,
        assets: `/b/${token}/assets`,
        home: "/",
        head: '  <link rel="stylesheet" href="/host/fonts.css">\n',
      });
      return send(response, 200, html, "text/html; charset=utf-8");
    }
    if (rest.startsWith("assets/")) {
      const found = await (
        await screenbookHost()
      ).fileForHost(rest.slice("assets/".length), url.searchParams.get("v") ?? "");
      if (!found) return json(response, 404, { error: "not_found" });
      return send(response, 200, new Uint8Array(found.body), found.type);
    }
    if (rest.startsWith("api/")) return this.api(response, prepared, rest.slice("api/".length));
    return json(response, 404, { error: "not_found" });
  }

  private api(response: ServerResponse, prepared: Prepared, route: string): void {
    const { request } = prepared;
    if (route === "me") {
      return json(response, 200, {
        auth: true,
        user: { login: "assistant", name: brand.name, avatar: null },
        ai: false,
      });
    }
    if (route === "overview") return json(response, 200, request.overview);
    if (route === "focus") return json(response, 200, { proposal: null });
    if (route === "people") return json(response, 200, []);
    if (route === `boards/${request.page}`) return json(response, 200, request.board);
    const image = /^boards\/[^/]+\/images\/([\w.-]+)$/.exec(route)?.[1];
    if (image) return this.picture(response, prepared.images.get(image));
    const thumb = /^screens\/([a-z0-9][a-z0-9-]*)\/v\d+\.thumb\.webp$/.exec(route)?.[1];
    if (thumb) return this.picture(response, prepared.thumbs.get(thumb));
    return json(response, 404, { error: "not_found" });
  }

  private picture(response: ServerResponse, bytes: Buffer | undefined): void {
    const type = bytes ? pictureType(bytes) : null;
    if (!bytes || !type) return json(response, 404, { error: "not_found" });
    return send(response, 200, bytes, type);
  }

  private async font(response: ServerResponse, file: string): Promise<void> {
    if (file !== "fonts.css" && !fontFile.test(file)) return json(response, 404, { error: "not_found" });
    const body = await readFile(`${fontsFolder}${file}`).catch(() => null);
    if (!body) return json(response, 404, { error: "not_found" });
    return send(response, 200, body, file.endsWith(".css") ? "text/css; charset=utf-8" : "font/woff2");
  }
}

export const boardPictureHost = new BoardPictureHost();

export function allowedBoardRequest(url: string, origin: string): boolean {
  return url.startsWith("data:") || url.startsWith("blob:") || url.startsWith(`${origin}/`);
}

const viewOnlyCss = `
body > :not(#viewport) { display: none !important; }
#viewport { position: fixed !important; inset: 0 !important; margin: 0 !important; }
#viewport > :not(#world):not(#edges) { display: none !important; }
#board .bd-overlay, #cursors, .flow-pill, .proto-links { display: none !important; }
`;

const lightTheme = `try {
  localStorage.setItem("screenbook.theme", "light");
  localStorage.setItem("screenbook.name", ${JSON.stringify(brand.name)});
} catch {}`;

const framed = (box: BoardPictureBox) => `new Promise((resolve) => {
  document.addEventListener("screenbook-shot-ready", () => resolve(true), { once: true });
  document.dispatchEvent(new CustomEvent("screenbook-shot", { detail: ${JSON.stringify(box)} }));
})`;

const imagesDone = `[...document.querySelectorAll("#viewport img")].every((image) => image.complete)`;

export async function shootBoardPage(page: Page, url: string, request: BoardPictureRequest): Promise<Uint8Array> {
  await page.addInitScript({ content: lightTheme });
  await page.goto(url, { waitUntil: "load", timeout: loadTimeoutMs });
  await page.waitForSelector(`#board[data-loaded="${request.page}"]`, { state: "attached", timeout: loadTimeoutMs });
  await page.addStyleTag({ content: viewOnlyCss });
  await page.evaluate(framed(request.box));
  await page.waitForFunction(imagesDone, null, { timeout: imagesTimeoutMs }).catch(() => null);
  await page.evaluate("document.fonts ? document.fonts.ready.then(() => true) : true").catch(() => null);
  return new Uint8Array(await page.screenshot({ type: "png" }));
}
