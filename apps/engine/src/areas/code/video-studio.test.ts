import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Video } from "@polen/shared";
import { localWorkspace } from "../../workspace-host/index.ts";
import type { CodePlace } from "./place.ts";
import { MissingVideoImage } from "./video-folder.ts";
import { lookAtVideoTool } from "./video-look-tool.ts";
import { VideoRecorder } from "./video-recorder.ts";
import { maxKept, VideoRenders } from "./video-renders.ts";
import { videoRoutes } from "./video-routes.ts";
import { VideoStudio } from "./video-studio.ts";

const bases: string[] = [];

afterEach(() => {
  for (const path of bases.splice(0)) rmSync(path, { recursive: true, force: true });
});

const recorder = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const out = args[args.indexOf("--out") + 1];
const page = fs.readFileSync(args[1], "utf8");
const say = (value) => console.log(JSON.stringify(value));
if (page.includes("Broken scene")) {
  say({ ok: false, reason: "the page never got ready" });
  process.exit(1);
}
if (args[0] === "preview") {
  fs.writeFileSync(out, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]));
  say({ ok: true, path: out, seconds: 5, width: 1920, height: 1080, moments: args[3].split(",").map(Number), problems: [] });
} else {
  console.error("40%");
  const parts = fs.readdirSync(".").concat(fs.readdirSync("images"), fs.readdirSync("fonts"));
  fs.writeFileSync(out, parts.join(" "));
  say({ ok: true, files: [{ path: out, bytes: fs.statSync(out).size }], seconds: 5, width: 1920, height: 1080, fps: 30, sound: false, problems: [] });
}
`;

const video = (html = "<h1>Northwind in 2027</h1>") =>
  Video.parse({
    schemaVersion: 1,
    css: ".polen-slide{font-family:Figtree}",
    scenes: [
      { id: "s_open0001", name: "Opening", seconds: 2, html },
      { id: "s_grow0001", name: "Growth", seconds: 3, html: "<p>1,200 orders</p>", transition: "push" },
    ],
  });

const png = { mime: "image/png", bytes: Buffer.from("own picture") };
const blob = "ab".repeat(32);

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-studio-")));
  bases.push(base);
  const program = join(base, "polen-video");
  writeFileSync(program, recorder);
  chmodSync(program, 0o755);
  const scratch = join(base, "code", "scratch");
  mkdirSync(scratch, { recursive: true });
  const studio = new VideoStudio({
    place: { runsOn: "cloud", scratch, host: localWorkspace } as unknown as CodePlace,
    recorder: new VideoRecorder(program),
    sources: {
      files: {
        read: async (id) =>
          id === "file_0123456789abcdef" ? { file: { mime: png.mime } as never, bytes: png.bytes } : null,
      },
      company: { fonts: async () => [], skillFile: async () => null },
      drivePicture: async (itemId, sha256) =>
        itemId === "item_0001" && sha256 === blob ? Buffer.from("shared picture") : null,
    },
  });
  const videos = join(base, "code", "videos");
  return { studio, videos, left: () => (existsSync(videos) ? readdirSync(videos) : []) };
}

const steps = {
  pictures: {},
  signal: new AbortController().signal,
  onStart: () => undefined,
  onPercent: () => undefined,
};

async function until(done: () => boolean) {
  for (let round = 0; round < 200 && !done(); round += 1) await new Promise((resolve) => setTimeout(resolve, 20));
}

describe("the video studio", () => {
  it("records a video with its own pictures and the shared ones, and clears the folder", async () => {
    const { studio, left } = setup();
    const percents: number[] = [];
    const recorded = await studio.record(
      video(
        '<img src="polen-file:file_0123456789abcdef"><div style="background:url(polen-file:file_fedcba9876543210)"></div>',
      ),
      "mp4",
      {
        ...steps,
        pictures: { file_fedcba9876543210: { itemId: "item_0001", sha256: blob } },
        onPercent: (percent) => percents.push(percent),
      },
    );
    const said = (await studio.read(recorded, 0, recorded.size)).toString();
    expect(said).toContain("file_0123456789abcdef");
    expect(said).toContain("file_fedcba9876543210");
    expect(said).toMatch(/\b1\b/);
    expect(percents).toEqual([40]);
    expect((await studio.read(recorded, 2, 3)).toString()).toBe(said.slice(2, 5));
    await studio.forget(recorded);
    expect(left()).toEqual([]);
  });

  it("says which picture is gone and leaves no folder behind", async () => {
    const { studio, left } = setup();
    const gone = video('<img src="polen-file:file_ffffffffffffffff">');
    await expect(studio.record(gone, "mp4", steps)).rejects.toBeInstanceOf(MissingVideoImage);
    expect(await studio.look(gone, [1], steps.signal)).toContain("file_ffffffffffffffff");
    await expect(
      studio.record(gone, "mp4", {
        ...steps,
        pictures: { file_ffffffffffffffff: { itemId: "item_0002", sha256: blob } },
      }),
    ).rejects.toBeInstanceOf(MissingVideoImage);
    expect(left()).toEqual([]);
  });

  it("clears what an old run left and keeps the recent folders", async () => {
    const { studio, videos, left } = setup();
    mkdirSync(join(videos, "vid_old"), { recursive: true });
    mkdirSync(join(videos, "vid_recent"));
    const old = new Date(Date.now() - 48 * 60 * 60_000);
    utimesSync(join(videos, "vid_old"), old, old);
    await studio.look(video(), [1], steps.signal);
    expect(left()).toEqual(["vid_recent"]);
  });
});

describe("the video downloads", () => {
  const request = (body: unknown, method = "POST") => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  type Answer = { render: { id: string; state: string; percent: number; problem: string | null } };

  it("prepares the file, tells how far it is and hands it over with the title as its name", async () => {
    const { studio, left } = setup();
    const renders = new VideoRenders(studio);
    const app = videoRoutes(renders);
    const body = { title: "Orders, doubled", format: "mp4", video: video() };
    const started = await app.request("/renders", request(body));
    expect(started.status).toBe(201);
    const { render } = (await started.json()) as Answer;
    expect(renders.busy()).toBe(true);
    expect((await app.request(`/renders/${render.id}/file`)).status).toBe(404);
    const again = (await (await app.request("/renders", request(body))).json()) as Answer;
    expect(again.render.id).toBe(render.id);
    await until(() => renders.get(render.id)?.state === "done");
    expect(renders.busy()).toBe(false);
    const file = await app.request(`/renders/${render.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("video/mp4");
    expect(decodeURIComponent(file.headers.get("content-disposition") ?? "")).toContain("Orders, doubled.mp4");
    expect((await file.arrayBuffer()).byteLength).toBe(Number(file.headers.get("content-length")));
    expect((await app.request(`/renders/${render.id}`, { method: "DELETE" })).status).toBe(200);
    expect((await app.request(`/renders/${render.id}`)).status).toBe(404);
    await until(() => left().length === 0);
    expect(left()).toEqual([]);
  });

  it("prepares a new file when the pictures changed, and keeps only the latest files", async () => {
    const { studio, left } = setup();
    const renders = new VideoRenders(studio);
    const start = (itemId: string, title: string) =>
      renders.start({
        title,
        format: "mp4",
        pictures: { file_fedcba9876543210: { itemId, sha256: blob } },
        video: video(`<h1>${title}</h1>`),
      })?.id ?? "";
    const first = start("item_0001", "Same");
    expect(start("item_0001", "Same")).toBe(first);
    expect(start("item_0002", "Same")).not.toBe(first);
    await until(() => !renders.busy());
    for (let index = 0; index < maxKept; index += 1) {
      start("item_0001", `Take ${index}`);
      await until(() => !renders.busy());
    }
    expect(renders.get(first)).toBeNull();
    await until(() => left().length === maxKept);
    expect(left()).toHaveLength(maxKept);
    renders.close();
  });

  it("says why a video was not prepared, and tries again when asked", async () => {
    const { studio } = setup();
    const renders = new VideoRenders(studio);
    const missing = renders.start({
      title: "Gone",
      format: "gif",
      pictures: {},
      video: video('<img src="polen-file:file_ffffffffffffffff">'),
    });
    const broken = renders.start({ title: "Broken", format: "gif", pictures: {}, video: video("Broken scene") });
    await until(() => !renders.busy());
    expect(renders.get(missing?.id ?? "")).toMatchObject({ state: "failed", problem: "missing_picture" });
    expect(renders.get(broken?.id ?? "")).toMatchObject({ state: "failed", problem: "not_recorded" });
    const again = renders.start({ title: "Broken", format: "gif", pictures: {}, video: video("Broken scene") });
    expect(again?.id).not.toBe(broken?.id);
    renders.close();
  });

  it("exists only on the cloud computer and refuses what is not a video", async () => {
    const body = { title: "Orders", format: "mp4", video: video() };
    const own = await videoRoutes(null).request("/renders", request(body));
    expect(own.status).toBe(409);
    expect(await own.json()).toEqual({ error: "cloud_only" });
    const renders = new VideoRenders(setup().studio);
    const wrong = await videoRoutes(renders).request("/renders", request({ ...body, format: "exe" }));
    expect(wrong.status).toBe(400);
    expect(renders.busy()).toBe(false);
  });
});

