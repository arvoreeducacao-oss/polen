import { createHash } from "node:crypto";
import { htmlDeckSlideCss } from "@polen/shared";
import { deckFrameCacheControl, deckFramePolicy, deckFrameRuntime } from "@polen/shared/deck-frame";
import { describe, expect, it } from "vitest";
import { deckFramePage, deckFrameRoutes } from "./frame-page.ts";

describe("deck frame", () => {
  it("runs only its own script, in a sandbox with no network and no same origin", () => {
    const policy = deckFramePolicy("abc123");
    expect(policy).toContain("script-src 'sha256-abc123'");
    expect(policy).not.toContain("unsafe-inline' 'sha256");
    expect(policy.split("; ").find((part) => part.startsWith("script-src"))).toBe("script-src 'sha256-abc123'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("img-src data: blob:");
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toMatch(/sandbox allow-scripts$/);
    expect(policy).not.toContain("allow-same-origin");
  });

  it("serves a page whose only script matches the hash in its policy", async () => {
    const response = deckFramePage();
    const policy = response.headers.get("content-security-policy") ?? "";
    const hash = /'sha256-([A-Za-z0-9+/=]+)'/.exec(policy)?.[1];
    const html = await response.text();
    expect(html.match(/<script/g)).toHaveLength(1);
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    expect(script).toBe(deckFrameRuntime);
    expect(hash).toBe(createHash("sha256").update(script).digest("base64"));
    expect(html).toContain('<div id="polen-stage"><div id="polen-viewport"></div><div id="polen-badges"></div></div>');
    const slideBox = html.indexOf(htmlDeckSlideCss);
    expect(slideBox).toBeGreaterThan(-1);
    expect(slideBox).toBeLessThan(html.indexOf('<style id="polen-theme"></style>'));
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves the same page every time, so the browser can cache it for the frames of one canvas", async () => {
    const first = deckFramePage();
    const second = deckFramePage();
    expect(second.headers.get("content-security-policy")).toBe(first.headers.get("content-security-policy"));
    expect(await second.text()).toBe(await first.text());
    expect(first.headers.get("cache-control")).toBe(deckFrameCacheControl);
    expect(deckFrameCacheControl).toMatch(/^private, max-age=\d+$/);
  });

  it("has a runtime that parses and talks only to its parent", () => {
    expect(() => new Function(deckFrameRuntime)).not.toThrow();
    expect(deckFrameRuntime).toContain("if (event.source !== parent) return;");
    expect(deckFrameRuntime).toContain('parent.postMessage(message, "*")');
    expect(deckFrameRuntime).toContain('"script,iframe,frame,frameset,object,embed,base,meta,link,form,portal"');
    expect(deckFrameRuntime).toContain("width: 1920, height: 1080");
    expect(deckFrameRuntime).toContain("const sizeLimits = { min: 120, max: 8000 };");
    expect(deckFrameRuntime).toContain("const maxLayers = 400;");
    expect(deckFrameRuntime).toContain("const maxProbedNodes = 200;");
    expect(deckFrameRuntime).toContain("html: html.slice(0, 4000)");
  });

  it("says when a slide is painted only after its pictures and fonts are ready, and does not wait for ever", () => {
    expect(deckFrameRuntime).toContain('querySelectorAll("img"), (image) => image.decode()');
    expect(deckFrameRuntime).toContain("state.fontsReady = Promise.all([state.fontsReady, loadFonts(");
    expect(deckFrameRuntime).toContain("ready: Promise.all([...pictures, ...clips, state.fontsReady, drawing])");
    expect(deckFrameRuntime).toContain("Promise.race([ready, enough])");
    expect(deckFrameRuntime).toContain("setTimeout(resolve, draws ? firstPaintWait : maxPictureWait)");
    expect(deckFrameRuntime).toContain('type: "polen:deck:painted"');
  });

  it("gives every slide the frame class and keeps links and hints out of the saved HTML", () => {
    expect(deckFrameRuntime).toContain('section.className = "polen-slide polen-frame moss-slide moss-frame";');
    expect(deckFrameRuntime).toContain('node.removeAttribute("data-polen-hint");');
    expect(deckFrameRuntime).toContain("const linkPattern = /^[A-Za-z0-9_-]{1,64}$/;");
    expect(deckFrameRuntime).toContain('send({ type: "polen:deck:click", link });');
    expect(deckFrameRuntime).toContain('send({ type: "polen:deck:wheel"');
  });

  it("reads the old message names from a page that still sends them and keeps the old step attribute in step", () => {
    expect(deckFrameRuntime).toContain('"moss:"');
    expect(deckFrameRuntime).toContain('node.setAttribute("data-moss-step", phase);');
    expect(deckFrameRuntime).toContain('node.setAttribute("data-polen-step", phase);');
    expect(deckFrameRuntime).toContain("(?:polen|moss)-file:");
  });

  it("scrolls a long screen and opens a sheet over the one before only while a prototype plays", async () => {
    expect(deckFrameRuntime).toContain('state.under = Array.isArray(message.under) && message.mode === "present"');
    expect(deckFrameRuntime).toContain("/^rgba\\(.*,\\s*([\\d.]+)\\)$|\\/\\s*([\\d.]+)\\)$/");
    expect(deckFrameRuntime).toContain('send({ type: "polen:deck:close" });');
    const html = await deckFramePage().text();
    expect(html).toContain(".polen-layer.polen-scrolls{overflow-y:auto");
    expect(html).toContain(".polen-layer.polen-scrolls [data-fixed]{position:fixed!important}");
  });

  it("holds the slide at the moment of a clock, moving on only while the clock runs", () => {
    expect(deckFrameRuntime).toContain("state.clock = readClock(message.clock);");
    expect(deckFrameRuntime).toContain("animation.currentTime = clock.at;");
    expect(deckFrameRuntime).toContain("if (clock.running && clock.at < end) animation.play();");
    expect(deckFrameRuntime).toContain("drawing.setCurrentTime(clock.at / 1000);");
    expect(deckFrameRuntime).toContain("if (state.motion) state.motion.counts.restore();");
  });

  it("keeps the scene on screen until the next one is painted, so a video never blinks between two", async () => {
    expect(deckFrameRuntime).toContain("if (holds) hold(previous, next, index, message.transition);");
    expect(deckFrameRuntime).toContain("viewport.replaceChildren(previous, next);");
    expect(deckFrameRuntime).toContain("setTimeout(resolve, maxHold)");
    expect(await deckFramePage().text()).toContain(".polen-waiting{opacity:0!important}");
    expect(deckFrameRuntime).toContain("!paintHere && !recorded && takesTime(");
  });

  it("styles linked pieces as clickable only while presenting", async () => {
    const html = await deckFramePage().text();
    expect(html).toContain(".polen-present [data-link]{cursor:pointer}");
    expect(html).toContain("[data-polen-hint]{");
  });

  it("answers at the root of its route", async () => {
    const response = await deckFrameRoutes().request("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("draws the scenes of a video in a worker that has no page and no network", () => {
    expect(deckFrameRuntime).toContain("new Worker(art.address)");
    expect(deckFrameRuntime).not.toContain("eval(");
    expect(deckFramePolicy("abc123")).toContain("worker-src blob:");
    expect(deckFramePolicy("abc123")).toContain("connect-src 'none'");
    expect(deckFrameRuntime).toContain("if (canvas) canvas.remove();");
  });
});
