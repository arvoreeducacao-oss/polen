import { describe, expect, it } from "vitest";
import type { ToolPart } from "@polen/shared";
import { driveToolTitle } from "./tool-title.ts";

const t = (key: string) => key;

const part = (name: string, status: ToolPart["status"], input: unknown = {}) =>
  ({ type: "tool", id: "t1", name, status, input }) as ToolPart;

describe("Drive tool steps in a chat", () => {
  it("names searching and reading the Drive, through the API or the CLI bridge", () => {
    expect(driveToolTitle(part("drive_search", "running", { query: "nonprofit discount" }), t)).toEqual({
      verb: "drive.tool.searching",
      detail: "nonprofit discount",
    });
    expect(driveToolTitle(part("mcp__moss__drive_read", "done", { itemId: "item_policy_01" }), t)).toEqual({
      verb: "drive.tool.read",
      detail: "",
    });
    expect(driveToolTitle(part("mcp__polen__drive_read", "done", { itemId: "item_policy_01" }), t)).toEqual({
      verb: "drive.tool.read",
      detail: "",
    });
    expect(driveToolTitle(part("drive_read", "error"), t)).toEqual({ verb: "drive.tool.failed", detail: "" });
    expect(driveToolTitle(part("web_search", "done"), t)).toBeNull();
  });
});
