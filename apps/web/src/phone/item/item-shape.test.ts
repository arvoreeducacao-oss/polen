import { describe, expect, it } from "vitest";
import type { DriveBlobRef, DriveManifest, DrivePageManifest } from "@polen/shared";
import { askLabel, itemCategory, itemFlow, leadsWithTitle, opensWithTitle } from "./item-shape.ts";

const blob = (name: string, mediaType: string, size = 1200): DriveBlobRef => ({
  sha256: "a".repeat(64),
  size,
  mediaType,
  name,
});

const file = (name: string, mediaType: string): DriveManifest => ({ kind: "file", blob: blob(name, mediaType) });

const made = (artifactKind: Extract<DriveManifest, { kind: "artifact" }>["artifactKind"]): DriveManifest => ({
  kind: "artifact",
  artifactKind,
  language: null,
  content: blob("content", "application/json"),
});

const page: DrivePageManifest = {
  kind: "page",
  tabs: {
    document: [
      {
        number: 1,
        itemVersion: 1,
        content: { type: "markdown", blob: blob("plan.md", "text/markdown") },
        label: null,
        authorId: "person_iara",
        createdAt: "2026-03-02T10:00:00.000Z",
      },
    ],
    lens: [
      {
        number: 1,
        itemVersion: 2,
        content: { type: "html", blob: blob("lens.html", "text/html") },
        label: null,
        authorId: "person_iara",
        createdAt: "2026-03-02T11:00:00.000Z",
      },
    ],
  },
};

const plain = { code: false, page: null };

describe("how an open file sits on the phone", () => {
  it("lets what is read run under the glass and fits what is looked at between the bars", () => {
    expect(itemFlow(made("document"), plain)).toBe("under");
    expect(itemFlow(made("code"), plain)).toBe("under");
    expect(itemFlow(made("spreadsheet"), plain)).toBe("fit");
    expect(itemFlow(made("html"), plain)).toBe("fit");
    expect(itemFlow(made("html"), { code: true, page: null })).toBe("under");
    expect(itemFlow(file("Photo.png", "image/png"), plain)).toBe("fit");
    expect(itemFlow(file("Notes.md", "text/markdown"), plain)).toBe("under");
  });

  it("follows the open tab of a page", () => {
    expect(itemFlow(page, { code: false, page: { selection: { tab: "document", entry: null } } })).toBe("under");
    expect(itemFlow(page, { code: false, page: { selection: { tab: "lens", entry: null } } })).toBe("fit");
  });
});

describe("the title of an open file", () => {
  it("lives inside the document and leaves for the glass when the code is on", () => {
    expect(leadsWithTitle(made("document"), false)).toBe(true);
    expect(leadsWithTitle(made("document"), true)).toBe(false);
    expect(leadsWithTitle(made("board"), false)).toBe(false);
    expect(leadsWithTitle(undefined, false)).toBe(false);
  });

  it("is not repeated when the document already opens with it", () => {
    const starting = (text: string) =>
      JSON.stringify({
        schemaVersion: 1,
        blocks: [{ id: "one", type: "heading", props: { level: 1 }, content: [{ type: "text", text, styles: {} }] }],
      });
    expect(opensWithTitle(starting("Spring  fair plan"), "Spring fair plan")).toBe(true);
    expect(opensWithTitle(starting("What we decided"), "Spring fair plan")).toBe(false);
    expect(opensWithTitle("not a document", "Spring fair plan")).toBe(false);
    expect(opensWithTitle(undefined, "Spring fair plan")).toBe(false);
  });
});

describe("the words for an open file", () => {
  it("asks about what is on the screen", () => {
    expect(askLabel(file("Quote.pdf", "application/pdf"))).toBe("phoneScreens.item.askPdf");
    expect(askLabel(file("Photo.png", "image/png"))).toBe("phoneScreens.item.askImage");
    expect(askLabel(made("document"))).toBe("phoneScreens.item.askFile");
    expect(askLabel(made("spreadsheet"))).toBe("phoneScreens.item.askSheet");
    expect(askLabel(made("deck"), true)).toBe("phoneScreens.slides.change");
    expect(askLabel(made("presentation"))).toBe("phoneScreens.slides.askShort");
  });

  it("names the type by what the file really is", () => {
    const item = { kind: "file", title: "Without an extension" } as const;
    expect(itemCategory(item, file("Without an extension", "application/pdf"))).toBe("pdf");
    expect(itemCategory(item, file("Without an extension", "image/png"))).toBe("image");
    expect(itemCategory({ kind: "artifact", title: "Budget" }, made("spreadsheet"))).toBe("spreadsheet");
    expect(itemCategory({ kind: "conversation", title: "Fair" })).toBe("conversation");
    expect(itemCategory({ kind: "page", title: "Fair" })).toBe("page");
  });
});
