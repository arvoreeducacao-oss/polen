import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { DirectoryBlobStore, MemoryBlobStore, S3BlobStore, type BlobStore } from "./blob-store.ts";

const bytes = new TextEncoder().encode("<html><body>Pricing calculator</body></html>");
const digest = createHash("sha256").update(bytes).digest("hex");

async function readAll(store: BlobStore, sha256: string): Promise<string | null> {
  const blob = await store.get(sha256);
  if (!blob) return null;
  return new Response(blob.body).text();
}

const folders: string[] = [];

afterAll(async () => {
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

describe("blob stores", () => {
  it("keeps blobs in memory by digest", async () => {
    const store = new MemoryBlobStore();
    await store.put(digest, bytes);
    expect(await readAll(store, digest)).toBe("<html><body>Pricing calculator</body></html>");
    expect(await store.get("0".repeat(64))).toBeNull();
    await store.delete(digest);
    await store.delete(digest);
    expect(await store.get(digest)).toBeNull();
  });

  it("keeps blobs in a folder, without leftovers, and refuses anything but a digest", async () => {
    const root = await mkdtemp(join(tmpdir(), "polen-drive-blobs-"));
    folders.push(root);
    const store = new DirectoryBlobStore(root);
    await store.put(digest, bytes);
    await store.put(digest, bytes);
    expect(await readAll(store, digest)).toBe("<html><body>Pricing calculator</body></html>");
    expect((await store.get(digest))?.size).toBe(bytes.byteLength);
    expect(await readdir(join(root, digest.slice(0, 2)))).toEqual([digest]);
    expect(await store.get("f".repeat(64))).toBeNull();
    await expect(store.put("../../outside", bytes)).rejects.toThrow();
    await expect(store.get("../../outside")).rejects.toThrow();
    await store.delete(digest);
    await store.delete(digest);
    expect(await store.get(digest)).toBeNull();
    await expect(store.delete("../../outside")).rejects.toThrow();
  });

  it("writes to S3 under the prefix with the digest as checksum, and reads a missing key as nothing", async () => {
    const sent: unknown[] = [];
    const client = {
      send: async (command: unknown) => {
        sent.push(command);
        if (command instanceof GetObjectCommand) throw new NoSuchKey({ message: "missing", $metadata: {} });
        return {};
      },
    } as unknown as S3Client;
    const store = new S3BlobStore({ client, bucket: "northwind-drive", prefix: "acme/" });
    await store.put(digest, bytes);
    const put = sent[0];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect((put as PutObjectCommand).input).toMatchObject({
      Bucket: "northwind-drive",
      Key: `acme/blobs/${digest}`,
      ContentType: "application/octet-stream",
      ChecksumSHA256: Buffer.from(digest, "hex").toString("base64"),
    });
    expect(await store.get(digest)).toBeNull();
    await store.delete(digest);
    const removed = sent.at(-1);
    expect(removed).toBeInstanceOf(DeleteObjectCommand);
    expect((removed as DeleteObjectCommand).input).toEqual({ Bucket: "northwind-drive", Key: `acme/blobs/${digest}` });
  });

  it("signs a short download link for a desktop installer, and answers nothing when the file is not there", async () => {
    const client = new S3Client({
      region: "us-east-1",
      credentials: { accessKeyId: "AKIDNORTHWIND", secretAccessKey: "northwind-secret" },
    });
    const heads: unknown[] = [];
    let present = true;
    client.send = (async (command: unknown) => {
      heads.push(command);
      if (!present) throw new NotFound({ message: "missing", $metadata: {} });
      return {};
    }) as S3Client["send"];
    const store = new S3BlobStore({ client, bucket: "northwind-drive", prefix: "acme/" });

    const link = new URL((await store.desktopInstallerUrl("polen-win-x64.exe")) ?? "");
    expect(heads[0]).toBeInstanceOf(HeadObjectCommand);
    expect((heads[0] as HeadObjectCommand).input).toEqual({
      Bucket: "northwind-drive",
      Key: "acme/desktop-releases/polen-win-x64.exe",
    });
    expect(link.protocol).toBe("https:");
    expect(link.pathname).toContain("acme/desktop-releases/polen-win-x64.exe");
    expect(link.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(link.searchParams.get("response-content-disposition")).toBe('attachment; filename="polen-win-x64.exe"');

    present = false;
    expect(await store.desktopInstallerUrl("polen-mac-arm64.dmg")).toBeNull();
    await expect(store.desktopInstallerUrl("../blobs/secret")).rejects.toThrow();
  });

  it("reads the desktop release manifest the publish workflow copied, and nothing when there is none", async () => {
    const manifest = { version: "0.2.5", files: [{ name: "polen-mac-arm64.dmg", size: 181_657_861 }] };
    const sent: GetObjectCommand[] = [];
    let answer: "found" | "missing" | "large" | "broken" = "found";
    const body = (text: string) => ({
      transformToByteArray: async () => new TextEncoder().encode(text),
      transformToWebStream: () => new ReadableStream(),
    });
    const client = {
      send: async (command: GetObjectCommand) => {
        sent.push(command);
        if (answer === "missing") throw new NoSuchKey({ message: "missing", $metadata: {} });
        if (answer === "large") return { Body: body("{}"), ContentLength: 70 * 1024 };
        if (answer === "broken") return { Body: body('{"version":"latest","files":[]}'), ContentLength: 31 };
        const text = JSON.stringify(manifest);
        return { Body: body(text), ContentLength: text.length };
      },
    } as unknown as S3Client;
    const store = new S3BlobStore({ client, bucket: "northwind-drive", prefix: "acme/" });

    expect(await store.desktopReleaseManifest()).toEqual(manifest);
    expect(sent[0]).toBeInstanceOf(GetObjectCommand);
    expect(sent[0]?.input).toEqual({ Bucket: "northwind-drive", Key: "acme/desktop-releases/release.json" });

    answer = "missing";
    expect(await store.desktopReleaseManifest()).toBeNull();
    answer = "large";
    await expect(store.desktopReleaseManifest()).rejects.toThrow();
    answer = "broken";
    await expect(store.desktopReleaseManifest()).rejects.toThrow();
  });
});
