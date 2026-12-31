import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { ChatRepository } from "../chat/repository.ts";
import { openDatabase } from "../db/client.ts";
import { personalizeMigrations } from "../db/migrations/personalize.ts";
import { files, settings } from "../db/schema.ts";
import { fileKind } from "./library.ts";
import { FileService } from "./service.ts";

async function setup() {
  const { db } = await openDatabase({ memory: true });
  const service = new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-library-")) });
  const repository = new ChatRepository(db);
  const bytes = new Uint8Array([1, 2, 3]);
  const attach = async (conversationId: string, role: "user" | "assistant", fileId: string, name: string) =>
    repository.insertMessage({
      conversationId,
      seq: role === "user" ? 0 : 1,
      role,
      parts: [{ type: "attachment", fileId, name, mime: "application/octet-stream", size: 3 }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
  return { db, service, repository, bytes, attach };
}

describe("fileKind", () => {
  it("sorts files by what they are", () => {
    expect(fileKind("image/png", "chart.png")).toBe("image");
    expect(fileKind("text/csv", "sales.csv")).toBe("spreadsheet");
    expect(fileKind("application/octet-stream", "budget.xlsx")).toBe("spreadsheet");
    expect(fileKind("application/pdf", "contract.pdf")).toBe("document");
    expect(fileKind("text/plain", "notes.md")).toBe("document");
    expect(fileKind("text/plain", "script.py")).toBe("code");
    expect(fileKind("application/zip", "backup.zip")).toBe("other");
  });
});

describe("file library", () => {
  it("lists uploads and generated files with the chat they came from", async () => {
    const { service, repository, bytes, attach } = await setup();
    const chat = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await repository.updateConversation(chat.id, { title: "Q3 numbers" });
    const upload = await service.save({ name: "sales.csv", mime: "text/csv", bytes });
    const chart = await service.save({ name: "chart.png", mime: "image/png", bytes });
    const image = await service.save({
      name: "logo.png",
      mime: "image/png",
      bytes,
      conversationId: chat.id,
      origin: "generated",
    });
    const loose = await service.save({ name: "draft.pdf", mime: "application/pdf", bytes });
    await attach(chat.id, "user", upload.id, "sales.csv");
    await attach(chat.id, "assistant", chart.id, "chart.png");

    const library = await service.library({ limit: 50 });
    const byId = new Map(library.map((file) => [file.id, file]));

    expect(byId.get(upload.id)).toMatchObject({
      kind: "spreadsheet",
      origin: "uploaded",
      conversation: { id: chat.id, title: "Q3 numbers" },
    });
    expect(byId.get(chart.id)).toMatchObject({ kind: "image", origin: "generated", conversation: { id: chat.id } });
    expect(byId.get(image.id)).toMatchObject({ origin: "generated", conversation: { id: chat.id } });
    expect(byId.get(loose.id)).toMatchObject({ kind: "document", origin: "uploaded", conversation: null });
  });

  it("searches by name and filters by kind", async () => {
    const { service, bytes } = await setup();
    await service.save({ name: "sales.csv", mime: "text/csv", bytes });
    await service.save({ name: "sales-chart.png", mime: "image/png", bytes });
    await service.save({ name: "notes.md", mime: "text/plain", bytes });

    expect((await service.library({ query: "sales", limit: 50 })).map((file) => file.name).sort()).toEqual([
      "sales-chart.png",
      "sales.csv",
    ]);
    expect((await service.library({ kind: "image", limit: 50 })).map((file) => file.name)).toEqual(["sales-chart.png"]);
  });

  it("keeps files from incognito chats out", async () => {
    const { service, repository, bytes, attach } = await setup();
    const secret = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    const file = await service.save({ name: "private.pdf", mime: "application/pdf", bytes });
    await attach(secret.id, "user", file.id, "private.pdf");

    expect(await service.library({ limit: 50 })).toEqual([]);
  });

  it("keeps a skill's own images out, including the ones stored before they were marked", async () => {
    const { db, service, bytes } = await setup();
    const logo = await service.save({ name: "logo.png", mime: "image/png", bytes, origin: "skill" });
    const older = await service.save({ name: "brand.png", mime: "image/png", bytes, origin: "generated" });
    const chart = await service.save({ name: "chart.png", mime: "image/png", bytes, origin: "generated" });
    await db.insert(settings).values({
      key: "skill_image_files",
      value: JSON.stringify({ files: [{ sha256: "a".repeat(64), fileId: older.id }] }),
    });
    const marking = personalizeMigrations.find((migration) => migration.id === "personalize_0008_skill_image_origin");
    for (const statement of marking?.statements ?? []) await db.run(sql.raw(statement));

    const listed = await service.library({ limit: 50 });
    expect(listed.map((file) => file.id)).toEqual([chart.id]);
    expect(await service.get(logo.id)).not.toBeNull();
    const [marked] = await db.select({ origin: files.origin }).from(files).where(eq(files.id, older.id));
    expect(marked?.origin).toBe("skill");
  });

  it("leaves files alone when the remembered skill images cannot be read", async () => {
    const { db, service, bytes } = await setup();
    const chart = await service.save({ name: "chart.png", mime: "image/png", bytes, origin: "generated" });
    await db.insert(settings).values({ key: "skill_image_files", value: "not json" });
    const marking = personalizeMigrations.find((migration) => migration.id === "personalize_0008_skill_image_origin");
    for (const statement of marking?.statements ?? []) await db.run(sql.raw(statement));

    expect((await service.library({ limit: 50 })).map((file) => file.id)).toEqual([chart.id]);
  });
});
