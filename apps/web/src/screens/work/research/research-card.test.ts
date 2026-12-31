import { describe, expect, it } from "vitest";
import type { MessagePart } from "@polen/shared";
import { translate } from "@polen/shared/i18n";
import { elapsedLabel, isResearchMessage, workHidesTool } from "./research-card.tsx";

const tool = (name: string): Extract<MessagePart, { type: "tool" }> => ({
  type: "tool",
  id: name,
  name,
  title: null,
  input: {},
  output: null,
  status: "done",
});

describe("research parts", () => {
  it("hide research tools always and web searches only inside research", () => {
    const research: MessagePart[] = [tool("mcp__moss__research_plan"), tool("WebSearch")];
    expect(isResearchMessage(research)).toBe(true);
    expect(workHidesTool(tool("WebSearch"), research)).toBe(true);
    expect(workHidesTool(tool("create_artifact"), research)).toBe(false);
    const plain: MessagePart[] = [tool("web_search")];
    expect(workHidesTool(tool("web_search"), plain)).toBe(false);
  });
});

describe("elapsedLabel", () => {
  it("shows seconds under a minute and minutes after", () => {
    const t = (key: "work.research.minutes" | "work.research.seconds", vars: { count: number }) =>
      translate("en", key, vars);
    const start = "2026-11-25T10:00:00.000Z";
    expect(elapsedLabel(t, start, Date.parse("2026-11-25T10:00:42.000Z"))).toBe("42 s");
    expect(elapsedLabel(t, start, Date.parse("2026-11-25T10:06:10.000Z"))).toBe("6 min");
  });
});
