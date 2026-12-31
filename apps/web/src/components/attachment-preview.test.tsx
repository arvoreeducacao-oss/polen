import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import { AttachmentChip, CoverPage, MessageAttachments } from "./attachment-preview.tsx";

const photo = { id: "file_harbor", name: "harbor.jpg", mime: "image/jpeg", size: 80_000 };
const plan = { id: "file_plan", name: "plan.pdf", mime: "application/pdf", size: 2_400_000 };

function markup(node: ReactNode): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale="en">{node}</I18nProvider>
    </QueryClientProvider>,
  );
}

describe("what an attachment looks like", () => {
  it("shows an attached picture as a picture, in the message box and in the message", () => {
    expect(markup(<AttachmentChip file={photo} onRemove={() => undefined} />)).toContain(
      '<img src="/api/files/file_harbor" alt="harbor.jpg"',
    );
    const message = markup(<MessageAttachments files={[photo]} />);
    expect(message).toContain('data-count="one"');
    expect(message).toContain('<img src="/api/files/file_harbor" alt="harbor.jpg"');
  });

  it("shows any other file as a card with its kind and size, linked to the file", () => {
    const message = markup(<MessageAttachments files={[photo, plan]} />);
    expect(message).toContain('href="/api/files/file_plan"');
    expect(message).toContain("PDF · 2.3 MB");
  });

  it("draws the cover from the cells of a spreadsheet or the lines of a document", () => {
    const sheet = markup(<CoverPage kind="spreadsheet" cover={{ lines: [], rows: [["Region", "Orders"]] }} />);
    expect(sheet).toContain("<span>Region</span><span>Orders</span>");
    expect(markup(<CoverPage kind="word" cover={{ lines: ["Harbor plan"], rows: [] }} />)).toContain("Harbor plan");
  });
});
