import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  DesktopInstallerFile,
  DesktopReleaseManifest,
  DriveBlobDigest,
  desktopReleaseManifestFile,
  desktopReleaseStorageFolder,
  maxDesktopReleaseManifestBytes,
} from "@polen/shared";

export type StoredBlob = { body: ReadableStream<Uint8Array>; size: number };

export interface BlobStore {
  put(sha256: string, bytes: Uint8Array): Promise<void>;
  get(sha256: string): Promise<StoredBlob | null>;
  delete(sha256: string): Promise<void>;
  desktopInstallerUrl?(file: string): Promise<string | null>;
  desktopReleaseManifest?(): Promise<DesktopReleaseManifest | null>;
}

export const desktopInstallerLinkSeconds = 10 * 60;

function checkedDigest(sha256: string): string {
  return DriveBlobDigest.parse(sha256);
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

export class MemoryBlobStore implements BlobStore {
  private readonly blobs = new Map<string, Uint8Array>();

  async put(sha256: string, bytes: Uint8Array): Promise<void> {
    this.blobs.set(checkedDigest(sha256), new Uint8Array(bytes));
  }

  async get(sha256: string): Promise<StoredBlob | null> {
    const bytes = this.blobs.get(checkedDigest(sha256));
    return bytes ? { body: streamOf(bytes), size: bytes.byteLength } : null;
  }

  async delete(sha256: string): Promise<void> {
    this.blobs.delete(checkedDigest(sha256));
  }
}

export class DirectoryBlobStore implements BlobStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  private pathOf(sha256: string): { folder: string; file: string } {
    const digest = checkedDigest(sha256);
    const folder = join(this.root, digest.slice(0, 2));
    return { folder, file: join(folder, digest) };
  }

  async put(sha256: string, bytes: Uint8Array): Promise<void> {
    const { folder, file } = this.pathOf(sha256);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const partial = join(folder, `.${randomUUID()}.partial`);
    await writeFile(partial, bytes, { mode: 0o600, flag: "wx" });
    await rename(partial, file);
  }

  async get(sha256: string): Promise<StoredBlob | null> {
    const { file } = this.pathOf(sha256);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return null;
    return {
      body: Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>,
      size: info.size,
    };
  }

  async delete(sha256: string): Promise<void> {
    await rm(this.pathOf(sha256).file, { force: true });
  }
}

export class S3BlobStore implements BlobStore {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  constructor(input: { client: S3Client; bucket: string; prefix: string }) {
    this.client = input.client;
    this.bucket = input.bucket;
    this.prefix = input.prefix;
  }

  private keyOf(sha256: string): string {
    return `${this.prefix}blobs/${checkedDigest(sha256)}`;
  }

  async put(sha256: string, bytes: Uint8Array): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.keyOf(sha256),
        Body: bytes,
        ContentType: "application/octet-stream",
        ChecksumSHA256: Buffer.from(sha256, "hex").toString("base64"),
      }),
    );
  }

  async get(sha256: string): Promise<StoredBlob | null> {
    try {
      const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.keyOf(sha256) }));
      if (!object.Body) return null;
      return {
        body: object.Body.transformToWebStream() as ReadableStream<Uint8Array>,
        size: object.ContentLength ?? 0,
      };
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }

  async delete(sha256: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.keyOf(sha256) }));
  }

  async desktopInstallerUrl(file: string): Promise<string | null> {
    const name = DesktopInstallerFile.parse(file);
    const key = `${this.prefix}${desktopReleaseStorageFolder}${name}`;
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      if (error instanceof NotFound || error instanceof NoSuchKey) return null;
      throw error;
    }
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${name}"`,
      }),
      { expiresIn: desktopInstallerLinkSeconds },
    );
  }

  async desktopReleaseManifest(): Promise<DesktopReleaseManifest | null> {
    const key = `${this.prefix}${desktopReleaseStorageFolder}${desktopReleaseManifestFile}`;
    let object;
    try {
      object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      if (error instanceof NoSuchKey || error instanceof NotFound) return null;
      throw error;
    }
    if (!object.Body) return null;
    if ((object.ContentLength ?? 0) > maxDesktopReleaseManifestBytes) {
      await object.Body.transformToWebStream().cancel();
      throw new Error("The desktop release manifest is too large");
    }
    const bytes = await object.Body.transformToByteArray();
    if (bytes.byteLength > maxDesktopReleaseManifestBytes) throw new Error("The desktop release manifest is too large");
    return DesktopReleaseManifest.parse(JSON.parse(new TextDecoder().decode(bytes)));
  }
}

export type BlobStoreConfig =
  | { kind: "directory"; path: string }
  | { kind: "s3"; bucket: string; prefix: string; endpoint: string | null; region: string | null };

export function openBlobStore(config: BlobStoreConfig): BlobStore {
  if (config.kind === "directory") return new DirectoryBlobStore(config.path);
  const client = new S3Client({
    ...(config.region ? { region: config.region } : {}),
    ...(config.endpoint ? { endpoint: config.endpoint, forcePathStyle: true } : {}),
  });
  return new S3BlobStore({ client, bucket: config.bucket, prefix: config.prefix });
}
