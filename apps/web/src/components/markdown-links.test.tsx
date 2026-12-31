import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import { isSound } from "./file-link.tsx";
import { isDriveItemPath, Markdown } from "./markdown.tsx";

function render(text: string, router = true): string {
  const content = (
    <I18nProvider locale="en">
      <Markdown text={text} />
    </I18nProvider>
  );
  return renderToStaticMarkup(router ? <MemoryRouter>{content}</MemoryRouter> : content);
}

describe("links in Markdown", () => {
  it("opens a Drive item in the same window", () => {
    const html = render("The prep is in [Wednesday prep](/drive/i/item_prep_001).");
    expect(html).toContain('href="/drive/i/item_prep_001"');
    expect(html).toContain('data-el="drive-link"');
    expect(html).not.toContain('target="_blank"');
  });

  it("keeps a Drive link working outside the router", () => {
    expect(render("[Folder](/drive/f/folder_01)", false)).toContain('href="/drive/f/folder_01"');
  });

  it("opens every other link in a new tab", () => {
    const html = render("[Northwind](https://northwind.example/docs)");
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain("drive-link");
  });

  it("gives a file Pólen stores to download, and nothing for an id that is not one", () => {
    const html = render("[Opening](moss-file:file_0123456789abcdef)");
    expect(html).toContain('href="/api/files/file_0123456789abcdef"');
    expect(html).toContain("download");
    expect(render("[Opening](moss-file:../../settings)")).not.toContain('settings"');
  });

  it("reads the body of a file only when its name says it is a sound", () => {
    const named = (name: string) => ({
      headers: new Headers({ "content-disposition": `attachment; filename="${name}"; filename*=UTF-8''x` }),
    });
    expect(isSound(named("Opening.mp3"))).toBe(true);
    expect(isSound(named("orders.csv"))).toBe(false);
    expect(isSound({ headers: new Headers() })).toBe(false);
  });

  it("knows only Drive item and folder paths", () => {
    expect(isDriveItemPath("/drive/i/item_prep_001")).toBe(true);
    expect(isDriveItemPath("/drive/i/item_prep_001?tab=plan")).toBe(true);
    expect(isDriveItemPath("/drive/f/folder_01")).toBe(true);
    expect(isDriveItemPath("/settings/connectors")).toBe(false);
    expect(isDriveItemPath("//evil.example/drive/i/x")).toBe(false);
    expect(isDriveItemPath("https://northwind.example/drive/i/x")).toBe(false);
  });
});
