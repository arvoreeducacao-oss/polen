import { describe, expect, it } from "vitest";
import {
  designComponentCopies,
  designComponentProblem,
  designComponentUsage,
  fillDesignComponentCopies,
  outerHtmlElements,
  unlinkDesignComponentCopies,
} from "./components.ts";
import { Design, designFileIds, designSearchText } from "./design.ts";

const button = {
  id: "c_button01",
  name: "Primary button",
  html: '<button class="btn primary"><span data-slot="label">Save</span></button>',
};
const header = {
  id: "c_header01",
  name: "Teacher header",
  html: '<header class="top"><img src="moss-file:file_0123456789abcdef" alt=""><h1 data-slot="title">Classes</h1><nav><a data-link="Inbox">Inbox</a></nav></header>',
};

describe("outerHtmlElements", () => {
  it("finds the outermost matching elements, through void tags, comments, svg and quoted brackets", () => {
    const html =
      '<div><!-- <p data-x> --><br><svg><path d="M0 0"/></svg><p data-x title="a > b"><p data-x>inner</p></p><img data-x src="a.png"></div>';
    const found = outerHtmlElements(html, (attributes) => attributes.includes("data-x"));
    expect(found.map((element) => html.slice(element.start, element.end))).toEqual([
      '<p data-x title="a > b"><p data-x>inner</p></p>',
      '<img data-x src="a.png">',
    ]);
  });

  it("ends an element that is never closed at the end of the html", () => {
    const html = "<div data-x><span>open";
    const [element] = outerHtmlElements(html, (attributes) => attributes.includes("data-x"));
    expect(element).toMatchObject({ start: 0, end: html.length, closeStart: html.length });
  });
});

describe("designComponentProblem", () => {
  it("wants one root element, no copies inside and slot names in kebab case", () => {
    expect(designComponentProblem(button.html)).toBeNull();
    expect(designComponentProblem("  <!-- note --><div>a</div>\n")).toBeNull();
    expect(designComponentProblem("just text")).toBe("no_root");
    expect(designComponentProblem("<div>a</div><div>b</div>")).toBe("many_roots");
    expect(designComponentProblem("<div>a</div> tail")).toBe("many_roots");
    expect(designComponentProblem('<div><span data-component="c_button01"></span></div>')).toBe("has_copies");
    expect(designComponentProblem('<div><span data-slot="Label"></span></div>')).toBe("bad_slot");
  });
});

describe("fillDesignComponentCopies", () => {
  it("fills a copy named by the component's name, keeping its slot text and its link", () => {
    const html =
      '<main><div data-component="Primary button" data-link="f_next0001"><span data-slot="label">Send</span></div></main>';
    const filled = fillDesignComponentCopies(html, [button, header]);
    expect(filled).toEqual({
      html: '<main><button data-component="c_button01" class="btn primary" data-link="f_next0001"><span data-slot="label">Send</span></button></main>',
      missing: [],
    });
  });

  it("rewrites every copy of a changed component and leaves other components alone", () => {
    const frame = fillDesignComponentCopies(
      '<div data-component="c_header01"><h1 data-slot="title">Reports</h1></div><p>body</p><div data-component="c_button01"></div>',
      [button, header],
    ).html;
    const changed = { ...button, html: '<button class="btn primary big"><b data-slot="label">Save</b></button>' };
    const refilled = fillDesignComponentCopies(frame, [changed, header], changed.id).html;
    expect(refilled).toContain(
      '<button data-component="c_button01" class="btn primary big"><b data-slot="label">Save</b>',
    );
    expect(refilled).toContain('<h1 data-slot="title">Reports</h1>');
    expect(refilled).toContain("<p>body</p>");
    expect(designComponentCopies(refilled).map((copy) => copy.reference)).toEqual(["c_header01", "c_button01"]);
  });

  it("reports a copy that names no component and leaves it as it is", () => {
    const html = '<div data-component="Footer">x</div>';
    expect(fillDesignComponentCopies(html, [button])).toEqual({ html, missing: ["Footer"] });
  });

  it("turns copies back into plain html when the component goes away", () => {
    const html = fillDesignComponentCopies('<div data-component="c_button01"></div>', [button]).html;
    expect(unlinkDesignComponentCopies(html, "c_button01")).toBe(
      '<button class="btn primary"><span data-slot="label">Save</span></button>',
    );
  });
});

describe("components in a design", () => {
  const design = {
    schemaVersion: 2,
    css: ".btn{padding:10px 16px}",
    start: null,
    components: [button, header],
    frames: [
      {
        id: "f_home0001",
        name: "Home",
        device: "phone",
        x: 0,
        y: 0,
        width: 375,
        height: 812,
        html: '<div data-component="c_header01"></div><div data-component="c_button01"></div><div data-component="c_button01"></div>',
      },
      {
        id: "f_next0001",
        name: "Next",
        device: "phone",
        x: 455,
        y: 0,
        width: 375,
        height: 812,
        html: '<div data-component="c_button01"></div>',
      },
    ],
  };

  it("keeps components, refuses two with one name, and counts where each is used", () => {
    const parsed = Design.parse(design);
    expect(parsed.components).toHaveLength(2);
    expect(Design.safeParse({ ...design, components: [button, { ...header, name: "primary BUTTON" }] }).success).toBe(
      false,
    );
    expect(designComponentUsage(parsed.frames)).toEqual(
      new Map([
        ["c_header01", { frames: ["f_home0001"], copies: 1 }],
        ["c_button01", { frames: ["f_home0001", "f_next0001"], copies: 3 }],
      ]),
    );
  });

  it("finds the files and names of its components", () => {
    const parsed = Design.parse(design);
    expect(designFileIds(parsed)).toEqual(["file_0123456789abcdef"]);
    expect(designSearchText(parsed)).toContain("Teacher header");
  });
});

describe("scanning a large frame", () => {
  it("finds copies in deep and long html quickly", () => {
    const deep = `${"<div>".repeat(2000)}<span data-component="c_button01"></span>${"</div>".repeat(2000)}`;
    const long = '<p data-component="c_button01">x</p>'.repeat(4000);
    const started = performance.now();
    expect(designComponentCopies(deep)).toHaveLength(1);
    expect(designComponentCopies(long)).toHaveLength(4000);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
