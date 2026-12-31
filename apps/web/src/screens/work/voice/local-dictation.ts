import {
  localDictationBytes,
  localDictationFiles,
  localDictationModel,
  type LocalDictationDevice,
  type SpokenLanguage,
} from "@polen/shared";
import type { Locale } from "@polen/shared/i18n";

export const whisperSampleRate = 16_000;
export const localModelCacheName = "transformers-cache";
const languageMargin = 1;

export function localModelHost(origin: string): string {
  return `${origin}/api/voice/models/${localDictationModel.revision}/`;
}

export function localModelFileUrl(origin: string, path: string): string {
  return `${localModelHost(origin)}${localDictationModel.repo}/${path}`;
}

export function appLanguage(locale: Locale): SpokenLanguage {
  return locale === "pt-BR" ? "pt" : "en";
}

export function pickLanguage(scores: Record<SpokenLanguage, number> | null, fallback: SpokenLanguage): SpokenLanguage {
  if (!scores || !Number.isFinite(scores.en) || !Number.isFinite(scores.pt)) return fallback;
  if (Math.abs(scores.en - scores.pt) < languageMargin) return fallback;
  return scores.en > scores.pt ? "en" : "pt";
}

export function preparedFraction(loaded: ReadonlyMap<string, number>, device: LocalDictationDevice): number {
  let total = 0;
  for (const file of localDictationFiles(device)) total += Math.min(loaded.get(file.path) ?? 0, file.bytes);
  return Math.min(1, total / localDictationBytes(device));
}

export function localModelMegabytes(device: LocalDictationDevice): number {
  return Math.round(localDictationBytes(device) / 1_000_000);
}

export function mixToMono(channels: Float32Array<ArrayBuffer>[]): Float32Array<ArrayBuffer> {
  const [first, ...rest] = channels;
  if (!first) return new Float32Array();
  if (rest.length === 0) return first;
  const mixed = new Float32Array(first.length);
  for (const channel of channels) {
    for (let index = 0; index < mixed.length; index += 1) mixed[index] = (mixed[index] ?? 0) + (channel[index] ?? 0);
  }
  for (let index = 0; index < mixed.length; index += 1) mixed[index] = (mixed[index] ?? 0) / channels.length;
  return mixed;
}
