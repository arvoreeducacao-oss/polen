import { Design } from "@polen/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../../lib/i18n.tsx";
import { emptyDeckFrameAssets } from "../../../deck/deck-frame.tsx";
import type { FrameComments } from "./frame-comments.tsx";
import { DesignPhoneView } from "./phone-view.tsx";

const design = Design.parse({
  schemaVersion: 1,
  css: "",
  start: "f_login",
  sections: [{ id: "s_signin", name: "Sign in" }],
  frames: [
    {
      id: "f_login",
      name: "Log in",
      device: "phone",
      x: 0,
      y: 0,
      width: 375,
      height: 812,
      html: "<h1>Hi</h1>",
      section: "s_signin",
      route: "/login",
      number: 1,
    },
    { id: "f_blank", name: "Blank", device: "phone", x: 455, y: 0, width: 375, height: 812, html: "", number: 2 },
  ],
});

const comments: FrameComments = {
  pins: [
    {
      commentId: "c_1",
      pin: 3,
      anchor: { frame: "f_login", point: { x: 0.5, y: 0.25 } },
      author: { seed: null, name: "Grace Hopper", picture: null },
    },
  ],
  focused: null,
  pending: null,
  canComment: true,
  onComment: () => undefined,
  onFocus: () => undefined,
  onFrames: () => undefined,
};

function render(locale: "en" | "pt-BR", frameComments: FrameComments | null, writing = false) {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <DesignPhoneView
        design={design}
        assets={emptyDeckFrameAssets}
        comments={frameComments}
        writing={writing}
        onPlay={() => undefined}
      />
    </I18nProvider>,
  );
}

describe("design phone view", () => {
  it("lists frames one per row with number, name and route, section chips, pins, and Play and Comment", () => {
    const html = render("en", comments);
    expect(html).toContain('aria-label="Sections"');
    expect(html).toContain('aria-label="Section Sign in, 1 frames"');
    expect(html.match(/class="design-phone-frame"/g)).toHaveLength(2);
    expect(html).toContain('<span class="design-phone-number">2</span><b>Blank</b>');
    expect(html).toContain('<span class="design-phone-route">/login</span>');
    expect(html.match(/class="design-frame-placeholder"/g)).toHaveLength(2);
    expect(html).toContain("This frame is empty.");
    expect(html).toContain("left:50%;top:25%");
    expect(html).toContain('aria-label="Comment 3 by Grace Hopper"');
    expect(html).toContain(">GH<");
    expect(html).toContain(">Play<");
    expect(html).toContain(">Comment<");
    expect(html).not.toContain("design-tools");
  });

  it("speaks Portuguese, and leaves Comment out when the person cannot comment", () => {
    const html = render("pt-BR", null);
    expect(html).toContain(">Testar<");
    expect(html).not.toContain(">Comentar<");
  });

  it("hides Play while Pólen is writing", () => {
    expect(render("en", comments, true)).not.toContain(">Play<");
    expect(render("en", null, true)).not.toContain("design-phone-bar");
  });
});
