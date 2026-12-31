import { z } from "zod";
import { startCodeWorkToolName } from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { findExecutable } from "../../providers/cli/process.ts";
import { CodeError } from "./errors.ts";
import type { CodePlace } from "./place.ts";
import { scratchInput, scratchOutput, type ScratchFolders } from "./scratch.ts";
import { brand } from "@polen/shared/brand";

const StartInput = z.object({ reason: z.string().max(300).optional() });

export type Runtime = "python3" | "node";

export async function findRuntimes(place: CodePlace, env: NodeJS.ProcessEnv): Promise<Runtime[]> {
  if (place.host.kind === "local") {
    const found: Runtime[] = [];
    const python = findExecutable("python3", env);
    if (
      python &&
      (process.platform !== "darwin" || python !== "/usr/bin/python3" || (await hasDeveloperTools(place)))
    ) {
      found.push("python3");
    }
    if (findExecutable("node", env)) found.push("node");
    return found;
  }
  const result = await place.host.processes
    .runShell({
      command: "command -v python3 >/dev/null && echo python3; command -v node >/dev/null && echo node; true",
      cwd: place.root ?? place.scratch,
      env: {},
      timeoutMs: 10_000,
      signal: AbortSignal.timeout(15_000),
    })
    .catch(() => null);
  const lines = new Set((result?.output ?? "").split("\n").map((line) => line.trim()));
  return (["python3", "node"] as const).filter((name) => lines.has(name));
}

async function hasDeveloperTools(place: CodePlace): Promise<boolean> {
  const result = await place.host.processes
    .execFile({
      file: "/usr/bin/xcode-select",
      args: ["-p"],
      cwd: place.home,
      env: {},
      timeoutMs: 5_000,
      maxBuffer: 64_000,
    })
    .catch(() => null);
  return result?.code === 0;
}

export const autonomousScratchLine =
  "Nobody approves anything in this conversation: write each script to a file in the folder and run that file. Inline code (python3 -c, node -e, a heredoc into an interpreter), installing packages and other commands that reach the network are refused. Deleting works only inside this folder with relative paths (rm data.csv, rm -r work): before you finish, delete the temporary files and scripts that hold personal data, but never a file in output/, since those are sent at the end of the turn. Every file you save in output/ during this turn is sent with your answer: put spreadsheets, CSVs, charts, PDFs and long tables there instead of pasting them.";

export const videoScratchLine = `For a video that create_video cannot make, because it needs a script, a canvas, a clip inside it or a sound file, call ${startCodeWorkToolName}, then video_page_guide, and follow it.`;

const autonomousVideoLine =
  "A video made with create_video is not sent with your answer. When the person should receive the video, make the MP4 in output/ with video_page_guide and make_video instead.";

export function scratchInstructions(options: { autonomous?: boolean; videos?: boolean } = {}): string {
  return [
    `When doing what the person asked is clearly better with code, call ${startCodeWorkToolName}: analysing a big spreadsheet or many files, converting or merging files, making a chart or a file to download, cleaning or collecting a list.`,
    "It gives this conversation its own private folder with the person's attached files, and adds tools to run commands and read and write files there.",
    "For a quick calculation or a simple chart, use run_python instead when it is available.",
    "The person may not be technical: do not talk about folders, commands or code unless they ask. Say in one line that you will work on it with code, do it, then explain the result in plain words.",
    ...(options.videos ? [videoScratchLine] : []),
    ...(options.autonomous ? [autonomousScratchLine] : []),
    ...(options.autonomous && options.videos ? [autonomousVideoLine] : []),
  ].join(" ");
}

function runtimeLine(runtimes: Runtime[]): string {
  if (runtimes.length === 0)
    return "Neither python3 nor node is available here. Use the shell and say plainly if the task needs a program the person must install.";
  return `Available here: ${runtimes.join(", ")}. Installing packages reaches the internet and asks the person first.`;
}

export function startCodeWorkTool(options: {
  scratch: ScratchFolders;
  runtimes: () => Promise<Runtime[]>;
}): ToolHandler {
  return {
    definition: {
      name: startCodeWorkToolName,
      description:
        "Give this conversation its own private folder to work in with code. The person's attachments are copied to input/, and what you produce goes to output/. After this call you also get bash, read_file, list_files, search_files, write_file and edit_file, all inside that folder.",
      inputSchema: {
        properties: {
          reason: { type: "string", description: "In a few words, what you will do with code." },
        },
      },
    },
    run: async (input, context) => {
      const parsed = StartInput.safeParse(input ?? {});
      if (!parsed.success) return { output: "Invalid input.", isError: true };
      try {
        await options.scratch.start(context.conversationId);
      } catch (error) {
        if (error instanceof CodeError && error.code === "company_blocked") {
          return {
            output: "The person's company does not allow working with code here. Do the task without code.",
            isError: true,
          };
        }
        if (error instanceof CodeError && error.code === "already_attached") {
          return {
            output: "This conversation already works in a folder. Use the file and shell tools.",
            isError: true,
          };
        }
        return {
          output: `${brand.name} could not open a folder for this conversation. Do the task without code.`,
          isError: true,
        };
      }
      const copied = await options.scratch.inputFiles(context.conversationId);
      const runtimes = await options.runtimes().catch(() => []);
      return {
        output: [
          "This conversation now has its own folder.",
          copied.length > 0
            ? `The person's files are in ${scratchInput}/: ${copied.join(", ")}.`
            : `No files are attached; ${scratchInput}/ is empty.`,
          `Save everything you produce in ${scratchOutput}/ and never change the files in ${scratchInput}/.`,
          "Use bash, read_file, list_files, search_files, write_file and edit_file. Paths are relative to the folder. Running a program may ask the person for approval.",
          runtimeLine(runtimes),
        ].join(" "),
        isError: false,
        revealDeferred: true,
      };
    },
  };
}

export function deferredCodeTools(tools: ToolHandler[], hasFolder: (conversationId: string) => Promise<boolean>) {
  return tools.map((tool): ToolHandler => ({
    ...tool,
    deferred: true,
    run: async (input, context) => {
      if (!(await hasFolder(context.conversationId))) {
        return {
          output: `This conversation has no folder yet. Call ${startCodeWorkToolName} first.`,
          isError: true,
        };
      }
      return tool.run(input, context);
    },
  }));
}
