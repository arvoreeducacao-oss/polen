import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { maxDictationBytes } from "@polen/shared";
import { createEngine, type Engine } from "../../../app.ts";
import { testIdentity } from "../../../auth/test-identity.ts";
import { openDatabase } from "../../../db/client.ts";
import { connections } from "../../../db/schema.ts";
import { MemoryKeyStore, connectionKeyName } from "../../../keystore/key-store.ts";
import { LocalModelStore } from "./local-model.ts";
import type { ModelDictation } from "./model-dictation.ts";
import { VoiceError, type RealtimeClientFactory } from "./realtime.ts";
import { voiceRoutes } from "./routes.ts";
import { VoiceService, voiceInstructions } from "./service.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function setup(options: { refuse?: boolean; withoutKey?: boolean; dictation?: ModelDictation } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-voice-"));
  const keys = new MemoryKeyStore();
  const identity = testIdentity();
  const engine: Engine = await createEngine(
    { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [], server: identity.server },
    { keys, database: await openDatabase({ memory: true }), cliEnv: { PATH: "" }, identityKey: identity.key },
  );
  cleanups.push(() => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  await engine.database.db.insert(connections).values({
    id: "con_openai",
    provider: "openai",
    kind: "api_key",
    label: "OpenAI",
    baseUrl: null,
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    modelsJson: "[]",
    createdAt: new Date().toISOString(),
  });
  if (!options.withoutKey) keys.set(connectionKeyName("con_openai"), "sk-real");
  const calls: { apiKey: string; model: string; voice: string; instructions: string; sdp: string }[] = [];
  const heard: { apiKey: string; bytes: number; type: string }[] = [];
  const factory: RealtimeClientFactory = ({ apiKey }) => ({
    listModels: async () => ["gpt-realtime-2", "gpt-realtime-mini"],
    answer: async (input) => {
      if (options.refuse) throw new VoiceError("auth");
      calls.push({ apiKey, ...input });
      return "v=0 answer";
    },
    transcribe: async (input) => {
      if (options.refuse) throw new VoiceError("auth");
      heard.push({ apiKey, bytes: input.audio.byteLength, type: input.type });
      return "Draft the renewal email for Northwind";
    },
  });
  const { services } = engine;
  const voice = new VoiceService({
    connections: services.connections,
    keys,
    factory,
    chats: services.repository,
    hub: services.hub,
    ...(options.dictation ? { dictation: options.dictation } : {}),
  });
  const models = new LocalModelStore({
    dir: join(dataDir, "models"),
    fetch: (async () => new Response("unused")) as typeof fetch,
  });
  const routes = voiceRoutes(voice, services.settings, models);
  const post = (path: string, body: unknown) =>
    routes.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const sendAudio = (body: Uint8Array<ArrayBuffer>, type: string) =>
    routes.request("/transcriptions", { method: "POST", headers: { "content-type": type }, body });
  return { engine, routes, post, calls, heard, sendAudio };
}

