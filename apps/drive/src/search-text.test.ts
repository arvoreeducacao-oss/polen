import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { editableKindSpecs, type DriveBlobRef, type DrivePageContent } from "@polen/shared";
import {
  blobText,
  isIndexableBlob,
  manifestText,
  maxIndexedChars,
  prefixQuery,
  searchWords,
  snippetFor,
} from "./search-text.ts";

const ref = (mediaType: string, size = 100): DriveBlobRef => ({
  sha256: "a".repeat(64),
  size,
  mediaType,
  name: "file",
});

const message = (text: string) => ({
  id: "m1",
  role: "user" as const,
  text,
  attachments: [],
  model: null,
  createdAt: "2026-11-25T12:00:00.000Z",
});

describe("text the Drive indexes", () => {
  it("reads a conversation's messages and a project's description and instructions", () => {
    expect(
      manifestText({ kind: "conversation", messages: [message("Break churn down"), message("by plan.")] }),
    ).toEqual({ text: "Break churn down by plan.", blobs: [] });
    expect(
      manifestText({
        kind: "project",
        description: "Customer Success",
        instructions: "Answer with the playbook.",
        files: [],
        conversationIds: [],
      }).text,
    ).toBe("Customer Success Answer with the playbook.");
  });

  it("reads small text blobs and skips binaries and large files", () => {
    expect(isIndexableBlob(ref("text/markdown"))).toBe(true);
    expect(isIndexableBlob(ref("text/html; charset=utf-8"))).toBe(true);
    expect(isIndexableBlob(ref("application/json"))).toBe(true);
    expect(isIndexableBlob(ref("application/pdf"))).toBe(false);
    expect(isIndexableBlob(ref("image/png"))).toBe(false);
    expect(isIndexableBlob(ref("text/plain", 2_000_000))).toBe(false);
    expect(manifestText({ kind: "file", blob: ref("image/png") }).blobs).toEqual([]);
  });

  it("indexes a page's html and markdown tabs, and the title of a linked tab", () => {
    const tabVersion = (content: DrivePageContent) => ({
      number: 1,
      itemVersion: 1,
      content,
      label: null,
      authorId: "person_ada0001",
      createdAt: "2026-12-01T12:00:00.000Z",
    });
    const html = ref("text/html");
    const notes = ref("text/markdown");
    const indexed = manifestText({
      kind: "page",
      tabs: {
        document: [tabVersion({ type: "html", blob: html })],
        screens: [tabVersion({ type: "link", url: "https://screens.northwind.example.com/p/1", title: "Pricing" })],
        context: [tabVersion({ type: "markdown", blob: notes })],
      },
    });
    expect(indexed).toEqual({ text: "Pricing", blobs: [html, notes] });
  });

  it("keeps only the visible text of a page, without scripts, styles or tags", () => {
    const page =
      "<html><head><style>body{color:red}</style><script>steal()</script></head>" +
      "<body><h1>Pricing &amp; plans</h1><!-- draft --><p>Nonprofits get 30%&nbsp;off</p></body></html>";
    expect(blobText(ref("text/html"), new TextEncoder().encode(page))).toBe("Pricing & plans Nonprofits get 30% off");
  });

  it("caps what it keeps", () => {
    const long = "word ".repeat(maxIndexedChars);
    expect(blobText(ref("text/plain"), new TextEncoder().encode(long)).length).toBe(maxIndexedChars);
  });
});

describe("text of editable artifacts", () => {
  const deck = JSON.stringify({ schemaVersion: 1, slides: [{ title: "Three plays for Q3" }, { title: "Pipeline" }] });
  const DeckContent = z.object({ schemaVersion: z.literal(1), slides: z.array(z.object({ title: z.string() })) });

  const registeredPresentation = editableKindSpecs.presentation;

  beforeEach(() => {
    delete editableKindSpecs.presentation;
  });

  afterEach(() => {
    if (registeredPresentation) editableKindSpecs.presentation = registeredPresentation;
    else delete editableKindSpecs.presentation;
  });

  it("indexes nothing from the stored JSON while the kind has no spec", () => {
    expect(blobText(ref("application/json"), new TextEncoder().encode(deck), "presentation")).toBe("");
  });

  it("indexes the text the kind's spec gives", () => {
    editableKindSpecs.presentation = {
      kind: "presentation",
      content: DeckContent,
      empty: () => ({ schemaVersion: 1, slides: [] }),
      searchText: (content: z.infer<typeof DeckContent>) => content.slides.map((slide) => slide.title).join("\n"),
    };
    expect(blobText(ref("application/json"), new TextEncoder().encode(deck), "presentation")).toBe(
      "Three plays for Q3 Pipeline",
    );
  });

  it("keeps reading other artifacts as before", () => {
    expect(blobText(ref("text/plain"), new TextEncoder().encode("plain words"), "code")).toBe("plain words");
  });
});

describe("search words and snippets", () => {
  it("folds accents and case, and keeps only letters and digits", () => {
    expect(searchWords("Résumé  of plans, 2027! résumé")).toEqual(["resume", "of", "plans", "2027"]);
    expect(searchWords("':* & | !")).toEqual([]);
    expect(prefixQuery(["resume", "plan"])).toBe("resume:* & plan:*");
  });

  it("cuts the snippet around the first match, in the original text", () => {
    const body = `${"intro ".repeat(60)}The café menu lists a naïve price. ${"end ".repeat(60)}`;
    const snippet = snippetFor(body, ["cafe"], 30);
    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(snippet).toContain("The café menu");
    expect(snippetFor("Short note", ["missing"])).toBe("Short note");
  });
});
