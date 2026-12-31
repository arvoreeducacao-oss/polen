import { Video } from "@polen/shared";
import { expect, it } from "vitest";
import { videoPage } from "./video-page.ts";

const video = Video.parse({
  schemaVersion: 1,
  format: "portrait",
  css: ".polen-slide{background:url(polen-file:file_0123456789abcdef)}",
  scenes: [
    { id: "s_open0001", name: "Opening", seconds: 2.5, html: "<h1>Northwind</h1><script>steal()</script>" },
    { id: "s_grow0001", name: "Growth", seconds: 3, html: "<p></script>1,200 orders</p>", transition: "fade" },
  ],
});

it("is a page the recorder can film: its size, its length, its pictures and its fonts by file", () => {
  const page = videoPage(video, new Map([["file_0123456789abcdef", "images/file_0123456789abcdef"]]), [
    { family: "Figtree", weight: "300 900", style: "normal", path: "fonts/1" },
  ]);
  expect(page).toContain('data-seconds="5.5" data-width="1080" data-height="1920" data-joins="');
  expect(page).toContain('@font-face{font-family:"Figtree";font-style:normal;font-weight:300 900;src:url(fonts/1)}');
  expect(page).toContain('<img src="images/file_0123456789abcdef" data-picture="file_0123456789abcdef" alt="">');
  expect(page).not.toContain("polen-file:");
});

it("starts each scene at its time, with the transition of the scene", () => {
  const page = videoPage(video, new Map(), []);
  const plan = /\)\((\{"render".*\})\)<\/script>/s.exec(page)?.[1] ?? "";
  const { moments } = JSON.parse(plan) as { moments: { at: number; show: { index: number; transition: unknown } }[] };
  expect(moments.map(({ at, show }) => [at, show.index])).toEqual([
    [0, 0],
    [2500, 1],
  ]);
  expect(moments[0]?.show.transition).toBeNull();
  expect(moments[1]?.show.transition).toEqual({ name: "fade", direction: "forward" });
});

it("never lets the text of a scene close the script", () => {
  const page = videoPage(video, new Map(), []);
  expect(page).not.toContain("</script>1,200");
});

it("carries the drawing of the scenes only when a scene draws", () => {
  expect(videoPage(video, new Map(), [])).not.toContain("window.polenPaint = ");
  const drawn = Video.parse({
    ...video,
    code: 'const mark = "</script>";',
    scenes: [{ id: "s_dots0001", name: "Dots", seconds: 2, html: "", draw: "ctx.fillRect(0, 0, 9, 9);" }],
  });
  const page = videoPage(drawn, new Map(), []);
  expect(page).toContain("window.polenPaint = ");
  expect(page).toContain("ctx.fillRect(0, 0, 9, 9);");
  expect(page).not.toContain('"</script>"');
  expect(page).toContain('"places":[{"draw":0,"index":0,"seconds":2,"start":0}]');
});

it("carries each sound with its place, and the voices that lower the music", () => {
  const sound = (id: string, kind: "voice" | "music", at: number, seconds: number) => ({
    id,
    file: `file_00000000000${id}`,
    kind,
    at,
    seconds,
    from: 0,
    volume: 1,
    fadeOut: 0,
    label: "",
  });
  const film: Video = { ...video, sounds: [sound("music", "music", 0, 90), sound("voice", "voice", 1, 1.5)] };
  const paths = new Map([
    ["file_00000000000music", "sounds/music"],
    ["file_00000000000voice", "sounds/voice"],
  ]);
  const page = videoPage(film, new Map(), [], paths);
  expect(page).toContain('src="sounds/music" data-start="0"');
  expect(page).toContain('data-duck="1-2.5"');
  expect(page.match(/data-level="-?\d+"/g)).toEqual(['data-level="-15"', 'data-level="-17"']);
  expect(page.match(/data-duck=/g)).toHaveLength(1);
  expect(videoPage(film, new Map(), [])).not.toContain("<audio");
});
