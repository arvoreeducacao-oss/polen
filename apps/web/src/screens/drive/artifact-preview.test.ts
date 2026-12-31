import { describe, expect, it } from "vitest";
import type { ArtifactKind } from "@polen/shared";
import { artifactPreviewMode, type ArtifactManifest } from "./artifact-preview.tsx";
import { driveImageSource } from "./room-images.ts";

function manifest(artifactKind: ArtifactKind): ArtifactManifest {
  return {
    kind: "artifact",
    artifactKind,
    language: null,
    content: { sha256: "a".repeat(64), size: 2, mediaType: "application/json", name: "content.json" },
  };
}

describe("Drive artifact preview", () => {
  it("opens spreadsheets, documents, decks, slides, boards and designs in their own read-only view", () => {
    for (const kind of ["spreadsheet", "document", "deck", "presentation", "board", "design"] as const) {
      expect(artifactPreviewMode(manifest(kind), "preview")).toBe("editor");
      expect(artifactPreviewMode(manifest(kind), "code")).toBe("code");
    }
  });

  it("keeps the framed preview for pages and the source for code", () => {
    expect(artifactPreviewMode(manifest("html"), "preview")).toBe("frame");
    expect(artifactPreviewMode(manifest("code"), "preview")).toBe("code");
  });
});

describe("images of a Drive document", () => {
  it("reads an image the version carries from the Drive, and any other from the person's own files", () => {
    const shot = { sha256: "b".repeat(64), size: 10, mediaType: "image/png", name: "Venue.png" };
    const source = driveImageSource("item_Northwind1", [{ id: "file_venue000000000001", blob: shot }]);
    expect(source("file_venue000000000001")).toBe(`/api/drive/items/item_Northwind1/blobs/${"b".repeat(64)}`);
    expect(source("file_local0000000000001")).toBe("/api/files/file_local0000000000001");
    expect(driveImageSource("item_Northwind1", undefined)("file_local0000000000001")).toBe(
      "/api/files/file_local0000000000001",
    );
  });
});
