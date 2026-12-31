import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Browser, BrowserContext, Route } from "playwright-core";
import { BoardPictureRequest, allowedBoardRequest, boardPictureHost, shootBoardPage } from "./board-picture.ts";

export const shotScale = 2;
export const thumbWidth = 640;
export const maxRenderHtmlChars = 20_000_000;
export const maxRenderPngBytes = 24_000_000;
const renderTimeoutMs = 20_000;
const fontsTimeoutMs = 5_000;

export const RenderRequest = z
  .object({
    html: z.string().min(1).max(maxRenderHtmlChars),
    width: z.number().int().min(120).max(4_000),
    height: z.number().int().min(120).max(20_000),
    fullPage: z.boolean().default(false),
    pictureWidths: z.array(z.number().int().min(64).max(4_000)).max(4).default([]),
  })
  .strict();
export type RenderRequest = z.input<typeof RenderRequest>;

export type Rendered = {
  png: Uint8Array;
  thumb: Uint8Array;
  fontsMissing: string[];
  fontsLocal?: string[];
  pictures?: Record<number, Uint8Array>;
};

export const InspectRequest = z
  .object({
    html: z.string().min(1).max(maxRenderHtmlChars),
    width: z.number().int().min(120).max(4_000),
    height: z.number().int().min(120).max(20_000),
    el: z.string().min(1).max(300).nullable().default(null),
  })
  .strict();
export type InspectRequest = z.input<typeof InspectRequest>;
export const Inspected = z.record(z.string(), z.unknown());
export type Inspected = z.infer<typeof Inspected>;

export interface ScreenRenderer {
  render(request: RenderRequest): Promise<Rendered>;
  thumbnail(png: Uint8Array): Promise<Uint8Array>;
  inspect(request: InspectRequest): Promise<Inspected>;
  board?(request: BoardPictureRequest): Promise<Uint8Array>;
  close(): Promise<void>;
}

const readPageSource = readFileSync(new URL("./screen-inspect/read-page.txt", import.meta.url), "utf8");

export class RenderFailure extends Error {}

function checkedRequest(input: RenderRequest): z.output<typeof RenderRequest> {
  const checked = RenderRequest.safeParse(input);
  if (!checked.success) throw new RenderFailure("the screen is too large to draw, or its size is out of range");
  return checked.data;
}

const screenPolicy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https:",
  "font-src https: data:",
  "img-src https: data: blob:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const policyTag = `<meta http-equiv="Content-Security-Policy" content="${screenPolicy}">`;

export function lockedDown(html: string): string {
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (tag) => `${tag}${policyTag}`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (tag) => `${tag}<head>${policyTag}</head>`);
  return `<!doctype html><html><head>${policyTag}</head><body>${html}</body></html>`;
}

const fetchedKinds = new Set(["stylesheet", "font", "image"]);

export function allowedRequest(url: string, kind: string): boolean {
  if (url.startsWith("data:") || url.startsWith("blob:")) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && fetchedKinds.has(kind);
}

const launchArgs = [
  "--disable-dev-shm-usage",
  "--disable-background-networking",
  "--disable-extensions",
  "--disable-sync",
  "--no-first-run",
  "--mute-audio",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];

const genericFonts = [
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "emoji",
  "math",
  "fangsong",
  "-apple-system",
  "blinkmacsystemfont",
];

const fontsNotLoaded = `(() => {
  const unquote = (name) => name.trim().replace(/^["']|["']$/g, "");
  const loaded = new Set([...document.fonts].filter((face) => face.status === "loaded").map((face) => unquote(face.family).toLowerCase()));
  const missing = new Set();
  for (const node of document.body ? document.body.getElementsByTagName("*") : []) {
    if (!(node.offsetWidth || node.offsetHeight)) continue;
    if (![...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim())) continue;
    const first = unquote(getComputedStyle(node).fontFamily.split(",")[0] || "");
    if (first && !loaded.has(first.toLowerCase())) missing.add(first);
  }
  return [...missing].slice(0, 32);
})()`;

const generic = new Set(genericFonts);

