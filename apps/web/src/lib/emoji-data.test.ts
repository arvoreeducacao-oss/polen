import { describe, expect, it } from "vitest";
import { agentReactionPattern } from "@polen/shared";
import { emojiGroups, loadEmoji, searchEmoji, withTone } from "./emoji-data.ts";

describe("the emoji catalog", () => {
  it("has every group in both languages, and each emoji is one the agent accepts", async () => {
    for (const locale of ["en", "pt-BR"] as const) {
      const entries = await loadEmoji(locale);
      expect(entries.length).toBeGreaterThan(1850);
      expect(new Set(entries.map((entry) => entry.group))).toEqual(new Set(emojiGroups));
      const all = entries.flatMap((entry) => [entry.emoji, ...entry.skins]);
      expect(all.filter((emoji) => !agentReactionPattern.test(emoji))).toEqual([]);
    }
  });

  it("finds by name and tag, with or without accents", async () => {
    const entries = await loadEmoji("pt-BR");
    const found = (query: string) => searchEmoji(entries, query).map((entry) => entry.emoji);
    expect(found("coracao vermelho")).toContain("❤️");
    expect(found("coração vermelho")).toContain("❤️");
    expect(found("aperto")).toContain("🤝");
    expect(found("foguete")[0]).toBe("🚀");
    expect(found("nada com esse nome")).toEqual([]);
  });

  it("wears the chosen skin tone only where there is one", async () => {
    const entries = await loadEmoji("en");
    const wave = entries.find((entry) => entry.emoji === "👋");
    const rocket = entries.find((entry) => entry.emoji === "🚀");
    expect(wave && withTone(wave, 5)).toBe("👋🏿");
    expect(wave && withTone(wave, 0)).toBe("👋");
    expect(rocket && withTone(rocket, 5)).toBe("🚀");
  });
});
