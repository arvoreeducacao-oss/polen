import { posix } from "node:path";
import { z } from "zod";
import { attachedImageNote, toolImage, toolImageNote } from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { WorkspaceHost } from "../../workspace-host/index.ts";
import {
  denied,
  guarded,
  invalid,
  noBranchOfItsOwn,
  protectedPath,
  type ToolResult,
  type ToolSession,
} from "./agent-tools.ts";
import type { AgentConsole } from "./agent-console.ts";
import { gateConsent, type CodeGate, type GateVerdict } from "./gate.ts";
import { scratchOutput } from "./scratch.ts";
import { videoGuide } from "./video-guide.ts";
import {
  lastAnswer,
  MadeVideo,
  makeTimeoutMs,
  PreviewedVideo,
  previewTimeoutMs,
  type VideoRecorder,
} from "./video-recorder.ts";
import { relativeInside } from "./workspace.ts";

export const videoToolNames = { guide: "video_page_guide", preview: "preview_video", make: "make_video" } as const;

const Page = z
  .string()
  .min(1)
  .max(1000)
  .regex(/\.html?$/i, "is an .html file");
const PreviewInput = z.object({ page: Page, moments: z.array(z.number().min(0).max(180)).min(1).max(9) });
const MakeInput = z.object({
  page: Page,
  name: z.string().min(1).max(200),
  gif: z.boolean().optional(),
  fps: z.number().int().min(10).max(60).optional(),
});

export type VideoToolDeps = {
  prepareChange: (conversationId: string) => Promise<ToolSession | null>;
  gate: CodeGate;
  console: AgentConsole;
  workspace: WorkspaceHost;
  recorder: VideoRecorder;
};

