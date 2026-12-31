import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EncryptedFileKeyStore } from "./key-store.ts";

const folders: string[] = [];

function folder(): string {
  const path = mkdtempSync(join(tmpdir(), "polen-keys-"));
  folders.push(path);
  return path;
}

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("EncryptedFileKeyStore", () => {
  it("keeps values encrypted on disk and reads them back", () => {
    const dataDir = folder();
    const store = new EncryptedFileKeyStore({ dataDir });
    store.set("connection:one", "example-value-123");
    expect(readFileSync(join(dataDir, "keys.json"), "utf8")).not.toContain("example-value-123");
    expect(new EncryptedFileKeyStore({ dataDir }).get("connection:one")).toBe("example-value-123");
  });

  it("writes the files only the owner can read", () => {
    const dataDir = folder();
    new EncryptedFileKeyStore({ dataDir }).set("connection:two", "value");
    expect(statSync(join(dataDir, "keys.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(dataDir, "master.key")).mode & 0o777).toBe(0o600);
  });

  it("refuses a value moved to another name", () => {
    const dataDir = folder();
    const store = new EncryptedFileKeyStore({ dataDir });
    store.set("connection:a", "value");
    const file = JSON.parse(readFileSync(join(dataDir, "keys.json"), "utf8")) as { entries: Record<string, unknown> };
    file.entries["connection:b"] = file.entries["connection:a"];
    const tampered = new EncryptedFileKeyStore({ dataDir });
    (tampered as unknown as { file: typeof file }).file = file;
    expect(() => tampered.get("connection:b")).toThrow();
  });

  it("forgets deleted values", () => {
    const store = new EncryptedFileKeyStore({ dataDir: folder() });
    store.set("connection:c", "value");
    store.delete("connection:c");
    expect(store.get("connection:c")).toBeNull();
  });
});
