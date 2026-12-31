import { describe, expect, it } from "vitest";
import { PromptPrefixes, prefixReuseMs, type PromptPrefix } from "./prompt-prefix.ts";

const tool = (name: string) => ({ name, description: `Runs ${name}`, inputSchema: { type: "object" } });
const prefix = (over: Partial<PromptPrefix> = {}): PromptPrefix => ({
  model: "company:claude-sonnet-5-5",
  effort: "medium",
  webSearch: false,
  system: "You are an assistant.",
  tools: [tool("read_file")],
  ...over,
});

describe("PromptPrefixes", () => {
  it("stays quiet while the start of the prompt is the same", () => {
    const prefixes = new PromptPrefixes(() => 0);
    expect(prefixes.changes("chat_01", prefix())).toEqual([]);
    expect(prefixes.changes("chat_01", prefix())).toEqual([]);
  });

  it("names every part that changed since the last call of the same conversation and model", () => {
    const prefixes = new PromptPrefixes(() => 0);
    prefixes.changes("chat_01", prefix());
    expect(prefixes.changes("chat_01", prefix({ effort: "high" }))).toEqual(["effort"]);
    expect(
      prefixes.changes("chat_01", prefix({ webSearch: true, system: "Another start.", tools: [tool("write_file")] })),
    ).toEqual(["effort", "web_search", "instructions", "tools"]);
    expect(prefixes.changes("chat_02", prefix())).toEqual([]);
    expect(prefixes.changes("chat_01", prefix({ model: "company:claude-opus-5-5" }))).toEqual([]);
  });

  it("ignores a change once the provider no longer keeps the prompt", () => {
    let now = 0;
    const prefixes = new PromptPrefixes(() => now);
    prefixes.changes("chat_01", prefix());
    now = prefixReuseMs;
    expect(prefixes.changes("chat_01", prefix({ effort: "low" }))).toEqual([]);
  });
});
