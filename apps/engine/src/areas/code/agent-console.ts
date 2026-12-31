import { stripAnsi } from "@polen/shared";

type Listener = (text: string) => void;

const keepCharacters = 200_000;
const dim = "\u001b[2m";
const green = "\u001b[32m";
const red = "\u001b[31m";
const reset = "\u001b[0m";

export class AgentConsole {
  private readonly buffers = new Map<string, string>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly urlListeners = new Set<(sessionId: string, url: string) => void>();
  private readonly allListeners = new Set<(sessionId: string, text: string) => void>();

  history(sessionId: string): string {
    return this.buffers.get(sessionId) ?? "";
  }

  subscribe(sessionId: string, listener: Listener): () => void {
    let set = this.listeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.listeners.set(sessionId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(sessionId);
    };
  }

  subscribeAll(listener: (sessionId: string, text: string) => void): () => void {
    this.allListeners.add(listener);
    return () => this.allListeners.delete(listener);
  }

  onUrl(listener: (sessionId: string, url: string) => void): () => void {
    this.urlListeners.add(listener);
    return () => this.urlListeners.delete(listener);
  }

  command(sessionId: string, command: string): void {
    this.write(sessionId, `\r\n${green}$${reset} ${command.replace(/\r?\n/g, "\r\n  ")}\r\n`);
  }

  output(sessionId: string, text: string): void {
    if (!text) return;
    this.write(sessionId, text.replace(/\r?\n/g, "\r\n"));
    for (const url of findLocalUrls(text)) for (const listener of this.urlListeners) listener(sessionId, url);
  }

  note(sessionId: string, text: string, tone: "dim" | "ok" | "bad" = "dim"): void {
    const color = tone === "ok" ? green : tone === "bad" ? red : dim;
    this.write(sessionId, `${color}${text}${reset}\r\n`);
  }

  forget(sessionId: string): void {
    this.buffers.delete(sessionId);
    this.listeners.delete(sessionId);
  }

  private write(sessionId: string, text: string): void {
    const next = (this.buffers.get(sessionId) ?? "") + text;
    this.buffers.set(sessionId, next.length > keepCharacters ? next.slice(next.length - keepCharacters) : next);
    for (const listener of this.listeners.get(sessionId) ?? []) {
      try {
        listener(text);
      } catch {
        continue;
      }
    }
    for (const listener of this.allListeners) {
      try {
        listener(sessionId, text);
      } catch {
        continue;
      }
    }
  }
}

const localUrl = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{2,5})?(?:\/[^\s"'<>`)]*)?/g;

export function findLocalUrls(text: string): string[] {
  const clean = stripAnsi(text);
  const found = new Set<string>();
  for (const match of clean.matchAll(localUrl)) {
    found.add(match[0].replace("0.0.0.0", "localhost").replace(/[.,;:]+$/, ""));
  }
  return [...found];
}
