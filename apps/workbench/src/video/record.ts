import { spawn, type ChildProcess } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { extname, join } from "node:path";
import { chromium, type Browser, type CDPSession, type Page, type Route } from "playwright-core";
import { pageClock, pageSettings } from "./page-clock.ts";
import { addressOfPage, clearPlaceFor, fileInFolder, pathOfAddress, readServed, typeOfFile } from "./page-files.ts";
import {
  VideoFailure,
  defaultFps,
  evenVolume,
  frameCount,
  joinScale,
  joinTimes,
  jumpingJoins,
  loudnessIn,
  momentsWithin,
  readSettings,
  shareFrames,
  sheetSize,
  soundFilter,
  workerCount,
  type FrameSpan,
  type PageSettings,
} from "./plan.ts";

const loadTimeoutMs = 30_000;
const maxProblems = 12;
const soundsAtOnce = 6;

const launchArgs = [
  "--disable-dev-shm-usage",
  "--disable-background-networking",
  "--disable-extensions",
  "--disable-sync",
  "--no-first-run",
  "--mute-audio",
  "--hide-scrollbars",
  "--font-render-hinting=none",
  "--force-color-profile=srgb",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
];

type Studio = { folder: string; page: string; browser: string };
type Take = { settings: PageSettings; page: Page; session: CDPSession };
type PlacedAudio = { file: string; sound: PageSettings["sounds"][number] };

class Problems {
  private readonly found = new Set<string>();

  add(text: string): void {
    if (this.found.size < maxProblems) this.found.add(text.replace(/\s+/g, " ").trim().slice(0, 300));
  }

  list(): string[] {
    return [...this.found];
  }
}

async function serve(route: Route, folder: string, problems: Problems): Promise<void> {
  const request = route.request();
  const path = pathOfAddress(request.url());
  if (path === null) {
    if (/^(data|blob):/.test(request.url())) return route.continue();
    problems.add(`Blocked: the page asked for ${request.url().slice(0, 200)}, and a video reaches no address.`);
    return route.abort();
  }
  if (path === "/favicon.ico") return route.fulfill({ status: 204 });
  const file = await fileInFolder(folder, path);
  if (!file) {
    problems.add(`Missing file: ${path.slice(1)}`);
    return route.fulfill({ status: 404, body: "" });
  }
  const { size, range, body } = await readServed(file, request.headers()["range"]);
  const headers = { "content-type": typeOfFile(file), "accept-ranges": "bytes" };
  if (!range) return route.fulfill({ status: 200, headers, body });
  return route.fulfill({
    status: 206,
    headers: { ...headers, "content-range": `bytes ${range.start}-${range.end}/${size}` },
    body,
  });
}

async function openBrowser(executablePath: string): Promise<Browser> {
  try {
    return await chromium.launch({
      executablePath,
      args: launchArgs,
      proxy: { server: "http://127.0.0.1:9", bypass: "<-loopback>" },
    });
  } catch (error) {
    throw new VideoFailure(`the browser that draws the video did not start: ${String(error).split("\n")[0]}`);
  }
}

