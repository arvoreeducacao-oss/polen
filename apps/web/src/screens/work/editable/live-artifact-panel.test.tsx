import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ArtifactPreview } from "@polen/shared";
import type { LivePreview } from "../../../lib/conversation-stream.ts";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { liveDraftFor } from "./editable-artifact.tsx";
import { LiveArtifactPanel } from "./live-artifact-panel.tsx";

const preview: ArtifactPreview = {
  artifactId: null,
  kind: "document",
  title: "Northwind launch plan",
  baseVersion: null,
  content: JSON.stringify({ schemaVersion: 1, blocks: [] }),
  focus: null,
  activity: { code: "writing_section", current: 2, total: null },
};

const entry = (overrides: Partial<LivePreview>): LivePreview => ({
  toolCallId: "call_1",
  messageId: "msg_1",
  preview: { ...preview, artifactId: "art_plan", baseVersion: 3 },
  result: null,
  ...overrides,
});

describe("LiveArtifactPanel", () => {
  it("names the file Pólen is writing and says which part it is on", () => {
    const markup = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider locale="pt-BR">
          <LiveArtifactPanel preview={preview} onClose={() => undefined} />
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(markup).toContain("Northwind launch plan");
    expect(markup).toContain("Escrevendo a seção 2");
    expect(markup).toContain('aria-busy="true"');
  });
});

describe("liveDraftFor", () => {
  it("shows the partial content while Pólen writes the artifact on screen", () => {
    expect(liveDraftFor(entry({}), "art_plan", 3)).toMatchObject({ focus: null, activity: preview.activity });
    expect(liveDraftFor(entry({}), "art_other", 3)).toBeNull();
    expect(liveDraftFor(null, "art_plan", 3)).toBeNull();
  });

  it("keeps it until the version Pólen saved is the one on screen", () => {
    const finished = entry({ result: { artifactId: "art_plan", version: 4 } });
    expect(liveDraftFor(finished, "art_plan", 3)).not.toBeNull();
    expect(liveDraftFor(finished, "art_plan", 4)).toBeNull();
    const created = entry({ preview, result: { artifactId: "art_new", version: 1 } });
    expect(liveDraftFor(created, "art_new", 1)).toBeNull();
  });
});
