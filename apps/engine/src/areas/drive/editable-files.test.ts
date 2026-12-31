import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { editableArtifactKinds, editableKindSpecs } from "@polen/shared";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { DriveClient } from "./client.ts";
import { DriveEditor } from "./edit.ts";
import { DriveLinks } from "./links.ts";
import { DriveSaver } from "./save.ts";
import { fakeDrive } from "./test-drive.ts";

const BoardContent = z.object({ schemaVersion: z.literal(1), images: z.array(z.string()) }).strict();
type BoardContent = z.infer<typeof BoardContent>;
const board = (...images: string[]) => JSON.stringify({ schemaVersion: 1, images });
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const pixel = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

let current: TestEngine | null = null;
const registeredSpecs = { ...editableKindSpecs };

beforeEach(() => {
  editableKindSpecs.board = {
    kind: "board",
    content: BoardContent,
    empty: () => ({ schemaVersion: 1, images: [] }),
    searchText: () => "",
    files: {
      ids: (content: BoardContent) => content.images,
      rename: (content: BoardContent, renamed: ReadonlyMap<string, string>) => ({
        ...content,
        images: content.images.map((id) => renamed.get(id) ?? id),
      }),
    },
  };
});

afterEach(() => {
  current?.close();
  current = null;
  for (const kind of editableArtifactKinds) delete editableKindSpecs[kind];
  Object.assign(editableKindSpecs, registeredSpecs);
});

describe("images of editable artifacts in the Drive", () => {
  it("sends every image the content points at with the version, and skips files that are not images", async () => {
    current = await testEngine();
    const { engine } = current;
    const drive = fakeDrive();
    const artifacts = new ArtifactRepository(engine.database.db);
    const image = await engine.services.files.save({ name: "map.png", mime: "image/png", bytes: pixel });
    const notes = await engine.services.files.save({
      name: "notes.txt",
      mime: "text/plain",
      bytes: new TextEncoder().encode("plain"),
    });
    const artifact = await artifacts.create({
      conversationId: null,
      projectId: null,
      title: "Onboarding flow",
      kind: "board",
      language: null,
      content: board(image.id, notes.id),
    });
    const saver = new DriveSaver({
      client: drive.client,
      links: new DriveLinks(engine.database.db),
      chats: engine.services.repository,
      artifacts,
      files: engine.services.files,
    });
    const saved = await saver.save({ kind: "artifact", id: artifact.id, parentId: null, includeAttachments: true });
    expect(saved.ok).toBe(true);
    expect(drive.lastManifest()).toMatchObject({
      kind: "artifact",
      artifactKind: "board",
      files: [{ id: image.id, blob: { sha256: digest(pixel), mediaType: "image/png", name: "map.png", size: 11 } }],
    });
    expect(drive.blobs.has(digest(pixel))).toBe(true);
  });

  it("brings the images of a Drive version back as files of this Pólen and points the content at them", async () => {
    current = await testEngine();
    const { engine } = current;
    const content = new TextEncoder().encode(board("file_remote000000001", "file_remote000000002"));
    const blobs = new Map([
      [digest(content), content],
      [digest(pixel), pixel],
    ]);
    const client = new DriveClient({
      baseUrl: "http://drive.internal:8090",
      sign: () => "signed",
      fetch: (async (input: string | URL | Request) => {
        const path = new URL(String(input)).pathname.replace("/drive/api", "");
        if (path === "/items/item_board_1") {
          return Response.json({
            id: "item_board_1",
            kind: "artifact",
            title: "Onboarding flow",
            parentId: null,
            ownerId: "person_ana_01",
            ownerName: "Ana Lima",
            teamFolder: false,
            currentVersion: 3,
            access: { owner: false, role: "editor" },
            starred: false,
            createdAt: "2026-11-20T12:00:00.000Z",
            updatedAt: "2026-11-25T12:00:00.000Z",
            trashedAt: null,
          });
        }
        if (path === "/items/item_board_1/versions/3") {
          return Response.json({
            itemId: "item_board_1",
            number: 3,
            authorId: "person_ana_01",
            manifest: {
              kind: "artifact",
              artifactKind: "board",
              language: null,
              content: {
                sha256: digest(content),
                size: content.byteLength,
                mediaType: "application/json",
                name: "b.json",
              },
              files: [
                {
                  id: "file_remote000000001",
                  blob: { sha256: digest(pixel), size: pixel.byteLength, mediaType: "image/png", name: "map.png" },
                },
                {
                  id: "file_remote000000002",
                  blob: { sha256: digest(pixel), size: 9, mediaType: "image/svg+xml", name: "logo.svg" },
                },
              ],
            },
            createdAt: "2026-11-25T12:00:00.000Z",
          });
        }
        const bytes = path.startsWith("/items/item_board_1/blobs/") ? blobs.get(path.split("/").pop() ?? "") : null;
        return bytes ? new Response(new Uint8Array(bytes)) : Response.json({ error: "not_found" }, { status: 404 });
      }) as typeof fetch,
    });
    const artifacts = new ArtifactRepository(engine.database.db);
    const editor = new DriveEditor({
      client,
      links: new DriveLinks(engine.database.db),
      chats: engine.services.repository,
      artifacts,
      files: engine.services.files,
    });
    const opened = await editor.open("item_board_1");
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const artifact = await artifacts.get(opened.artifactId);
    const version = await artifacts.version(opened.artifactId, artifact?.latestVersion ?? 0);
    const images = BoardContent.parse(JSON.parse(version?.content ?? "")).images;
    expect(images[0]).toMatch(/^file_[0-9a-z]{16}$/);
    expect(images[0]).not.toBe("file_remote000000001");
    expect(images[1]).toBe("file_remote000000002");
    const local = await engine.services.files.read(images[0] ?? "");
    expect(local?.file).toMatchObject({ name: "map.png", mime: "image/png", conversationId: opened.conversationId });
    expect(new Uint8Array(local?.bytes ?? [])).toEqual(pixel);
  });
});
