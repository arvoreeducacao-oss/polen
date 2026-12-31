import { describe, expect, it } from "vitest";
import { builtInFontsBesides, maxSkillFontFaces, readSkillFontCss } from "./company-fonts.ts";

const regular = "a".repeat(64);
const bold = "b".repeat(64);
const italic = "c".repeat(64);

const files = new Map([
  ["fonts/northwind-sans-regular.woff2", regular],
  ["fonts/northwind-sans-bold.woff2", bold],
  ["fonts/northwind-sans-italic.woff2", italic],
]);

describe("reading a skill's fonts.css", () => {
  it("reads each face with its family, weight, style and file", () => {
    const css = `
      /* Northwind Sans, licensed to Northwind */
      @font-face { font-family: "Northwind Sans"; src: url("./fonts/northwind-sans-regular.woff2") format("woff2"); }
      @font-face { font-family: 'Northwind Sans'; font-weight: bold; src: url(fonts/northwind-sans-bold.woff2); }
      @font-face { font-family: Northwind Sans; font-style: italic; font-weight: 300 700; src: url(fonts/northwind-sans-italic.woff2) format("woff2"); }
    `;
    expect(readSkillFontCss(css, files)).toEqual([
      { family: "Northwind Sans", weight: "400", style: "normal", sha256: regular },
      { family: "Northwind Sans", weight: "700", style: "normal", sha256: bold },
      { family: "Northwind Sans", weight: "300 700", style: "italic", sha256: italic },
    ]);
  });

  it("skips faces that point outside the skill, at missing files or at a file that is not a font", () => {
    const css = `
      @font-face { font-family: Remote; src: url(https://fonts.example.com/remote.woff2); }
      @font-face { font-family: Escape; src: url(../other-skill/fonts/escape.woff2); }
      @font-face { font-family: Rooted; src: url(/fonts/northwind-sans-regular.woff2); }
      @font-face { font-family: Missing; src: url(fonts/missing.woff2); }
      @font-face { font-family: Picture; src: url(fonts/northwind-sans-regular.png); }
      @font-face { font-family: "Bad;Name"; src: url(fonts/northwind-sans-regular.woff2); }
      @font-face { font-family: Heavy; font-weight: 950; src: url(fonts/northwind-sans-bold.woff2); }
    `;
    expect(readSkillFontCss(css, files)).toEqual([]);
  });

  it(`reads at most ${maxSkillFontFaces} faces`, () => {
    const css = Array.from(
      { length: maxSkillFontFaces + 5 },
      (_, at) => `@font-face{font-family:Face ${at};src:url(fonts/northwind-sans-regular.woff2)}`,
    ).join("\n");
    expect(readSkillFontCss(css, files)).toHaveLength(maxSkillFontFaces);
  });

  it("lets a company face replace a font Pólen ships with the same name", () => {
    const css =
      "@font-face { font-family: Fraunces; font-weight: 100 900; src: url(fonts/northwind-sans-bold.woff2); }";
    const faces = readSkillFontCss(css, files);
    expect(faces).toEqual([{ family: "Fraunces", weight: "100 900", style: "normal", sha256: bold }]);
    expect(builtInFontsBesides(["Fraunces", "Inter"], faces)).toEqual(["Inter"]);
  });
});
