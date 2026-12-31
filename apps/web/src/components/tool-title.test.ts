import { describe, expect, it } from "vitest";
import type { ToolPart } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { toolTitle } from "./tool-title.ts";

const t = (key: MessageKey) => key;

function part(name: string, input: unknown, status: ToolPart["status"], output: string | null = null): ToolPart {
  return { type: "tool", id: "call_1", name, title: null, input, output, status };
}

describe("project tool titles", () => {
  it("never shows a raw project id", () => {
    const input = { chat_ids: ["chat_1"], project_id: "prj_1" };
    expect(toolTitle(part("move_chats_to_project", input, "running"), t)).toEqual({
      verb: "work.tool.movedChats",
      detail: "work.tool.waitingApproval",
    });
    const moved = JSON.stringify({ moved: 1, project: { id: "prj_1", name: "Renewals 2027" } });
    expect(toolTitle(part("move_chats_to_project", input, "done", moved), t).detail).toBe("Renewals 2027");
    const out = JSON.stringify({ moved: 1, project: null });
    expect(toolTitle(part("move_chats_to_project", input, "done", out), t).detail).toBe("work.tool.outOfProjects");
    expect(toolTitle(part("move_chats_to_project", input, "error", "The person did not approve"), t).detail).toBe(
      "work.tool.nothingMoved",
    );
  });

  it("shows the words a search looked for", () => {
    expect(toolTitle(part("find_chats", { words: "Renewals" }, "done"), t).detail).toBe("Renewals");
    expect(toolTitle(part("find_chats", { place: "outside_projects" }, "done"), t).detail).toBe("work.tool.allChats");
  });
});

describe("video step titles", () => {
  it("says what the step does, never the tool or the id", () => {
    const look = (status: ToolPart["status"]) => toolTitle(part("look_at_video", { id: "art_1" }, status), t);
    expect(look("running")).toEqual({ verb: "code.step.videoPreviewing", detail: "" });
    expect(look("done")).toEqual({ verb: "code.step.videoPreviewed", detail: "" });
    expect(toolTitle(part("mcp__polen__video_guide", {}, "done"), t).verb).toBe("code.step.videoGuide");
    expect(toolTitle(part("make_video", { name: "opening" }, "done"), t)).toEqual({
      verb: "code.step.videoMade",
      detail: "opening",
    });
    expect(toolTitle(part("make_video", {}, "error"), t).verb).toBe("code.step.videoNotMade");
  });
});
