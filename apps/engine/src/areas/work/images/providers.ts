import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import type { ImageSize } from "@polen/shared";
import type { ProviderId } from "@polen/shared";

export type GeneratedImage = {
  bytes: Buffer;
  mime: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
};

export interface ImageGenerator {
  readonly defaultModel: string;
  listModels(): Promise<string[]>;
  generate(input: { prompt: string; size: ImageSize; model: string; signal?: AbortSignal }): Promise<GeneratedImage>;
}

export const imageProviders = new Set<ProviderId>(["openai", "google"]);

const openAiSizes: Record<ImageSize, "1024x1024" | "1024x1536" | "1536x1024"> = {
  square: "1024x1024",
  portrait: "1024x1536",
  landscape: "1536x1024",
};

const googleRatios: Record<ImageSize, string> = { square: "1:1", portrait: "3:4", landscape: "4:3" };

export class ImageGenerationError extends Error {
  readonly code: "auth" | "refused" | "unavailable" | "unknown";
  constructor(code: "auth" | "refused" | "unavailable" | "unknown", reason: string = code) {
    super(reason);
    this.code = code;
  }
}

function rank(model: string): number {
  const match = /(\d+(?:\.\d+)?)/.exec(model);
  return match ? Number(match[1]) : 0;
}

export class OpenAiImages implements ImageGenerator {
  readonly defaultModel = "gpt-image-2";
  private readonly client: OpenAI;

  constructor(options: { apiKey: string; baseUrl: string | null }) {
    this.client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseUrl ?? undefined, maxRetries: 1 });
  }

  async listModels(): Promise<string[]> {
    const found: string[] = [];
    for await (const model of this.client.models.list()) {
      if (/^(gpt-image|chatgpt-image|dall-e-3)/.test(model.id) && !/\d{4}-\d{2}-\d{2}$/.test(model.id)) {
        found.push(model.id);
      }
    }
    return found.sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
  }

  async generate(input: {
    prompt: string;
    size: ImageSize;
    model: string;
    signal?: AbortSignal;
  }): Promise<GeneratedImage> {
    try {
      const response = await this.client.images.generate(
        { model: input.model, prompt: input.prompt, size: openAiSizes[input.size], n: 1 },
        { signal: input.signal },
      );
      const first = response.data?.[0];
      if (!first?.b64_json) throw new ImageGenerationError("unknown");
      return {
        bytes: Buffer.from(first.b64_json, "base64"),
        mime: "image/png",
        model: input.model,
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
      };
    } catch (error) {
      throw mapOpenAiError(error);
    }
  }
}

function mapOpenAiError(error: unknown): ImageGenerationError {
  if (error instanceof ImageGenerationError) return error;
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError) {
    return new ImageGenerationError("auth");
  }
  if (error instanceof OpenAI.BadRequestError) {
    return new ImageGenerationError(/safety|moderation|policy/i.test(error.message) ? "refused" : "unknown");
  }
  if (error instanceof OpenAI.NotFoundError) return new ImageGenerationError("unavailable");
  return new ImageGenerationError("unknown");
}

export class GoogleImages implements ImageGenerator {
  readonly defaultModel = "imagen-4.0-generate-001";
  private readonly client: GoogleGenAI;

  constructor(options: { apiKey: string }) {
    this.client = new GoogleGenAI({ apiKey: options.apiKey });
  }

  async listModels(): Promise<string[]> {
    const found: string[] = [];
    const pager = await this.client.models.list();
    for await (const model of pager) {
      const name = (model.name ?? "").replace(/^models\//, "");
      if (/^imagen-.*generate/.test(name) || /^gemini-.*image/.test(name)) found.push(name);
    }
    return found.sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
  }

  async generate(input: {
    prompt: string;
    size: ImageSize;
    model: string;
    signal?: AbortSignal;
  }): Promise<GeneratedImage> {
    try {
      if (input.model.startsWith("gemini-")) {
        const response = await this.client.models.generateContent({
          model: input.model,
          contents: `${input.prompt}\n\nAspect ratio ${googleRatios[input.size]}.`,
          config: { responseModalities: ["IMAGE"], abortSignal: input.signal },
        });
        const part = response.candidates?.[0]?.content?.parts?.find((candidate) => candidate.inlineData?.data);
        if (!part?.inlineData?.data) throw new ImageGenerationError("refused");
        return {
          bytes: Buffer.from(part.inlineData.data, "base64"),
          mime: part.inlineData.mimeType ?? "image/png",
          model: input.model,
          inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
        };
      }
      const response = await this.client.models.generateImages({
        model: input.model,
        prompt: input.prompt,
        config: { numberOfImages: 1, aspectRatio: googleRatios[input.size], abortSignal: input.signal },
      });
      const image = response.generatedImages?.[0]?.image;
      if (!image?.imageBytes) throw new ImageGenerationError("refused");
      return {
        bytes: Buffer.from(image.imageBytes, "base64"),
        mime: image.mimeType ?? "image/png",
        model: input.model,
        inputTokens: 0,
        outputTokens: 0,
      };
    } catch (error) {
      if (error instanceof ImageGenerationError) throw error;
      const status = (error as { status?: number }).status;
      if (status === 401 || status === 403) throw new ImageGenerationError("auth");
      if (status === 404) throw new ImageGenerationError("unavailable");
      if (status === 400) throw new ImageGenerationError("refused");
      throw new ImageGenerationError("unknown");
    }
  }
}

export type ImageGeneratorFactory = (input: {
  provider: ProviderId;
  apiKey: string;
  baseUrl: string | null;
}) => ImageGenerator | null;

export const defaultImageGeneratorFactory: ImageGeneratorFactory = ({ provider, apiKey, baseUrl }) => {
  if (provider === "openai") return new OpenAiImages({ apiKey, baseUrl });
  if (provider === "google") return new GoogleImages({ apiKey });
  return null;
};