async function openTake(studio: Studio, browser: Browser, address: string, problems: Problems): Promise<Take> {
  const open = async (size: { width: number; height: number }) => {
    const context = await browser.newContext({
      viewport: size,
      deviceScaleFactor: 1,
      colorScheme: "light",
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    await context.route("**/*", (route) => serve(route, studio.folder, problems));
    await context.routeWebSocket(/.*/, (socket) => void socket.close());
    await context.addInitScript(pageClock);
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    await session.send("Animation.enable");
    await session.send("Animation.setPlaybackRate", { playbackRate: 0 });
    page.on("pageerror", (error) => problems.add(`Error in the page: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error" && !/Failed to load resource/.test(message.text())) {
        problems.add(`Error in the page: ${message.text()}`);
      }
    });
    try {
      await page.goto(address, { waitUntil: "load", timeout: loadTimeoutMs });
    } catch {
      throw new VideoFailure("the page did not finish loading in 30 seconds");
    }
    return { context, page, session };
  };
  let opened = await open({ width: 1920, height: 1080 });
  const settings = readSettings(await opened.page.evaluate(pageSettings));
  if (settings.width !== 1920 || settings.height !== 1080) {
    await opened.context.close();
    opened = await open({ width: settings.width, height: settings.height });
  }
  await opened.page.evaluate("window.__polenVideo.ready()");
  return { settings, page: opened.page, session: opened.session };
}

async function advance(take: Take, times: number[], last: number): Promise<void> {
  await take.page.evaluate(`window.__polenVideo.advance(${JSON.stringify(times)}, ${last})`);
}

async function picture(take: Take, quality: number): Promise<Buffer> {
  const { data } = await take.session.send("Page.captureScreenshot", {
    format: "jpeg",
    quality,
    optimizeForSpeed: true,
  });
  return Buffer.from(data, "base64");
}

function program(file: string, args: string[], input: "pipe" | "ignore" = "ignore") {
  const child: ChildProcess = spawn(file, args, { stdio: [input, "ignore", "pipe"] });
  let said = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    said = (said + chunk.toString("utf8")).slice(-2000);
  });
  child.stdin?.on("error", () => undefined);
  const done = new Promise<string>((resolve, reject) => {
    child.on("error", () => reject(new VideoFailure(`${file} is not available here`)));
    child.on("close", (code) =>
      code === 0
        ? resolve(said)
        : reject(new VideoFailure(`${file} failed: ${said.trim().split("\n").slice(-3).join(" ")}`)),
    );
  });
  done.catch(() => undefined);
  return { child, done };
}

const ffmpeg = async (args: string[]): Promise<void> => {
  await program("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]).done;
};

async function loudnessOfFile(file: string): Promise<number | null> {
  const measure = [
    "-map",
    "0:a:0",
    "-af",
    "aformat=channel_layouts=stereo,ebur128=framelog=verbose",
    "-f",
    "null",
    "-",
  ];
  const report = await program("ffmpeg", ["-hide_banner", "-nostats", "-i", file, ...measure]).done.catch(() => "");
  return loudnessIn(report);
}

async function evenSounds(sounds: readonly PlacedAudio[], problems: Problems): Promise<PlacedAudio[]> {
  const files = [...new Set(sounds.filter(({ sound }) => sound.level !== undefined).map(({ file }) => file))];
  const loudness = new Map<string, number | null>();
  for (let at = 0; at < files.length; at += soundsAtOnce) {
    const some = files.slice(at, at + soundsAtOnce);
    await Promise.all(some.map(async (file) => loudness.set(file, await loudnessOfFile(file))));
  }
  if (files.length > 0 && files.every((file) => loudness.get(file) === null)) {
    problems.add("The volume of the sounds could not be measured, so each one plays as loud as its file.");
  }
  return sounds.map(({ file, sound }) => ({
    file,
    sound: { ...sound, volume: evenVolume(sound, loudness.get(file) ?? null) },
  }));
}

const videoCode = (threads: number) => [
  "-c:v",
  "libx264",
  "-preset",
  "fast",
  "-crf",
  "20",
  "-maxrate",
  "7M",
  "-bufsize",
  "14M",
  "-pix_fmt",
  "yuv420p",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-colorspace",
  "bt709",
  "-threads",
  String(threads),
];

async function recordSpan(
  take: Take,
  span: FrameSpan,
  fps: number,
  target: string,
  onFrame: () => void,
): Promise<void> {
  const timeOf = (frame: number) => (frame * 1000) / fps;
  const encoder = program(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-c:v",
      "mjpeg",
      "-framerate",
      String(fps),
      "-i",
      "-",
      "-vf",
      "scale=in_range=full:out_range=tv:out_color_matrix=bt709",
      ...videoCode(2),
      target,
    ],
    "pipe",
  );
  const stream = encoder.child.stdin;
  let skipped = Array.from({ length: span.from }, (_, frame) => timeOf(frame));
  for (let frame = span.from; frame < span.to; frame += 1) {
    await advance(take, skipped, timeOf(frame));
    skipped = [];
    const shot = await picture(take, 93);
    if (encoder.child.exitCode !== null) break;
    if (stream && !stream.write(shot)) {
      await Promise.race([new Promise<void>((resolve) => stream.once("drain", resolve)), encoder.done]);
    }
    onFrame();
  }
  stream?.end();
  await encoder.done;
}

export type Made = {
  files: { path: string; bytes: number }[];
  seconds: number;
  width: number;
  height: number;
  fps: number;
  sound: boolean;
  problems: string[];
};

export async function makeVideo(
  studio: Studio & { fps: number; outputs: string[]; onProgress?: (percent: number) => void },
): Promise<Made> {
  const address = await addressOfPage(studio.folder, studio.page);
  if (!address) throw new VideoFailure(`there is no page at ${studio.page}`);
  const problems = new Problems();
  const work = await mkdtemp(join(tmpdir(), "polen-video-"));
  const browsers: Browser[] = [];
  try {
    const firstBrowser = await openBrowser(studio.browser);
    browsers.push(firstBrowser);
    const first = await openTake(studio, firstBrowser, address, problems);
    const { settings } = first;
    const frames = frameCount(settings.seconds, studio.fps);
    const total = frames / studio.fps;
    const spans = shareFrames(frames, workerCount(availableParallelism(), frames));
    let drawn = 0;
    let told = 0;
    const onFrame = () => {
      drawn += 1;
      const percent = Math.floor((drawn * 100) / frames);
      if (percent >= told + 10) {
        told = percent - (percent % 10);
        studio.onProgress?.(told);
      }
    };
    await Promise.all(
      spans.map(async (span, index) => {
        let take = first;
        if (index > 0) {
          const browser = await openBrowser(studio.browser);
          browsers.push(browser);
          take = await openTake(studio, browser, address, problems);
        }
        await recordSpan(take, span, studio.fps, join(work, `part-${index}.mp4`), onFrame);
      }),
    );
    const list = join(work, "parts.txt");
    await writeFile(list, spans.map((_, index) => `file 'part-${index}.mp4'\n`).join(""));
    const joined = join(work, "joined.mp4");
    const parts = ["-f", "concat", "-safe", "0", "-i", list];
    const sounds: PlacedAudio[] = [];
    for (const sound of settings.sounds) {
      const path = pathOfAddress(sound.source);
      const file = path ? await fileInFolder(studio.folder, path) : null;
      if (file) sounds.push({ file, sound });
      else problems.add("An <audio> points to a file that is not in the folder, so it was left out.");
    }
    if (sounds.length > 0) {
      const heard = await evenSounds(sounds, problems);
      await ffmpeg([
        ...parts,
        ...heard.flatMap(({ file }) => ["-i", file]),
        "-filter_complex",
        soundFilter(
          heard.map(({ sound }) => sound),
          total,
        ),
        "-map",
        "0:v",
        "-map",
        "[sound]",
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-movflags",
        "+faststart",
        joined,
      ]);
    } else {
      await ffmpeg([...parts, "-c", "copy", "-movflags", "+faststart", joined]);
    }
    const files: Made["files"] = [];
    for (const output of studio.outputs) {
      await placeFor(studio.folder, output);
      if (extname(output).toLowerCase() === ".gif") await writeGif(joined, output, settings);
      else await copyFile(joined, output);
      files.push({ path: output, bytes: (await stat(output)).size });
    }
    return {
      files,
      seconds: Number(total.toFixed(2)),
      width: settings.width,
      height: settings.height,
      fps: studio.fps,
      sound: sounds.length > 0,
      problems: problems.list(),
    };
  } finally {
    await Promise.allSettled(browsers.map((browser) => browser.close()));
    await rm(work, { recursive: true, force: true });
  }
}

async function placeFor(folder: string, output: string): Promise<void> {
  if (!(await clearPlaceFor(folder, output))) throw new VideoFailure("the video is saved only inside this folder");
}

function writeGif(video: string, output: string, settings: PageSettings): Promise<void> {
  const width = Math.min(settings.width, settings.height > settings.width ? 480 : 720);
  return ffmpeg([
    "-i",
    video,
    "-filter_complex",
    `fps=12.5,scale=${width}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
    output,
  ]);
}

export type Previewed = {
  path: string;
  seconds: number;
  width: number;
  height: number;
  moments: number[];
  problems: string[];
};

async function lookAtJoins(studio: Studio, address: string, settings: PageSettings, work: string): Promise<number[]> {
  const joins = settings.joins.filter((join) => join < settings.seconds);
  if (joins.length === 0) return [];
  const browser = await openBrowser(studio.browser);
  try {
    const take = await openTake(studio, browser, address, new Problems());
    const step = 1000 / defaultFps;
    let from = 0;
    let shot = 0;
    for (const moment of joins) {
      for (const until of joinTimes(moment, defaultFps)) {
        const times: number[] = [];
        for (; from < until; from += step) times.push(from);
        await advance(take, times, until);
        await writeFile(join(work, `join-${String(shot).padStart(3, "0")}.jpg`), await picture(take, 80));
        shot += 1;
      }
    }
    const pixels = join(work, "joins.raw");
    await ffmpeg([
      "-framerate",
      "1",
      "-i",
      join(work, "join-%03d.jpg"),
      "-vf",
      joinScale,
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      pixels,
    ]);
    return jumpingJoins(joins, await readFile(pixels));
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function previewVideo(studio: Studio & { moments: number[]; output: string }): Promise<Previewed> {
  const address = await addressOfPage(studio.folder, studio.page);
  if (!address) throw new VideoFailure(`there is no page at ${studio.page}`);
  const problems = new Problems();
  const work = await mkdtemp(join(tmpdir(), "polen-video-"));
  const browser = await openBrowser(studio.browser);
  try {
    const take = await openTake(studio, browser, address, problems);
    const { settings } = take;
    const moments = momentsWithin(studio.moments, settings.seconds);
    const looking = lookAtJoins(studio, address, settings, work).catch(() => []);
    const step = 1000 / 30;
    let from = 0;
    for (const [index, moment] of moments.entries()) {
      const until = moment * 1000;
      const times: number[] = [];
      for (; from < until; from += step) times.push(from);
      await advance(take, times, until);
      for (const text of (await take.page.evaluate("window.__polenVideo.cutOff()")) as string[]) {
        problems.add(`At ${moment.toFixed(1)} s this text is cut by the edge: "${text}"`);
      }
      await writeFile(join(work, `moment-${String(index).padStart(2, "0")}.jpg`), await picture(take, 90));
    }
    for (const moment of await looking) {
      problems.add(
        `At ${moment.toFixed(1)} s the picture jumps: the scene that starts there does not begin as the one before it ended.`,
      );
    }
    const { columns, rows, tile } = sheetSize(moments.length, settings.width, settings.height);
    await placeFor(studio.folder, studio.output);
    await ffmpeg([
      "-framerate",
      "1",
      "-i",
      join(work, "moment-%02d.jpg"),
      "-vf",
      `scale=${tile}:-2:flags=lanczos,tile=${columns}x${rows}:padding=${moments.length > 1 ? 10 : 0}:color=0x808080`,
      "-frames:v",
      "1",
      "-q:v",
      "3",
      studio.output,
    ]);
    return {
      path: studio.output,
      seconds: settings.seconds,
      width: settings.width,
      height: settings.height,
      moments,
      problems: problems.list(),
    };
  } finally {
    await browser.close().catch(() => undefined);
    await rm(work, { recursive: true, force: true });
  }
}
