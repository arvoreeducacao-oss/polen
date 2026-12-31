import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DriveManifest, MessagePart } from "@polen/shared";
import { files as fileRows } from "../../db/schema.ts";
import { ProjectRepository } from "../work/projects/repository.ts";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { workArtifacts } from "../work/schema.ts";
import { DriveAutoSave } from "./auto-save.ts";
import { DriveClient } from "./client.ts";
import { DriveLinks } from "./links.ts";
import { DriveSaver } from "./save.ts";
import { driveAutoSaves, driveBackfill } from "./schema.ts";
import { DriveSync } from "./sync.ts";
import { fakeDrive } from "./test-drive.ts";

const pixel = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const text = (value: string) => new TextEncoder().encode(value);

let current: TestEngine | null = null;
const running: { stop: () => void }[] = [];

afterEach(() => {
  for (const started of running.splice(0)) started.stop();
  current?.close();
  current = null;
});

type FakeDrive = ReturnType<typeof fakeDrive>;

async function setup() {
  current = await testEngine();
  const { engine } = current;
  const db = engine.database.db;
  const { repository, hub, files } = engine.services;
  const artifacts = new ArtifactRepository(db);
  const links = new DriveLinks(db);

  const connect = async (drive: { client: DriveClient }) => {
    const saver = new DriveSaver({ client: drive.client, links, chats: repository, artifacts, files });
    const autoSave = new DriveAutoSave({
      db,
      client: drive.client,
      saver,
      links,
      files,
      delayMs: 60_000,
      startDelayMs: 60_000,
      pauseMs: 0,
    });
    const sync = new DriveSync({ hub, saver, links, artifacts, autoSave, delayMs: 60_000 });
    sync.start();
    await autoSave.start();
    running.push(sync, autoSave);
    return { saver, autoSave, sync };
  };

  const chat = async (options: { incognito?: boolean } = {}) => {
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: options.incognito ?? false,
    });
    let seq = 0;
    const say = async (role: "user" | "assistant", parts: MessagePart[]) => {
      seq += 1;
      await repository.insertMessage({
        conversationId: conversation.id,
        seq,
        role,
        status: "done",
        parts,
        model: null,
        modelLabel: null,
        connectionLabel: null,
        compareGroup: null,
      });
    };
    const turnEnds = async (autoSave: DriveAutoSave) => {
      hub.publish(conversation.id, { type: "done", messageId: "msg_any", status: "done", errorCode: null });
      await new Promise((resolve) => setImmediate(resolve));
      await autoSave.flush();
    };
    return { conversation, say, turnEnds };
  };

  const artifact = (conversationId: string | null, title: string) =>
    artifacts.create({
      conversationId,
      projectId: null,
      title,
      kind: "markdown",
      language: null,
      content: `# ${title}`,
    });

  const attachment = (file: { id: string; name: string; mime: string; size: number }): MessagePart => ({
    type: "attachment",
    fileId: file.id,
    name: file.name,
    mime: file.mime,
    size: file.size,
  });

  return { engine, db, files, artifacts, links, repository, connect, chat, artifact, attachment };
}

function created(drive: FakeDrive): { parentId: string | null; title: string; manifest: DriveManifest }[] {
  return drive.calls
    .filter((call) => call.method === "POST" && call.path === "/drive/api/items")
    .map(
      (call) =>
        JSON.parse(new TextDecoder().decode(call.body)) as {
          parentId: string | null;
          title: string;
          manifest: DriveManifest;
        },
    );
}

