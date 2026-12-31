import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  DictationAudioType,
  maxDictationBytes,
  realtimeVoices,
  SaveVoiceTranscriptBody,
  StartVoiceBody,
  type DictationErrorCode,
  type DictationStatus,
  type VoiceErrorCode,
} from "@polen/shared";
import { parseJson } from "../../../http/validation.ts";
import type { SettingsService } from "../../../settings/service.ts";
import { Preferences } from "../../../settings/service.ts";
import type { LocalModelStore } from "./local-model.ts";
import { VoiceError } from "./realtime.ts";
import type { VoiceService } from "./service.ts";

export function voiceRoutes(voice: VoiceService, settings: SettingsService, models: LocalModelStore): Hono {
  const app = new Hono();

  app.get("/options", async (c) => c.json({ connections: await voice.available(), voices: realtimeVoices }));

  app.post("/sessions", async (c) => {
    const body = await parseJson(c, StartVoiceBody);
    const preferences = await settings.read("preferences", Preferences);
    try {
      return c.json(await voice.start(body, { name: preferences.name }), 201);
    } catch (error) {
      const code: VoiceErrorCode = error instanceof VoiceError ? error.code : "unknown";
      return c.json({ error: code }, code === "unknown" ? 502 : 400);
    }
  });

  app.post("/transcripts", async (c) => {
    const body = await parseJson(c, SaveVoiceTranscriptBody);
    return c.json(await voice.saveTranscript(body), 201);
  });

  app.get("/dictation", async (c) => {
    const status: DictationStatus = { transcriber: await voice.dictationTranscriber() };
    return c.json(status);
  });

  app.get("/models/:file{.+}", (c) => models.serve(c.req.param("file"), c.req.header("range")));

  app.post(
    "/transcriptions",
    bodyLimit({ maxSize: maxDictationBytes, onError: (c) => c.json({ error: "too_large" }, 413) }),
    async (c) => {
      const type = DictationAudioType.safeParse(c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase());
      if (!type.success) return c.json({ error: "bad_audio" }, 400);
      const audio = new Uint8Array(await c.req.arrayBuffer());
      if (audio.byteLength === 0) return c.json({ error: "bad_audio" }, 400);
      const preferences = await settings.read("preferences", Preferences);
      try {
        return c.json({ text: await voice.transcribe(audio, type.data, preferences.locale) });
      } catch (error) {
        const code: DictationErrorCode = error instanceof VoiceError ? error.code : "unknown";
        return c.json({ error: code }, code === "unknown" ? 502 : 400);
      }
    },
  );

  return app;
}
