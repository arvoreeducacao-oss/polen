import { secretPageUrl, type VaultSecret } from "@polen/shared";
import type { ApprovalService } from "../../../approvals/service.ts";
import type { SecretVault } from "./vault.ts";

export type SecretAskOutcome = "saved" | "already_saved" | "not_now" | "timed_out" | "unavailable";

export type SecretAsk = {
  conversationId: string;
  name: string;
  label: string;
  reason: string;
  url?: string | null;
  refused?: boolean;
  signal: AbortSignal;
};

export const secretWaitMs = 10 * 60_000;

export class SecretPrompts {
  private readonly approvals: ApprovalService;
  private readonly vault: SecretVault;
  private readonly waitMs: number;

  constructor(options: { approvals: ApprovalService; vault: SecretVault; waitMs?: number }) {
    this.approvals = options.approvals;
    this.vault = options.vault;
    this.waitMs = options.waitMs ?? secretWaitMs;
  }

  async ask(input: SecretAsk): Promise<SecretAskOutcome> {
    if (this.vault.has(input.name) && input.refused !== true) return "already_saved";
    const timeout = AbortSignal.timeout(this.waitMs);
    const signal = AbortSignal.any([input.signal, timeout]);
    let created = false;
    const decision = await this.approvals.request(
      {
        conversationId: input.conversationId,
        messageId: null,
        kind: "secret",
        title: input.label,
        detail: "",
        source: input.name,
        scopeKey: `secret:${input.name}`,
        needsPerson: true,
        secret: {
          name: input.name,
          label: input.label,
          reason: input.reason,
          url: secretPageUrl(input.url),
          refused: input.refused === true,
        },
      },
      signal,
      () => {
        created = true;
      },
    );
    if (decision !== "deny") return this.vault.has(input.name) ? "saved" : "not_now";
    if (!created) return "unavailable";
    if (timeout.aborted && !input.signal.aborted) return "timed_out";
    return "not_now";
  }

  async save(approvalId: string, value: string): Promise<VaultSecret | null> {
    const approval = this.approvals.pendingById(approvalId);
    const secret = approval?.kind === "secret" ? approval.secret : null;
    if (!secret) return null;
    const saved = await this.vault.save({ name: secret.name, value, label: secret.label, origin: "asked" });
    await this.approvals.settleSecret(approvalId, "allow_once");
    return saved;
  }
}

export function secretOutcomeText(outcome: SecretAskOutcome, name: string): string {
  switch (outcome) {
    case "saved":
      return `The person saved the secret in the vault as ${name}. Commands you run get it as the environment variable $${name}, and a connector setting written as \${${name}} gets it too. Use it only by that name; you never see its value, so do not ask for it or try to print it.`;
    case "already_saved":
      return `${name} is already in the vault. Commands you run get it as the environment variable $${name}. If the service refuses it, call request_secret again with refused set to true so the person can replace it.`;
    case "not_now":
      return `The person chose not to give ${name} now. Do not ask for it again in this answer. Go on without it and say plainly what you could not do.`;
    case "timed_out":
      return `Nobody answered the request for ${name} in time. Go on without it and say plainly what you could not do.`;
    case "unavailable":
      return `No one can type a secret in this conversation. Go on without ${name} and say plainly what you could not do.`;
  }
}