const waitForFonts = (ms: number) =>
  `Promise.race([document.fonts.ready.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), ${ms}))])`;

const encodeThumb = (source: string, target: number) => `(async () => {
  const image = new Image();
  image.src = ${JSON.stringify(source)};
  await image.decode();
  const width = Math.min(${target}, image.naturalWidth);
  const height = Math.max(1, Math.round((image.naturalHeight * width) / image.naturalWidth));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return canvas.toDataURL("image/webp", 0.82);
})()`;

const FontList = z.array(z.string().max(200)).max(32);
const WebpUrl = z.string().regex(/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/);

function slots(limit: number) {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (busy >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    busy += 1;
    try {
      return await work();
    } finally {
      busy -= 1;
      waiting.shift()?.();
    }
  };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RenderFailure("render timed out")), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export type ChromiumOptions = { executablePath?: string; concurrency?: number };

export function chromiumRenderer(options: ChromiumOptions = {}): ScreenRenderer {
  let browser: Promise<Browser> | null = null;
  const run = slots(Math.max(1, options.concurrency ?? 2));

  const open = (): Promise<Browser> => {
    browser ??= import("playwright-core")
      .then(({ chromium }) =>
        chromium.launch({
          args: launchArgs,
          ...(options.executablePath ? { executablePath: options.executablePath } : {}),
        }),
      )
      .then((started) => {
        started.on("disconnected", () => {
          browser = null;
        });
        return started;
      })
      .catch((error: unknown) => {
        browser = null;
        throw new RenderFailure(`could not start Chromium: ${String(error).split("\n")[0]}`);
      });
    return browser;
  };

  const context = async (width: number, height: number, scale: number): Promise<BrowserContext> => {
    const created = await (
      await open()
    ).newContext({
      viewport: { width, height },
      deviceScaleFactor: scale,
      colorScheme: "light",
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    await created.route("**/*", (route: Route) =>
      allowedRequest(route.request().url(), route.request().resourceType()) ? route.continue() : route.abort(),
    );
    return created;
  };

  const thumbnail = async (png: Uint8Array, width: number = thumbWidth): Promise<Uint8Array> => {
    const page = await (await context(64, 64, 1)).newPage();
    try {
      const encoded = WebpUrl.safeParse(
        await page.evaluate(encodeThumb(`data:image/png;base64,${Buffer.from(png).toString("base64")}`, width)),
      );
      if (!encoded.success) throw new RenderFailure("could not make the thumbnail");
      return new Uint8Array(Buffer.from(encoded.data.replace(/^data:image\/webp;base64,/, ""), "base64"));
    } finally {
      await page.context().close();
    }
  };

  return {
    render: (input) =>
      run(() =>
        withTimeout(
          (async () => {
            const request = checkedRequest(input);
            const page = await (await context(request.width, request.height, shotScale)).newPage();
            try {
              await page.setContent(lockedDown(request.html), { waitUntil: "load", timeout: renderTimeoutMs });
              await page.evaluate(waitForFonts(fontsTimeoutMs)).catch(() => null);
              const fonts = FontList.safeParse(await page.evaluate(fontsNotLoaded).catch(() => []));
              const fontsLocal = fonts.success ? fonts.data : [];
              const fontsMissing = fontsLocal.filter((name) => !generic.has(name.toLowerCase())).slice(0, 12);
              const png = new Uint8Array(await page.screenshot({ type: "png", fullPage: request.fullPage }));
              const pictures: Record<number, Uint8Array> = {};
              for (const width of request.pictureWidths) pictures[width] = await thumbnail(png, width);
              return { png, thumb: await thumbnail(png), fontsMissing, fontsLocal, pictures };
            } finally {
              await page.context().close();
            }
          })(),
          renderTimeoutMs + fontsTimeoutMs + 10_000,
        ),
      ),
    thumbnail: (png) => run(() => withTimeout(thumbnail(png), renderTimeoutMs)),
    inspect: (input) =>
      run(() =>
        withTimeout(
          (async () => {
            const checked = InspectRequest.safeParse(input);
            if (!checked.success)
              throw new RenderFailure("the screen is too large to inspect, or its size is out of range");
            const request = checked.data;
            const page = await (await context(request.width, request.height, 1)).newPage();
            try {
              await page.setContent(lockedDown(request.html), { waitUntil: "load", timeout: renderTimeoutMs });
              await page.evaluate(waitForFonts(fontsTimeoutMs)).catch(() => null);
              const found = Inspected.safeParse(
                await page.evaluate(`(${readPageSource})(${JSON.stringify(request.el)})`),
              );
              if (!found.success) throw new RenderFailure("could not measure the screen");
              return found.data;
            } finally {
              await page.context().close();
            }
          })(),
          renderTimeoutMs + fontsTimeoutMs + 10_000,
        ),
      ),
    board: (input) =>
      run(() =>
        withTimeout(
          (async () => {
            const checked = BoardPictureRequest.safeParse(input);
            if (!checked.success) throw new RenderFailure("the board is too large to draw");
            const request = checked.data;
            const opened = await boardPictureHost.open(request);
            const created = await (
              await open()
            ).newContext({
              viewport: { width: request.width, height: request.height },
              deviceScaleFactor: 1,
              colorScheme: "light",
              serviceWorkers: "block",
              acceptDownloads: false,
            });
            try {
              await created.route("**/*", (route: Route) =>
                allowedBoardRequest(route.request().url(), opened.origin) ? route.continue() : route.abort(),
              );
              return await shootBoardPage(await created.newPage(), opened.url, request);
            } finally {
              opened.close();
              await created.close();
            }
          })(),
          renderTimeoutMs * 2 + fontsTimeoutMs + 10_000,
        ),
      ),
    close: async () => {
      const started = browser;
      browser = null;
      if (started) await (await started.catch(() => null))?.close();
    },
  };
}

const Base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
const RenderedBody = z.object({
  png: Base64,
  thumb: Base64,
  fontsMissing: z.array(z.string().max(200)).max(12),
  fontsLocal: z.array(z.string().max(200)).max(32).default([]),
  pictures: z.record(z.string().regex(/^\d{2,4}$/), Base64).default({}),
});
const ThumbBody = z.object({ thumb: Base64 });
const PictureBody = z.object({ png: Base64 });

export function remoteRenderer(baseUrl: string, fetchImpl: typeof fetch = fetch): ScreenRenderer {
  const origin = new URL(baseUrl).origin;
  const post = async <T>(path: string, payload: unknown, schema: z.ZodType<T>): Promise<T> => {
    let response: Response;
    try {
      response = await fetchImpl(`${origin}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(renderTimeoutMs + fontsTimeoutMs + 20_000),
      });
    } catch {
      throw new RenderFailure("the renderer did not answer");
    }
    if (!response.ok) throw new RenderFailure(`the renderer answered ${response.status}`);
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new RenderFailure("the renderer answered something else");
    return parsed.data;
  };
  const bytes = (value: string) => new Uint8Array(Buffer.from(value, "base64"));
  return {
    render: async (request) => {
      const { pictureWidths, ...plain } = checkedRequest(request);
      const done = await post("/render", pictureWidths.length > 0 ? { ...plain, pictureWidths } : plain, RenderedBody);
      const pictures: Record<number, Uint8Array> = {};
      for (const [width, value] of Object.entries(done.pictures)) pictures[Number(width)] = bytes(value);
      const { fontsMissing, fontsLocal } = done;
      return { png: bytes(done.png), thumb: bytes(done.thumb), fontsMissing, fontsLocal, pictures };
    },
    thumbnail: async (png) =>
      bytes((await post("/thumbnail", { png: Buffer.from(png).toString("base64") }, ThumbBody)).thumb),
    inspect: async (request) => {
      const checked = InspectRequest.safeParse(request);
      if (!checked.success) throw new RenderFailure("the screen is too large to inspect, or its size is out of range");
      return post("/inspect", checked.data, Inspected);
    },
    board: async (request) => {
      const checked = BoardPictureRequest.safeParse(request);
      if (!checked.success) throw new RenderFailure("the board is too large to draw");
      return bytes((await post("/board", checked.data, PictureBody)).png);
    },
    close: async () => {},
  };
}
