import { asc, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { hiddenSecretMarker, secretNamePattern, type VaultSecret, type VaultSecretOrigin } from "@polen/shared";
import type { Database } from "../../../db/client.ts";
import type { KeyStore } from "../../../keystore/key-store.ts";
import { nowIso } from "../../../ids.ts";

export const vaultSecrets = sqliteTable("vault_secrets", {
  name: text("name").primaryKey(),
  label: text("label").notNull(),
  origin: text("origin").$type<VaultSecretOrigin>().notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  lastUsedAt: text("last_used_at"),
});

const minimumHiddenLength = 6;
const referencePattern = /^\$\{([A-Z][A-Z0-9_]{1,63})\}$/;

export function vaultKeyName(name: string): string {
  return `vault:${name}`;
}

export type HiddenText = { text: string; hidden: number };

function escapeForPattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentions(command: string, name: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9_])${name}([^A-Za-z0-9_]|$)`).test(command);
}

export class SecretVault {
  private readonly db: Database;
  private readonly keys: KeyStore;
  private readonly now: () => string;
  private readonly entries = new Map<string, VaultSecret>();

  private constructor(options: { db: Database; keys: KeyStore; now?: () => string }) {
    this.db = options.db;
    this.keys = options.keys;
    this.now = options.now ?? nowIso;
  }

  static async open(options: { db: Database; keys: KeyStore; now?: () => string }): Promise<SecretVault> {
    const vault = new SecretVault(options);
    await vault.load();
    return vault;
  }

  private async load(): Promise<void> {
    const rows = await this.db.select().from(vaultSecrets).orderBy(asc(vaultSecrets.name));
    this.entries.clear();
    for (const row of rows) {
      if (!secretNamePattern.test(row.name) || this.keys.get(vaultKeyName(row.name)) === null) continue;
      this.entries.set(row.name, { ...row, origin: row.origin === "pasted" ? "pasted" : "asked" });
    }
  }

  list(): VaultSecret[] {
    return [...this.entries.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  names(): string[] {
    return [...this.entries.keys()].sort();
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  async save(input: { name: string; value: string; label: string; origin: VaultSecretOrigin }): Promise<VaultSecret> {
    if (!secretNamePattern.test(input.name)) throw new Error("invalid_secret_name");
    const at = this.now();
    const existing = this.entries.get(input.name);
    this.keys.set(vaultKeyName(input.name), input.value);
    const secret: VaultSecret = existing
      ? { ...existing, label: input.label, updatedAt: at }
      : { name: input.name, label: input.label, origin: input.origin, createdAt: at, updatedAt: at, lastUsedAt: null };
    await this.db
      .insert(vaultSecrets)
      .values(secret)
      .onConflictDoUpdate({ target: vaultSecrets.name, set: { label: secret.label, updatedAt: secret.updatedAt } });
    this.entries.set(secret.name, secret);
    return secret;
  }

  async replace(name: string, value: string): Promise<VaultSecret | null> {
    const existing = this.entries.get(name);
    if (!existing) return null;
    return this.save({ name, value, label: existing.label, origin: existing.origin });
  }

  async remove(name: string): Promise<boolean> {
    if (!this.entries.has(name)) return false;
    this.entries.delete(name);
    this.keys.delete(vaultKeyName(name));
    await this.db.delete(vaultSecrets).where(eq(vaultSecrets.name, name));
    return true;
  }

  value(name: string): string | null {
    if (!this.entries.has(name)) return null;
    return this.keys.get(vaultKeyName(name));
  }

  environment(command?: string): Record<string, string> {
    const env: Record<string, string> = {};
    const used: string[] = [];
    for (const name of this.entries.keys()) {
      const value = this.value(name);
      if (value === null) continue;
      env[name] = value;
      if (command && mentions(command, name)) used.push(name);
    }
    if (used.length > 0) void this.markUsed(used);
    return env;
  }

  resolveReference(text: string): string {
    const match = referencePattern.exec(text.trim());
    const name = match?.[1];
    if (!name) return text;
    const value = this.value(name);
    if (value === null) return text;
    void this.markUsed([name]);
    return value;
  }

  hide(text: string): HiddenText {
    if (!text || this.entries.size === 0) return { text, hidden: 0 };
    const candidates: { name: string; value: string }[] = [];
    for (const name of this.entries.keys()) {
      const value = this.value(name);
      if (value === null || value.length < minimumHiddenLength) continue;
      candidates.push({ name, value });
      const encoded = encodeURIComponent(value);
      if (encoded !== value) candidates.push({ name, value: encoded });
    }
    candidates.sort((a, b) => b.value.length - a.value.length);
    let hidden = 0;
    let result = text;
    for (const candidate of candidates) {
      if (!result.includes(candidate.value)) continue;
      result = result.replace(new RegExp(escapeForPattern(candidate.value), "g"), () => {
        hidden += 1;
        return hiddenSecretMarker(candidate.name);
      });
    }
    return { text: result, hidden };
  }

  private async markUsed(names: string[]): Promise<void> {
    const at = this.now();
    for (const name of names) {
      const entry = this.entries.get(name);
      if (!entry) continue;
      this.entries.set(name, { ...entry, lastUsedAt: at });
      try {
        await this.db.update(vaultSecrets).set({ lastUsedAt: at }).where(eq(vaultSecrets.name, name));
      } catch {
        continue;
      }
    }
  }
}
