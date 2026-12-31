import { describe, expect, it } from "vitest";
import type { ArtifactKind } from "@polen/shared";
import type { PanelFile } from "../../screens/work/shared/panel-place.ts";
import { exportsOf } from "./file-exports.ts";

const at = "2026-04-02T10:00:00.000Z";

function fileOf(kind: ArtifactKind, content: string): PanelFile {
  return {
    artifact: {
      id: "budget",
      title: "Fair budget",
      kind,
      language: null,
      conversationId: "chat",
      conversationTitle: null,
      projectId: null,
      latestVersion: 2,
      createdAt: at,
      updatedAt: at,
    },
    version: { artifactId: "budget", version: 2, content, fileId: null, author: null, createdAt: at },
    raw: content,
    shownId: "budget",
    versions: [],
    names: null,
    model: null,
    startTarget: null,
    changes: null,
    code: null,
    writing: false,
    openVersions: false,
    onPickVersion: () => undefined,
    onSend: null,
  };
}

const waysOf = (kind: ArtifactKind, prints: boolean) =>
  exportsOf(fileOf(kind, "{}"), "light", prints).map(({ way }) => way);

describe("exportsOf", () => {
  it("leaves out what needs a printer where the page cannot print", () => {
    expect(waysOf("document", true)).toContain("print");
    expect(waysOf("document", false)).not.toContain("print");
    expect(waysOf("document", false)).toContain("file");
  });

  it("gives a page of text as it is and as a web page", async () => {
    const choices = exportsOf(fileOf("markdown", "# Fair budget"), "light", true);
    expect(choices.map(({ id }) => id)).toEqual(["original", "html"]);
    const page = choices.find((choice) => choice.id === "html");
    if (page?.way !== "file") throw new Error("The web page is a file.");
    const made = await page.make();
    expect(made.name).toMatch(/\.html$/);
    expect(await made.text()).toContain("Fair budget");
  });
});
