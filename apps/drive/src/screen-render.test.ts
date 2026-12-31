import { describe, expect, it } from "vitest";
import { renderServerApp } from "./render-server.ts";
import {
  allowedRequest,
  chromiumRenderer,
  lockedDown,
  remoteRenderer,
  type RenderRequest,
  type ScreenRenderer,
} from "./screen-render.ts";

const bytesOf = (value: string) => new TextEncoder().encode(value);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const echo: ScreenRenderer = {
  render: async (request: RenderRequest) => ({
    png: bytesOf(`png ${request.width}x${request.height}`),
    thumb: bytesOf("thumb"),
    fontsMissing: ["Averta"],
    fontsLocal: ["Averta", "system-ui"],
  }),
  thumbnail: async (png) => bytesOf(`thumb of ${text(png)}`),
  inspect: async (request) => ({ el: request.el ?? null, width: request.width }),
  close: async () => {},
};

describe("drawing a screen without a browser", () => {
  it("locks the page down before any of its own markup runs", () => {
    const policy = 'http-equiv="Content-Security-Policy"';
    expect(lockedDown('<html><head><script>fetch("/x")</script></head><body></body></html>')).toMatch(
      new RegExp(`^<html><head><meta ${policy}[^>]*connect-src 'none'[^>]*><script>`),
    );
    expect(lockedDown("<html lang=en><body>Hi</body></html>")).toContain(`<html lang=en><head><meta ${policy}`);
    expect(lockedDown("<main>Bare</main>")).toMatch(/^<!doctype html><html><head><meta [^>]*><\/head><body><main>/);
  });

  it("lets only styles, fonts and images come from the web", () => {
    expect(allowedRequest("https://fonts.googleapis.com/css2?family=Inter", "stylesheet")).toBe(true);
    expect(allowedRequest("https://fonts.gstatic.com/inter.woff2", "font")).toBe(true);
    expect(allowedRequest("data:image/png;base64,AAAA", "image")).toBe(true);
    expect(allowedRequest("https://tracker.example.com/beacon", "fetch")).toBe(false);
    expect(allowedRequest("https://cdn.example.com/app.js", "script")).toBe(false);
    expect(allowedRequest("http://169.254.169.254/latest/meta-data", "image")).toBe(false);
    expect(allowedRequest("file:///etc/passwd", "image")).toBe(false);
    expect(allowedRequest("https://evil.example.com/frame", "document")).toBe(false);
  });

  it("serves the renderer over HTTP and reads it back on the Drive's side", async () => {
    const app = renderServerApp(echo);
    const remote = remoteRenderer("http://render.test", (input, init) =>
      Promise.resolve(app.request(String(input), init)),
    );
    const done = await remote.render({ html: "<main>Hi</main>", width: 375, height: 812 });
    expect(text(done.png)).toBe("png 375x812");
    expect(text(done.thumb)).toBe("thumb");
    expect(done.fontsMissing).toEqual(["Averta"]);
    expect(done.fontsLocal).toEqual(["Averta", "system-ui"]);
    expect(text(await remote.thumbnail(bytesOf("png")))).toBe("thumb of png");
    expect(await remote.inspect({ html: '<main data-el="hi">Hi</main>', width: 375, height: 812, el: "hi" })).toEqual({
      el: "hi",
      width: 375,
    });

    const refused = await app.request("http://render.test/render", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ html: "<main>Hi</main>", width: 10, height: 10 }),
    });
    expect(refused.status).toBe(400);
    expect((await app.request("http://render.test/anything")).status).toBe(404);
  });

  it("reports a renderer that fails as a render failure", async () => {
    const broken = renderServerApp({ ...echo, render: () => Promise.reject(new Error("crashed")) });
    const remote = remoteRenderer("http://render.test", (input, init) =>
      Promise.resolve(broken.request(String(input), init)),
    );
    await expect(remote.render({ html: "<main>Hi</main>", width: 375, height: 812 })).rejects.toThrow("502");
  });

  it.runIf(process.env.POLEN_TEST_CHROMIUM)(
    "draws a real page with Chromium, without reaching the network",
    async () => {
      const chromium = chromiumRenderer({ executablePath: process.env.POLEN_TEST_CHROMIUM ?? "" });
      try {
        const done = await chromium.render({
          html: `<html><head><style>body{margin:0;background:#0a7}</style></head><body><main id="m">Hi</main><script>fetch("https://example.com").catch(()=>document.getElementById("m").textContent="blocked")</script></body></html>`,
          width: 320,
          height: 200,
        });
        expect(Array.from(done.png.subarray(1, 4))).toEqual([80, 78, 71]);
        expect(text(done.thumb.subarray(8, 12))).toBe("WEBP");
        const measured = await chromium.inspect({
          html: '<html><head><style>:root{--ink:#123456}main{color:var(--ink)}</style></head><body><main data-el="m">Hi</main></body></html>',
          width: 320,
          height: 200,
        });
        expect(measured.pieces).toEqual([expect.objectContaining({ piece: "m", text: "Hi" })]);
        expect(measured.tokens).toMatchObject({ "--ink": expect.any(String) });
        const fonts = await chromium.render({
          html: "<html><head><style>p{font-family:Georgia,serif}b{font-family:system-ui}</style></head><body><p>Hi</p><b>Hi</b></body></html>",
          width: 320,
          height: 200,
        });
        expect(fonts.fontsMissing).toEqual(["Georgia"]);
        expect(fonts.fontsLocal).toEqual(["Georgia", "system-ui"]);
      } finally {
        await chromium.close();
      }
    },
  );
});
