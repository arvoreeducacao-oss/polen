import { z } from "zod";

export const requestSecretToolName = "request_secret";

export const secretNamePattern = /^[A-Z][A-Z0-9_]{1,63}$/;

export const SecretName = z
  .string()
  .regex(secretNamePattern, "Use capital letters, digits and underscores, starting with a letter.");
export type SecretName = z.infer<typeof SecretName>;

export const maxSecretValueLength = 16_384;

export const SecretValue = z.string().min(1).max(maxSecretValueLength);

export function secretPageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export const ApprovalSecret = z.object({
  name: SecretName,
  label: z.string().min(1).max(80),
  reason: z.string().max(200),
  url: z.string().max(2000).nullable(),
  refused: z.boolean().default(false),
});
export type ApprovalSecret = z.infer<typeof ApprovalSecret>;

export const VaultSecretOrigin = z.enum(["asked", "pasted"]);
export type VaultSecretOrigin = z.infer<typeof VaultSecretOrigin>;

export const VaultSecret = z.object({
  name: SecretName,
  label: z.string(),
  origin: VaultSecretOrigin,
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type VaultSecret = z.infer<typeof VaultSecret>;

export const VaultSecretList = z.object({ secrets: z.array(VaultSecret) });
export type VaultSecretList = z.infer<typeof VaultSecretList>;

export const SaveSecretBody = z.object({ value: SecretValue }).strict();
export type SaveSecretBody = z.infer<typeof SaveSecretBody>;

export const SavedSecret = z.object({ secret: VaultSecret });
export type SavedSecret = z.infer<typeof SavedSecret>;

export const hiddenSecretText = "[hidden secret]";

export function hiddenSecretMarker(name?: string | null): string {
  return name ? `[hidden secret ${name}]` : hiddenSecretText;
}

export const PastedSecretKind = z.enum([
  "private_key",
  "anthropic",
  "openai",
  "github",
  "aws_secret",
  "aws_key",
  "slack_webhook",
  "slack",
  "stripe",
  "jwt",
  "url_password",
]);
export type PastedSecretKind = z.infer<typeof PastedSecretKind>;

export const suggestedSecretNames: Record<PastedSecretKind, string> = {
  private_key: "PRIVATE_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  github: "GITHUB_TOKEN",
  aws_secret: "AWS_SECRET_ACCESS_KEY",
  aws_key: "AWS_ACCESS_KEY_ID",
  slack_webhook: "SLACK_WEBHOOK_URL",
  slack: "SLACK_TOKEN",
  stripe: "STRIPE_SECRET_KEY",
  jwt: "JWT_TOKEN",
  url_password: "DATABASE_PASSWORD",
};

export const PastedSecret = z.object({ id: z.string(), kind: PastedSecretKind, name: SecretName });
export type PastedSecret = z.infer<typeof PastedSecret>;

export const PastedSecretList = z.object({ pasted: z.array(PastedSecret) });
export type PastedSecretList = z.infer<typeof PastedSecretList>;

export const SavePastedSecretBody = z.object({ name: SecretName }).strict();
export type SavePastedSecretBody = z.infer<typeof SavePastedSecretBody>;

export function pastedSecretMarker(id: string, kind: PastedSecretKind): string {
  return `[hidden secret #${id} ${kind}]`;
}

const hiddenSecretPattern = /\[hidden secret(?: #([a-z]+_[0-9a-z]{8,32}) ([a-z_]+)| ([A-Z][A-Z0-9_]{1,63}))?\]/g;

export type HiddenTextPiece =
  | { type: "text"; text: string }
  | { type: "hidden"; pastedId: string | null; kind: PastedSecretKind | null; name: string | null };

export function splitHiddenSecrets(text: string): HiddenTextPiece[] {
  const pieces: HiddenTextPiece[] = [];
  let last = 0;
  for (const match of text.matchAll(hiddenSecretPattern)) {
    const start = match.index ?? 0;
    if (start > last) pieces.push({ type: "text", text: text.slice(last, start) });
    const kind = PastedSecretKind.safeParse(match[2]);
    pieces.push({
      type: "hidden",
      pastedId: match[1] ?? null,
      kind: kind.success ? kind.data : null,
      name: match[3] ?? null,
    });
    last = start + match[0].length;
  }
  if (last < text.length) pieces.push({ type: "text", text: text.slice(last) });
  return pieces;
}

export function countHiddenSecrets(text: string): number {
  return [...text.matchAll(hiddenSecretPattern)].length;
}

export function withoutHiddenSecrets(text: string): string {
  return splitHiddenSecrets(text)
    .map((piece) => (piece.type === "text" ? piece.text : ""))
    .join("");
}
