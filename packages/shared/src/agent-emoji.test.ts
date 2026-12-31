import { describe, expect, it } from "vitest";
import { AgentEmoji } from "./personal-agent.ts";

describe("agent emoji", () => {
  it("takes any single emoji", () => {
    for (const emoji of ["👍", "❤️", "👍🏽", "👩‍💻", "🏳️‍🌈", "👨‍👩‍👧‍👦", "🇧🇷", "1️⃣", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "🫡", "🤦🏽‍♀️"])
      expect(AgentEmoji.safeParse(emoji).success, emoji).toBe(true);
  });

  it("refuses text and more than one emoji", () => {
    for (const text of ["", "ok", "1", "👍👍", "👍 ok", "🇧🇷🇺🇸", ":)"])
      expect(AgentEmoji.safeParse(text).success, text).toBe(false);
  });
});
