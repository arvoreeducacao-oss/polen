import { z } from "zod";
import {
  mediaCostMicros,
  mediaLimits,
  mediaPaths,
  MediaSound,
  videoSoundKinds,
  type MediaKind,
  type VideoSoundKind,
} from "@polen/shared";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { companyConnectionId } from "../../../company/adapter.ts";
import { MediaFailure, type CompanyMedia, type OpenMedia } from "../../../company/media.ts";
import type { FileService } from "../../../files/service.ts";
import { mp3Seconds } from "../../../files/sound-length.ts";
import type { UsageRecorder } from "../../../usage/recorder.ts";
import { parseToolInput, toolDefinition } from "../tool-schema.ts";

export const createSoundToolName = "create_sound";

const voices: Record<string, string> = {
  sarah: "EXAVITQu4vr4xnSDxMaL",
  bella: "hpp4J3VqNfWAUOO0d1Us",
  george: "JBFqnCBsd6RMkjVDRZzb",
  roger: "CwhRBWXzGAHq8TQ4Fs17",
};
const defaultVoice = "sarah";
const voiceIdPattern = /^[A-Za-z0-9]{16,40}$/;
const atOnce = 3;

const mediaKindOf: Record<VideoSoundKind, MediaKind> = { voice: "speech", music: "music", effect: "effect" };

const SoundRequest = z.object({
  kind: z.enum(videoSoundKinds),
  text: z
    .string()
    .trim()
    .min(1)
    .max(mediaLimits.speechCharacters)
    .describe(
      "voice: the exact words to say, numbers written out as they are spoken, one sentence or two; [pause] makes a short silence. music, effect: a description in English of what is heard: instruments, tempo, mood and how it grows, or the object and the room.",
    ),
  seconds: z
    .number()
    .min(mediaLimits.effectSeconds.min)
    .max(mediaLimits.musicSeconds.max)
    .optional()
    .describe(
      `Needed for music, ${mediaLimits.musicSeconds.min} to ${mediaLimits.musicSeconds.max}, and for an effect, up to ${mediaLimits.effectSeconds.max}. A voice lasts what its words take.`,
    ),
  voice: z
    .string()
    .trim()
    .max(64)
    .optional()
    .describe(
      "sarah: a warm woman. bella: a bright woman. george: a calm man who tells stories. roger: a relaxed man. Or an ElevenLabs voice id, when a skill of the company names one. Every voice speaks every language. Keep one voice in a video. sarah when left out.",
    ),
});

const CreateSoundInput = z.object({ sounds: z.array(SoundRequest).min(1).max(20) });
type SoundRequest = z.infer<typeof SoundRequest>;

export const createSoundInstructions = `Sound: ${createSoundToolName} makes a voice, music or a sound effect with the company's AI, for cents. Use it for a video that should be heard, and when the person asks for a narration, a voice or music on its own: then give them the file as a link, [name](moss-file:file_…). Only use a voice of a real person when a skill of the company names it.`;

class RequestProblem extends Error {}

function voiceIdOf(asked: string | undefined): string {
  const name = asked ?? defaultVoice;
  const id = voices[name.toLowerCase()] ?? (voiceIdPattern.test(name) ? name : null);
  if (!id)
    throw new RequestProblem(`There is no voice ${JSON.stringify(name)}. Use ${Object.keys(voices).join(", ")}.`);
  return id;
}

function askedFor({ kind, text, seconds, voice }: SoundRequest) {
  if (kind === "voice") {
    return { path: mediaPaths.speech, body: { text, voice: voiceIdOf(voice) }, amount: text.length };
  }
  const limits = kind === "music" ? mediaLimits.musicSeconds : mediaLimits.effectSeconds;
  if (seconds === undefined || seconds < limits.min || seconds > limits.max) {
    throw new RequestProblem(`For ${kind}, seconds goes from ${limits.min} to ${limits.max}.`);
  }
  if (text.length > mediaLimits.promptCharacters) {
    throw new RequestProblem(`Describe it in up to ${mediaLimits.promptCharacters} characters.`);
  }
  return { path: mediaPaths[kind], body: { prompt: text, seconds }, amount: seconds };
}

function fileNameOf(text: string): string {
  const words = text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 50)
    .trim();
  return `${words || "sound"}.mp3`;
}

export function createSoundTool(deps: {
  media: Pick<CompanyMedia, "open" | "ask">;
  files: Pick<FileService, "save">;
  usage: Pick<UsageRecorder, "record">;
}): ToolHandler {
  const make = async (
    request: SoundRequest,
    open: readonly OpenMedia[],
    context: { conversationId: string; signal: AbortSignal },
  ): Promise<string> => {
    const from = open.find(({ model }) => model.kind === mediaKindOf[request.kind]);
    if (!from) throw new RequestProblem(`The company does not offer an AI for ${request.kind}.`);
    const { path, body, amount } = askedFor(request);
    const { audio } = await deps.media.ask({ from, path, body, answer: MediaSound, ...context });
    await deps.usage.record({
      connectionId: companyConnectionId(from.orgConnectionId),
      modelId: from.model.id,
      purpose: "voice",
      inputTokens: 0,
      outputTokens: 0,
      costMicros: mediaCostMicros(from.model.price, amount),
    });
    const bytes = Buffer.from(audio, "base64");
    const seconds = mp3Seconds(bytes);
    if (seconds === null) throw new RequestProblem("The sound came in a form that cannot be played.");
    const file = await deps.files.save({
      name: fileNameOf(request.text),
      mime: "audio/mpeg",
      bytes: new Uint8Array(bytes),
      conversationId: context.conversationId,
      origin: "generated",
    });
    return `${file.id} · ${seconds} seconds`;
  };
  return {
    definition: toolDefinition(
      createSoundToolName,
      "Make voices, music and sound effects with the company's AI. Returns a file id and the exact length of each one, to use in the sounds of a video. Ask for all the voices of a video in one call, one entry per sentence, before you time the scenes.",
      CreateSoundInput,
    ),
    run: async (input, context) => {
      const parsed = parseToolInput(CreateSoundInput, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const { sounds } = parsed.data;
      const open = await deps.media.open();
      const lines: string[] = sounds.map(() => "");
      let made = 0;
      let next = 0;
      const work = async () => {
        for (let at = next++; at < sounds.length; at = next++) {
          const request = sounds[at];
          if (!request || context.signal.aborted) return;
          const what = `${at + 1}. ${request.kind} ${JSON.stringify(request.text.slice(0, 80))}`;
          try {
            lines[at] = `${what}: ${await make(request, open, context)}`;
            made += 1;
          } catch (error) {
            if (!(error instanceof RequestProblem) && !(error instanceof MediaFailure)) throw error;
            lines[at] = `${what}: not made. ${error.message}`;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(atOnce, sounds.length) }, work));
      context.signal.throwIfAborted();
      return { output: lines.join("\n"), isError: made === 0 };
    },
  };
}
