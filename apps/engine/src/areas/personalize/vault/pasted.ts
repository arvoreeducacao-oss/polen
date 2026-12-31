import {
  pastedSecretMarker,
  suggestedSecretNames,
  type PastedSecret,
  type PastedSecretKind,
  type VaultSecret,
} from "@polen/shared";
import { newId } from "../../../ids.ts";
import { replaceSecrets } from "./detect.ts";
import type { SecretVault } from "./vault.ts";

type Held = { id: string; conversationId: string; kind: PastedSecretKind; value: string; expiresAt: number };

export const pastedHoldMs = 60 * 60_000;

export class PastedSecrets {
  private readonly held = new Map<string, Held>();
  private readonly vault: SecretVault;
  private readonly holdMs: number;
  private readonly now: () => number;

  constructor(options: { vault: SecretVault; holdMs?: number; now?: () => number }) {
    this.vault = options.vault;
    this.holdMs = options.holdMs ?? pastedHoldMs;
    this.now = options.now ?? Date.now;
  }

  hide(conversationId: string, text: string): string {
    this.sweep();
    const named = this.vault.hide(text).text;
    return replaceSecrets(named, (secret) => {
      const id = newId("sec");
      this.held.set(id, {
        id,
        conversationId,
        kind: secret.kind,
        value: secret.value,
        expiresAt: this.now() + this.holdMs,
      });
      return pastedSecretMarker(id, secret.kind);
    }).text;
  }

  list(conversationId: string): PastedSecret[] {
    this.sweep();
    return [...this.held.values()]
      .filter((item) => item.conversationId === conversationId)
      .map((item) => ({ id: item.id, kind: item.kind, name: suggestedSecretNames[item.kind] }));
  }

  async save(id: string, name: string): Promise<{ secret: VaultSecret } | { error: "not_found" | "exists" }> {
    this.sweep();
    const item = this.held.get(id);
    if (!item) return { error: "not_found" };
    if (this.vault.has(name)) return { error: "exists" };
    const secret = await this.vault.save({ name, value: item.value, label: "", origin: "pasted" });
    this.held.delete(id);
    return { secret };
  }

  drop(id: string): boolean {
    this.sweep();
    return this.held.delete(id);
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, item] of this.held) if (item.expiresAt <= now) this.held.delete(id);
  }
}
