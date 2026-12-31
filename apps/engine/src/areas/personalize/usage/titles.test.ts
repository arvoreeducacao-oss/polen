import { describe, expect, it } from "vitest";
import type { ModelOption } from "@polen/shared";
import { ChatRepository } from "../../../chat/repository.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import { openDatabase } from "../../../db/client.ts";
import { usageEvents } from "../../../db/schema.ts";
import type { ProviderEvent, ProviderRequest } from "../../../providers/types.ts";
import { SettingsService } from "../../../settings/service.ts";
import { UsageRecorder } from "../../../usage/recorder.ts";
import { UsageService } from "./service.ts";
import { aiTitleWriter } from "./titles.ts";

const option: ModelOption = {
  connectionId: "con_key",
  provider: "anthropic",
  modelId: "claude-haiku-5-5",
  label: "Haiku",
  contextTokens: null,
  inputPerMillionUsd: 1,
  outputPerMillionUsd: 5,
  efforts: [],
  defaultEffort: null,
  supportsImages: false,
  supportsTools: true,
  recommended: false,
};

async function setup() {
  const { db } = await openDatabase({ memory: true });
  const requests: ProviderRequest[] = [];
  const connection = { id: "con_key", provider: "anthropic", kind: "api_key", status: "ready", baseUrl: null };
  const connections = {
    get: async (id: string) => (id === "con_key" ? connection : null),
    list: async () => [connection],
    findModel: async (connectionId: string, modelId: string) =>
      connectionId === option.connectionId && modelId === option.modelId ? option : null,
    adapterFor: () => ({
      runsOwnTools: false,
      async *stream(request: ProviderRequest): AsyncGenerator<ProviderEvent> {
        requests.push(request);
        yield { type: "text", text: "Offsite " };
        yield { type: "text", text: "ideas" };
        yield { type: "usage", inputTokens: 100, outputTokens: 4, costUsd: null };
        yield { type: "stop", reason: "end" };
      },
    }),
    recordUsageWindow: async () => undefined,
  } as unknown as ConnectionService;
  const repository = new ChatRepository(db);
  const usage = new UsageService({ db, settings: new SettingsService(db), connections });
  const writer = aiTitleWriter({ usage, connections, repository, recorder: new UsageRecorder(db) });
  const chat = (incognito = false) =>
    repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null, incognito });
  return { db, usage, writer, chat, requests };
}

const question = "Can you help me plan the <team> offsite in March?";
const answer = "Here are three ideas for the offsite.";

describe("aiTitleWriter", () => {
  it("leaves the first-line title when no AI is chosen for titles", async () => {
    const { writer, chat, requests } = await setup();
    const conversation = await chat();

    expect(await writer({ conversationId: conversation.id, question, answer })).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("asks the chosen AI and records the spend as a title", async () => {
    const { db, usage, writer, chat, requests } = await setup();
    await usage.setJob("titles", { connectionId: "con_key", modelId: "claude-haiku-5-5" });
    const conversation = await chat();

    expect(await writer({ conversationId: conversation.id, question, answer })).toBe("Offsite ideas");
    expect(requests[0]?.turns[0]).toMatchObject({
      blocks: [{ type: "text", text: expect.stringContaining("&lt;team&gt;") }],
    });
    expect(requests[0]?.conversationId).not.toBe(conversation.id);
    const events = await db.select().from(usageEvents);
    expect(events).toMatchObject([{ purpose: "title", connectionId: "con_key", costMicros: 120 }]);
  });

  it("never sends an incognito chat or a key at its limit", async () => {
    const { usage, writer, chat, requests } = await setup();
    await usage.setJob("titles", { connectionId: "con_key", modelId: "claude-haiku-5-5" });
    const secret = await chat(true);

    expect(await writer({ conversationId: secret.id, question, answer })).toBeNull();

    const open = await chat();
    await writer({ conversationId: open.id, question, answer });
    await usage.updateLimits({ monthlyMicros: 100 });
    expect(await writer({ conversationId: open.id, question, answer })).toBeNull();
    expect(requests).toHaveLength(1);
  });
});
