import { describe, expect, it } from "vitest";
import type { ToolPart } from "@polen/shared";
import { workHidesTool } from "../screens/work/message-extras.tsx";
import { opensSettings } from "./open-settings-button.tsx";
import { toolTitle } from "./tool-title.ts";

const part = (patch: Partial<ToolPart>): ToolPart => ({
  type: "tool",
  id: "tool_1",
  name: "open_settings",
  title: null,
  input: { page: "this_computer" },
  output: "The chat shows the person a button that opens that page.",
  status: "done",
  ...patch,
});

const t = (key: string, vars?: Record<string, string | number>) => (vars ? `${key} ${JSON.stringify(vars)}` : key);

describe("the settings button in a chat", () => {
  it("shows once the agent's call is done, whatever prefix the provider puts on the name", () => {
    expect(opensSettings(part({}))).toBe(true);
    expect(opensSettings(part({ name: "mcp__moss__open_settings" }))).toBe(true);
    expect(opensSettings(part({ status: "running" }))).toBe(false);
    expect(opensSettings(part({ name: "polen_guide" }))).toBe(false);
  });

  it("stays out of the chat's steps, since the button already shows it", () => {
    expect(workHidesTool(part({}), [part({})])).toBe(true);
    expect(workHidesTool(part({ name: "polen_guide" }), [])).toBe(false);
  });

  it("names the page wherever a step title is needed", () => {
    expect(toolTitle(part({}), t)).toEqual({ verb: "tool.openSettings", detail: "executor.thisMac.title" });
  });
});
