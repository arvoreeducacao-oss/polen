import { hiddenSecretText, type PastedSecretKind } from "@polen/shared";

type SecretPattern = { kind: PastedSecretKind; pattern: RegExp; group?: number };

const patterns: SecretPattern[] = [
  {
    kind: "private_key",
    pattern: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/g,
  },
  { kind: "anthropic", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "openai", pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g },
  { kind: "github", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g },
  {
    kind: "aws_secret",
    pattern:
      /\b(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY|SecretAccessKey)["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/g,
    group: 1,
  },
  { kind: "aws_key", pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { kind: "slack_webhook", pattern: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g },
  { kind: "slack", pattern: /\b(?:xox[abprse]-[A-Za-z0-9-]{10,}|xapp-\d-[A-Za-z0-9-]{10,})/g },
  { kind: "stripe", pattern: /\b(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{20,})/g },
  { kind: "jwt", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { kind: "url_password", pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/?#@[\]]+:([^\s/?#@]+)@/gi, group: 1 },
];

const placeholderPassword = /^(?:\$\{?\w+\}?|<[^>]*>|\*+|x+|\.+|password|pass|secret|changeme)$/i;

export type FoundSecret = { start: number; end: number; kind: PastedSecretKind; value: string };

export function findSecrets(text: string): FoundSecret[] {
  const found: FoundSecret[] = [];
  const overlaps = (start: number, end: number) => found.some((item) => start < item.end && end > item.start);
  for (const { kind, pattern, group } of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = group ? match[group] : match[0];
      if (!value) continue;
      const start = (match.index ?? 0) + (group ? match[0].lastIndexOf(value) : 0);
      const end = start + value.length;
      if (kind === "url_password" && placeholderPassword.test(value)) continue;
      if (overlaps(start, end)) continue;
      found.push({ start, end, kind, value });
    }
  }
  return found.sort((left, right) => left.start - right.start);
}

export function replaceSecrets(
  text: string,
  replacement: (secret: FoundSecret) => string,
): { text: string; hidden: number } {
  const found = findSecrets(text);
  if (found.length === 0) return { text, hidden: 0 };
  let result = "";
  let last = 0;
  for (const secret of found) {
    result += text.slice(last, secret.start) + replacement(secret);
    last = secret.end;
  }
  return { text: result + text.slice(last), hidden: found.length };
}

export function hideKnownSecrets(text: string): { text: string; hidden: number } {
  return replaceSecrets(text, () => hiddenSecretText);
}

export function secretOutputFilter(vault: { hide: (text: string) => { text: string; hidden: number } }) {
  return (text: string): { text: string; hidden: number } => {
    const fromVault = vault.hide(text);
    const known = hideKnownSecrets(fromVault.text);
    return { text: known.text, hidden: fromVault.hidden + known.hidden };
  };
}
