import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentBubbleReaction, agentToolNames, type MessagePart } from "@polen/shared";
import { createEngine } from "../../app.ts";
import { testIdentity } from "../../auth/test-identity.ts";
import type { ChatRepository } from "../../chat/repository.ts";
import { openDatabase } from "../../db/client.ts";
import { MemoryKeyStore } from "../../keystore/key-store.ts";

let close: (() => void) | null = null;

afterEach(() => {
  close?.();
  close = null;
});

const sent = (id: string, text: string): MessagePart => ({
  type: "tool",
  id,
  name: agentToolNames.message,
  title: null,
  input: { text },
  output: "Sent.",
  status: "done",
});

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "polen-reactions-"));
  const database = await openDatabase({ memory: true });
  const identity = testIdentity();
  const engine = await createEngine(
    { mode: "server", dataDir, host: "127.0.0.1", port: 4999, webDir: null, devOrigins: [], server: identity.server },
    {
      keys: new MemoryKeyStore(),
      database,
      cliEnv: { PATH: "" },
      identityKey: identity.key,
      tasks: { start: false },
      agentTurnHoldMs: 20,
      agentNotify: async () => undefined,
    },
  );
  close = () => {
    engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  };
  const call = async (method: string, path: string, body?: unknown) =>
    engine.app.request(`http://127.0.0.1:4999${path}`, {
      method,
      headers: { ...identity.headers(method, path), "x-polen": "1", "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const { service } = engine.agent;
  await call("PATCH", "/api/agent", { status: "on" });
  const home = (await service.state()).homeConversationId ?? "";
  const { repository } = service as unknown as { repository: ChatRepository };
  const say = async (conversationId: string, parts: MessagePart[]) =>
    repository.insertMessage({
      conversationId,
      seq: await repository.nextSeq(conversationId),
      role: "assistant",
      parts,
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
  const react = async (messageId: string, bubbleId: string, emoji: string | null, conversationId = home) =>
    call("PUT", "/api/agent/reactions", { conversationId, messageId, bubbleId, emoji });
  const listed = async () =>
    Object.fromEntries(
      z
        .object({ reactions: z.array(AgentBubbleReaction) })
        .parse(await (await call("GET", `/api/agent/reactions/${home}`)).json())
        .reactions.map((item) => [item.bubbleId, item.emoji]),
    );
  return { call, service, home, repository, say, react, listed };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("reactions to the agent's messages", () => {
  it("keeps one reaction per bubble, with any emoji, and takes it back", async () => {
    const { home, say, react, listed } = await setup();
    const message = await say(home, [
      sent("call_1", "The room is booked."),
      sent("call_2", "Shall I invite the team?"),
    ]);
    expect((await react(message.id, "call_1", "🦥")).status).toBe(200);
    expect((await react(message.id, "call_2", "👩🏽‍🚀")).status).toBe(200);
    expect((await react(message.id, "call_1", "🎉")).status).toBe(200);
    expect(await listed()).toEqual({ call_1: "🎉", call_2: "👩🏽‍🚀" });
    await react(message.id, "call_1", null);
    expect(await listed()).toEqual({ call_2: "👩🏽‍🚀" });
  });

  it("refuses what is not one emoji on a message the agent sent here", async () => {
    const { call, home, say, react, repository, listed } = await setup();
    const message = await say(home, [sent("call_1", "The room is booked.")]);
    expect((await react(message.id, "call_1", "ok")).status).toBe(400);
    expect((await react(message.id, "call_9", "👍")).status).toBe(404);
    expect((await react("msg_missing", "call_1", "👍")).status).toBe(404);
    const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const foreign = await say(other.id, [sent("call_1", "Not the agent's.")]);
    expect((await react(foreign.id, "call_1", "👍", other.id)).status).toBe(404);
    expect((await react(foreign.id, "call_1", "👍")).status).toBe(404);
    expect((await call("GET", `/api/agent/reactions/${other.id}`)).status).toBe(404);
    expect(await listed()).toEqual({});
  });

  it("tells the agent about a reaction once, in its next turn, and wakes nothing", async () => {
    const { service, home, say, react } = await setup();
    const message = await say(home, [sent("call_1", "The room is booked.")]);
    await pause();
    await react(message.id, "call_1", "❤️");
    expect(await service.newReactions(home)).toEqual([{ emoji: "❤️", text: "The room is booked." }]);
    expect((await service.state()).now).toEqual([]);
    await pause();
    await say(home, [sent("call_2", "Done.")]);
    expect(await service.newReactions(home)).toEqual([]);
  });
});
