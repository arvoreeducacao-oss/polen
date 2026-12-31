import { describe, expect, it } from "vitest";
import { driveIsShown, parsePlace, placePath, shownPlace, treePlaceOf } from "./places.ts";

describe("files places", () => {
  it("reads only the places it knows", () => {
    expect(parsePlace("all")).toBe("all");
    expect(parsePlace("shared")).toBe("shared");
    expect(parsePlace("recent")).toBe("recent");
    expect(parsePlace("trash")).toBeNull();
    expect(parsePlace(null)).toBeNull();
  });

  it("sends the former chat library, My Drive, My files and Team folders addresses to All", () => {
    expect(parsePlace("chats")).toBe("all");
    expect(parsePlace("drive")).toBe("all");
    expect(parsePlace("mine")).toBe("all");
    expect(parsePlace("team")).toBe("all");
  });

  it("keeps All at the bare address", () => {
    expect(placePath("all")).toBe("/files");
    expect(placePath("shared")).toBe("/files?in=shared");
    expect(placePath("recent")).toBe("/files?in=recent");
  });

  it("shows the Drive places for every company state but not connected", () => {
    expect(driveIsShown("ready")).toBe(true);
    expect(driveIsShown("unreachable")).toBe(true);
    expect(driveIsShown("device_revoked")).toBe(true);
    expect(driveIsShown("not_connected")).toBe(false);
    expect(driveIsShown(undefined)).toBe(false);
  });

  it("waits for the Drive status before opening a Drive place", () => {
    expect(shownPlace("shared", { loading: true, state: undefined })).toBe("pending");
    expect(shownPlace("shared", { loading: false, state: "ready" })).toBe("shared");
  });

  it("falls back to All when no company is connected", () => {
    expect(shownPlace("shared", { loading: false, state: "not_connected" })).toBe("all");
    expect(shownPlace("shared", { loading: false, state: undefined })).toBe("all");
    expect(shownPlace("all", { loading: true, state: undefined })).toBe("all");
  });
});

describe("the place marked in the files tree", () => {
  const shown = { place: "recent", places: true } as const;

  it("follows the address", () => {
    expect(treePlaceOf({ pathname: "/drive/f/f1", folderId: "f1", query: "" }, shown)).toEqual({ folderId: "f1" });
    expect(treePlaceOf({ pathname: "/drive/trash", folderId: undefined, query: "" }, shown)).toBe("trash");
    expect(treePlaceOf({ pathname: "/files", folderId: undefined, query: "" }, shown)).toBe("recent");
  });

  it("is the search as soon as there is something to look for", () => {
    const files = { pathname: "/files", folderId: undefined };
    expect(treePlaceOf({ ...files, query: "plan" }, shown)).toBe("search");
    expect(treePlaceOf({ ...files, query: "  " }, shown)).toBe("recent");
    expect(treePlaceOf({ ...files, query: "plan" }, { place: "all", places: false })).toBe("mine");
  });
});
