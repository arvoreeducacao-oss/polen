import {
  mediaModelById,
  mediaPaths,
  MediaImage,
  type ArtifactSummary,
  type ImageConnection,
  type ImageSize,
} from "@polen/shared";
import { headline } from "../../../chat/chat-service.ts";
import { publicMessage, type ChatRepository } from "../../../chat/repository.ts";
import type { StreamHub } from "../../../chat/stream-hub.ts";
import { companyConnectionId, orgConnectionIdOf } from "../../../company/adapter.ts";
import { MediaFailure, type CompanyMedia, type OpenMedia } from "../../../company/media.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import type { FileService } from "../../../files/service.ts";
import { connectionKeyName, type KeyStore } from "../../../keystore/key-store.ts";
import type { UsageRecorder } from "../../../usage/recorder.ts";
import type { ArtifactRepository } from "../artifacts/repository.ts";
import { ImageGenerationError, imageProviders, type GeneratedImage, type ImageGeneratorFactory } from "./providers.ts";

const modelCacheMs = 10 * 60 * 1000;

export class ImageService {
  private readonly connections: ConnectionService;
  private readonly keys: KeyStore;
  private readonly factory: ImageGeneratorFactory;
  private readonly files: FileService;
  private readonly artifacts: ArtifactRepository;
  private readonly chats: ChatRepository;
  private readonly hub: StreamHub;
  private readonly usage: UsageRecorder;
  private readonly media: Pick<CompanyMedia, "open" | "ask"> | null;
  private readonly modelCache = new Map<string, { at: number; models: string[] }>();

  constructor(options: {
    connections: ConnectionService;
    keys: KeyStore;
    factory: ImageGeneratorFactory;
    files: FileService;
    artifacts: ArtifactRepository;
    chats: ChatRepository;
    hub: StreamHub;
    usage: UsageRecorder;
    media?: Pick<CompanyMedia, "open" | "ask">;
  }) {
    this.connections = options.connections;
    this.keys = options.keys;
    this.factory = options.factory;
    this.files = options.files;
    this.artifacts = options.artifacts;
    this.chats = options.chats;
    this.hub = options.hub;
    this.usage = options.usage;
    this.media = options.media ?? null;
  }

  async available(): Promise<ImageConnection[]> {
    const found: ImageConnection[] = [];
    for (const connection of await this.connections.list()) {
      if (!imageProviders.has(connection.provider) || connection.status === "error") continue;
      const generator = this.generatorFor(connection.id, connection.provider, connection.baseUrl);
      if (!generator) continue;
      const models = await this.modelsFor(connection.id, generator.listModels.bind(generator));
      found.push({
        connectionId: connection.id,
        provider: connection.provider,
        label: connection.label,
        models: models.length > 0 ? models : [generator.defaultModel],
        defaultModel: models.includes(generator.defaultModel)
          ? generator.defaultModel
          : (models[0] ?? generator.defaultModel),
      });
    }
    const offered = await this.offered();
    for (const id of new Set(offered.map(({ orgConnectionId }) => orgConnectionId))) {
      const models = offered.filter(({ orgConnectionId }) => orgConnectionId === id).map(({ model }) => model.id);
      const connection = await this.connections.get(companyConnectionId(id));
      if (!models[0]) continue;
      found.push({
        connectionId: companyConnectionId(id),
        provider: connection?.provider ?? "vercel",
        label: connection?.label ?? "AI Gateway",
        models,
        defaultModel: models[0],
      });
    }
    return found;
  }

  private async offered(): Promise<OpenMedia[]> {
    return ((await this.media?.open()) ?? []).filter(({ model }) => model.kind === "image");
  }

  private async draw(
    input: { prompt: string; size: ImageSize; model?: string; signal?: AbortSignal; conversationId?: string },
    orgConnectionId: string,
  ): Promise<GeneratedImage> {
    const offered = (await this.offered()).filter((entry) => entry.orgConnectionId === orgConnectionId);
    const from = offered.find(({ model }) => model.id === input.model) ?? (input.model ? undefined : offered[0]);
    if (!this.media || !from) throw new ImageGenerationError("unavailable");
    try {
      const { image, mediaType } = await this.media.ask({
        from,
        path: mediaPaths.image,
        body: { prompt: input.prompt, shape: input.size },
        answer: MediaImage,
        conversationId: input.conversationId ?? "images",
        signal: input.signal ?? new AbortController().signal,
      });
      const bytes = Buffer.from(image, "base64");
      return { bytes, mime: mediaType, model: from.model.id, inputTokens: 0, outputTokens: 0 };
    } catch (error) {
      if (error instanceof MediaFailure) throw new ImageGenerationError("unknown", error.message);
      throw error;
    }
  }