describe("look_at_video", () => {
  const context = { conversationId: "conv_1", signal: new AbortController().signal };
  const artifact = { id: "art_1", kind: "video", conversationId: "conv_1", latestVersion: 2 };
  const tool = (studio: VideoStudio) =>
    lookAtVideoTool({
      studio,
      artifacts: {
        get: async (id: string) => (id === "art_1" ? artifact : null),
        version: async () => ({ content: JSON.stringify(video()) }),
      } as unknown as Parameters<typeof lookAtVideoTool>[0]["artifacts"],
    });

  it("shows the moments of the current version to the model", async () => {
    const seen = await tool(setup().studio).run({ id: "art_1", moments: [1, 4] }, context as never);
    expect(seen.isError).toBe(false);
    expect(seen.output).toContain("Version 2");
    expect(seen.images).toHaveLength(1);
  });

  it("shows only a video of the same conversation", async () => {
    const other = await tool(setup().studio).run({ id: "art_1", moments: [1] }, {
      ...context,
      conversationId: "conv_2",
    } as never);
    expect(other.isError).toBe(true);
    expect((await tool(setup().studio).run({ id: "art_9", moments: [1] }, context as never)).isError).toBe(true);
    expect((await tool(setup().studio).run({ id: "art_1", moments: [] }, context as never)).isError).toBe(true);
  });
});
