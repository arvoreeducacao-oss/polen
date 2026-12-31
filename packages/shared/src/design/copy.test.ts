import { describe, expect, it } from "vitest";
import { Design, designLimits, type DesignFrame } from "./design.ts";
import { copyDesignFrames, type DesignCopyIds } from "./copy.ts";
import { DesignEditError } from "./edit.ts";
import { scopeDesignCss, scopeDesignHtml, withScopedDesignCss } from "./scoped-css.ts";

function counter(prefix: string): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}_new${String(next).padStart(4, "0")}`;
  };
}

function ids(): DesignCopyIds {
  return { frame: counter("f"), section: counter("s"), component: counter("c") };
}

function frame(id: string, extra: Partial<DesignFrame> = {}): DesignFrame {
  return { id, name: id, device: "phone", x: 0, y: 0, width: 375, height: 812, html: "<p>x</p>", ...extra };
}

const target = Design.parse({
  schemaVersion: 2,
  css: ":root{--ink:#111}.card{padding:24px;box-shadow:0 1px 2px #000}@keyframes spin{to{rotate:1turn}}",
  start: "f_home",
  sections: [{ id: "s_main", name: "Main" }],
  components: [{ id: "c_header", name: "Header", html: '<header class="top"><b data-slot="title">Home</b></header>' }],
  frames: [frame("f_home", { name: "Home", section: "s_main", html: '<h1 class="title">Home</h1>' })],
});

const source = Design.parse({
  schemaVersion: 2,
  css: [
    ":root{--ink:#0a0}",
    ".polen-frame{background:#fafafa;font-family:Inter}",
    ".moss-frame > .card{padding:16px}",
    "html body .card:hover, .badge{color:var(--ink)}",
    "@media (min-width: 600px){.card{padding:32px}}",
    '@font-face{font-family:"Brand";src:url(data:font/woff2;base64,AAAA)}',
    "@keyframes spin{from{opacity:0}to{opacity:1}}",
    ".spinner{animation:spin 1s linear infinite}",
    "@import url(https://example.com/x.css);",
  ].join("\n"),
  start: "f_list",
  sections: [
    { id: "s_family", name: "Family" },
    { id: "s_other", name: "Other" },
  ],
  components: [
    { id: "c_header", name: "Header", html: '<header class="bar"><b data-slot="title">Title</b></header>' },
    { id: "c_chip", name: "Chip", html: '<span class="chip"><i data-slot="label">Chip</i></span>' },
  ],
  frames: [
    frame("f_list", {
      name: "Family list",
      section: "s_family",
      x: 1000,
      y: 2000,
      route: "/family",
      html: '<div data-component="c_header"><b data-slot="title">Family</b></div><a class="card" data-link="f_detail">Open</a><span data-component="Chip"><i data-slot="label">New</i></span>',
    }),
    frame("f_detail", {
      name: "Family detail",
      section: "s_family",
      x: 1455,
      y: 2000,
      html: '<button data-link="Family list">Back</button><button data-link="f_other">Elsewhere</button><img src="polen-file:file_0123456789abcdef" alt="">',
    }),
    frame("f_other", { name: "Settings", section: "s_other", x: 1000, y: 3600 }),
  ],
});

describe("scoping a design's css", () => {
  it("scopes rules to the copied frames, maps the frame root and :root to the scope and prefixes classes", () => {
    const scoped = scopeDesignCss(source.css, "dsrc0001", { keyframes: new Set(["spin"]) });
    const scope = '[data-polen-scope="dsrc0001"]';
    expect(scoped.rules).toContain(`${scope}{--ink:#0a0}`);
    expect(scoped.rules).toContain(`${scope}{background:#fafafa;font-family:Inter}`);
    expect(scoped.rules).toContain(`${scope} > .dsrc0001-card{padding:16px}`);
    expect(scoped.rules).toContain(`${scope} .dsrc0001-card:hover,${scope} .dsrc0001-badge{color:var(--ink)}`);
    expect(scoped.rules).toContain(`@media (min-width: 600px){${scope} .dsrc0001-card{padding:32px}}`);
    expect(scoped.rules).toContain("@keyframes dsrc0001-spin{from{opacity:0}to{opacity:1}}");
    expect(scoped.rules).toContain("animation:dsrc0001-spin 1s linear infinite");
    expect(scoped.globals).toEqual(['@font-face{font-family:"Brand";src:url(data:font/woff2;base64,AAAA)}']);
    expect(scoped.dropped).toEqual(["@import"]);
  });

  it("adds the font faces once and replaces the block of the same source on a second copy", () => {
    const first = withScopedDesignCss(
      `${target.css}@font-face{font-family:"Brand";src:url(data:font/woff2;base64,AAAA)}`,
      source.css,
      "dsrc0001",
    );
    expect(first.css.match(/@font-face/g)).toHaveLength(1);
    const again = withScopedDesignCss(first.css, ".badge{color:red}", "dsrc0001");
    expect(again.css.match(/\/\* polen-scope dsrc0001 /g)).toHaveLength(1);
    expect(again.css).toContain('[data-polen-scope="dsrc0001"] .dsrc0001-badge{color:red}');
    expect(again.css).not.toContain("dsrc0001-card");
  });

  it("renames a source font face that is not already in the design, here and in style attributes", () => {
    const merged = withScopedDesignCss(
      '@font-face{font-family:"Inter";src:url(data:font/woff2;base64,BBBB)}.moss-frame{font-family:Inter}',
      "@font-face{font-family:Inter;src:url(data:font/woff2;base64,CCCC)}.title{font:600 16px/1.2 Inter, sans-serif}",
      "dsrc0001",
    );
    expect(merged.css).toContain('@font-face{font-family:"dsrc0001-Inter";src:url(data:font/woff2;base64,CCCC)}');
    expect(merged.css).toContain('.dsrc0001-title{font:600 16px/1.2 "dsrc0001-Inter", sans-serif}');
    expect(merged.css).toContain(".moss-frame{font-family:Inter}");
    expect(scopeDesignHtml('<p style="font-family:Inter">Hi</p>', "dsrc0001", merged.renames)).toBe(
      "<p style=\"font-family:'dsrc0001-Inter'\">Hi</p>",
    );
    expect(() => scopeDesignHtml("<p>Hi</p>", 'x"><script>')).toThrow("design scope");
  });

  it("prefixes classes in html and in style elements, and leaves the frame root classes alone", () => {
    const html = scopeDesignHtml('<div class="card  polen-frame"><style>.card{color:red}</style></div>', "dsrc0001");
    expect(html).toBe(
      '<div class="dsrc0001-card polen-frame"><style>[data-polen-scope="dsrc0001"] .dsrc0001-card{color:red}</style></div>',
    );
  });
});