export function videoFileName(name: string): string {
  const cleaned = name
    .replace(/\.(mp4|gif|mov|webm)$/i, "")
    .replace(/[^\p{L}\p{N} ._,!()-]+/gu, "-")
    .replace(/\s+/g, " ")
    .replace(/^[\s.-]+|[\s.-]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned || "video";
}

export const problemLines = (problems: string[]) =>
  problems.length > 0
    ? `\nLook at these before you go on:\n${problems.map((problem) => `- ${problem}`).join("\n")}`
    : "";

export const secondsList = (moments: number[]) => moments.map((moment) => `${Number(moment.toFixed(2))} s`).join(", ");

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function videoTools(deps: VideoToolDeps): ToolHandler[] {
  const withPage =
    <Input extends { page: string }>(
      shape: z.ZodType<Input>,
      detail: (input: Input) => string,
      run: (work: {
        input: Input;
        session: ToolSession;
        host: WorkspaceHost;
        page: string;
        record: (args: string[], timeoutMs: number) => Promise<string>;
      }) => Promise<ToolResult>,
    ): ToolHandler["run"] =>
    async (raw, context) => {
      const parsed = shape.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const session = await deps.prepareChange(context.conversationId).catch(() => undefined);
      if (session === undefined) return { output: noBranchOfItsOwn, isError: true };
      if (!session) return { output: "This conversation has no code session.", isError: true };
      if (session.host) {
        return {
          output: "Videos are made on the cloud computer, and this conversation works on the person's own computer.",
          isError: true,
        };
      }
      return guarded(async () => {
        const host = deps.workspace.within(session.workPath);
        const { absolute, relative } = await relativeInside(session.workPath, parsed.data.page, host.files);
        if (protectedPath(relative)) return { output: "Files inside .git cannot be used.", isError: true };
        const info = await host.files.stat(absolute);
        if (info?.type !== "file") return { output: `There is no page at ${relative}.`, isError: true };
        const verdict: GateVerdict = await deps.gate.authorize({
          conversationId: session.id,
          permissionMode: session.permissionMode,
          request: { type: "write", path: relative },
          topic: "file_write",
          detail: detail(parsed.data),
          source: session.folderName,
          signal: context.signal,
        });
        if (!verdict.allowed) return denied;
        const record = (args: string[], timeoutMs: number) =>
          deps.recorder.record({
            args,
            cwd: session.workPath,
            processes: host.processes,
            timeoutMs,
            signal: context.signal,
            consent: gateConsent(verdict),
            onStart: () => deps.console.command(session.id, ["polen-video", ...args].join(" ")),
            onOutput: (chunk) => deps.console.output(session.id, chunk),
          });
        return run({ input: parsed.data, session, host, page: relative, record });
      });
    };

  const guide: ToolHandler = {
    definition: {
      name: videoToolNames.guide,
      description:
        "How to make a video from an HTML page you write, for one that create_video cannot make: with a script, a canvas, a clip or a sound. Read it before you write the page.",
      inputSchema: { properties: {} },
    },
    run: async () => ({ output: videoGuide, isError: false }),
  };

  const preview: ToolHandler = {
    definition: {
      name: videoToolNames.preview,
      description:
        "Look at a video before making it: gives one picture with the page at up to 9 moments, left to right and top to bottom. It also says what is wrong with the page, such as a missing file or text cut by the edge. Read video_page_guide first.",
      inputSchema: {
        properties: {
          page: { type: "string", description: "The HTML page of the video, relative to the session folder." },
          moments: { type: "array", items: { type: "number" }, description: "The moments to see, in seconds." },
        },
        required: ["page", "moments"],
      },
    },
    run: withPage(
      PreviewInput,
      (input) => input.page,
      async ({ input, host, session, page, record }) => {
        const picture = posix.join(posix.dirname(page), ".video-preview.jpg");
        const output = await record(
          ["preview", page, "--at", input.moments.join(","), "--out", picture],
          previewTimeoutMs,
        );
        const answer = lastAnswer(output, PreviewedVideo);
        if (typeof answer === "string") return { output: `The preview did not work: ${answer}.`, isError: true };
        const { absolute } = await relativeInside(session.workPath, picture, host.files);
        const image = toolImage((await host.files.readFile(absolute)).toString("base64"));
        await host.files.rm(absolute, { force: true }).catch(() => undefined);
        const said = `${page}: ${answer.seconds} s, ${answer.width}x${answer.height}. Moments shown: ${secondsList(answer.moments)}.${problemLines(answer.problems)}`;
        if (typeof image === "string") return { output: `${said}\n${toolImageNote(image)}`, isError: true };
        return { output: `${said}\n${attachedImageNote}`, isError: false, images: [image] };
      },
    ),
  };

  const make: ToolHandler = {
    definition: {
      name: videoToolNames.make,
      description:
        "Make the video from its page: saves an MP4 in output/, and a GIF too when asked. It takes from seconds to a few minutes. Call it once, after preview_video shows every scene right.",
      inputSchema: {
        properties: {
          page: { type: "string", description: "The HTML page of the video, relative to the session folder." },
          name: {
            type: "string",
            description: "The name of the file, in the person's language, without extension.",
          },
          gif: { type: "boolean", description: "Also save an animated GIF, for places that cannot play a video." },
          fps: { type: "integer", description: "Frames per second (default 30)." },
        },
        required: ["page", "name"],
      },
    },
    run: withPage(
      MakeInput,
      (input) => `${scratchOutput}/${videoFileName(input.name)}.mp4`,
      async ({ input, page, record }) => {
        const target = `${scratchOutput}/${videoFileName(input.name)}`;
        const output = await record(
          [
            "make",
            page,
            "--out",
            `${target}.mp4`,
            ...(input.gif ? ["--out", `${target}.gif`] : []),
            ...(input.fps ? ["--fps", String(input.fps)] : []),
          ],
          makeTimeoutMs,
        );
        const answer = lastAnswer(output, MadeVideo);
        if (typeof answer === "string") return { output: `The video was not made: ${answer}.`, isError: true };
        const files = answer.files.map((file) => `${file.path} (${megabytes(file.bytes)})`).join(" and ");
        return {
          output: `Saved ${files}. ${answer.seconds} s, ${answer.width}x${answer.height}, ${answer.sound ? "with sound" : "no sound"}. The person sees it playing under your answer.${problemLines(answer.problems)}`,
          isError: false,
        };
      },
    ),
  };

  return [guide, preview, make];
}
