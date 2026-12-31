import { Design } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../../lib/i18n.tsx";
import { editableKindViewFor } from "../registry.ts";
import DesignEditor, { frameSizeLabel } from "./editor.tsx";
import { designView } from "./index.ts";
import { FrameCommentsContext, type FrameComments } from "./frame-comments.tsx";
import { VersionFrameContext } from "./version-frame.tsx";

const design = Design.parse({
  schemaVersion: 1,
  css: ".moss-frame{font-family:Inter}",
  start: "f_welcome",
  frames: [
    { id: "f_welcome", name: "Welcome", device: "phone", x: 0, y: 0, width: 375, height: 812, html: "<h1>Hi</h1>" },
    { id: "f_account", name: "Create account", device: "phone", x: 455, y: 0, width: 375, height: 812, html: "" },
    {
      id: "f_landing",
      name: "Landing",
      device: "desktop",
      x: 0,
      y: 1000,
      width: 1440,
      height: 900,
      html: "<h1>Hi</h1>",
    },
  ],
});

const props = {
  artifactId: "art_design1",
  version: 2,
  title: "Northwind Meals sign-up",
  readOnly: false,
  theme: "light" as const,
  onChange: () => undefined,
  onAskPolen: () => undefined,
};

function render(locale: "en" | "pt-BR", readOnly = false) {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DesignEditor {...props} readOnly={readOnly} content={design} />
    </I18nProvider>,
  );
}

describe("design view", () => {
  it("offers Notes, off at first, only when the design has notes", () => {
    const base: FrameComments = {
      pins: [],
      focused: null,
      pending: null,
      canComment: true,
      onComment: () => undefined,
      onFocus: () => undefined,
      onFrames: () => undefined,
    };
    const withNotes = {
      ...base,
      notes: [{ commentId: "comment_note_01", anchor: { frame: "f_account", point: { x: 0.9, y: 0.1 } } }],
      note: () => <p className="note-box">note</p>,
    };
    const renderWith = (comments: FrameComments) =>
      renderToStaticMarkup(
        <I18nProvider locale="en">
          <FrameCommentsContext.Provider value={comments}>
            <DesignEditor {...props} content={design} />
          </FrameCommentsContext.Provider>
        </I18nProvider>,
      );
    expect(renderWith(base)).not.toContain(">Notes<");
    const html = renderWith(withNotes);
    expect(html).toMatch(/aria-pressed="false"[^>]*title="Show the notes beside the frames[^"]*"/);
    expect(html).not.toContain("note-box");
  });

  it("opens the new comment box beside the spot picked on a frame, with the frame number", () => {
    const comments: FrameComments = {
      pins: [],
      focused: null,
      pending: { frame: "f_account", point: { x: 0.5, y: 0.25 } },
      canComment: true,
      onComment: () => undefined,
      onFocus: () => undefined,
      onFrames: () => undefined,
      draft: (frameNumber) => <p className="draft-box">frame {frameNumber}</p>,
    };
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <FrameCommentsContext.Provider value={comments}>
          <DesignEditor {...props} content={design} />
        </FrameCommentsContext.Provider>
      </I18nProvider>,
    );
    expect(html).toContain("design-comment-pin pending");
    expect(html).not.toContain("design-notes");
    expect(html).toMatch(/class="design-comment-card"[^>]*><p class="draft-box">frame 2<\/p>/);
  });

  it("is registered for the design kind", () => {
    expect(editableKindViewFor("design")).toBe(designView);
    expect(designView.kind).toBe("design");
  });

  it("places every frame at its size, with its name and device, and waits for the canvas size to open their pages", () => {
    const html = render("en");
    expect(html.match(/class="design-frame"/g)).toHaveLength(3);
    expect(html.match(/class="design-frame-placeholder"/g)).toHaveLength(3);
    expect(html).not.toContain('sandbox="allow-scripts"');
    expect(html).toContain("left:455px;top:0;width:375px;height:812px");
    expect(html).toContain('<span class="design-frame-number">3</span>Landing</b>');
    expect(html).toContain("Desktop");
    expect(frameSizeLabel(design.frames[2]!)).toBe("1440 × 900");
  });

  it("offers adding frames, the panel, the flow, the device filter and zoom, and an empty frame asks for a drawing", () => {
    const html = render("en");
    expect(html).toContain('aria-label="Canvas tools"');
    expect(html).toContain("Frame</span>");
    expect(html).toContain("Panel</span>");
    expect(html).toContain('aria-pressed="false" title="Show the arrows from each frame to the frames it leads to"');
    expect(html).toContain("All</span>");
    expect(html).not.toContain('aria-label="Undo"');
    expect(render("pt-BR")).toContain("Painel</span>");
    expect(html).toContain('aria-label="Zoom in"');
    expect(html).toContain("25%");
    expect(html).toContain(`Ask ${brand.name} to draw it`);
    expect(render("pt-BR")).toContain(`Pedir ao ${brand.name} para desenhar`);
  });

  it("marks the frame opened from an old version and fades the others", () => {
    const opened = (old: boolean) =>
      renderToStaticMarkup(
        <I18nProvider locale="pt-BR">
          <VersionFrameContext.Provider value={{ frameId: "f_account", version: 23, old }}>
            <DesignEditor {...props} readOnly content={design} />
          </VersionFrameContext.Provider>
        </I18nProvider>,
      );
    const html = opened(true);
    expect(html.match(/class="design-frame old-version"/g)).toHaveLength(1);
    expect(html.match(/class="design-frame dimmed"/g)).toHaveLength(2);
    expect(html).toMatch(/class="design-frame-label old-version" style="[^"]*max-width:9\.75px"/);
    expect(html).toMatch(/<span class="design-frame-version" style="[^"]*">Versão 23<\/span>/);
    expect(opened(false)).not.toContain("design-frame-version");
    expect(opened(false)).not.toContain("dimmed");
  });

  it("offers playing the prototype from the canvas", () => {
    expect(render("en")).toContain(">Play</button>");
    expect(render("en")).toContain('title="Click through the prototype, starting on Welcome"');
    expect(render("pt-BR")).toContain(">Testar</button>");
  });

  it("marks the frame Pólen is drawing, with its cursor, and hides Play until it finishes", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <DesignEditor {...props} readOnly content={design} writing={{ focus: "f_account" }} />
      </I18nProvider>,
    );
    expect(html).toContain('class="design-frame writing"');
    expect(html).toContain(`<span class="design-writing-cursor-label">${brand.name}</span>`);
    expect(html).not.toContain(">Play</button>");
  });

  it("hides what changes the design when it is read only", () => {
    const html = render("en", true);
    expect(html).not.toContain('aria-label="Undo"');
    expect(html).toMatch(/<button class="design-tool" disabled="" aria-haspopup="menu"/);
  });
});
