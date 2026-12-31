import { z } from "zod";
import {
  MediaClipBody,
  MediaClipStatusBody,
  MediaEffectBody,
  MediaImageBody,
  MediaMusicBody,
  MediaSpeechBody,
  clipModelsFromPicture,
  mediaCostMicros,
  mediaImageSizes,
  mediaModel,
  mediaPaths,
  type CompanyProvider,
  type MediaClipState,
  type MediaKind,
} from "@polen/shared";

const gatewayApi = "https://ai-gateway.vercel.sh/v4/ai";
const gatewayHeaders = (type: "speech" | "image" | "video", model: string) => ({
  "content-type": "application/json",
  "ai-gateway-protocol-version": "0.0.1",
  [`ai-${type}-model-specification-version`]: "4",
  "ai-model-id": model,
});

export type MediaCall = {
  model: string;
  micros: number;
  url: string;
  headers: Record<string, string>;
  body: string;
  read: (answer: unknown) => unknown;
};

type Asked = { model: string; amount: number; type: "speech" | "image" | "video"; path: string; body: unknown };

const Sound = z.object({ audio: z.base64().min(1) });
const Pictures = z.object({
  images: z.array(z.base64().min(1)).min(1),
  mediaTypes: z.array(z.string().nullable()).optional(),
});
const Started = z.object({ operation: z.json() });
const Clip = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url"), url: z.url({ protocol: /^https$/ }) }),
  z.object({ type: z.literal("base64"), data: z.base64().min(1) }),
  z.object({ type: z.literal("uploaded") }),
]);
const Status = z.discriminatedUnion("status", [
  z.object({ status: z.literal("pending") }),
  z.object({ status: z.literal("completed"), videos: z.array(Clip).min(1) }),
  z.object({ status: z.literal("error"), error: z.string() }),
  z.object({ status: z.literal("cancelled") }),
]);

function clipState(answer: unknown): MediaClipState {
  const status = Status.parse(answer);
  if (status.status === "pending") return { state: "working" };
  if (status.status === "cancelled") return { state: "failed", reason: "It was cancelled." };
  if (status.status === "error") return { state: "failed", reason: status.error.slice(0, 500) };
  const clip = status.videos[0];
  if (clip?.type === "url") return { state: "ready", clip: { from: "url", url: clip.url } };
  if (clip?.type === "base64") return { state: "ready", clip: { from: "data", data: clip.data } };
  return { state: "failed", reason: "The clip did not come back." };
}

const readSound = (answer: unknown) => ({ audio: Sound.parse(answer).audio });

function sound(model: string, amount: number, body: Record<string, unknown>): Asked {
  return { model, amount, type: "speech", path: "/speech-model", body };
}

type MediaRoute = {
  kind: MediaKind;
  ask: (json: unknown) => Asked | null;
  read: (answer: unknown) => unknown;
};

function route<Body>(
  kind: MediaKind,
  shape: z.ZodType<Body>,
  ask: (body: Body) => Asked | null,
  read: (answer: unknown) => unknown,
): MediaRoute {
  return {
    kind,
    ask: (json) => {
      const parsed = shape.safeParse(json);
      return parsed.success ? ask(parsed.data) : null;
    },
    read,
  };
}

const mediaRoutes: Record<string, MediaRoute> = {
  [mediaPaths.speech]: route(
    "speech",
    MediaSpeechBody,
    ({ model, text, voice }) => sound(model, text.length, { text, voice, outputFormat: "mp3" }),
    readSound,
  ),
  [mediaPaths.music]: route(
    "music",
    MediaMusicBody,
    ({ model, prompt, seconds }) =>
      sound(model, seconds, {
        text: prompt,
        outputFormat: "mp3",
        providerOptions: { elevenlabs: { musicLengthMs: Math.round(seconds * 1000), forceInstrumental: true } },
      }),
    readSound,
  ),
  [mediaPaths.effect]: route(
    "effect",
    MediaEffectBody,
    ({ model, prompt, seconds }) =>
      sound(model, seconds, {
        text: prompt,
        outputFormat: "mp3",
        providerOptions: { elevenlabs: { durationSeconds: seconds } },
      }),
    readSound,
  ),
  [mediaPaths.image]: route(
    "image",
    MediaImageBody,
    ({ model, prompt, shape }) => {
      const { width, height } = mediaImageSizes[shape];
      return {
        model,
        amount: 1,
        type: "image",
        path: "/image-model",
        body: {
          prompt,
          n: 1,
          size: `${width}x${height}`,
          ...(model.startsWith("bytedance/") ? { providerOptions: { bytedance: { watermark: false } } } : {}),
        },
      };
    },
    (answer) => {
      const { images, mediaTypes } = Pictures.parse(answer);
      return { image: images[0], mediaType: mediaTypes?.[0] ?? "image/png" };
    },
  ),
  [mediaPaths.clip]: route(
    "clip",
    MediaClipBody,
    ({ model, prompt, seconds, shape, image }) => {
      if (image && !clipModelsFromPicture.has(model)) return null;
      return {
        model,
        amount: seconds,
        type: "video",
        path: "/video-model/start",
        body: {
          prompt,
          n: 1,
          duration: seconds,
          aspectRatio: shape === "portrait" ? "9:16" : "16:9",
          resolution: "1280x720",
          generateAudio: false,
          ...(image ? { frameImages: [{ image: { type: "file", ...image }, frameType: "first_frame" }] } : {}),
        },
      };
    },
    (answer) => ({ operation: Started.parse(answer).operation }),
  ),
  [mediaPaths.clipStatus]: route(
    "clip",
    MediaClipStatusBody,
    ({ model, operation }) => ({ model, amount: 0, type: "video", path: "/video-model/status", body: { operation } }),
    clipState,
  ),
};

export function isMediaPath(suffix: string): boolean {
  return Object.hasOwn(mediaRoutes, suffix);
}

export function mediaCall(provider: CompanyProvider, suffix: string, json: unknown): MediaCall | null {
  const asked = mediaRoutes[suffix]?.ask(json);
  const known = asked ? mediaModel(provider, asked.model) : null;
  if (!asked || !known || known.kind !== mediaRoutes[suffix]?.kind) return null;
  return {
    model: asked.model,
    micros: mediaCostMicros(known.price, asked.amount),
    url: `${gatewayApi}${asked.path}`,
    headers: gatewayHeaders(asked.type, asked.model),
    body: JSON.stringify(asked.body),
    read: mediaRoutes[suffix].read,
  };
}
