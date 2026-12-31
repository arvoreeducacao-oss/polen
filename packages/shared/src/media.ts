import { z } from "zod";
import type { CompanyProvider } from "./org.ts";

export const mediaKinds = ["speech", "music", "effect", "image", "clip"] as const;
export type MediaKind = (typeof mediaKinds)[number];

export const mediaUnits = ["character", "second", "image"] as const;
export const MediaPrice = z.object({
  unit: z.enum(mediaUnits),
  micros: z.number().int().positive().max(100_000_000),
});
export type MediaPrice = z.infer<typeof MediaPrice>;

export type MediaModel = { id: string; label: string; kind: MediaKind; price: MediaPrice };

const model = (id: string, label: string, kind: MediaKind, unit: MediaPrice["unit"], micros: number): MediaModel => ({
  id,
  label,
  kind,
  price: { unit, micros },
});

const gatewayMedia: readonly MediaModel[] = [
  model("elevenlabs/eleven-v4", "Eleven v4", "speech", "character", 80),
  model("elevenlabs/eleven-flash-v2.5", "Eleven Flash v2.5", "speech", "character", 40),
  model("elevenlabs/music-v2.5", "Eleven Music v2.5", "music", "second", 2_500),
  model("elevenlabs/sound-effects-v2", "Eleven Sound Effects v2", "effect", "second", 2_000),
  model("bytedance/seedream-5.5", "Seedream 5.5", "image", "image", 20_000),
  model("bfl/flux-3.1-image", "FLUX 3.1", "image", "image", 21_000),
  model("google/veo-3.1-lite-generate-001", "Veo 3.1 Lite", "clip", "second", 30_000),
  model("google/veo-3.1-fast-generate-001", "Veo 3.1 Fast", "clip", "second", 100_000),
  model("google/veo-3.1-generate-001", "Veo 3.1", "clip", "second", 200_000),
];

export const clipModelsFromPicture: ReadonlySet<string> = new Set([
  "google/veo-3.1-fast-generate-001",
  "google/veo-3.1-generate-001",
]);

export function mediaModelsOf(provider: CompanyProvider | string): readonly MediaModel[] {
  return provider === "vercel" ? gatewayMedia : [];
}

export function mediaModel(provider: CompanyProvider | string, modelId: string): MediaModel | null {
  return mediaModelsOf(provider).find((entry) => entry.id === modelId) ?? null;
}

export function mediaModelById(modelId: string): MediaModel | null {
  return gatewayMedia.find((entry) => entry.id === modelId) ?? null;
}

const ModelId = z.string().min(1).max(200);

export const mediaLimits = {
  speechCharacters: 3_000,
  promptCharacters: 4_000,
  musicSeconds: { min: 3, max: 180 },
  effectSeconds: { min: 0.5, max: 22 },
} as const;

const VoiceId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const Prompt = z.string().trim().min(1).max(mediaLimits.promptCharacters);

export const MediaSpeechBody = z.strictObject({
  model: ModelId,
  text: z.string().trim().min(1).max(mediaLimits.speechCharacters),
  voice: VoiceId,
});
export type MediaSpeechBody = z.infer<typeof MediaSpeechBody>;

export const MediaMusicBody = z.strictObject({
  model: ModelId,
  prompt: Prompt,
  seconds: z.number().min(mediaLimits.musicSeconds.min).max(mediaLimits.musicSeconds.max),
});
export type MediaMusicBody = z.infer<typeof MediaMusicBody>;

export const MediaEffectBody = z.strictObject({
  model: ModelId,
  prompt: Prompt,
  seconds: z.number().min(mediaLimits.effectSeconds.min).max(mediaLimits.effectSeconds.max),
});
export type MediaEffectBody = z.infer<typeof MediaEffectBody>;

export const mediaImageSizes = {
  square: { width: 1536, height: 1536 },
  portrait: { width: 1152, height: 2048 },
  landscape: { width: 2048, height: 1152 },
} as const;
export const MediaShape = z.enum(["square", "portrait", "landscape"]);
export type MediaShape = z.infer<typeof MediaShape>;

export const MediaImageBody = z.strictObject({ model: ModelId, prompt: Prompt, shape: MediaShape });
export type MediaImageBody = z.infer<typeof MediaImageBody>;

export const mediaClipSeconds = [4, 6, 8] as const;
export const MediaClipBody = z.strictObject({
  model: ModelId,
  prompt: Prompt,
  seconds: z.union([z.literal(4), z.literal(6), z.literal(8)]),
  shape: z.enum(["portrait", "landscape"]),
  image: z
    .strictObject({
      mediaType: z.enum(["image/png", "image/jpeg", "image/webp"]),
      data: z.base64().max(300_000),
    })
    .optional(),
});
export type MediaClipBody = z.infer<typeof MediaClipBody>;

export const MediaClipStatusBody = z.strictObject({ model: ModelId, operation: z.json() });
export type MediaClipStatusBody = z.infer<typeof MediaClipStatusBody>;

export const mediaPaths = {
  speech: "/v1/media/speech",
  music: "/v1/media/music",
  effect: "/v1/media/effect",
  image: "/v1/media/image",
  clip: "/v1/media/clip",
  clipStatus: "/v1/media/clip/status",
} as const;

export function mediaCostMicros(price: MediaPrice, amount: number): number {
  return Math.ceil(price.micros * amount);
}

export const MediaSound = z.object({ audio: z.base64().min(1) });
export const MediaImage = z.object({ image: z.base64().min(1), mediaType: z.string().max(100) });
export const MediaClipStarted = z.object({ operation: z.json() });
export const MediaClipState = z.discriminatedUnion("state", [
  z.object({ state: z.literal("working") }),
  z.object({ state: z.literal("failed"), reason: z.string().max(500) }),
  z.object({
    state: z.literal("ready"),
    clip: z.discriminatedUnion("from", [
      z.object({ from: z.literal("url"), url: z.url() }),
      z.object({ from: z.literal("data"), data: z.base64().min(1) }),
    ]),
  }),
]);
export type MediaClipState = z.infer<typeof MediaClipState>;
