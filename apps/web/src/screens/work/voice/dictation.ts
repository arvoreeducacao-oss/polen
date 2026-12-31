import type { DictationAudioType } from "@polen/shared";
import { ApiError } from "../../../lib/api.ts";
import { requestMarkerHeader, requestMarkerValue } from "@polen/shared";

const recordingCandidates: { recorder: string; upload: DictationAudioType }[] = [
  { recorder: "audio/webm;codecs=opus", upload: "audio/webm" },
  { recorder: "audio/webm", upload: "audio/webm" },
  { recorder: "audio/ogg;codecs=opus", upload: "audio/ogg" },
  { recorder: "audio/mp4", upload: "audio/mp4" },
];

export function recordingType(
  isSupported: (type: string) => boolean,
): { recorder: string; upload: DictationAudioType } | null {
  return recordingCandidates.find((candidate) => isSupported(candidate.recorder)) ?? null;
}

export function appendDictation(current: string, spoken: string): string {
  const text = spoken.trim();
  if (!text) return current;
  if (!current.trim()) return text;
  return /\s$/.test(current) ? `${current}${text}` : `${current} ${text}`;
}

export async function transcribeDictation(audio: Blob, type: DictationAudioType): Promise<string> {
  let response: Response;
  try {
    response = await fetch("/api/voice/transcriptions", {
      method: "POST",
      headers: { [requestMarkerHeader]: requestMarkerValue, "content-type": type },
      body: audio,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "offline");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: unknown };
    throw new ApiError(response.status, typeof body.error === "string" ? body.error : "unknown");
  }
  const body = (await response.json().catch(() => ({}))) as { text?: unknown };
  return typeof body.text === "string" ? body.text : "";
}
