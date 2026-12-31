import { describe, expect, it } from "vitest";
import type { DrivePageManifest, DrivePageTabVersion } from "@polen/shared";
import {
  firstPageTab,
  isLatestEntry,
  pageEntry,
  pageHasContext,
  pagePresentable,
  pageSelectionFromQuery,
  pageTabsOf,
} from "./page-view.tsx";

const blob = { sha256: "a".repeat(64), size: 10, mediaType: "text/html", name: "document.html" };

function version(number: number): DrivePageTabVersion {
  return {
    number,
    itemVersion: number,
    content: { type: "html", blob },
    label: null,
    authorId: "person_ada0001",
    createdAt: "2026-12-01T12:00:00.000Z",
  };
}

const manifest: DrivePageManifest = {
  kind: "page",
  tabs: { plan: [version(1)], document: [version(3), version(4), version(5)] },
};

describe("page tabs", () => {
  it("lists the tabs that hold something, in the page order", () => {
    expect(pageTabsOf(manifest)).toEqual(["document", "plan"]);
    expect(firstPageTab(manifest)).toBe("document");
    expect(firstPageTab({ kind: "page", tabs: { plan: [version(1)] } })).toBe("plan");
    expect(firstPageTab({ kind: "page", tabs: {} })).toBe("document");
  });

  it("opens the latest version unless one is chosen, and falls back when it left the trail", () => {
    expect(pageEntry(manifest, { tab: "document", entry: null })?.number).toBe(5);
    expect(pageEntry(manifest, { tab: "document", entry: 3 })?.number).toBe(3);
    expect(pageEntry(manifest, { tab: "document", entry: 1 })?.number).toBe(5);
    expect(pageEntry(manifest, { tab: "screens", entry: null })).toBeNull();
    expect(isLatestEntry(manifest, { tab: "document", entry: 3 })).toBe(false);
    expect(isLatestEntry(manifest, { tab: "document", entry: 5 })).toBe(true);
    expect(isLatestEntry(manifest, { tab: "document", entry: null })).toBe(true);
  });
});

describe("the context tab", () => {
  it("stays out of the tabs at the top, and the page says whether it has one", () => {
    const notes: DrivePageTabVersion = {
      ...version(1),
      content: { type: "markdown", blob: { ...blob, mediaType: "text/markdown", name: "context.md" } },
    };
    const withContext: DrivePageManifest = { kind: "page", tabs: { ...manifest.tabs, context: [notes] } };
    expect(pageTabsOf(withContext)).toEqual(["document", "plan"]);
    expect(firstPageTab({ kind: "page", tabs: { context: [notes] } })).toBe("document");
    expect(pageHasContext(withContext)).toBe(true);
    expect(pageHasContext(manifest)).toBe(false);
    expect(pageSelectionFromQuery("context", null)).toEqual({ tab: "context", entry: null });
    expect(pagePresentable(withContext, { tab: "context", entry: null })).toBe(false);
  });
});

describe("page links", () => {
  it("opens the tab and version a link names, and ignores anything else", () => {
    expect(pageSelectionFromQuery("plan", "2")).toEqual({ tab: "plan", entry: 2 });
    expect(pageSelectionFromQuery("lens", null)).toEqual({ tab: "lens", entry: null });
    expect(pageSelectionFromQuery("document", "x")).toEqual({ tab: "document", entry: null });
    expect(pageSelectionFromQuery("slides", "1")).toBeNull();
    expect(pageSelectionFromQuery(null, null)).toBeNull();
  });

  it("presents only a tab that holds a web page, not a link or an empty tab", () => {
    const linked: DrivePageManifest = {
      kind: "page",
      tabs: {
        document: [version(1)],
        screens: [{ ...version(2), content: { type: "link", url: "https://example.com/screens", title: "Screens" } }],
      },
    };
    expect(pagePresentable(linked, { tab: "document", entry: null })).toBe(true);
    expect(pagePresentable(linked, { tab: "screens", entry: null })).toBe(false);
    expect(pagePresentable(linked, { tab: "plan", entry: null })).toBe(false);
  });
});
