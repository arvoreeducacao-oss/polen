import { describe, expect, it } from "vitest";
import type { ToolPart } from "@polen/shared";
import { browserToolTitle } from "./browser-tool-title.ts";

const part = (input: unknown, name = "browser"): ToolPart => ({
  type: "tool",
  id: "call_1",
  name,
  title: null,
  input,
  output: null,
  status: "done",
});

const t = (key: string) => key;

describe("browser steps", () => {
  it("says what the browser did, in words the person reads", () => {
    expect(browserToolTitle(part({ action: "open", url: "https://contoso.example/quote?ref=1" }), t)).toEqual({
      verb: "code.browser.step.open",
      detail: "contoso.example/quote",
    });
    expect(browserToolTitle(part({ action: "click", ref: "e12", label: "Request quote" }), t)).toEqual({
      verb: "code.browser.step.click",
      detail: "Request quote",
    });
    expect(
      browserToolTitle(
        part({ action: "select", ref: "e7", options: ["A5 notebook"], label: "Item" }, "mcp__moss__browser"),
        t,
      ),
    ).toEqual({
      verb: "code.browser.step.select",
      detail: "A5 notebook",
    });
    expect(browserToolTitle(part({ action: "press", key: "Enter" }), t)?.detail).toBe("Enter");
    expect(browserToolTitle(part({ action: "open" }, "bash"), t)).toBeNull();
  });
});
