import { describe, expect, it } from "vitest";
import type { ArtifactSummary, LibraryFile } from "@polen/shared";
import { buildLibrary, fileCategory } from "./library.ts";

const pricing: ArtifactSummary = {
  id: "art_pricing",
  title: "Pricing calculator",
  kind: "react",
  language: "jsx",
  conversationId: "chat_sales",
  conversationTitle: "Sales tools",
  projectId: null,
  latestVersion: 3,
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-24T10:00:00.000Z",
};

const hero: ArtifactSummary = {
  ...pricing,
  id: "art_hero",
  title: "Hero image",
  kind: "image",
  language: null,
  conversationId: "chat_site",
  conversationTitle: "New pricing page",
  latestVersion: 2,
  updatedAt: "2026-11-22T10:00:00.000Z",
};

const heroFile: LibraryFile = {
  id: "file_hero",
  name: "hero.png",
  mime: "image/png",
  size: 2048,
  kind: "image",
  origin: "generated",
  conversation: { id: "chat_site", title: "New pricing page" },
  createdAt: "2026-11-22T10:00:00.000Z",
};

const spec: LibraryFile = {
  id: "file_spec",
  name: "billing spec.pdf",
  mime: "application/pdf",
  size: 4096,
  kind: "document",
  origin: "uploaded",
  conversation: null,
  createdAt: "2026-11-25T10:00:00.000Z",
};

describe("buildLibrary", () => {
  it("lists artifacts and files together, newest first, with each artifact's file shown once", () => {
    const items = buildLibrary([heroFile, spec], [pricing, hero], ["file_hero"]);
    expect(items.map((item) => item.key)).toEqual(["file:file_spec", "artifact:art_pricing", "artifact:art_hero"]);
    expect(items.map((item) => item.category)).toEqual(["pdf", "app", "image"]);
    expect(items.map((item) => item.origin)).toEqual(["uploaded", "made", "made"]);
  });
});

describe("fileCategory", () => {
  it("separates PDFs from other documents", () => {
    expect(fileCategory(spec)).toBe("pdf");
    expect(fileCategory({ kind: "document", mime: "text/markdown", name: "notes.md" })).toBe("document");
    expect(fileCategory({ kind: "other", mime: "application/zip", name: "export.zip" })).toBe("other");
  });
});