  async generate(input: {
    connectionId: string;
    prompt: string;
    size: ImageSize;
    model?: string;
    signal?: AbortSignal;
    conversationId?: string;
  }): Promise<GeneratedImage & { connectionLabel: string }> {
    const connection = await this.connections.get(input.connectionId);
    const orgConnectionId = orgConnectionIdOf(input.connectionId);
    if (orgConnectionId) {
      const drawn = await this.draw(input, orgConnectionId);
      await this.usage.record({
        connectionId: input.connectionId,
        modelId: drawn.model,
        purpose: "image",
        inputTokens: 0,
        outputTokens: 0,
        costMicros: mediaModelById(drawn.model)?.price.micros ?? null,
      });
      return { ...drawn, connectionLabel: connection?.label ?? "AI Gateway" };
    }
    if (!connection || !imageProviders.has(connection.provider)) throw new ImageGenerationError("unavailable");
    const generator = this.generatorFor(connection.id, connection.provider, connection.baseUrl);
    if (!generator) throw new ImageGenerationError("auth");
    const image = await generator.generate({
      prompt: input.prompt,
      size: input.size,
      model: input.model ?? generator.defaultModel,
      signal: input.signal,
    });
    await this.usage.record({
      connectionId: connection.id,
      modelId: image.model,
      purpose: "image",
      inputTokens: image.inputTokens,
      outputTokens: image.outputTokens,
      costMicros: null,
    });
    return { ...image, connectionLabel: connection.label };
  }

  async saveAsArtifact(input: {
    image: GeneratedImage;
    prompt: string;
    conversationId: string | null;
    projectId: string | null;
    artifactId?: string;
  }): Promise<ArtifactSummary> {
    const extension = input.image.mime === "image/jpeg" ? "jpg" : input.image.mime === "image/webp" ? "webp" : "png";
    const file = await this.files.save({
      name: `${headline(input.prompt).slice(0, 60) || "image"}.${extension}`,
      mime: input.image.mime,
      bytes: new Uint8Array(input.image.bytes),
      conversationId: input.conversationId,
      origin: "generated",
    });
    if (input.artifactId) {
      const updated = await this.artifacts.addVersion(input.artifactId, { content: input.prompt, fileId: file.id });
      if (updated) return updated;
    }
    return this.artifacts.create({
      conversationId: input.conversationId,
      projectId: input.projectId,
      title: headline(input.prompt),
      kind: "image",
      language: null,
      content: input.prompt,
      fileId: file.id,
    });
  }

  async createInChat(input: {
    prompt: string;
    connectionId: string;
    model?: string;
    size: ImageSize;
    conversationId?: string;
  }): Promise<{ conversationId: string; artifact: ArtifactSummary }> {
    const image = await this.generate(input);
    const existing = input.conversationId ? await this.chats.getConversation(input.conversationId) : null;
    const conversation =
      existing ?? (await this.chats.createConversation({ kind: "chat", projectId: null, model: null, effort: null }));
    if (!existing) await this.chats.updateConversation(conversation.id, { title: headline(input.prompt) });
    const artifact = await this.saveAsArtifact({
      image,
      prompt: input.prompt,
      conversationId: conversation.id,
      projectId: conversation.projectId,
    });
    const seq = await this.chats.nextSeq(conversation.id);
    const user = await this.chats.insertMessage({
      conversationId: conversation.id,
      seq,
      role: "user",
      parts: [{ type: "text", text: input.prompt }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const assistant = await this.chats.insertMessage({
      conversationId: conversation.id,
      seq: seq + 1,
      role: "assistant",
      parts: [
        {
          type: "artifact",
          artifactId: artifact.id,
          version: artifact.latestVersion,
          title: artifact.title,
          kind: "image",
        },
      ],
      status: "done",
      model: null,
      modelLabel: image.model,
      connectionLabel: image.connectionLabel,
      compareGroup: null,
    });
    this.hub.publish(conversation.id, { type: "message", message: publicMessage(user) });
    this.hub.publish(conversation.id, { type: "message", message: publicMessage(assistant) });
    return { conversationId: conversation.id, artifact };
  }

  private generatorFor(
    connectionId: string,
    provider: Parameters<ImageGeneratorFactory>[0]["provider"],
    baseUrl: string | null,
  ) {
    const apiKey = this.keys.get(connectionKeyName(connectionId));
    if (!apiKey) return null;
    return this.factory({ provider, apiKey, baseUrl });
  }

  private async modelsFor(connectionId: string, list: () => Promise<string[]>): Promise<string[]> {
    const cached = this.modelCache.get(connectionId);
    if (cached && Date.now() - cached.at < modelCacheMs) return cached.models;
    const models = await list().catch(() => []);
    this.modelCache.set(connectionId, { at: Date.now(), models });
    return models;
  }
}
