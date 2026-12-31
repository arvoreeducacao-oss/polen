import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { DriveBlobRef, DriveItem, DriveManifest, DriveStatus } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { driveKeys } from "../../screens/drive/api.ts";
import { PhoneItemScreen } from "./item-screen.tsx";

vi.mock("../phone-screens.ts", async (original) => ({
  ...(await original<object>()),
  usePhoneScreens: () => true,
}));

const status: DriveStatus = {
  state: "ready",
  person: { id: "person_iara", email: "iara@northwind.example", name: "Iara Teles" },
};

const blob = (name: string, mediaType: string): DriveBlobRef => ({
  sha256: "b".repeat(64),
  size: 2048,
  mediaType,
  name,
});

const item = (changes: Partial<DriveItem> = {}): DriveItem => ({
  id: "item_quote",
  kind: "file",
  title: "Quote.pdf",
  parentId: "folder_fair",
  ownerId: "person_dana",
  ownerName: "Dana Reyes",
  teamFolder: false,
  currentVersion: 3,
  access: { owner: false, role: "editor" },
  starred: false,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-02T10:00:00.000Z",
  trashedAt: null,
  ...changes,
});

const quote: DriveManifest = { kind: "file", blob: blob("Quote.pdf", "application/pdf") };

const chat: DriveManifest = {
  kind: "conversation",
  messages: [
    {
      id: "one",
      role: "user",
      text: "What is missing for the fair?",
      model: null,
      attachments: [],
      createdAt: "2026-03-01T10:00:00.000Z",
    },
  ],
};

function render(shown: DriveItem | null, manifest: DriveManifest = quote, gate: DriveStatus = status): string {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  client.setQueryData(driveKeys.status, gate);
  client.setQueryData(driveKeys.links, []);
  if (shown) {
    client.setQueryData(driveKeys.item("item_quote"), shown);
    client.setQueryData(driveKeys.version("item_quote", shown.currentVersion), {
      version: { number: shown.currentVersion },
      manifest,
    });
  } else {
    const query = client.getQueryCache().build(client, { queryKey: driveKeys.item("item_quote") });
    query.setState({ status: "error", error: new ApiError(404, "not_found"), fetchStatus: "idle" });
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/drive/i/item_quote"]}>
        <I18nProvider locale="en">
          <Routes>
            <Route path="drive/i/:itemId" element={<PhoneItemScreen />} />
            <Route path="drive/f/:folderId" element={<p>The folder</p>} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a file of the Drive on the phone", () => {
  it("shows the name, who changed it and one box to ask about it", () => {
    const html = render(item());
    expect(html).toContain("<h1");
    expect(html).toContain("Quote.pdf");
    expect(html).toContain("Dana Reyes");
    expect(html).toContain("Ask about this PDF");
    expect(html).toContain('aria-label="More actions for Quote.pdf"');
  });

  it("opens a PDF in place and gives a file it cannot draw to download", () => {
    const pdf = render(item());
    expect(pdf).toContain('class="ph-pdf"');
    expect(pdf).not.toContain("Download");
    const zip = render(item({ title: "Photos.zip" }), {
      kind: "file",
      blob: blob("Photos.zip", "application/zip"),
    });
    expect(zip).toContain("Download");
    expect(zip).not.toContain('class="ph-pdf"');
  });

  it("does not ask about the copy kept for when there is no Drive", () => {
    const html = render(item({ offlineCopyOf: "2026-03-02T10:00:00.000Z" }), quote, {
      state: "unreachable",
    });
    expect(html).toContain("Offline copy, read only.");
    expect(html).not.toContain("Ask about");
  });

  it("offers to continue a chat instead of asking about it", () => {
    const html = render(item({ kind: "conversation", title: "Spring fair" }), chat);
    expect(html).toContain("What is missing for the fair?");
    expect(html).toContain("Continue in my");
    expect(html).not.toContain("Ask about");
  });

  it("sends a folder to its own screen", () => {
    expect(render(item({ kind: "folder", title: "Spring fair" }))).not.toContain("Ask about");
  });

  it("opens an old screens file in the editor of the computer, with its name and the way back on top", () => {
    const html = render(item({ kind: "screens", title: "Spring fair app" }));
    expect(html).toContain(
      '<header class="ph-screen ph-plain-head"><button type="button" class="ph-round-glass ph-glass" aria-label="Back"',
    );
    expect(html).toContain('<span class="ph-plain-title ph-cut">Spring fair app</span>');
    expect(html).not.toContain("screens-home");
    expect(html).not.toContain("Ask about");
  });

  it("offers to ask for access when the file is closed", () => {
    const html = render(null);
    expect(html).toContain("Ask for access");
    expect(html).not.toContain("Try again");
  });
});
