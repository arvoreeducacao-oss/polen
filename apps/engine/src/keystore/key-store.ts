import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

const Entry = z.object({ iv: z.string(), tag: z.string(), data: z.string() });
const KeyStoreFile = z.object({ version: z.literal(1), entries: z.record(z.string(), Entry) });
type KeyStoreFile = z.infer<typeof KeyStoreFile>;

export interface KeyStore {
  get(name: string): string | null;
  set(name: string, value: string): void;
  delete(name: string): void;
}

export class EncryptedFileKeyStore implements KeyStore {
  private readonly key: Buffer;
  private readonly path: string;
  private file: KeyStoreFile;

  constructor(options: { dataDir: string; masterKeyBase64?: string }) {
    this.path = join(options.dataDir, "keys.json");
    this.key = options.masterKeyBase64
      ? decodeMasterKey(options.masterKeyBase64)
      : loadOrCreateMasterKey(join(options.dataDir, "master.key"));
    this.file = existsSync(this.path)
      ? KeyStoreFile.parse(JSON.parse(readFileSync(this.path, "utf8")))
      : { version: 1, entries: {} };
  }

  get(name: string): string | null {
    const entry = this.file.entries[name];
    if (!entry) return null;
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(entry.iv, "base64"));
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(Buffer.from(entry.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(entry.data, "base64")), decipher.final()]).toString("utf8");
  }

  set(name: string, value: string): void {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(name));
    const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    this.file.entries[name] = {
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    };
    this.persist();
  }

  delete(name: string): void {
    if (!(name in this.file.entries)) return;
    delete this.file.entries[name];
    this.persist();
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const temporary = `${this.path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.file), { mode: 0o600 });
    renameSync(temporary, this.path);
  }
}

export class MemoryKeyStore implements KeyStore {
  private readonly values = new Map<string, string>();
  get(name: string): string | null {
    return this.values.get(name) ?? null;
  }
  set(name: string, value: string): void {
    this.values.set(name, value);
  }
  delete(name: string): void {
    this.values.delete(name);
  }
}

function decodeMasterKey(value: string): Buffer {
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("The master key must be 32 bytes, base64 encoded.");
  return key;
}

function loadOrCreateMasterKey(path: string): Buffer {
  if (existsSync(path)) return decodeMasterKey(readFileSync(path, "utf8").trim());
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const key = randomBytes(32);
  writeFileSync(path, key.toString("base64"), { mode: 0o600, flag: "wx" });
  return key;
}

export function connectionKeyName(connectionId: string): string {
  return `connection:${connectionId}`;
}
