import { Design } from "@polen/shared";
import { describe, expect, it } from "vitest";
import "../../artifacts/tools.ts";
import { applyDesignOperations, previewDesignCreate, previewDesignEdit } from "./design-kind.ts";

const noImages = { conversationId: "conv_x", signal: new AbortController().signal, imageFile: async () => null };

function twoFrames(): Design {
  return Design.parse({
    schemaVersion: 1,
    css: ".moss-frame{background:#fff}",
    start: "f_aaaa",
    frames: [
      { id: "f_aaaa", name: "Sign in", device: "phone", x: 0, y: 0, width: 375, height: 812, html: "<h1>Sign in</h1>" },
      { id: "f_bbbb", name: "Inbox", device: "phone", x: 455, y: 0, width: 375, height: 812, html: "<p>Inbox</p>" },
    ],
  });
}

describe("previewDesignCreate", () => {
  it("shows the frames written so far, the last one still open, and names the frame being drawn", () => {
    const draft = previewDesignCreate({
      css: ".moss-frame{background:#fff8f1}",
      frames: [
        { name: "Welcome", html: '<h1>Plan your week</h1><button data-link="Create account">Get started</button>' },
        { name: "Create account", device: "phone", html: '<h1>Create your account</h1><img src="moss-image:art_ab' },
        { name: "Pick a" },
      ],
    });
    expect(draft).not.toBeNull();
    const design = draft!.content;
    expect(design.frames.map((frame) => [frame.id, frame.name, frame.x])).toEqual([
      ["f_live1", "Welcome", 0],
      ["f_live2", "Create account", 455],
      ["f_live3", "Pick a", 910],
    ]);
    expect(design.frames[0]?.html).toContain('data-link="f_live2"');
    expect(design.frames[1]?.html).toBe("<h1>Create your account</h1>");
    expect(draft!.focus).toBe("f_live3");
    expect(draft!.activity).toEqual({ code: "drawing_frame", current: 3, total: null });
  });

  it("waits for a frame with a name, and skips sizes still being typed", () => {
    expect(previewDesignCreate({ css: ".moss-frame{}" })).toBeNull();
    expect(previewDesignCreate({ css: "", frames: [{ html: "<h1>Hi</h1>" }] })).toBeNull();
    expect(previewDesignCreate("not an object")).toBeNull();
    const typing = previewDesignCreate({ css: "", frames: [{ name: "Wide", device: "custom", width: 14, html: "" }] });
    expect(typing?.content.frames[0]).toMatchObject({ device: "custom", width: 1440, height: 900 });
  });
});

describe("previewDesignEdit", () => {
  it("applies the operations that are complete so far and points at the frame they touch", () => {
    const draft = previewDesignEdit(twoFrames(), [
      { op: "replace_in_frame", frame: "Inbox", find: "<p>Inbox</p>", replace: "<p>No mail yet" },
      { op: "add_frame", name: "Settings", html: "<h1>Settings</h1><p>Notif" },
      { op: "update_frame" },
    ]);
    expect(draft).not.toBeNull();
    const design = draft!.content;
    expect(design.frames[1]?.html).toBe("<p>No mail yet");
    expect(design.frames[2]).toMatchObject({ id: "f_live1", name: "Settings", x: 910 });
    expect(draft!.focus).toBe("f_live1");
    expect(draft!.activity).toEqual({ code: "drawing_frame", current: 3, total: 3 });
  });

  it("shows nothing until an operation applies, and stops at one that cannot", () => {
    expect(previewDesignEdit(twoFrames(), [{ op: "add_frame" }])).toBeNull();
    expect(previewDesignEdit(twoFrames(), [{ op: "delete_frame", frame: "Nowhere" }])).toBeNull();
    const partial = previewDesignEdit(twoFrames(), [
      { op: "move_frame", frame: "Sign in", x: -400 },
      { op: "delete_frame", frame: "Nowhere" },
      { op: "set_start", frame: "Inbox" },
    ]);
    expect(partial?.content.frames[0]?.x).toBe(-400);
    expect(partial?.content.start).toBe("f_aaaa");
    expect(partial?.focus).toBe("f_aaaa");
  });

  it("ends where the saved edit ends once every operation is complete", async () => {
    const operations = [
      { op: "replace_in_frame" as const, frame: "Inbox", find: "<p>Inbox</p>", replace: "<p>No mail yet</p>" },
      { op: "resize_frame" as const, frame: "Sign in", device: "tablet" as const },
    ];
    const saved = await applyDesignOperations(twoFrames(), operations, noImages);
    expect(previewDesignEdit(twoFrames(), operations)?.content).toEqual(saved);
  });
});
