import { describe, expect, it } from "vitest";
import { appendDictation, recordingType } from "./dictation.ts";

describe("dictation", () => {
  it("records in the first format the browser supports and uploads its base type", () => {
    expect(recordingType((type) => type.startsWith("audio/webm"))).toEqual({
      recorder: "audio/webm;codecs=opus",
      upload: "audio/webm",
    });
    expect(recordingType((type) => type === "audio/mp4")).toEqual({ recorder: "audio/mp4", upload: "audio/mp4" });
    expect(recordingType(() => false)).toBeNull();
  });

  it("adds what was said to the text already typed", () => {
    expect(appendDictation("", " Draft the renewal email ")).toBe("Draft the renewal email");
    expect(appendDictation("Please", "draft it")).toBe("Please draft it");
    expect(appendDictation("Please ", "draft it")).toBe("Please draft it");
    expect(appendDictation("Keep this", "   ")).toBe("Keep this");
  });
});
