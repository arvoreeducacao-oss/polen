import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { ArtifactKind, ArtifactSummary, ArtifactVersion, LibraryFile } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { artifactKeys } from "../../screens/work/artifacts/api.ts";
import { PhoneLocalFile } from "./local-screen.tsx";

const madeAt = "2026-03-01T10:00:00.000Z";

const artifact = (kind: ArtifactKind, changes: Partial<ArtifactSummary> = {}): ArtifactSummary => ({
  id: "art_fair",
  title: "Spring fair",
  kind,
  language: null,
  conversationId: "chat_fair",
  conversationTitle: "Planning the fair",
  projectId: null,
  latestVersion: 2,
  createdAt: madeAt,
  updatedAt: madeAt,
  ...changes,
});

const version = (number: number, content: string): ArtifactVersion => ({
  artifactId: "art_fair",
  version: number,
  content,
  fileId: null,
  author: null,
  createdAt: madeAt,
});

const upload = (changes: Partial<LibraryFile> = {}): LibraryFile => ({
  id: "file_quote",
  name: "Quote.docx",
  mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  size: 2048,
  kind: "other",
  origin: "uploaded",
  conversation: null,
  createdAt: madeAt,
  ...changes,
});

function render(address: string, prepare: (client: QueryClient) => void): string {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  prepare(client);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[address]}>
        <I18nProvider locale="en">
          <Routes>
            <Route path="files/:fileId" element={<PhoneLocalFile />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const withArtifact = (shown: ArtifactSummary, number: number, content: string) => (client: QueryClient) => {
  client.setQueryData(artifactKeys.detail(shown.id), {
    artifact: shown,
    versions: [2, 1].map((each) => ({ version: each, size: 10, author: null, createdAt: madeAt })),
  });
  client.setQueryData(artifactKeys.version(shown.id, number), version(number, content));
};

describe("a file made in a chat, on the phone", () => {
  it("shows its name, its content and one box to ask about it", () => {
    const html = render("/files/art_fair", withArtifact(artifact("markdown"), 2, "Tents and chairs"));
    expect(html).toContain("Spring fair");
    expect(html).toContain("Tents and chairs");
    expect(html).toContain("Ask about this file");
    expect(html).toContain('aria-label="More actions for Spring fair"');
  });

  it("does not offer to ask when there is no chat behind it", () => {
    const shown = artifact("markdown", { conversationId: null, conversationTitle: null });
    expect(render("/files/art_fair", withArtifact(shown, 2, "Tents"))).not.toContain("Ask about");
  });

  it("offers to restore an earlier version instead of asking about it", () => {
    const html = render("/files/art_fair?v=1", withArtifact(artifact("markdown"), 1, "Only tents"));
    expect(html).toContain("Only tents");
    expect(html).toContain("looking at version 1");
    expect(html).toContain("Restore");
    expect(html).toContain("Back to the current version");
    expect(html).not.toContain("Ask about");
  });

  it("keeps the name of a document on the page and leaves the edit alone", () => {
    const content = JSON.stringify({ schemaVersion: 1, blocks: [] });
    const html = render("/files/art_fair", withArtifact(artifact("document"), 2, content));
    expect(html).toContain("<h1>Spring fair</h1>");
    expect(html).toContain("Ask about this file");
  });

  it("says when the file is gone", () => {
    const html = render("/files/art_fair", (client) => {
      const query = client.getQueryCache().build(client, { queryKey: artifactKeys.detail("art_fair") });
      query.setState({ status: "error", error: new ApiError(404, "not_found"), fetchStatus: "idle" });
    });
    expect(html).toContain("This file is not here anymore");
    expect(html).not.toContain("Try again");
  });

  it("offers to try again when it did not load", () => {
    const html = render("/files/art_fair", (client) => {
      const query = client.getQueryCache().build(client, { queryKey: artifactKeys.detail("art_fair") });
      query.setState({ status: "error", error: new ApiError(500, "internal"), fetchStatus: "idle" });
    });
    expect(html).toContain("The file did not open");
    expect(html).toContain("Try again");
  });
});

describe("a file someone sent, on the phone", () => {
  const withFiles = (files: LibraryFile[]) => (client: QueryClient) => {
    client.setQueryData(["files", ""], files);
  };

  it("shows a picture whole and leads to its chat", () => {
    const picture = upload({
      name: "Stand.png",
      mime: "image/png",
      kind: "image",
      conversation: { id: "chat_fair", title: "Planning the fair" },
    });
    const html = render("/files/file_quote", withFiles([picture]));
    expect(html).toContain('src="/api/files/file_quote"');
    expect(html).toContain('alt="Stand.png"');
    expect(html).toContain("Ask about this image");
  });

  it("shows the name and the size of a file with no preview", () => {
    const html = render("/files/file_quote", withFiles([upload()]));
    expect(html).toContain("Quote.docx");
    expect(html).toContain("2 KB");
    expect(html).not.toContain("Ask about");
  });

  it("says when the file is not in the list", () => {
    expect(render("/files/file_other", withFiles([upload()]))).toContain("This file is not here anymore");
  });
});