describe("copying frames between designs", () => {
  it("copies a section with its html, size, route and section, wrapped in the source css scope", () => {
    const copied = copyDesignFrames(target, source, { section: "Family", scope: "dsrc0001" }, ids());
    expect(copied.css).toBe("scoped");
    expect(copied.frames.map((item) => [item.from.id, item.to.id, item.to.number])).toEqual([
      ["f_list", "f_new0001", 2],
      ["f_detail", "f_new0002", 3],
    ]);
    const list = copied.design.frames.find((item) => item.id === "f_new0001") as DesignFrame;
    expect(list).toMatchObject({ name: "Family list", device: "phone", width: 375, height: 812, route: "/family" });
    expect(copied.design.sections?.find((section) => section.id === list.section)?.name).toBe("Family");
    expect(list.html.startsWith('<div data-polen-scope="dsrc0001" style="position:absolute;inset:0">')).toBe(true);
    expect(list.html).toContain('class="dsrc0001-card"');
    expect(copied.design.css.startsWith(target.css)).toBe(true);
    expect(copied.design.css).toContain('[data-polen-scope="dsrc0001"] .dsrc0001-card');
    expect(copied.droppedCss).toEqual(["@import"]);
    expect(copied.fileIds).toEqual(["file_0123456789abcdef"]);
  });

  it("places the copies apart from the frames already on the canvas, keeping their layout", () => {
    const copied = copyDesignFrames(target, source, { section: "Family", scope: "dsrc0001" }, ids());
    const [list, detail] = ["f_new0001", "f_new0002"].map(
      (id) => copied.design.frames.find((item) => item.id === id) as DesignFrame,
    );
    expect((detail as DesignFrame).x - (list as DesignFrame).x).toBe(455);
    expect((list as DesignFrame).y).toBeGreaterThan(812);
  });

  it("brings the components the target lacks and keeps the target's own when the names match", () => {
    const copied = copyDesignFrames(target, source, { frames: ["#1"], scope: "dsrc0001" }, ids());
    expect(copied.components).toEqual({ added: ["Chip"], reused: [], keptTarget: ["Header"] });
    const chip = copied.design.components?.find((component) => component.name === "Chip");
    expect(chip).toEqual({
      id: "c_new0001",
      name: "Chip",
      html: '<span class="dsrc0001-chip"><i data-slot="label">Chip</i></span>',
    });
    const list = copied.design.frames.find((item) => item.id === "f_new0001") as DesignFrame;
    expect(list.html).toContain(
      '<header data-component="c_header" class="top"><b data-slot="title">Family</b></header>',
    );
    expect(list.html).toContain(
      '<span data-component="c_new0001" class="dsrc0001-chip"><i data-slot="label">New</i></span>',
    );
  });

  it("points links among the copied frames to the new ids and reports links to frames left behind", () => {
    const copied = copyDesignFrames(target, source, { frames: ["f_list", "Family detail"], scope: "dsrc0001" }, ids());
    const list = copied.design.frames.find((item) => item.id === "f_new0001") as DesignFrame;
    const detail = copied.design.frames.find((item) => item.id === "f_new0002") as DesignFrame;
    expect(list.html).toContain('data-link="f_new0002"');
    expect(detail.html).toContain('data-link="f_new0001"');
    expect(detail.html).toContain('data-link="Settings"');
    expect(copied.unresolvedLinks).toEqual([{ frame: "f_new0002", link: "Settings" }]);
  });

  it("copies the html as it is when both designs share the css, and puts every copy in targetSection", () => {
    const twin = Design.parse({ ...source, css: target.css });
    const copied = copyDesignFrames(target, twin, { targetSection: "Main", scope: "dsrc0001" }, ids());
    expect(copied.css).toBe("shared");
    expect(copied.design.css).toBe(target.css);
    expect(copied.frames).toHaveLength(3);
    expect(copied.design.frames.filter((item) => item.section === "s_main")).toHaveLength(4);
    expect(copied.design.frames.find((item) => item.id === "f_new0003")?.html).toBe("<p>x</p>");
  });

  it("merges designs whose css together passes 400k characters, with images and fonts inline", () => {
    const image = (size: number) => `url(data:image/png;base64,${"A".repeat(size)})`;
    const big = Design.parse({ ...target, css: `${target.css}.hero{background:${image(190_000)}}` });
    const heavy = Design.parse({
      ...source,
      css: `${source.css}\n.banner{background:${image(180_000)}}\n@font-face{font-family:"Display";src:url(data:font/woff2;base64,${"B".repeat(80_000)})}`,
    });
    const copied = copyDesignFrames(big, heavy, { section: "Family", scope: "dsrc0001" }, ids());
    expect(copied.design.css.length).toBeGreaterThan(450_000);
    expect(copied.design.css.length).toBeLessThanOrEqual(designLimits.css);
    expect(Design.safeParse(copied.design).success).toBe(true);
  });

  it("refuses a copy past the frame limit, an oversized css and unknown frames, changing nothing", () => {
    const full = Design.parse({
      ...target,
      frames: Array.from({ length: designLimits.frames - 1 }, (_, index) =>
        frame(`f_full${String(index).padStart(4, "0")}`, { x: (index % 40) * 400, y: Math.floor(index / 40) * 900 }),
      ),
      start: null,
    });
    expect(() => copyDesignFrames(full, source, { section: "Family", scope: "dsrc0001" }, ids())).toThrow(
      `a design holds at most ${designLimits.frames}. It has room for 1 more`,
    );
    const heavy = Design.parse({ ...source, css: `.big{background:${"a".repeat(designLimits.css - 40)}}` });
    expect(() => copyDesignFrames(target, heavy, { frames: ["#3"], scope: "dsrc0001" }, ids())).toThrow(
      DesignEditError,
    );
    expect(() => copyDesignFrames(target, source, { frames: ["Nope"], scope: "dsrc0001" }, ids())).toThrow(
      'no single frame "Nope"',
    );
  });
});
