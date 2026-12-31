import type {
  DictationAudioType,
  DictationTranscriber,
  SaveVoiceTranscriptBody,
  StartVoiceBody,
  VoiceConnection,
} from "@polen/shared";
import { headline } from "../../../chat/chat-service.ts";
import { publicMessage, type ChatRepository } from "../../../chat/repository.ts";
import type { StreamHub } from "../../../chat/stream-hub.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import { connectionKeyName, type KeyStore } from "../../../keystore/key-store.ts";
import type { ModelDictation } from "./model-dictation.ts";
import { VoiceError, defaultRealtimeModel, type RealtimeClientFactory } from "./realtime.ts";
import { brand } from "@polen/shared/brand";

const modelCacheMs = 10 * 60 * 1000;

export function voiceInstructions(input: { locale: "en" | "pt-BR"; today: string; name: string }): string {
  return [
    `You are ${brand.name}, a personal AI assistant, talking with the person by voice.`,
    `Today's date is ${input.today}.`,
    input.locale === "pt-BR"
      ? "Speak Brazilian Portuguese unless the person speaks another language."
      : "Speak the language the person speaks.",
    input.name ? `The person's name is ${input.name}.` : "",
    "Keep answers short and natural for speech: one to three sentences, no lists or Markdown, no URLs read aloud. Ask a short question when you need more detail.",
    "When the person shares their camera or screen you receive still images; describe only what matters to the question.",
  ]
    .filter(Boolean)
    .join("\n");
}

export class VoiceService {
  private readonly connections: ConnectionService;
  private readonly keys: KeyStore;
  private readonly factory: RealtimeClientFactory;
  private readonly chats: ChatRepository;
  private readonly hub: StreamHub;
  private readonly dictation: ModelDictation | null;
  private readonly modelCache = new Map<string, { at: number; models: string[] }>();

  constructor(options: {
    connections: ConnectionService;
    keys: KeyStore;
    factory: RealtimeClientFactory;
    chats: ChatRepository;
    hub: StreamHub;
    dictation?: ModelDictation;
  }) {
    this.connections = options.connections;
    this.keys = options.keys;
    this.factory = options.factory;
    this.chats = options.chats;
    this.hub = options.hub;
    this.dictation = options.dictation ?? null;
  }

  async available(): Promise<VoiceConnection[]> {
    const found: VoiceConnection[] = [];
    for (const connection of await this.connections.list()) {
      if (connection.provider !== "openai" || connection.status === "error") continue;
      const client = this.clientFor(connection.id);
      if (!client) continue;
      const models = await this.modelsFor(connection.id, () => client.listModels());
      found.push({
        connectionId: connection.id,
        label: connection.label,
        models: models.length > 0 ? models : [defaultRealtimeModel],
        defaultModel: models[0] ?? defaultRealtimeModel,
      });
    }
    return found;
  }

  async start(body: StartVoiceBody, person: { name: string }): Promise<{ sdp: string; model: string }> {
    const connection = await this.connections.get(body.connectionId);
    if (!connection || connection.provider !== "openai") throw new VoiceError("unavailable");
    const client = this.clientFor(connection.id);
    if (!client) throw new VoiceError("auth");
    const model = body.model ?? defaultRealtimeModel;
    const sdp = await client.answer({
      model,
      voice: body.voice,
      sdp: body.sdp,
      instructions: voiceInstructions({
        locale: body.locale,
        today: new Date().toISOString().slice(0, 10),
        name: person.name,
      }),
    });
    return { sdp, model };
  }

  async saveTranscript(body: SaveVoiceTranscriptBody): Promise<{ conversationId: string }> {
    const connection = await this.connections.get(body.connectionId);
    const conversation = await this.chats.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const firstUser = body.items.find((item) => item.role === "user") ?? body.items[0];
    await this.chats.updateConversation(conversation.id, { title: headline(firstUser?.text ?? "") || "Voice" });
    let seq = 0;
    for (const item of body.items) {
      const message = await this.chats.insertMessage({
        conversationId: conversation.id,
        seq,
        role: item.role,
        parts: [{ type: "text", text: item.text }],
        status: "done",
        model: null,
        modelLabel: item.role === "assistant" ? body.model : null,
        connectionLabel: item.role === "assistant" ? (connection?.label ?? null) : null,
        compareGroup: null,
      });
      this.hub.publish(conversation.id, { type: "message", message: publicMessage(message) });
      seq += 1;
    }
    return { conversationId: conversation.id };
  }

  async dictationConnection(): Promise<string | null> {
    for (const connection of await this.connections.list()) {
      if (connection.provider !== "openai" || connection.status === "error") continue;
      if (this.keys.get(connectionKeyName(connection.id))) return connection.id;
    }
    return null;
  }

  async dictationTranscriber(): Promise<DictationTranscriber> {
    if (await this.dictation?.available().catch(() => false)) return "model";
    return (await this.dictationConnection()) ? "openai" : "device";
  }

  async transcribe(audio: Uint8Array, type: DictationAudioType, locale = "auto"): Promise<string> {
    const written = await this.dictation?.transcribe({ audio, type, locale }).catch(() => null);
    if (typeof written === "string") return written;
    const connectionId = await this.dictationConnection();
    const client = connectionId ? this.clientFor(connectionId) : null;
    if (!client) throw new VoiceError("no_connection");
    return client.transcribe({ audio, type });
  }

  private clientFor(connectionId: string) {
    const apiKey = this.keys.get(connectionKeyName(connectionId));
    return apiKey ? this.factory({ apiKey }) : null;
  }

  private async modelsFor(connectionId: string, list: () => Promise<string[]>): Promise<string[]> {
    const cached = this.modelCache.get(connectionId);
    if (cached && Date.now() - cached.at < modelCacheMs) return cached.models;
    const models = await list().catch(() => []);
    this.modelCache.set(connectionId, { at: Date.now(), models });
    return models;
  }
}
