import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalDecision, PermissionMode } from "@polen/shared";
import type { ApprovalRequest } from "../../approvals/service.ts";
import { localWorkspace, unavailableWorkspace } from "../../workspace-host/index.ts";
import { AgentConsole } from "./agent-console.ts";
import { CodeGate } from "./gate.ts";
import { VideoRecorder } from "./video-recorder.ts";
import { videoFileName, videoTools } from "./video-tools.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]).toString("base64");

const recorder = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync("calls.log", JSON.stringify(args) + "\\n");
const outs = args.flatMap((value, index) => (args[index - 1] === "--out" ? [value] : []));
const say = (value) => console.log(JSON.stringify(value));
if (fs.readFileSync(args[1], "utf8").includes("broken")) {
  console.error("10%");
  say({ ok: false, reason: "put data-seconds on the <html> element" });
  process.exit(1);
}
fs.mkdirSync("output", { recursive: true });
for (const out of outs) fs.writeFileSync(out, Buffer.from("${jpeg}", "base64"));
if (args[0] === "preview") {
  const moments = args[3].split(",").map(Number);
  say({ ok: true, path: outs[0], seconds: 8, width: 1920, height: 1080, moments, problems: ["Missing file: input/none.png"] });
} else {
  console.error("50%");
  const files = outs.map((path) => ({ path, bytes: 2 * 1024 * 1024 }));
  say({ ok: true, files, seconds: 8, width: 1920, height: 1080, fps: 30, sound: false, problems: [] });
}
`;

function setup(options: { mode?: PermissionMode; answer?: ApprovalDecision; ownComputer?: boolean } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-video-tools-")));
  folders.push(base);
  const root = join(base, "chat's folder");
  mkdirSync(join(root, "work"), { recursive: true });
  writeFileSync(join(root, "work", "index.html"), "<html></html>");
  writeFileSync(join(root, "work", "broken.html"), "broken");
  writeFileSync(join(base, "outside.html"), "secret");
  const program = join(base, "polen-video");
  writeFileSync(program, recorder);
  chmodSync(program, 0o755);
  const asked: ApprovalRequest[] = [];
  const session = {
    id: "chat_1",
    workPath: root,
    folderName: "chat",
    isGit: false,
    permissionMode: options.mode ?? "edits",
    ...(options.ownComputer ? { host: unavailableWorkspace } : {}),
  };
  const tools = videoTools({
    gate: new CodeGate({
      request: async (request: ApprovalRequest) => {
        asked.push(request);
        return options.answer ?? "allow_once";
      },
      companyRequires: async () => false,
    }),
    console: new AgentConsole(),
    workspace: localWorkspace,
    prepareChange: async (conversationId) => (conversationId === "chat_1" ? session : null),
    recorder: new VideoRecorder(program),
  });
  const run = (name: string, input: unknown, signal = new AbortController().signal) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId: "chat_1", signal });
  };
  const calls = () =>
    existsSync(join(root, "calls.log"))
      ? readFileSync(join(root, "calls.log"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as string[])
      : [];
  return { root, asked, run, calls };
}

describe("the video tools", () => {
  it("explain how to write a video that needs no picture", async () => {
    const guide = await setup().run("video_page_guide", {});
    expect(guide.isError).toBe(false);
    expect(guide.output).toContain("data-seconds");
    expect(guide.output).toContain("does not need a picture");
  });

  it("show the moments as one picture, say what is wrong and leave no file behind", async () => {
    const { root, run, calls } = setup();
    const seen = await run("preview_video", { page: "work/index.html", moments: [0, 4, 7.5] });
    expect(seen).toMatchObject({ isError: false, images: [{ mime: "image/jpeg", base64: jpeg }] });
    expect(seen.output).toContain("Moments shown: 0 s, 4 s, 7.5 s.");
    expect(seen.output).toContain("- Missing file: input/none.png");
    expect(calls()).toEqual([["preview", "work/index.html", "--at", "0,4,7.5", "--out", "work/.video-preview.jpg"]]);
    expect(existsSync(join(root, "work", ".video-preview.jpg"))).toBe(false);
  });

  it("save the video, and the GIF when asked, without asking the person in edits mode", async () => {
    const { asked, run, calls } = setup();
    const made = await run("make_video", { page: "work/index.html", name: "Launch: week 1.mp4", gif: true, fps: 24 });
    expect(made).toMatchObject({ isError: false });
    expect(made.output).toContain("Saved output/Launch- week 1.mp4 (2.0 MB) and output/Launch- week 1.gif (2.0 MB)");
    expect(made.output).toContain("8 s, 1920x1080, no sound");
    expect(calls()[0]).toEqual([
      ...["make", "work/index.html", "--out", "output/Launch- week 1.mp4"],
      ...["--out", "output/Launch- week 1.gif", "--fps", "24"],
    ]);
    expect(asked).toHaveLength(0);
  });

  it("say what is wrong with the page when the video does not come out", async () => {
    const made = await setup().run("make_video", { page: "work/broken.html", name: "x" });
    expect(made).toEqual({
      output: "The video was not made: put data-seconds on the <html> element.",
      isError: true,
    });
  });

  it("ask first in ask mode and stop when the person says no", async () => {
    const { asked, run, calls } = setup({ mode: "ask", answer: "deny" });
    const made = await run("make_video", { page: "work/index.html", name: "Plan" });
    expect(made.isError).toBe(true);
    expect(asked[0]).toMatchObject({ kind: "file_write", detail: "output/Plan.mp4" });
    expect(calls()).toEqual([]);
  });

  it("use only a page inside the folder", async () => {
    const { run, calls } = setup();
    for (const page of ["../outside.html", "/etc/passwd.html", "work/none.html", "work/index.txt"]) {
      expect((await run("make_video", { page, name: "x" })).isError).toBe(true);
    }
    expect(calls()).toEqual([]);
  });

  it("refuse a conversation that works on the person's own computer", async () => {
    const { run, calls } = setup({ ownComputer: true });
    const made = await run("make_video", { page: "work/index.html", name: "x" });
    expect(made).toMatchObject({ isError: true });
    expect(made.output).toContain("own computer");
    expect(calls()).toEqual([]);
  });

  it("do not start a recording the person already stopped", async () => {
    const { run, calls } = setup();
    const stop = new AbortController();
    stop.abort();
    expect((await run("make_video", { page: "work/index.html", name: "x" }, stop.signal)).isError).toBe(true);
    expect(calls()).toEqual([]);
  });
});

it("turns any title into a plain file name", () => {
  expect(videoFileName("Résumé of the launch.mp4")).toBe("Résumé of the launch");
  expect(videoFileName("The sea, upright!")).toBe("The sea, upright!");
  expect(videoFileName("../../etc/$(id)")).toBe("etc-(id)");
  expect(videoFileName("...")).toBe("video");
});
