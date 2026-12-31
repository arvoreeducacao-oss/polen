import { afterEach, describe, expect, it } from "vitest";
import type { Approval, ApprovalDecision, MessagePart } from "@polen/shared";
import { connections } from "../../../db/schema.ts";
import { connectionKeyName } from "../../../keystore/key-store.ts";
import { ArtifactRepository } from "../artifacts/repository.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ImageGenerationError, type ImageGeneratorFactory } from "./providers.ts";
import { imageRoutes } from "./routes.ts";
import { ImageService } from "./service.ts";
import { estimateImageCostUsd, mediaModelById } from "@polen/shared";
import { imageTool } from "./tool.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const png = Buffer.from("89504e470d0a1a0a", "hex");

async function setup(
  options: { refuse?: boolean; media?: ConstructorParameters<typeof ImageService>[0]["media"] } = {},
) {
  current = await testEngine();
  const { engine, keys } = current;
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
  keys.set(connectionKeyName("con_openai"), "sk-test");
  const prompts: string[] = [];
  const factory: ImageGeneratorFactory = ({ apiKey }) =>
    apiKey === "sk-test"
      ? {
          defaultModel: "gpt-image-2",
          listModels: async () => ["gpt-image-2", "gpt-image-1-mini"],
          generate: async ({ prompt, model }) => {
            if (options.refuse) throw new ImageGenerationError("refused");
            prompts.push(prompt);
            return { bytes: png, mime: "image/png", model, inputTokens: 12, outputTokens: 400 };
          },
        }
      : null;
  const { services } = engine;
  const artifacts = new ArtifactRepository(engine.database.db);
  const images = new ImageService({
    connections: services.connections,
    keys,
    factory,
    files: services.files,
    artifacts,
    chats: services.repository,
    hub: services.hub,
    usage: services.usage,
    ...(options.media ? { media: options.media } : {}),
  });
  const routes = imageRoutes(images);
  const tool = imageTool({ images, approvals: services.approvals, artifacts, chats: services.repository });
  return { ...current, images, routes, tool, artifacts, prompts };
}

function answerApprovals(engine: TestEngine["engine"], decision: ApprovalDecision) {
  return engine.services.approvals.onChange((approval) => {
    if (approval.status === "pending") void engine.services.approvals.decide(approval.id, decision);
  });
}

describe("estimateImageCostUsd", () => {
  it("prices larger images higher and mini models lower", () => {
    expect(estimateImageCostUsd("gpt-image-2", "landscape")).toBeGreaterThan(
      estimateImageCostUsd("gpt-image-2", "square"),
    );
    expect(estimateImageCostUsd("gpt-image-1-mini", "square")).toBeLessThan(
      estimateImageCostUsd("gpt-image-2", "square"),
    );
  });
});

describe("a company that offers an image model", () => {
  it("draws with it when it is chosen, and shows its price", async () => {
    const model = mediaModelById("bytedance/seedream-5.5");
    if (!model) throw new Error("no model");
    const asked: Record<string, unknown>[] = [];
    const { images } = await setup({
      media: {
        open: async () => [{ orgConnectionId: "gateway", model }],
        ask: async ({ body, answer }) => {
          asked.push(body);
          return answer.parse({ image: png.toString("base64"), mediaType: "image/png" });
        },
      },
    });
    const offered = await images.available();
    expect(offered.at(-1)).toMatchObject({ connectionId: "company-gateway", defaultModel: model.id });
    const image = await images.generate({ connectionId: "company-gateway", prompt: "A harbor", size: "portrait" });
    expect(image).toMatchObject({ mime: "image/png", model: model.id });
    expect(asked).toEqual([{ prompt: "A harbor", shape: "portrait" }]);
    expect(estimateImageCostUsd(model.id, "square")).toBe(0.02);
  });
});

describe("image routes", () => {
  it("list connections that can draw", async () => {
    const { routes } = await setup();
    const body = (await (await routes.request("/connections")).json()) as {
      connections: { connectionId: string; defaultModel: string; models: string[] }[];
    };
    expect(body.connections).toEqual([
      expect.objectContaining({
        connectionId: "con_openai",
        defaultModel: "gpt-image-2",
        models: ["gpt-image-2", "gpt-image-1-mini"],
      }),
    ]);
  });

  it("make an image into an artifact inside a new chat", async () => {
    const { routes, engine, get } = await setup();
    const response = await routes.request("/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt: "A lighthouse at dusk, watercolor",
        connectionId: "con_openai",
        size: "landscape",
      }),
    });
    expect(response.status).toBe(201);
    const { conversationId, artifact } = (await response.json()) as {
      conversationId: string;
      artifact: { id: string; kind: string; title: string };
    };
    expect(artifact.kind).toBe("image");
    const messages = await engine.services.repository.listMessages(conversationId);
    expect(messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(messages[1]?.parts).toEqual([
      expect.objectContaining({ type: "artifact", artifactId: artifact.id, kind: "image", version: 1 }),
    ]);
    expect((await engine.services.repository.getConversation(conversationId))?.title).toBe(
      "A lighthouse at dusk, watercolor",
    );
    const download = await get(`/api/artifacts/${artifact.id}/versions/1/download`);
    expect(Buffer.from(await download.arrayBuffer()).equals(png)).toBe(true);
  });

  it("explain a refused prompt", async () => {
    const { routes } = await setup({ refuse: true });
    const response = await routes.request("/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "Something", connectionId: "con_openai" }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "refused" });
  });
});

describe("create_image tool", () => {
  it("asks for approval, then makes versions of the same image", async () => {
    const { tool, engine, artifacts, prompts } = await setup();
    const conversation = await engine.services.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const requests: Approval[] = [];
    const stop = engine.services.approvals.onChange((approval) => {
      if (approval.status === "pending") requests.push(approval);
    });
    const allow = answerApprovals(engine, "allow_once");
    const run = (input: unknown) =>
      tool.run(input, { conversationId: conversation.id, signal: new AbortController().signal });
    const first = await run({ prompt: "A red bicycle on a blue wall" });
    expect(first.isError).toBe(false);
    const part = first.parts?.[0] as Extract<MessagePart, { type: "artifact" }>;
    expect(part.kind).toBe("image");
    const second = await run({ prompt: "The same bicycle at night", artifact_id: part.artifactId });
    expect(second.isError).toBe(false);
    expect((await artifacts.get(part.artifactId))?.latestVersion).toBe(2);
    expect(prompts).toEqual(["A red bicycle on a blue wall", "The same bicycle at night"]);
    expect(requests[0]?.title).toMatch(/gpt-image-2, about \$0\.04/);
    expect(requests[0]?.message).toEqual({
      key: "work.image.approval",
      params: { model: "gpt-image-2", cost: "$0.04" },
    });
    stop();
    allow();
  });

  it("stops when the person denies it", async () => {
    const { tool, engine, prompts } = await setup();
    const conversation = await engine.services.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const deny = answerApprovals(engine, "deny");
    const result = await tool.run(
      { prompt: "A cat" },
      { conversationId: conversation.id, signal: new AbortController().signal },
    );
    expect(result.isError).toBe(true);
    expect(prompts).toEqual([]);
    deny();
  });
});
