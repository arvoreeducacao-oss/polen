import { describe, expect, it } from "vitest";
import { namesInRoom, type VersionNames } from "./edit-in-polen.tsx";

const copyNames: VersionNames = {
  short: (version) => (version === 1 ? "v3" : "Only in your copy"),
  long: (version) => (version === 1 ? "Version 3" : "Only in your copy"),
  footer: "Only versions from this copy.",
};

describe("namesInRoom", () => {
  it("names the version shown beside the chat as the live one and keeps the names of the others", () => {
    const names = namesInRoom(copyNames, 8, "Live version");
    expect(names?.short(8)).toBe("Live version");
    expect(names?.long(8)).toBe("Live version");
    expect(names?.short(1)).toBe("v3");
    expect(names?.long(5)).toBe("Only in your copy");
    expect(names?.footer).toBe("Only versions from this copy.");
  });

  it("has nothing to rename before the copy's Drive versions are known", () => {
    expect(namesInRoom(null, 8, "Live version")).toBeNull();
  });
});
