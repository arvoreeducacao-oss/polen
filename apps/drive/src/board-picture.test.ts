import { describe, expect, it } from "vitest";
import {
  BoardPictureHost,
  allowedBoardRequest,
  boardPictureSize,
  paddedBoardBox,
  type BoardPictureRequest,
} from "./board-picture.ts";
import { chromiumRenderer } from "./screen-render.ts";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const imageFile = `${"a".repeat(32)}.png`;

const request: BoardPictureRequest = {
  page: "ideas",
  overview: {
    project: { name: "Storefront", sections: [], pages: [{ id: "ideas", name: "Ideas", kind: "board", sections: [] }] },
    screens: [],
    archived: [],
    proposals: [],
    flows: [],
    pending: [],
    waiting: [],
    comments: {},
    annotations: {},
    notes: [],
    parts: [],
    components: [],
    outdated: {},
    shares: [],
    stickies: [],
  },
  board: {
    page: "ideas",
    name: "Ideas",
    rev: 2,
    items: {
      a: { id: "a", type: "sticky", x: 0, y: 0, w: 200, h: 200, z: 1, text: "Pay faster", color: "pink" },
      b: { id: "b", type: "image", x: 260, y: 0, w: 120, h: 80, z: 2, src: imageFile, text: "Receipt" },
    },
  },
  images: { [imageFile]: png.toString("base64") },
  thumbs: { cart: png.toString("base64") },
  box: paddedBoardBox([0, 0, 380, 200]),
  width: 1_600,
  height: 1_026,
};

describe("the board picture page", () => {
  it("frames the board with a margin at a long side of 1600", () => {
    expect(paddedBoardBox([0, 0, 380, 200])).toEqual({ left: -48, top: -48, right: 428, bottom: 248 });
    expect(boardPictureSize({ left: 0, top: 0, right: 1_000, bottom: 500 })).toEqual({ width: 1_600, height: 800 });
    expect(boardPictureSize({ left: 0, top: 0, right: 100, bottom: 1_000 })).toEqual({ width: 560, height: 1_600 });
  });

  it("serves the viewer, its files and a read-only copy of one board, only on this machine and only once", async () => {
    const host = new BoardPictureHost();
    const opened = await host.open(request);
    expect(new URL(opened.origin).hostname).toBe("127.0.0.1");
    const base = opened.url.replace(/\/\?page=ideas$/, "");
    const page = await fetch(opened.url);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    const html = await page.text();
    expect(html).toContain(`<meta name="screenbook-base" content="${new URL(base).pathname}">`);
    expect(html).toContain('href="/host/fonts.css"');
    const script = /src="([^"]+app\.js[^"]*)"/.exec(html)?.[1] ?? "";
    expect((await fetch(new URL(script, opened.origin))).headers.get("content-type")).toContain("text/javascript");

    expect(await (await fetch(`${base}/api/boards/ideas`)).json()).toMatchObject({ page: "ideas", rev: 2 });
    expect(await (await fetch(`${base}/api/overview?handle=x`)).json()).toMatchObject({
      project: { name: "Storefront" },
    });
    expect((await fetch(`${base}/api/me`)).status).toBe(200);
    const image = await fetch(`${base}/api/boards/ideas/images/${imageFile}`);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect((await fetch(`${base}/api/screens/cart/v3.thumb.webp`)).headers.get("content-type")).toBe("image/png");
    expect((await fetch(`${base}/api/screens/other/v1.thumb.webp`)).status).toBe(404);
    expect((await fetch(`${base}/api/comments`, { method: "POST", body: "{}" })).status).toBe(405);
    expect((await fetch(`${opened.origin}/host/../package.json`)).status).toBe(404);

    opened.close();
    expect((await fetch(`${base}/api/boards/ideas`)).status).toBe(404);
  });

  it("lets the browser reach only that page and inline data", () => {
    expect(allowedBoardRequest("http://127.0.0.1:4100/b/x/assets/app.js", "http://127.0.0.1:4100")).toBe(true);
    expect(allowedBoardRequest("data:image/png;base64,AAAA", "http://127.0.0.1:4100")).toBe(true);
    expect(allowedBoardRequest("http://127.0.0.1:4101/", "http://127.0.0.1:4100")).toBe(false);
    expect(allowedBoardRequest("https://fonts.googleapis.com/css2", "http://127.0.0.1:4100")).toBe(false);
  });

  it.runIf(process.env.POLEN_TEST_CHROMIUM)(
    "draws the board the way the viewer shows it",
    async () => {
      const chromium = chromiumRenderer({ executablePath: process.env.POLEN_TEST_CHROMIUM ?? "" });
      try {
        const picture = Buffer.from((await chromium.board?.(request)) ?? new Uint8Array());
        expect(picture.subarray(1, 4).toString("latin1")).toBe("PNG");
        expect(picture.readUInt32BE(16)).toBe(1_600);
        expect(picture.readUInt32BE(20)).toBe(1_026);
      } finally {
        await chromium.close();
      }
    },
    60_000,
  );
});
