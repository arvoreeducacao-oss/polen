import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { GetObjectCommand, ListObjectsV2Command, NoSuchKey, S3Client } from "@aws-sdk/client-s3";

export type StoredObject = { key: string; size: number };

export interface ScreenbookStore {
  list(prefix: string): Promise<StoredObject[]>;
  read(key: string): Promise<Uint8Array | null>;
}

export class DirectoryScreenbookStore implements ScreenbookStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const found: StoredObject[] = [];
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(path);
          continue;
        }
        const key = relative(this.root, path).split(sep).join("/");
        if (key.startsWith(prefix)) found.push({ key, size: (await stat(path)).size });
      }
    };
    await walk(this.root);
    return found.sort((a, b) => a.key.localeCompare(b.key));
  }

  async read(key: string): Promise<Uint8Array | null> {
    if (key.split("/").includes("..")) return null;
    return readFile(join(this.root, ...key.split("/"))).catch(() => null);
  }
}

export class S3ScreenbookStore implements ScreenbookStore {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  constructor(input: { client: S3Client; bucket: string; prefix: string }) {
    this.client = input.client;
    this.bucket = input.bucket;
    this.prefix = input.prefix ? `${input.prefix.replace(/\/+$/, "")}/` : "";
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const found: StoredObject[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: `${this.prefix}${prefix}`,
          ...(token ? { ContinuationToken: token } : {}),
        }),
      );
      for (const item of page.Contents ?? []) {
        if (!item.Key) continue;
        found.push({ key: item.Key.slice(this.prefix.length), size: item.Size ?? 0 });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return found;
  }

  async read(key: string): Promise<Uint8Array | null> {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: `${this.prefix}${key}` }));
      return result.Body ? await result.Body.transformToByteArray() : null;
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }
}

export function openScreenbookStore(address: string): ScreenbookStore {
  if (address.startsWith("dir:")) return new DirectoryScreenbookStore(address.slice(4));
  const match = /^s3:\/\/([^/]+)\/?(.*)$/.exec(address);
  if (!match?.[1]) throw new Error("The store is dir:<path> or s3://<bucket>/<prefix>.");
  return new S3ScreenbookStore({ client: new S3Client({}), bucket: match[1], prefix: match[2] ?? "" });
}
