import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { DriveArtifactFile } from "@polen/shared";
import type { FileService } from "../../files/service.ts";
import { DriveClient } from "./client.ts";
import { shareRoomImages } from "./room-images.ts";

const itemId = "item_northwind_plan";
const picture = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 4, 5, 6]);
const sha256 = createHash("sha256").update(picture).digest("hex");

function localFiles(): FileService {
  const stored: Record<string, { mime: string; name: string; bytes: Uint8Array }> = {
    file_0123456789abcdef: { mime: "image/png", name: "booth.png", bytes: picture },
    file_aaaaaaaaaaaaaaaa: { mime: "text/html", name: "page.html", bytes: new TextEncoder().encode("<p>hi</p>") },
  };
  return {
    read: async (id: string) => {
      const file = stored[id];
      return file ? { file: { id, name: file.name, mime: file.mime }, bytes: Buffer.from(file.bytes) } : null;
    },
  } as unknown as FileService;
}

function fakeDrive() {
  const uploads: string[] = [];
  const registered: DriveArtifactFile[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.replace("/drive/api", "");
    const method = init?.method ?? "GET";
    if (method === "PUT" && path.startsWith("/blobs/")) {
      const digest = path.split("/").pop() ?? "";
      uploads.push(digest);
      return Response.json({ sha256: digest, size: picture.byteLength }, { status: 201 });
    }
    if (path === `/items/${itemId}/room-files`) {
      if (method === "POST") {
        const sent = JSON.parse(String(init?.body)) as { files: DriveArtifactFile[] };
        registered.push(...sent.files);
        return Response.json({ files: registered }, { status: 201 });
      }
      return Response.json({ files: registered });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const client = new DriveClient({ baseUrl: "http://drive.internal:8090", sign: () => "signed", fetch: fetchImpl });
  return { client, uploads, registered };
}

describe("shareRoomImages", () => {
  it("uploads the images this computer has and registers them with the live document", async () => {
    const drive = fakeDrive();
    const result = await shareRoomImages(drive.client, localFiles(), itemId, {
      fileIds: ["file_0123456789abcdef", "file_0123456789abcdef", "file_bbbbbbbbbbbbbbbb", "file_aaaaaaaaaaaaaaaa"],
    });
    const booth = {
      id: "file_0123456789abcdef",
      blob: { sha256, size: picture.byteLength, mediaType: "image/png", name: "booth.png" },
    };
    expect(result).toEqual({ ok: true, data: { files: [booth] } });
    expect(drive.uploads).toEqual([sha256]);
    expect(drive.registered).toEqual([booth]);
  });

  it("only reads the list when none of the images are on this computer", async () => {
    const drive = fakeDrive();
    const result = await shareRoomImages(drive.client, localFiles(), itemId, { fileIds: ["file_bbbbbbbbbbbbbbbb"] });
    expect(result).toEqual({ ok: true, data: { files: [] } });
    expect(drive.uploads).toEqual([]);
  });
});