describe("saving what Pólen makes and receives to the Drive on its own", () => {
  it("puts a new artifact in the person's own Drive folder when the turn ends, once", async () => {
    const { connect, chat, artifact, links } = await setup();
    const drive = fakeDrive();
    const { autoSave } = await connect(drive);
    await autoSave.flush();
    const { conversation, turnEnds } = await chat();
    const quote = await artifact(conversation.id, "Quote builder");
    await turnEnds(autoSave);
    expect(created(drive)).toEqual([
      expect.objectContaining({
        parentId: null,
        title: "Quote builder",
        manifest: expect.objectContaining({ kind: "artifact" }),
      }),
    ]);
    expect(await links.get("artifact", quote.id)).toMatchObject({ itemId: "item_saved_01" });
    await turnEnds(autoSave);
    expect(created(drive)).toHaveLength(1);
  });

  it("saves an artifact that changes outside a turn, and keeps chats out of it", async () => {
    const { connect, chat, artifact, links } = await setup();
    const drive = fakeDrive();
    const { autoSave, sync } = await connect(drive);
    const { conversation, say } = await chat();
    await say("user", [{ type: "text", text: "Draft the pricing page." }]);
    await say("assistant", [{ type: "text", text: "Here it is." }]);
    const page = await artifact(conversation.id, "Pricing page");
    sync.artifactChanged(page.id);
    await autoSave.flush();
    expect(created(drive).map((item) => item.title)).toEqual(["Pricing page"]);
    expect(await links.get("conversation", conversation.id)).toBeNull();
  });

  it("never sends anything from an anonymous chat", async () => {
    const { connect, chat, artifact, attachment, files } = await setup();
    const drive = fakeDrive();
    const { autoSave } = await connect(drive);
    const { conversation, say, turnEnds } = await chat({ incognito: true });
    const upload = await files.save({ name: "salaries.csv", mime: "text/csv", bytes: text("name,salary") });
    await say("user", [attachment(upload), { type: "text", text: "Summarize this." }]);
    await files.save({
      name: "summary.md",
      mime: "text/markdown",
      bytes: text("# Summary"),
      conversationId: conversation.id,
      origin: "generated",
    });
    await artifact(conversation.id, "Salary summary");
    await turnEnds(autoSave);
    expect(drive.calls).toEqual([]);
    autoSave.nudge();
    await autoSave.flush();
    expect(drive.calls).toEqual([]);
  });

  it("never sends what an anonymous chat left behind once the chat is closed", async () => {
    const { connect, chat, artifact, attachment, files, repository } = await setup();
    const { conversation, say } = await chat({ incognito: true });
    const upload = await files.save({ name: "salaries.csv", mime: "text/csv", bytes: text("name,salary") });
    await say("user", [attachment(upload), { type: "text", text: "Summarize this." }]);
    await files.save({
      name: "summary.md",
      mime: "text/markdown",
      bytes: text("# Summary"),
      conversationId: conversation.id,
      origin: "generated",
    });
    await artifact(conversation.id, "Salary summary");
    await repository.purgeIncognito();
    const drive = fakeDrive();
    const { autoSave } = await connect(drive);
    await autoSave.flush();
    autoSave.nudge();
    await autoSave.flush();
    expect(drive.calls).toEqual([]);
  });

  it("saves a file the person attached in a chat, but leaves the files an artifact owns inside it", async () => {
    const { connect, chat, attachment, files, artifacts, links } = await setup();
    const drive = fakeDrive();
    const { autoSave } = await connect(drive);
    const { conversation, say, turnEnds } = await chat();
    const upload = await files.save({ name: "churn.csv", mime: "text/csv", bytes: text("plan,churn") });
    await say("user", [attachment(upload), { type: "text", text: "Chart this and make a one-pager." }]);
    const chart = await files.save({
      name: "chart.png",
      mime: "image/png",
      bytes: pixel,
      conversationId: conversation.id,
      origin: "generated",
    });
    const image = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Churn chart",
      kind: "image",
      language: null,
      content: "A churn chart",
      fileId: chart.id,
    });
    const figure = await files.save({
      name: "figure.png",
      mime: "image/png",
      bytes: pixel,
      conversationId: conversation.id,
      origin: "generated",
    });
    const onePager = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Churn one-pager",
      kind: "document",
      language: null,
      content: JSON.stringify({
        schemaVersion: 1,
        blocks: [{ id: "block_1", type: "image", props: { url: `moss-file:${figure.id}` } }],
      }),
    });
    await turnEnds(autoSave);
    expect(
      created(drive)
        .map((item) => item.title)
        .sort(),
    ).toEqual(["Churn chart", "Churn one-pager", "churn.csv"]);
    expect(await links.get("file", upload.id)).not.toBeNull();
    expect(await links.get("artifact", image.id)).not.toBeNull();
    expect(await links.get("artifact", onePager.id)).not.toBeNull();
    expect(await links.get("file", chart.id)).toBeNull();
    expect(await links.get("file", figure.id)).toBeNull();
  });

  it("saves a file added to a project, and waits on one that no chat or project uses yet", async () => {
    const { connect, files, db, links } = await setup();
    const drive = fakeDrive();
    const { autoSave } = await connect(drive);
    const projects = new ProjectRepository(db);
    const project = await projects.create({ name: "Launch", description: "", instructions: "" });
    const brief = await files.save({ name: "brief.md", mime: "text/markdown", bytes: text("# Brief") });
    await projects.addFile({ projectId: project.id, fileId: brief.id, text: "Brief", tokens: 1, pages: null });
    const pending = await files.save({ name: "draft.txt", mime: "text/plain", bytes: text("draft") });
    await autoSave.flush();
    expect(created(drive).map((item) => item.title)).toEqual(["brief.md"]);
    expect(await links.get("file", pending.id)).toBeNull();
  });

  it("moves what already exists once, oldest first, and does not walk it again on the next start", async () => {
    const { connect, chat, artifact, attachment, files, db, links } = await setup();
    const { conversation, say } = await chat();
    const newer = await artifact(conversation.id, "Newer notes");
    const older = await artifact(null, "Older notes");
    const upload = await files.save({ name: "plan.csv", mime: "text/csv", bytes: text("plan") });
    await say("user", [attachment(upload)]);
    await db.update(workArtifacts).set({ createdAt: "2026-01-03T00:00:00.000Z" }).where(eq(workArtifacts.id, newer.id));
    await db.update(workArtifacts).set({ createdAt: "2026-01-01T00:00:00.000Z" }).where(eq(workArtifacts.id, older.id));
    await db.update(fileRows).set({ createdAt: "2026-01-02T00:00:00.000Z" }).where(eq(fileRows.id, upload.id));

    const drive = fakeDrive();
    const first = await connect(drive);
    expect(await first.autoSave.backfillFinished()).toBe(false);
    await first.autoSave.flush();
    expect(created(drive).map((item) => item.title)).toEqual(["Older notes", "plan.csv", "Newer notes"]);
    expect(await first.autoSave.backfillFinished()).toBe(true);
    first.autoSave.stop();
    first.sync.stop();

    const later = await artifact(null, "Made after the move");
    const callsBefore = drive.calls.length;
    const second = await connect(drive);
    await second.autoSave.flush();
    expect(drive.calls).toHaveLength(callsBefore);
    second.autoSave.nudge();
    await second.autoSave.flush();
    expect(created(drive).map((item) => item.title)).toEqual([
      "Older notes",
      "plan.csv",
      "Newer notes",
      "Made after the move",
    ]);
    expect(await links.get("artifact", later.id)).not.toBeNull();
  });

  it("moves old uploads that nothing uses once, even after the first move already ran", async () => {
    const { connect, chat, attachment, files, db, links } = await setup();
    await db.insert(driveBackfill).values({ id: 1, finishedAt: "2026-01-10T00:00:00.000Z" });
    const old = "2026-01-05T00:00:00.000Z";
    const logo = await files.save({ name: "logo.png", mime: "image/png", bytes: pixel });
    const made = await files.save({ name: "chart.png", mime: "image/png", bytes: pixel, origin: "generated" });
    const hidden = await files.save({ name: "secret.txt", mime: "text/plain", bytes: text("secret") });
    const { say } = await chat({ incognito: true });
    await say("user", [attachment(hidden)]);
    for (const file of [logo, made, hidden]) {
      await db.update(fileRows).set({ createdAt: old }).where(eq(fileRows.id, file.id));
    }
    const fresh = await files.save({ name: "draft.txt", mime: "text/plain", bytes: text("draft") });

    const drive = fakeDrive();
    const { autoSave } = await connect(drive);
    expect(await autoSave.backfillFinished()).toBe(false);
    await autoSave.flush();
    expect(created(drive).map((item) => item.title)).toEqual(["logo.png"]);
    expect(await autoSave.backfillFinished()).toBe(true);
    expect(await links.get("file", fresh.id)).toBeNull();
    expect(await links.get("file", made.id)).toBeNull();
    expect(await links.get("file", hidden.id)).toBeNull();

    const later = await files.save({ name: "later.png", mime: "image/png", bytes: pixel });
    await db.update(fileRows).set({ createdAt: old }).where(eq(fileRows.id, later.id));
    autoSave.nudge();
    await autoSave.flush();
    expect(created(drive).map((item) => item.title)).toEqual(["logo.png"]);
  });

  it("skips what the Drive refuses for good and retries what failed because the Drive was away", async () => {
    const { connect, artifact, artifacts, db, links } = await setup();
    const broken = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Lost image",
      kind: "image",
      language: null,
      content: "An image whose file is gone",
    });
    const notes = await artifact(null, "Notes");
    const offline = fakeDrive();
    offline.setOffline(true);
    const first = await connect(offline);
    await first.autoSave.flush();
    expect(await first.autoSave.backfillFinished()).toBe(false);
    expect(await db.select().from(driveAutoSaves)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ localId: broken.id, skipped: true, reason: "not_found" }),
        expect.objectContaining({ localId: notes.id, skipped: false, reason: "unreachable", attempts: 1 }),
      ]),
    );
    first.autoSave.stop();
    first.sync.stop();

    const online = fakeDrive();
    const second = await connect(online);
    await second.autoSave.flush();
    expect(created(online).map((item) => item.title)).toEqual(["Notes"]);
    expect(await links.get("artifact", broken.id)).toBeNull();
    expect(await second.autoSave.backfillFinished()).toBe(true);
  });

  it("picks up again as soon as the Drive answers after being away", async () => {
    const { connect, artifact } = await setup();
    const drive = fakeDrive();
    drive.setOffline(true);
    for (const title of ["One", "Two", "Three", "Four"]) await artifact(null, title);
    const { autoSave, saver } = await connect(drive);
    await autoSave.flush();
    expect(created(drive)).toEqual([]);
    drive.setOffline(false);
    const answered = await artifact(null, "Saved by hand");
    await saver.save({ kind: "artifact", id: answered.id, parentId: null, includeAttachments: true });
    await autoSave.flush();
    const titles = created(drive).map((item) => item.title);
    expect(titles[0]).toBe("Saved by hand");
    expect(titles.slice(1).sort()).toEqual(["Four", "One", "Three", "Two"]);
  });

  it("does nothing at all when the Drive is not connected", async () => {
    const { db, files, artifacts, links, repository, artifact } = await setup();
    const fetchSpy = vi.fn<typeof fetch>();
    const client = new DriveClient({ endpoint: () => null, fetch: fetchSpy });
    const saver = new DriveSaver({ client, links, chats: repository, artifacts, files });
    const autoSave = new DriveAutoSave({ db, client, saver, links, files, delayMs: 0, startDelayMs: 0, pauseMs: 0 });
    running.push(autoSave);
    await artifact(null, "Notes");
    await files.save({ name: "plan.csv", mime: "text/csv", bytes: text("plan") });
    await autoSave.start();
    autoSave.nudge();
    await autoSave.flush();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await db.select().from(driveAutoSaves)).toEqual([]);
    expect(await autoSave.backfillFinished()).toBe(false);
  });
});
