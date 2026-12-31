import { z } from "zod";
import {
  editableClipMime,
  maxEditableImageBytes,
  mediaClipSeconds,
  mediaCostMicros,
  mediaLimits,
  mediaPaths,
  MediaClipStarted,
  MediaClipState,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import type { ApprovalService } from "../../../approvals/service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { companyConnectionId } from "../../../company/adapter.ts";
import { MediaFailure, type CompanyMedia, type OpenMedia } from "../../../company/media.ts";
import type { FileService } from "../../../files/service.ts";
import { guardedFetch, type OutboundFetch } from "../../../net/outbound-fetch.ts";
import { readUpTo } from "../../../net/read-up-to.ts";
import type { UsageRecorder } from "../../../usage/recorder.ts";
import { parseToolInput, toolDefinition } from "../tool-schema.ts";

export const createClipToolName = "create_clip";

const qualities = ["draft", "good", "best"] as const;
const checkEveryMs = 6_000;
const maxChecks = 100;

const CreateClipInput = z.object({
  prompt: z
    .string()
    .trim()
    .min(10)
    .max(mediaLimits.promptCharacters)
    .describe(
      "One continuous shot, in English: the subject and what it does, the place, the light, the lens and how the camera moves. No text, logos or real people in it: write those in the scene, over the clip.",
    ),
  seconds: z.union([z.literal(4), z.literal(6), z.literal(8)]).describe(`${mediaClipSeconds.join(", ")} seconds.`),
  shape: z.enum(["portrait", "landscape"]),
  quality: z
    .enum(qualities)
    .optional()
    .describe("draft: the cheapest, good to try an idea. good: when left out. best: several times the price."),
});

export const createClipInstructions = `Filmed clips: ${createClipToolName} films a shot of 4 to 8 seconds with the company's video model, for a scene that needs a real place, a person, nature or an object in motion. It costs from cents to dollars, and the person approves each one with its price. Most scenes are better drawn, which is free and can be edited: use a clip where drawing cannot do it, or when the person asks for filmed or realistic footage, and at most three in a film unless they ask for more.`;

class ClipProblem extends Error {}

const pause = (milliseconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, milliseconds);
    signal.addEventListener("abort", done, { once: true });
  });

export function createClipTool(deps: {
  media: Pick<CompanyMedia, "open" | "ask">;
  approvals: Pick<ApprovalService, "request">;
  files: Pick<FileService, "save">;
  usage: Pick<UsageRecorder, "record">;
  fetch?: OutboundFetch;
  wait?: typeof pause;
}): ToolHandler {
  const get = deps.fetch ?? guardedFetch();
  const wait = deps.wait ?? pause;

  const download = async (state: Extract<MediaClipState, { state: "ready" }>, signal: AbortSignal): Promise<Buffer> => {
    if (state.clip.from === "data") return Buffer.from(state.clip.data, "base64");
    if (!state.clip.url.startsWith("https://"))
      throw new ClipProblem("The clip came from an address that is not safe.");
    const response = await get(state.clip.url, { signal }).catch(() => null);
    if (!response?.ok) throw new ClipProblem("The clip was filmed, and its file could not be downloaded.");
    const bytes = await readUpTo(response.body, maxEditableImageBytes);
    if (!bytes) throw new ClipProblem("The clip was filmed, and its file is too large to use here.");
    return Buffer.from(bytes);
  };

  const film = async (
    from: OpenMedia,
    body: Record<string, unknown>,
    context: { conversationId: string; signal: AbortSignal },
    onStart: () => Promise<void>,
  ): Promise<Buffer> => {
    const ask = { from, ...context };
    const { operation } = await deps.media.ask({ ...ask, path: mediaPaths.clip, body, answer: MediaClipStarted });
    await onStart();
    let misses = 0;
    for (let check = 0; check < maxChecks; check += 1) {
      await wait(checkEveryMs, context.signal);
      context.signal.throwIfAborted();
      try {
        const state = await deps.media.ask({
          ...ask,
          path: mediaPaths.clipStatus,
          body: { operation },
          answer: MediaClipState,
        });
        misses = 0;
        if (state.state === "failed") throw new ClipProblem(`The video model could not film it: ${state.reason}`);
        if (state.state === "ready") return await download(state, context.signal);
      } catch (error) {
        misses += 1;
        if (!(error instanceof MediaFailure) || misses > 3) throw error;
      }
    }
    throw new ClipProblem("The clip took too long.");
  };

  return {
    definition: toolDefinition(
      createClipToolName,
      `Film a short clip with the company's video model. The person approves each one because it is paid. It takes one to three minutes and has no sound. Returns a file id to place in a scene of a video; ${brand.name} shows a clip to the person only inside a video.`,
      CreateClipInput,
    ),
    run: async (input, context) => {
      const parsed = parseToolInput(CreateClipInput, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const { prompt, seconds, shape, quality = "good" } = parsed.data;
      const offered = (await deps.media.open())
        .filter(({ model }) => model.kind === "clip")
        .sort((a, b) => a.model.price.micros - b.model.price.micros);
      const from = offered[Math.round(((offered.length - 1) * qualities.indexOf(quality)) / (qualities.length - 1))];
      if (!from) return { output: "The company does not offer a video model.", isError: true };
      const costMicros = mediaCostMicros(from.model.price, seconds);
      const cost = `$${(costMicros / 1_000_000).toFixed(2)}`;
      const decision = await deps.approvals.request(
        {
          conversationId: context.conversationId,
          messageId: null,
          kind: "tool",
          title: `Film ${seconds} seconds with ${from.model.label}, about ${cost}`,
          message: { key: "work.clip.approval", params: { model: from.model.label, seconds, cost } },
          detail: prompt,
          source: from.model.label,
          scopeKey: `${createClipToolName}:${from.model.id}`,
          label: from.model.label,
        },
        context.signal,
      );
      if (decision === "deny") {
        return { output: "The person did not approve this clip. Draw the scene instead, or ask.", isError: true };
      }
      try {
        const bytes = await film(from, { prompt, seconds, shape }, context, () =>
          deps.usage.record({
            connectionId: companyConnectionId(from.orgConnectionId),
            modelId: from.model.id,
            purpose: "video",
            inputTokens: 0,
            outputTokens: 0,
            costMicros,
          }),
        );
        if (bytes.toString("latin1", 4, 8) !== "ftyp" || bytes.byteLength > maxEditableImageBytes) {
          throw new ClipProblem("The clip came in a form that cannot be played here.");
        }
        const file = await deps.files.save({
          name: `${
            prompt
              .replace(/[^\p{L}\p{N}]+/gu, " ")
              .slice(0, 50)
              .trim() || "clip"
          }.mp4`,
          mime: editableClipMime,
          bytes: new Uint8Array(bytes),
          conversationId: context.conversationId,
          origin: "generated",
        });
        return {
          output: `Filmed ${seconds} seconds, ${shape}: ${file.id}. In a scene of ${seconds} seconds or less: <video src="moss-file:${file.id}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></video>, with the words over it.`,
          isError: false,
        };
      } catch (error) {
        if (!(error instanceof ClipProblem) && !(error instanceof MediaFailure)) throw error;
        return { output: error.message, isError: true };
      }
    },
  };
}