describe("voice", () => {
  it("offer OpenAI keys with their realtime models", async () => {
    const { routes } = await setup();
    const body = (await (await routes.request("/options")).json()) as {
      connections: { connectionId: string; defaultModel: string }[];
      voices: string[];
    };
    expect(body.connections).toEqual([
      expect.objectContaining({ connectionId: "con_openai", defaultModel: "gpt-realtime-2" }),
    ]);
    expect(body.voices).toContain("cedar");
  });

  it("answer the browser's offer from the engine, without handing out the key", async () => {
    const { post, calls } = await setup();
    const response = await post("/sessions", {
      connectionId: "con_openai",
      model: "gpt-realtime-2",
      voice: "marin",
      sdp: "v=0 offer from the browser",
      locale: "pt-BR",
    });
    expect(response.status).toBe(201);
    const body = await response.text();
    expect(body).not.toContain("sk-real");
    expect(JSON.parse(body)).toEqual({ sdp: "v=0 answer", model: "gpt-realtime-2" });
    expect(calls[0]).toEqual(
      expect.objectContaining({ apiKey: "sk-real", voice: "marin", sdp: "v=0 offer from the browser" }),
    );
    expect(calls[0]?.instructions).toContain("Brazilian Portuguese");
  });

  it("explain a refused key", async () => {
    const { post } = await setup({ refuse: true });
    const response = await post("/sessions", { connectionId: "con_openai", sdp: "v=0 offer from the browser" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "auth" });
  });

  it("save the conversation when the call ends", async () => {
    const { post, engine } = await setup();
    const response = await post("/transcripts", {
      connectionId: "con_openai",
      model: "gpt-realtime-2",
      items: [
        { role: "user", text: "What should I open with on the renewal call tomorrow?" },
        { role: "assistant", text: "Open with the usage drop in October." },
      ],
    });
    const { conversationId } = (await response.json()) as { conversationId: string };
    const conversation = await engine.services.repository.getConversation(conversationId);
    expect(conversation?.title).toBe("What should I open with on the renewal call tomorrow?");
    const messages = await engine.services.repository.listMessages(conversationId);
    expect(messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(messages[1]?.modelLabel).toBe("gpt-realtime-2");
  });

  it("transcribe dictation with the OpenAI key, in the engine", async () => {
    const { routes, sendAudio, heard } = await setup();
    expect(await (await routes.request("/dictation")).json()).toEqual({ transcriber: "openai" });
    const response = await sendAudio(new Uint8Array([1, 2, 3, 4]), "audio/webm;codecs=opus");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).not.toContain("sk-real");
    expect(JSON.parse(body)).toEqual({ text: "Draft the renewal email for Northwind" });
    expect(heard).toEqual([{ apiKey: "sk-real", bytes: 4, type: "audio/webm" }]);
  });

  it("transcribe dictation with a company model first, and fall back to the OpenAI key when it cannot hear", async () => {
    const asked: { type: string; locale: string }[] = [];
    const answers: (string | null)[] = ["Draft the renewal email for Contoso.", null];
    const dictation: ModelDictation = {
      available: async () => true,
      transcribe: async (input) => {
        asked.push({ type: input.type, locale: input.locale });
        return answers.shift() ?? null;
      },
    };
    const { routes, sendAudio, heard } = await setup({ dictation });
    expect(await (await routes.request("/dictation")).json()).toEqual({ transcriber: "model" });
    expect(await (await sendAudio(new Uint8Array([1, 2]), "audio/mp4")).json()).toEqual({
      text: "Draft the renewal email for Contoso.",
    });
    expect(heard).toEqual([]);
    expect(await (await sendAudio(new Uint8Array([1, 2]), "audio/mp4")).json()).toEqual({
      text: "Draft the renewal email for Northwind",
    });
    expect(heard).toEqual([{ apiKey: "sk-real", bytes: 2, type: "audio/mp4" }]);
    expect(asked).toEqual([
      { type: "audio/mp4", locale: "auto" },
      { type: "audio/mp4", locale: "auto" },
    ]);
  });

  it("refuse dictation that is not audio, empty or too large", async () => {
    const { sendAudio, heard } = await setup();
    expect((await sendAudio(new Uint8Array([1]), "text/plain")).status).toBe(400);
    expect((await sendAudio(new Uint8Array(), "audio/webm")).status).toBe(400);
    const large = await sendAudio(new Uint8Array(maxDictationBytes + 1), "audio/webm");
    expect(large.status).toBe(413);
    expect(await large.json()).toEqual({ error: "too_large" });
    expect(heard).toEqual([]);
  });

  it("transcribe on the device when there is no key, and say when the key is refused", async () => {
    const missing = await setup({ withoutKey: true });
    expect(await (await missing.routes.request("/dictation")).json()).toEqual({ transcriber: "device" });
    const noKey = await missing.sendAudio(new Uint8Array([1]), "audio/webm");
    expect(await noKey.json()).toEqual({ error: "no_connection" });
    const refused = await (await setup({ refuse: true })).sendAudio(new Uint8Array([1]), "audio/mp4");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "auth" });
  });

  it("serve the files of the on-device dictation model and nothing else", async () => {
    const { routes } = await setup();
    expect((await routes.request("/models/northwind/notes.json")).status).toBe(404);
  });

  it("keep spoken answers short", () => {
    expect(voiceInstructions({ locale: "en", today: "2026-11-25", name: "" })).toContain("one to three sentences");
  });
});
