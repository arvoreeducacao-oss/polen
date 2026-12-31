import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { EditableKindSpec } from "@polen/shared";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { UnsupportedKind, defineEditableKindView, type EditableEditorProps } from "./kind-view.tsx";

const BoardContent = z.object({ schemaVersion: z.literal(1), notes: z.array(z.string().max(80)).max(20) }).strict();
type BoardContent = z.infer<typeof BoardContent>;

const boardSpec: EditableKindSpec<BoardContent> = {
  kind: "board",
  content: BoardContent,
  empty: () => ({ schemaVersion: 1, notes: [] }),
  searchText: (content) => content.notes.join(" "),
};

function NotesEditor({ content }: EditableEditorProps<BoardContent>) {
  return (
    <ul>
      {content.notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}

const entry = defineEditableKindView({
  spec: boardSpec,
  editor: () => Promise.resolve({ default: NotesEditor }),
  exporters: [
    {
      id: "txt",
      extension: "txt",
      mediaType: "text/plain",
      labelKey: "files.type.board",
      helpKey: "files.kind.board",
      build: () =>
        Promise.resolve({
          default: (content: BoardContent, context: { title: string }) =>
            Promise.resolve(new Blob([`${context.title}\n${content.notes.join("\n")}`], { type: "text/plain" })),
        }),
    },
  ],
});

const props = {
  artifactId: "art_1",
  version: 2,
  title: "Onboarding",
  readOnly: false,
  theme: "light" as const,
  onChange: () => undefined,
  onAskPolen: () => undefined,
};

function render(raw: string): string {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <entry.Editor {...props} raw={raw} />
    </I18nProvider>,
  );
}

describe("defineEditableKindView", () => {
  it("keeps the kind from the spec", () => {
    expect(entry.kind).toBe("board");
  });

  it("shows a loading state shaped like the kind while the editor's code arrives", () => {
    const markup = render(JSON.stringify({ schemaVersion: 1, notes: ["Kickoff"] }));
    expect(markup).toContain('role="status"');
    expect(markup).toContain('data-shape="board"');
  });

  it("offers the text to compare versions only when the kind brings one", () => {
    expect(entry.diffText).toBeNull();
    const withText = defineEditableKindView({
      spec: boardSpec,
      editor: () => Promise.resolve({ default: NotesEditor }),
      exporters: [],
      diffText: (content) => content.notes.join("\n"),
    });
    expect(withText.diffText?.(JSON.stringify({ schemaVersion: 1, notes: ["Kickoff", "Training"] }))).toBe(
      "Kickoff\nTraining",
    );
    expect(withText.diffText?.("{nope")).toBeNull();
  });

  it("says the file is damaged instead of handing broken content to the editor", () => {
    expect(render("{nope")).toContain('role="alert"');
    expect(render(JSON.stringify({ schemaVersion: 9, notes: [] }))).toContain('role="alert"');
  });

  it("parses the stored content before it reaches an exporter", async () => {
    const exporter = entry.exporters[0];
    expect(exporter).toMatchObject({ id: "txt", extension: "txt", mediaType: "text/plain", delivery: "download" });
    const blob = await exporter?.run(JSON.stringify({ schemaVersion: 1, notes: ["Kickoff", "Training"] }), {
      artifactId: "art_onboarding",
      title: "Onboarding",
      theme: "light",
    });
    expect(await blob?.text()).toBe("Onboarding\nKickoff\nTraining");
    await expect(exporter?.run("{nope", { artifactId: "art_x", title: "x", theme: "light" })).rejects.toThrow(
      "not valid JSON",
    );
  });

  it("offers no presenter unless the kind brings one", () => {
    expect(entry.Presenter).toBeNull();
    const slides = defineEditableKindView({
      spec: boardSpec,
      editor: () => Promise.resolve({ default: NotesEditor }),
      exporters: [],
      presenter: () => Promise.resolve({ default: () => <p>slide</p> }),
    });
    const Presenter = slides.Presenter;
    expect(Presenter).not.toBeNull();
    if (!Presenter) return;
    const markup = (raw: string) =>
      renderToStaticMarkup(
        <I18nProvider locale="en">
          <Presenter raw={raw} title="Onboarding" theme="dark" startTarget={null} onExit={() => undefined} />
        </I18nProvider>,
      );
    expect(markup(JSON.stringify({ schemaVersion: 1, notes: [] }))).toContain('role="status"');
    expect(markup("{nope")).toContain('role="alert"');
  });

  it("has a state for kinds this Pólen cannot open", () => {
    expect(
      renderToStaticMarkup(
        <I18nProvider locale="en">
          <UnsupportedKind />
        </I18nProvider>,
      ),
    ).toContain('role="alert"');
  });
});
