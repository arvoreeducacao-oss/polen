import { isAbsolute, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { isInsideFolder } from "./page-files.ts";
import { VideoFailure, defaultFps, maxMoments } from "./plan.ts";
import { makeVideo, previewVideo } from "./record.ts";

const usage = `polen-video preview <page.html> --at 0.5,3,7 --out preview.jpg
polen-video make <page.html> --out output/video.mp4 [--out output/video.gif] [--fps 30]`;

const Moments = z.array(z.number().min(0)).min(1).max(maxMoments);
const Fps = z.number().int().min(10).max(60);

function insideFolder(folder: string, path: string): string {
  const target = resolve(folder, path);
  if (isAbsolute(path) || !isInsideFolder(folder, target) || target === folder) {
    throw new VideoFailure("every path is relative to this folder and stays inside it");
  }
  return target;
}

async function run(): Promise<unknown> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      at: { type: "string" },
      out: { type: "string", multiple: true },
      fps: { type: "string" },
      browser: { type: "string", default: "/usr/bin/chromium" },
    },
  });
  const [action, page] = positionals;
  const folder = process.cwd();
  const outputs = (values.out ?? []).map((path) => insideFolder(folder, path));
  if (!page || outputs.length === 0 || (action !== "preview" && action !== "make")) throw new VideoFailure(usage);
  const studio = { folder, page: relative(folder, insideFolder(folder, page)), browser: values.browser };
  if (action === "preview") {
    const moments = Moments.safeParse((values.at ?? "0").split(",").map(Number));
    if (!moments.success) throw new VideoFailure(`--at takes one to ${maxMoments} moments in seconds, such as 0.5,3,7`);
    const made = await previewVideo({ ...studio, moments: moments.data, output: outputs[0]! });
    return { ...made, path: relative(folder, made.path) };
  }
  if (outputs.some((path) => !/\.(mp4|gif)$/i.test(path))) throw new VideoFailure("--out ends in .mp4 or .gif");
  const fps = Fps.safeParse(Number(values.fps ?? defaultFps));
  if (!fps.success) throw new VideoFailure("--fps goes from 10 to 60");
  const made = await makeVideo({
    ...studio,
    fps: fps.data,
    outputs,
    onProgress: (percent) => process.stderr.write(`${percent}%\n`),
  });
  return { ...made, files: made.files.map((file) => ({ ...file, path: relative(folder, file.path) })) };
}

run().then(
  (result) => {
    process.stdout.write(`${JSON.stringify({ ok: true, ...(result as object) })}\n`);
    process.exit(0);
  },
  (error: unknown) => {
    const reason = error instanceof VideoFailure ? error.message : "the video could not be made";
    if (!(error instanceof VideoFailure)) console.error(error);
    process.stdout.write(`${JSON.stringify({ ok: false, reason })}\n`);
    process.exit(1);
  },
);
