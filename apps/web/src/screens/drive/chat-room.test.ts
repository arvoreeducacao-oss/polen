import { describe, expect, it } from "vitest";
import type { DriveEdit } from "@polen/shared";
import type { ArtifactManifest } from "./artifact-preview.tsx";
import { isLinkedCopy, roomKindOf } from "./chat-room.ts";

const linked: DriveEdit = {
  itemId: "drv_0123456789abcdef",
  artifactId: "art_sheet",
  driveVersion: 3,
  state: "saved",
  error: null,
  versions: [],
};

describe("isLinkedCopy", () => {
  it("follows the Drive for a copy of any editable kind shown at its latest version", () => {
    for (const kind of ["document", "spreadsheet", "board", "presentation", "deck", "design"] as const) {
      expect(isLinkedCopy({ kind, latestVersion: 4 }, 4, linked)).toBe(true);
    }
  });

  it("leaves alone a kind that is not editable, an older version, a copy in conflict or no copy", () => {
    expect(isLinkedCopy({ kind: "markdown", latestVersion: 4 }, 4, linked)).toBe(false);
    expect(isLinkedCopy({ kind: "spreadsheet", latestVersion: 4 }, 3, linked)).toBe(false);
    expect(isLinkedCopy({ kind: "spreadsheet", latestVersion: 4 }, 4, { ...linked, state: "conflict" })).toBe(false);
    expect(isLinkedCopy({ kind: "spreadsheet", latestVersion: 4 }, 4, null)).toBe(false);
  });
});

describe("roomKindOf", () => {
  const manifestOf = (artifactKind: ArtifactManifest["artifactKind"]) => ({ artifactKind }) as ArtifactManifest;

  it("joins the live room of every kind edited live beside the chat", () => {
    expect(roomKindOf(manifestOf("document"))).toBe("document");
    expect(roomKindOf(manifestOf("spreadsheet"))).toBe("spreadsheet");
    expect(roomKindOf(manifestOf("board"))).toBe("board");
    expect(roomKindOf(manifestOf("presentation"))).toBe("presentation");
    expect(roomKindOf(manifestOf("deck"))).toBe("deck");
    expect(roomKindOf(manifestOf("design"))).toBe("design");
  });

  it("keeps the chat's copy for kinds that have no live room", () => {
    expect(roomKindOf(manifestOf("markdown"))).toBeNull();
    expect(roomKindOf(undefined)).toBeNull();
  });
});
