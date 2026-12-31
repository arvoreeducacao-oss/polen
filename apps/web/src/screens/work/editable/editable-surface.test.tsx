import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ArtifactSummary, MessageSelection } from "@polen/shared";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { DraftState, EditableSurface, exportFileName } from "./editable-surface.tsx";
import { askAboutSelection, clearSelection, flushEdits, pendingSelection, registerFlush } from "./editing-store.ts";
import { defineEditableKindView } from "./kind-view.tsx";
import { editableKindViews } from "./registry.ts";
import type { EditableDraft } from "./use-editable-draft.ts";
import { brand } from "@polen/shared/brand";

const BoardContent = z.object({ schemaVersion: z.number().int(), notes: z.array(z.string()) }).strict();

const board: ArtifactSummary = {
  id: "art_board",
  title: "Customer onboarding flow",
  kind: "board",
  language: null,
  conversationId: "chat_1",
  conversationTitle: "Onboarding",
  projectId: null,
  latestVersion: 3,
  createdAt: "2026-11-26T10:00:00Z",
  updatedAt: "2026-11-26T10:00:00Z",
};

const draft = (status: EditableDraft["status"]): EditableDraft => ({
  raw: JSON.stringify({ schemaVersion: 1, notes: ["Kickoff"] }),
  status,
  onChange: () => undefined,
  commit: async () => undefined,
  keepMine: async () => undefined,
  takeLatest: async () => undefined,
});

function render(node: ReactNode): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale="en">{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

const registeredViews = [...editableKindViews];

afterEach(() => {
  editableKindViews.splice(0, editableKindViews.length, ...registeredViews);
  clearSelection("chat_1");
});

function registerBoard() {
  editableKindViews.splice(
    0,
    editableKindViews.length,
    defineEditableKindView({
      spec: {
        kind: "board",
        content: BoardContent,
        empty: () => ({ schemaVersion: 1, notes: [] }),
        searchText: (content: z.infer<typeof BoardContent>) => content.notes.join(" "),
      },
      editor: () => Promise.resolve({ default: () => <div>board editor</div> }),
      exporters: [],
    }),
  );
}

describe("EditableSurface", () => {
  it("says when this build cannot open the kind", () => {
    editableKindViews.splice(0, editableKindViews.length);
    const markup = render(
      <EditableSurface artifact={board} version={3} draft={draft("idle")} readOnlyReason={null} onAskPolen={null} />,
    );
    expect(markup).toContain(`This version of ${brand.name} cannot open this kind of file yet.`);
  });

  it("explains why the file cannot be edited right now", () => {
    registerBoard();
    expect(
      render(
        <EditableSurface
          artifact={board}
          version={2}
          draft={draft("idle")}
          readOnlyReason="old_version"
          onAskPolen={null}
        />,
      ),
    ).toContain("This is version 2. Go to the latest to edit.");
    expect(
      render(
        <EditableSurface
          artifact={board}
          version={3}
          draft={draft("idle")}
          readOnlyReason="ai_writing"
          onAskPolen={null}
        />,
      ),
    ).toContain(`${brand.name} is writing.`);
    expect(
      render(
        <EditableSurface
          artifact={board}
          version={3}
          draft={draft("idle")}
          readOnlyReason="ai_writing"
          onAskPolen={null}
          activity={{ code: "drawing_shape", current: 2, total: 6 }}
        />,
      ),
    ).toContain("Drawing shape 2 of 6");
  });

  it("takes the person to the latest version from an old one", () => {
    registerBoard();
    const old = render(
      <EditableSurface
        artifact={board}
        version={2}
        draft={draft("idle")}
        readOnlyReason="old_version"
        onAskPolen={null}
        onOpenLatest={() => undefined}
      />,
    );
    expect(old).toContain("Open the latest");
    const latest = render(
      <EditableSurface
        artifact={board}
        version={3}
        draft={draft("idle")}
        readOnlyReason={null}
        onAskPolen={null}
        onOpenLatest={() => undefined}
      />,
    );
    expect(latest).not.toContain("Open the latest");
  });

  it("offers both ways out when Pólen changed the file while the person typed", () => {
    registerBoard();
    const markup = render(
      <EditableSurface
        artifact={board}
        version={3}
        draft={draft("conflict")}
        readOnlyReason={null}
        onAskPolen={null}
      />,
    );
    expect(markup).toContain(`${brand.name} changed this file while you typed`);
    expect(markup).toContain("Keep mine");
    expect(markup).toContain("Take the latest");
  });
});

describe("DraftState", () => {
  it("shows saving, saved and a failure that keeps the text", () => {
    expect(render(<DraftState status="saving" />)).toContain("Saving…");
    expect(render(<DraftState status="saved" />)).toContain("Saved");
    expect(render(<DraftState status="failed" />)).toContain("Your text stays here.");
    expect(render(<DraftState status="idle" />)).toBe("");
  });
});

describe("exportFileName", () => {
  it("names the export after the title with the exporter's extension", () => {
    expect(exportFileName(board, "png")).toBe("customer-onboarding-flow.png");
  });
});

describe("editing store", () => {
  const selection: MessageSelection = {
    artifactId: "art_board",
    version: 3,
    targets: ["shape_1"],
    label: "Data clean?",
    title: "Customer onboarding flow",
  };

  it("keeps one pending selection per conversation until it is sent or removed", () => {
    askAboutSelection("chat_1", selection);
    expect(pendingSelection("chat_1")).toEqual(selection);
    expect(pendingSelection("chat_2")).toBeNull();
    clearSelection("chat_1");
    expect(pendingSelection("chat_1")).toBeNull();
  });

  it("flushes every open editor of the conversation before a message goes out", async () => {
    const flushed: string[] = [];
    const stopFirst = registerFlush("chat_1", async () => {
      flushed.push("first");
    });
    registerFlush("chat_1", async () => {
      flushed.push("second");
      throw new Error("offline");
    });
    await flushEdits("chat_1");
    expect(flushed).toEqual(["first", "second"]);
    stopFirst();
    await flushEdits("chat_1");
    expect(flushed).toEqual(["first", "second", "second"]);
    await flushEdits("chat_9");
  });
});
