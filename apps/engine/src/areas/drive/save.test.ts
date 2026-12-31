import { afterEach, describe, expect, it } from "vitest";
import { maxDriveBlobBytes } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";
import { DriveSaver } from "./save.ts";
import { fakeDrive } from "./test-drive.ts";

let current: TestEngine | null = null;

afterEach(() => {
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
  const routes = driveRoutes(drive.client, { links, saver });
  const post = (body: unknown) =>
    routes.request("/save", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { engine, drive, artifacts, links, saver, routes, post };
}

describe("saving to the Drive", () => {
  it("moves an artifact into the Drive with its content, and remembers the item", async () => {
    const { drive, artifacts, routes, post } = await setup();
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Quote builder",
      kind: "html",
      language: null,
      content: "<h1>Quote</h1>",
    });
    const response = await post({ kind: "artifact", id: artifact.id, parentId: null });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      item: { id: "item_saved_01", currentVersion: 1 },
      link: { kind: "artifact", localId: artifact.id, itemId: "item_saved_01", version: 1 },
    });
    const manifest = drive.lastManifest();
    expect(manifest).toMatchObject({
      kind: "artifact",
      artifactKind: "html",
      content: { mediaType: "text/html", name: "quote-builder.html", size: 14 },
    });
    expect(drive.blobs.size).toBe(1);
    expect(drive.calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `PUT /drive/api/blobs/${manifest?.kind === "artifact" ? manifest.content.sha256 : ""}`,
      "POST /drive/api/items",
    ]);
    const link = (await (await routes.request(`/links?kind=artifact&id=${artifact.id}`)).json()) as {
      link: { itemId: string; syncedVersion?: number } | null;
    };
    expect(link.link).toMatchObject({ itemId: "item_saved_01", syncedVersion: 1 });
    const all = (await (await routes.request("/links/all")).json()) as { links: { kind: string; localId: string }[] };
    expect(all.links).toEqual([expect.objectContaining({ kind: "artifact", localId: artifact.id, syncedVersion: 1 })]);
  });

  it("tells the Drive who made the version it sends: the AI with its model, then the person", async () => {
    const { drive, artifacts, post } = await setup();
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Quote builder",
      kind: "html",
      language: null,
      content: "<h1>Quote</h1>",
      author: { type: "ai", model: "Sonnet 5.5" },
    });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    await artifacts.addVersion(artifact.id, { content: "<h1>Quote, v2</h1>", author: { type: "person" } });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    const sent = drive.calls
      .filter((call) => call.method === "POST")
      .map((call) => (JSON.parse(new TextDecoder().decode(call.body)) as { madeBy?: unknown }).madeBy);
    expect(sent).toEqual([{ type: "ai", model: "Sonnet 5.5" }, { type: "person" }]);
  });

  it("sends no author for versions made before Pólen recorded one", async () => {
    const { drive, artifacts, post } = await setup();
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Old page",
      kind: "html",
      language: null,
      content: "<h1>Old</h1>",
    });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    const body = JSON.parse(
      new TextDecoder().decode(drive.calls.find((call) => call.method === "POST")?.body),
    ) as object;
    expect(body).not.toHaveProperty("madeBy");
  });

  it("saves the same item again as its next version, never as a copy", async () => {
    const { drive, artifacts, post } = await setup();
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Quote builder",
      kind: "markdown",
      language: null,
      content: "# Quote",
    });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    await artifacts.addVersion(artifact.id, { content: "# Quote, with discounts" });
    const again = await post({ kind: "artifact", id: artifact.id, parentId: "folder_ignored" });
    expect(again.status).toBe(201);
    expect(await again.json()).toMatchObject({ link: { version: 2 } });
    expect(drive.calls.filter((call) => call.path === "/drive/api/items")).toHaveLength(1);
    expect(drive.calls.at(-1)?.path).toBe("/drive/api/items/item_saved_01/versions");
  });

  it("tells the Drive who a document mentions for the first time, once per person", async () => {
    const { drive, artifacts, post } = await setup();
    const mention = (personId: string, name: string) => ({ type: "mention", props: { personId, name } });
    const doc = (...people: ReturnType<typeof mention>[]) =>
      JSON.stringify({
        schemaVersion: 1,
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "Retest: ", styles: {} }, ...people] }],
      });
    const sentMentions = () => {
      const last = drive.calls.at(-1);
      return last ? (JSON.parse(new TextDecoder().decode(last.body)) as { mentions?: string[] }).mentions : undefined;
    };
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Retest plan",
      kind: "document",
      language: null,
      content: doc(mention("person_caio_01", "Caio Lemos")),
    });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    expect(sentMentions()).toEqual(["person_caio_01"]);
    await artifacts.addVersion(artifact.id, {
      content: doc(mention("person_caio_01", "Caio Lemos"), mention("person_rafa_01", "Rafa Nunes")),
    });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    expect(sentMentions()).toEqual(["person_rafa_01"]);
    await artifacts.addVersion(artifact.id, { content: doc(mention("person_rafa_01", "Rafa Nunes")) });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    expect(sentMentions()).toBeUndefined();
  });

  it("reports a version saved elsewhere meanwhile, and keeps the link where it was", async () => {
    const { artifacts, links, post } = await setup({ failVersion: 1 });
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Quote builder",
      kind: "markdown",
      language: null,
      content: "# Quote",
    });
    await post({ kind: "artifact", id: artifact.id, parentId: null });
    const conflict = await post({ kind: "artifact", id: artifact.id, parentId: null });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: "version_conflict" });
    expect((await links.get("artifact", artifact.id))?.version).toBe(1);
  });

  it("saves a chat as messages and attachments, without tool output, reasoning, unchosen answers or questions left unanswered", async () => {
    const { engine, drive, post } = await setup();
    const { repository, files } = engine.services;
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    await repository.updateConversation(conversation.id, { title: "Churn by plan, Q3" });
    const sheet = await files.save({
      name: "churn.csv",
      mime: "text/csv",
      bytes: new TextEncoder().encode("plan,churn\nstarter,5.4\n"),
      conversationId: conversation.id,
    });
    const base = { model: null, connectionLabel: null, compareGroup: null };
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 1,
      role: "user",
      status: "done",
      modelLabel: null,
      parts: [
        { type: "text", text: "Break churn down by plan." },
        { type: "attachment", fileId: sheet.id, name: "churn.csv", mime: "text/csv", size: sheet.size },
      ],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 2,
      role: "assistant",
      status: "done",
      modelLabel: "Sonnet 5.5",
      parts: [
        { type: "reasoning", text: "thinking about churn" },
        {
          type: "tool",
          id: "tool_1",
          name: "run_sql",
          title: null,
          input: { sql: "select 1" },
          output: "raw rows",
          status: "done",
        },
        { type: "text", text: "Starter churn went from 3.1% to 5.4% a month." },
      ],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 3,
      role: "assistant",
      status: "done",
      modelLabel: "Other model",
      compareGroup: "compare_1",
      parts: [{ type: "text", text: "An answer nobody picked." }],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 4,
      role: "user",
      status: "done",
      modelLabel: null,
      parts: [{ type: "text", text: "And for Team?" }],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 5,
      role: "assistant",
      status: "error",
      modelLabel: "Sonnet 5.5",
      parts: [{ type: "text", text: "" }],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 6,
      role: "user",
      status: "done",
      modelLabel: null,
      parts: [{ type: "text", text: "And for Business?" }],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 7,
      role: "assistant",
      status: "streaming",
      modelLabel: "Sonnet 5.5",
      parts: [{ type: "text", text: "Half an answ" }],
    });

    const response = await post({ kind: "conversation", id: conversation.id, parentId: null });
    expect(response.status).toBe(201);
    const manifest = drive.lastManifest();
    expect(manifest?.kind).toBe("conversation");
    if (manifest?.kind !== "conversation") return;
    expect(manifest.messages.map((message) => [message.role, message.text, message.model])).toEqual([
      ["user", "Break churn down by plan.", null],
      ["assistant", "Starter churn went from 3.1% to 5.4% a month.", "Sonnet 5.5"],
    ]);
    expect(manifest.messages[0]?.attachments).toEqual([
      expect.objectContaining({ name: "churn.csv", mediaType: "text/csv", size: sheet.size }),
    ]);
    expect(JSON.stringify(manifest)).not.toContain("raw rows");
    expect(JSON.stringify(manifest)).not.toContain("thinking about churn");
    const sent = JSON.parse(
      new TextDecoder().decode(drive.calls.find((call) => call.path === "/drive/api/items")?.body),
    ) as { title: string };
    expect(sent.title).toBe("Churn by plan, Q3");

    const uploadsBefore = drive.calls.filter((call) => call.method === "PUT").length;
    const withoutFiles = await post({ kind: "conversation", id: conversation.id, includeAttachments: false });
    expect(withoutFiles.status).toBe(201);
    const second = drive.lastManifest();
    expect(second?.kind === "conversation" ? second.messages[0]?.attachments : null).toEqual([]);
    expect(drive.calls.filter((call) => call.method === "PUT").length).toBe(uploadsBefore);
  });

  it("includes attached images, videos and AI-generated image artifacts when saving a chat", async () => {
    const { engine, drive, artifacts, post } = await setup();
    const { repository, files } = engine.services;
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const photo = await files.save({
      name: "slide.png",
      mime: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71]),
      conversationId: conversation.id,
    });
    const clip = await files.save({
      name: "walkthrough.mp4",
      mime: "video/mp4",
      bytes: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
      conversationId: conversation.id,
    });
    const generated = await files.save({
      name: "chart.png",
      mime: "image/png",
      bytes: new Uint8Array([137, 80, 78, 71, 13, 10]),
      conversationId: conversation.id,
      origin: "generated",
    });
    const imageArtifact = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Quarterly chart",
      kind: "image",
      language: null,
      content: "",
      fileId: generated.id,
      author: { type: "ai", model: "Sonnet 5.5" },
    });
    const base = { model: null, connectionLabel: null, compareGroup: null };
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 1,
      role: "user",
      status: "done",
      modelLabel: null,
      parts: [
        { type: "attachment", fileId: photo.id, name: "slide.png", mime: "image/png", size: photo.size },
        { type: "attachment", fileId: clip.id, name: "walkthrough.mp4", mime: "video/mp4", size: clip.size },
        { type: "text", text: "Turn this into a chart." },
      ],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 2,
      role: "assistant",
      status: "done",
      modelLabel: "Sonnet 5.5",
      parts: [
        { type: "text", text: "Here is the chart." },
        {
          type: "artifact",
          artifactId: imageArtifact.id,
          version: 1,
          title: "Quarterly chart",
          kind: "image",
        },
      ],
    });

    const saved = await post({ kind: "conversation", id: conversation.id, parentId: null, includeAttachments: true });
    expect(saved.status).toBe(201);
    const manifest = drive.lastManifest();
    expect(manifest?.kind).toBe("conversation");
    if (manifest?.kind !== "conversation") return;
    expect(manifest.messages[0]?.attachments).toEqual([
      expect.objectContaining({ name: "slide.png", mediaType: "image/png" }),
      expect.objectContaining({ name: "walkthrough.mp4", mediaType: "video/mp4" }),
    ]);
    expect(manifest.messages[1]?.attachments).toEqual([
      expect.objectContaining({ name: "quarterly-chart.png", mediaType: "image/png", size: generated.size }),
    ]);
    expect(drive.blobs.size).toBe(3);

    const textOnly = await post({
      kind: "conversation",
      id: conversation.id,
      parentId: null,
      includeAttachments: false,
    });
    expect(textOnly.status).toBe(201);
    const second = drive.lastManifest();
    expect(second?.kind === "conversation" ? second.messages.map((m) => m.attachments) : null).toEqual([[], []]);
  });

  it("refuses with 413 too_large when an attachment exceeds the Drive blob limit, and allows saving without attachments", async () => {
    const { engine, post } = await setup();
    const { repository, files } = engine.services;
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const oversized = await files.save({
      name: "long-recording.mp4",
      mime: "video/mp4",
      bytes: new Uint8Array(maxDriveBlobBytes + 1),
      conversationId: conversation.id,
    });
    const base = { model: null, connectionLabel: null, compareGroup: null };
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 1,
      role: "user",
      status: "done",
      modelLabel: null,
      parts: [
        {
          type: "attachment",
          fileId: oversized.id,
          name: "long-recording.mp4",
          mime: "video/mp4",
          size: oversized.size,
        },
        { type: "text", text: "Check this recording." },
      ],
    });
    await repository.insertMessage({
      ...base,
      conversationId: conversation.id,
      seq: 2,
      role: "assistant",
      status: "done",
      modelLabel: "Sonnet 5.5",
      parts: [{ type: "text", text: "Done." }],
    });

    const failedResponse = await post({
      kind: "conversation",
      id: conversation.id,
      parentId: null,
      includeAttachments: true,
    });
    expect(failedResponse.status).toBe(413);
    expect(await failedResponse.json()).toEqual({ error: "too_large" });

    const savedTextOnly = await post({
      kind: "conversation",
      id: conversation.id,
      parentId: null,
      includeAttachments: false,
    });
    expect(savedTextOnly.status).toBe(201);
  });

  it("moves a file into the Drive as a file item with its bytes", async () => {
    const { engine, drive, post } = await setup();
    const report = await engine.services.files.save({
      name: "board-deck.pdf",
      mime: "application/pdf",
      bytes: new TextEncoder().encode("%PDF-1.7 board deck"),
    });
    const response = await post({ kind: "file", id: report.id, parentId: null });
    expect(response.status).toBe(201);
    expect(drive.lastManifest()).toMatchObject({
      kind: "file",
      blob: { name: "board-deck.pdf", mediaType: "application/pdf", size: report.size },
    });
    expect(drive.blobs.size).toBe(1);
    expect((await post({ kind: "file", id: "file_missing", parentId: null })).status).toBe(404);
  });

  it("refuses an incognito chat, an empty one and anything that is not on this computer", async () => {
    const { engine, drive, post } = await setup();
    const { repository } = engine.services;
    const secret = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    const empty = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    expect(await (await post({ kind: "conversation", id: secret.id, parentId: null })).json()).toEqual({
      error: "not_saveable",
    });
    expect((await post({ kind: "conversation", id: empty.id, parentId: null })).status).toBe(409);
    expect((await post({ kind: "artifact", id: "missing_artifact", parentId: null })).status).toBe(404);
    expect((await post({ kind: "conversation", id: "x".repeat(65), parentId: null })).status).toBe(400);
    expect(drive.calls).toHaveLength(0);
  });

  it("says the Drive is not connected without a client, and still answers links", async () => {
    const { links } = await setup();
    const routes = driveRoutes(null, { links, saver: null });
    expect((await routes.request("/save", { method: "POST", body: "{}" })).status).toBe(409);
    expect(await (await routes.request("/links?kind=artifact&id=artifact_1")).json()).toEqual({ link: null });
  });
});
