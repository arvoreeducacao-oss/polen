import { z } from "zod";
import {
  analysisLimits,
  analysisToolName,
  type AnalysisFile,
  type AnalysisOutputFile,
  type MessagePart,
} from "@polen/shared";
import type { ChatRepository } from "../../chat/repository.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { conversationFiles } from "../../files/conversation-files.ts";
import type { FileService } from "../../files/service.ts";
import { parseToolInput, toolDefinition } from "../work/tool-schema.ts";
import type { AnalysisRuns, RunFailure } from "./runs.ts";
import { brand } from "@polen/shared/brand";

const runTimeoutMs = 150_000;
const modelOutputChars = 20_000;
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const outputMimes = new Set(["text/csv", "text/plain", "application/json", "image/png"]);

const RunPythonInput = z.object({
  code: z
    .string()
    .min(1)
    .max(analysisLimits.codeChars)
    .describe(
      "Python to run. pandas, numpy and matplotlib are available. Attached files are in /data. Print what you need to read.",
    ),
});

const failures: Record<RunFailure, string> = {
  no_window: `No ${brand.name} window is open to run Python. Ask the person to open ${brand.name} and try again.`,
  runtime_unavailable:
    "Python could not start in the person's browser. It downloads once from the internet; tell the person.",
  runtime_slow:
    "Python did not open within 20 seconds in the person's browser. It is still downloading and keeps loading in the background; tell the person and offer to try again in a moment.",
  timeout: "The code ran for too long and was stopped. Make it faster or work on a sample of the data.",
  crashed: "Python stopped unexpectedly, often because it ran out of memory. Try with less data.",
  stopped: "The run was stopped.",
};

export async function attachedFiles(repository: ChatRepository, conversationId: string): Promise<AnalysisFile[]> {
  const seen = new Map<string, AnalysisFile>();
  for (const part of await conversationFiles(repository, conversationId)) {
    if (seen.has(part.fileId)) continue;
    seen.set(part.fileId, { fileId: part.fileId, name: part.name, mime: part.mime, size: part.size });
  }
  return [...seen.values()];
}

export function analysisInstructions(files: AnalysisFile[]): string {
  const where =
    files.length > 0
      ? `Files attached to this conversation are in /data: ${files.map((file) => file.name).join(", ")}.`
      : "No files are attached yet.";
  return [
    `To analyze data, compute or draw charts, use ${analysisToolName}. It runs Python in the person's browser with pandas, numpy and matplotlib, without network or pip install.`,
    where,
    "Charts drawn with matplotlib are shown to the person. Files written to /output are given to them as downloads. Python cannot open Excel files: their sheets are already in the conversation as text, and import_spreadsheet opens them as a spreadsheet. A file in a connector such as Google Drive reaches /data only after you download it with that connector's download tool.",
    "Print only what you need to read, then explain the result in words.",
  ].join(" ");
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n[output cut at ${limit} characters]` : text;
}

function decodeImage(image: AnalysisOutputFile): Buffer | null {
  const bytes = Buffer.from(image.base64, "base64");
  return bytes.subarray(0, pngSignature.length).equals(pngSignature) ? bytes : null;
}

export function runPythonTool(options: {
  runs: AnalysisRuns;
  files: FileService;
  repository: ChatRepository;
}): ToolHandler {
  const { runs, files, repository } = options;

  const saveAttachment = async (name: string, mime: string, bytes: Buffer): Promise<MessagePart> => {
    const stored = await files.save({ name, mime, bytes: new Uint8Array(bytes) });
    return { type: "attachment", fileId: stored.id, name: stored.name, mime: stored.mime, size: stored.size };
  };

  return {
    definition: toolDefinition(
      analysisToolName,
      "Run Python on the files attached to this conversation, in the person's browser, with pandas, numpy and matplotlib. Returns what the code printed; charts and files written to /output are shown to the person.",
      RunPythonInput,
    ),
    run: async (input, context) => {
      const parsed = parseToolInput(RunPythonInput, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const outcome = await runs.execute({
        conversationId: context.conversationId,
        code: parsed.data.code,
        files: await attachedFiles(repository, context.conversationId),
        timeoutMs: runTimeoutMs,
        signal: context.signal,
      });
      if (outcome.kind === "failed") return { output: failures[outcome.reason], isError: true };

      const { result } = outcome;
      const parts: MessagePart[] = [];
      const charts: string[] = [];
      for (const image of result.images) {
        const bytes = decodeImage(image);
        if (!bytes) continue;
        parts.push(await saveAttachment(image.name, "image/png", bytes));
        charts.push(image.name);
      }
      const given: string[] = [];
      for (const output of result.outputs) {
        const mime = outputMimes.has(output.mime) ? output.mime : "application/octet-stream";
        if (mime === "image/png" && !decodeImage(output)) continue;
        parts.push(await saveAttachment(output.name, mime, Buffer.from(output.base64, "base64")));
        given.push(output.name);
      }

      const sections = [
        result.stdout.trim() ? `Printed:\n${truncate(result.stdout, modelOutputChars)}` : "Printed nothing.",
        result.error ? `Error:\n${truncate(result.error, modelOutputChars)}` : null,
        charts.length > 0 ? `Charts shown to the person: ${charts.join(", ")}.` : null,
        given.length > 0 ? `Files given to the person: ${given.join(", ")}.` : null,
      ].filter((section): section is string => section !== null);
      return { output: sections.join("\n\n"), isError: result.error !== null, parts };
    },
  };
}
