import OpenAI, { toFile } from "openai";
import type { DictationAudioType, RealtimeVoice, VoiceErrorCode } from "@polen/shared";

export class VoiceError extends Error {
  readonly code: VoiceErrorCode;
  constructor(code: VoiceErrorCode) {
    super(code);
    this.code = code;
  }
}

export interface RealtimeClient {
  listModels(): Promise<string[]>;
  answer(input: { model: string; voice: RealtimeVoice; instructions: string; sdp: string }): Promise<string>;
  transcribe(input: { audio: Uint8Array; type: DictationAudioType }): Promise<string>;
}

const audioExtensions: Record<DictationAudioType, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

function providerError(error: unknown): VoiceError {
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
    return new VoiceError("auth");
  }
  if (error instanceof OpenAI.NotFoundError || error instanceof OpenAI.BadRequestError) {
    return new VoiceError("unavailable");
  }
  return new VoiceError("unknown");
}

export const defaultRealtimeModel = "gpt-realtime";
const transcriptionModel = "gpt-4o-mini-transcribe";
const secretLifetimeSeconds = 120;

function rank(model: string): number {
  if (/mini/.test(model)) return 0;
  const match = /(\d+(?:\.\d+)?)/.exec(model);
  return match ? Number(match[1]) + 1 : 1;
}

const openAiBaseUrl = "https://api.openai.com/v1";

export class OpenAiRealtime implements RealtimeClient {
  private readonly client: OpenAI;

  constructor(options: { apiKey: string }) {
    this.client = new OpenAI({ apiKey: options.apiKey, baseURL: openAiBaseUrl, maxRetries: 1 });
  }

  async listModels(): Promise<string[]> {
    const found: string[] = [];
    for await (const model of this.client.models.list()) {
      if (/realtime/.test(model.id) && !/\d{4}-\d{2}-\d{2}/.test(model.id) && !/preview/.test(model.id)) {
        found.push(model.id);
      }
    }
    return found.sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
  }

  async answer(input: { model: string; voice: RealtimeVoice; instructions: string; sdp: string }): Promise<string> {
    let secret: string;
    try {
      const created = await this.client.realtime.clientSecrets.create({
        expires_after: { anchor: "created_at", seconds: secretLifetimeSeconds },
        session: {
          type: "realtime",
          model: input.model,
          instructions: input.instructions,
          audio: {
            input: { transcription: { model: transcriptionModel } },
            output: { voice: input.voice },
          },
        },
      });
      secret = created.value;
    } catch (error) {
      throw providerError(error);
    }
    const response = await fetch(`${openAiBaseUrl}/realtime/calls`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/sdp" },
      body: input.sdp,
    }).catch(() => null);
    if (!response) throw new VoiceError("unknown");
    if (response.status === 401 || response.status === 403) throw new VoiceError("auth");
    if (!response.ok)
      throw new VoiceError(response.status === 404 || response.status === 400 ? "unavailable" : "unknown");
    return response.text();
  }

  async transcribe(input: { audio: Uint8Array; type: DictationAudioType }): Promise<string> {
    try {
      const file = await toFile(input.audio, `dictation.${audioExtensions[input.type]}`, { type: input.type });
      const result = await this.client.audio.transcriptions.create({ file, model: transcriptionModel });
      return result.text.trim();
    } catch (error) {
      throw providerError(error);
    }
  }
}

export type RealtimeClientFactory = (input: { apiKey: string }) => RealtimeClient;

export const defaultRealtimeClientFactory: RealtimeClientFactory = (input) => new OpenAiRealtime(input);
