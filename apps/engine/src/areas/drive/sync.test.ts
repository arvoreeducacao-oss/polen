import { afterEach, describe, expect, it } from "vitest";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { DriveLinks } from "./links.ts";
import { DriveSaver } from "./save.ts";
import { DriveSync } from "./sync.ts";
import { fakeDrive } from "./test-drive.ts";

let current: TestEngine | null = null;
let sync: DriveSync | null = null;

afterEach(() => {
  sync?.stop();
  sync = null;
  current?.close();
  current = null;
});

async function setup(options: { failVersion?: number } = {}) {
  current = await testEngine();
  const { engine } = current;
  const drive = fakeDrive(options);
  const artifacts = new ArtifactRepository(engine.database.db);
  const links = new DriveLinks(engine.database.db);
  const saver = new DriveSaver({
    client: drive.client,
    links,
    chats: engine.services.repository,
    artifacts,
    files: engine.services.files,
  });
  sync = new DriveSync({ hub: engine.services.hub, saver, links, artifacts, delayMs: 60_000 });
  sync.start();
  const { repository, hub } = engine.services;
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  await repository.updateConversation(conversation.id, { title: "Churn by plan, Q3" });
  let seq = 0;
  const say = async (role: "user" | "assistant", text: string, status: "done" | "error" = "done") => {
    seq += 1;
    return repository.insertMessage({
      conversationId: conversation.id,
      seq,
      role,
      status,
      parts: [{ type: "text", text }],
      model: null,
      modelLabel: role === "assistant" ? "Sonnet 5.5" : null,
      connectionLabel: null,
      compareGroup: null,
    });
  };
  const turnEnds = async (status: "done" | "error" | "stopped" = "done") => {
    hub.publish(conversation.id, { type: "done", messageId: "msg_any", status, errorCode: null });
    await new Promise((resolve) => setImmediate(resolve));
    await sync?.flush();
  };
  const writes = () => drive.calls.filter((call) => call.method === "POST").map((call) => call.path);
  return { drive, artifacts, links, saver, conversation, say, turnEnds, writes };
}

describe("keeping saved things up to date in the Drive", () => {
  it("adds the next version of a saved chat when a turn ends with something new", async () => {
    const { saver, conversation, say, turnEnds, writes, drive } = await setup();
    await say("user", "Break churn down by plan.");
    await say("assistant", "Starter churn is 5.4% a month.");
    await saver.save({ kind: "conversation", id: conversation.id, parentId: null, includeAttachments: true });
    await say("user", "And for teams?");
    await say("assistant", "Teams churn is 2.1% a month.");
    await turnEnds();
    expect(writes()).toEqual(["/drive/api/items", "/drive/api/items/item_saved_01/versions"]);
    const manifest = drive.lastManifest();
    expect(manifest?.kind === "conversation" ? manifest.messages.map((message) => message.text) : []).toContain(
      "Teams churn is 2.1% a month.",
    );
  });

  it("does nothing for a chat that is not in the Drive, an unchanged one, or a turn that failed", async () => {
    const { saver, conversation, say, turnEnds, writes } = await setup();
    await say("user", "Hello");
    await say("assistant", "Hi");
    await turnEnds();
    expect(writes()).toEqual([]);
    await saver.save({ kind: "conversation", id: conversation.id, parentId: null, includeAttachments: true });
    await turnEnds();
    expect(writes()).toHaveLength(1);
    await say("user", "Still there?");
    await turnEnds("error");
    await turnEnds("stopped");
    expect(writes()).toHaveLength(1);
  });

  it("updates the chat's saved artifacts that changed, and only those", async () => {
    const { saver, artifacts, conversation, say, turnEnds, writes } = await setup();
    await say("user", "Make a quote builder and a pricing table.");
    await say("assistant", "Done.");
    const quote = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Quote builder",
      kind: "html",
      language: null,
      content: "<h1>Quote</h1>",
    });
    const table = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Pricing table",
      kind: "markdown",
      language: null,
      content: "| plan | price |",
    });
    await saver.save({ kind: "artifact", id: quote.id, parentId: null, includeAttachments: true });
    await saver.save({ kind: "artifact", id: table.id, parentId: null, includeAttachments: true });
    await artifacts.addVersion(quote.id, { content: "<h1>Quote, with discounts</h1>" });
    await turnEnds();
    expect(writes().slice(2)).toEqual(["/drive/api/items/item_saved_01/versions"]);
  });

  it("keeps the person's choice about attached files", async () => {
    const { saver, links, conversation, say, turnEnds } = await setup();
    await say("user", "Hello");
    await say("assistant", "Hi");
    await saver.save({ kind: "conversation", id: conversation.id, parentId: null, includeAttachments: false });
    await say("user", "Thanks");
    await say("assistant", "Anytime");
    await turnEnds();
    expect((await links.get("conversation", conversation.id))?.includeAttachments).toBe(false);
  });

  it("writes down why an update failed and keeps the link where it was", async () => {
    const { saver, links, conversation, say, turnEnds } = await setup({ failVersion: 1 });
    await say("user", "Hello");
    await say("assistant", "Hi");
    await saver.save({ kind: "conversation", id: conversation.id, parentId: null, includeAttachments: true });
    await say("user", "More?");
    await say("assistant", "Sure");
    await turnEnds();
    expect(await links.get("conversation", conversation.id)).toMatchObject({
      syncError: "version_conflict",
      version: 1,
    });
  });
});
