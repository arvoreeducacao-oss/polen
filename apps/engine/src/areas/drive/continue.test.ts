import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { DriveBlobRef } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveImporter } from "./continue.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";
import { fakeDrive } from "./test-drive.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const csv = new TextEncoder().encode("plan,churn\nStarter,5.4\n");
const csvRef: DriveBlobRef = {
  sha256: createHash("sha256").update(csv).digest("hex"),
  size: csv.byteLength,
  mediaType: "text/csv",
  name: "churn.csv",
};

async function setup() {
  current = await testEngine();
  const { engine } = current;
  const drive = fakeDrive();
  const copiedFromDrive: string[] = [];
  const importer = new DriveImporter({
    client: drive.client,
    chats: engine.services.repository,
    files: engine.services.files,
    copiedFromDrive: async (fileId) => {
      copiedFromDrive.push(fileId);
    },
  });
  const routes = driveRoutes(drive.client, { links: new DriveLinks(engine.database.db), saver: null, importer });
  return { engine, drive, routes, copiedFromDrive };
}

describe("continuing a shared chat", () => {
  it("copies the messages and attached files into a new chat of this Pólen", async () => {
    const { engine, drive, routes, copiedFromDrive } = await setup();
    drive.share(
      {
        id: "item_shared_01",
        kind: "conversation",
        title: "Churn by plan",
        manifest: {
          kind: "conversation",
          messages: [
            {
              id: "m1",
              role: "user",
              text: "Break churn down by plan.",
              attachments: [csvRef],
              model: null,
              createdAt: "2026-11-25T12:00:00.000Z",
            },
            {
              id: "m2",
              role: "assistant",
              text: "Starter churn went from 3.1% to 5.4%.",
              attachments: [],
              model: "Sonnet 5.5",
              createdAt: "2026-11-25T12:00:05.000Z",
            },
          ],
        },
      },
      [csv],
    );

    const response = await routes.request("/items/item_shared_01/continue", { method: "POST" });
    expect(response.status).toBe(201);
    const { conversationId } = (await response.json()) as { conversationId: string };

    const repository = engine.services.repository;
    expect((await repository.getConversation(conversationId))?.title).toBe("Churn by plan");
    const messages = await repository.listMessages(conversationId);
    expect(messages.map((message) => [message.role, message.status, message.modelLabel])).toEqual([
      ["user", "done", null],
      ["assistant", "done", "Sonnet 5.5"],
    ]);
    const [attachment, question] = messages[0]?.parts ?? [];
    expect(question).toEqual({ type: "text", text: "Break churn down by plan." });
    expect(attachment).toMatchObject({ type: "attachment", name: "churn.csv", mime: "text/csv", size: csv.byteLength });
    const fileId = attachment?.type === "attachment" ? attachment.fileId : "";
    const copied = await engine.services.files.read(fileId);
    expect(copied?.file.conversationId).toBe(conversationId);
    expect(new TextDecoder().decode(copied?.bytes)).toBe("plan,churn\nStarter,5.4\n");
    expect(copiedFromDrive).toEqual([fileId]);
  });

  it("refuses items that are not chats, and creates nothing", async () => {
    const { engine, drive, routes } = await setup();
    drive.share({ id: "item_shared_02", kind: "file", title: "churn.csv", manifest: { kind: "file", blob: csvRef } }, [
      csv,
    ]);
    const before = await engine.services.repository.listConversations({ limit: 50 });
    const response = await routes.request("/items/item_shared_02/continue", { method: "POST" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "not_continuable" });
    expect(await engine.services.repository.listConversations({ limit: 50 })).toHaveLength(before.length);
  });

  it("creates nothing when an attached file is missing in the Drive", async () => {
    const { engine, drive, routes } = await setup();
    drive.share({
      id: "item_shared_03",
      kind: "conversation",
      title: "Churn by plan",
      manifest: {
        kind: "conversation",
        messages: [
          {
            id: "m1",
            role: "user",
            text: "Here is the file.",
            attachments: [csvRef],
            model: null,
            createdAt: "2026-11-25T12:00:00.000Z",
          },
        ],
      },
    });
    const before = await engine.services.repository.listConversations({ limit: 50 });
    const response = await routes.request("/items/item_shared_03/continue", { method: "POST" });
    expect(response.status).toBe(404);
    expect(await engine.services.repository.listConversations({ limit: 50 })).toHaveLength(before.length);
  });
});

describe("Drive file downloads", () => {
  it("streams a file only as a download, checked against its digest", async () => {
    const { drive, routes } = await setup();
    drive.share({ id: "item_shared_04", kind: "file", title: "churn.csv", manifest: { kind: "file", blob: csvRef } }, [
      csv,
    ]);
    const response = await routes.request(`/items/item_shared_04/blobs/${csvRef.sha256}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toBe("attachment");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toMatch(/^sandbox; default-src 'none'/);
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe("plan,churn\nStarter,5.4\n");
  });

  it("refuses bytes that do not match the digest", async () => {
    const { drive, routes } = await setup();
    drive.share({ id: "item_shared_05", kind: "file", title: "churn.csv", manifest: { kind: "file", blob: csvRef } });
    drive.blobs.set(csvRef.sha256, new TextEncoder().encode("tampered"));
    const response = await routes.request(`/items/item_shared_05/blobs/${csvRef.sha256}`);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "invalid" });
  });
});
