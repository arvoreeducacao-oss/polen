import { describe, expect, it } from "vitest";
import {
  componentHighlightCss,
  componentPreviewFrame,
  componentRows,
  designTokens,
  fittedPreview,
} from "./component-panel.ts";

const button = { id: "c_button01", name: "Primary button", html: '<button class="cta">Save</button>' };
const header = { id: "c_header01", name: "Header", html: "<header>Classes</header>" };
const frame = (id: string, width: number, html: string) => ({ id, width, html });

describe("componentRows", () => {
  it("lists each component with the frames that use it, unused ones included", () => {
    const rows = componentRows({
      components: [button, header],
      frames: [
        frame("f_home0001", 1440, '<button data-component="c_button01">a</button><i data-component="c_button01"></i>'),
        frame("f_list0001", 375, '<button data-component="c_button01">b</button>'),
      ],
    } as never);
    expect(rows.map((row) => [row.component.name, row.frames, row.copies])).toEqual([
      ["Primary button", ["f_home0001", "f_list0001"], 3],
      ["Header", [], 0],
    ]);
  });
});

describe("designTokens", () => {
  it("reads each custom property once, in order, with its first value", () => {
    expect(designTokens(":root{--honey: #ffc21a; --ink:#1f1d18;--radius:12px} .dark{--ink:#fff}")).toEqual([
      { name: "--honey", value: "#ffc21a" },
      { name: "--ink", value: "#1f1d18" },
      { name: "--radius", value: "12px" },
    ]);
  });
});

describe("component preview", () => {
  it("draws the component centered at the width of the first frame that uses it, then fits the piece", () => {
    const frames = [frame("f_a", 375, ""), frame("f_b", 1440, "")];
    const preview = componentPreviewFrame(button, frames, ["f_b"]);
    expect(preview).toMatchObject({ width: 1440, height: 360 });
    expect(preview.html).toContain('<button class="cta">Save</button></div>');
    expect(componentPreviewFrame(button, [], []).width).toBe(240);
    expect(componentPreviewFrame(button, frames, ["f_b"], fittedPreview({ w: 66.1, h: 35 }))).toMatchObject({
      width: 240,
      height: 120,
    });
    expect(componentPreviewFrame(button, frames, ["f_b"], fittedPreview({ w: 1392, h: 300.2 }))).toMatchObject({
      width: 1440,
      height: 349,
    });
  });

  it("outlines the copies of the open component and nothing when none is open", () => {
    expect(componentHighlightCss("c_button01")).toContain('[data-component="c_button01"]{outline:2px solid');
    expect(componentHighlightCss(null)).toBe("");
  });
});
