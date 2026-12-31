import { homedir } from "node:os";
import { isIP } from "node:net";
import type { EngineMode } from "../../../config.ts";

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isPrivateAddress(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "");
  if (isIP(bare) === 4) {
    const [a = 0, b = 0] = bare.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (isIP(bare) === 6) {
    const lower = bare.toLowerCase();
    return (
      lower === "::1" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80") ||
      lower.startsWith("::ffff:")
    );
  }
  return false;
}

export type UrlVerdict = { ok: true; url: URL } | { ok: false; reason: "invalid" | "insecure" | "private" };

export function checkConnectorUrl(text: string, mode: EngineMode): UrlVerdict {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, reason: "invalid" };
  if (url.username || url.password) return { ok: false, reason: "invalid" };
  const host = url.hostname.toLowerCase();
  const local = localHosts.has(host) || host.endsWith(".localhost");
  if (mode === "server" && (local || isPrivateAddress(host))) return { ok: false, reason: "private" };
  if (url.protocol === "http:" && !local) return { ok: false, reason: "insecure" };
  return { ok: true, url };
}

export function splitCommandLine(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (quote) {
      if (character === quote) quote = null;
      else if (character === "\\" && quote === '"' && index + 1 < text.length) current += text[++index] ?? "";
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      started = true;
      continue;
    }
    if (character === "\\" && index + 1 < text.length) {
      current += text[++index] ?? "";
      started = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (started) parts.push(current);
      current = "";
      started = false;
      continue;
    }
    current += character;
    started = true;
  }
  if (quote) throw new Error("unclosed_quote");
  if (started) parts.push(current);
  return parts.map((part) => (part === "~" ? homedir() : part.startsWith("~/") ? homedir() + part.slice(1) : part));
}
