import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { htmlDeckFontFiles, type HtmlDeckFont } from "@polen/shared";

const resolveFile = createRequire(import.meta.url).resolve;
const loaded = new Map<string, Promise<string | null>>();

function fontData(file: string): Promise<string | null> {
  let pending = loaded.get(file);
  if (!pending) {
    pending = readFile(resolveFile(file))
      .then((bytes) => `data:font/woff2;base64,${bytes.toString("base64")}`)
      .catch(() => null);
    loaded.set(file, pending);
  }
  return pending;
}

export async function designFontCss(families: readonly HtmlDeckFont[]): Promise<string> {
  const rules = await Promise.all(
    families.flatMap((family) =>
      htmlDeckFontFiles[family].map(async (file) => {
        const data = await fontData(file.file);
        return data
          ? `@font-face{font-family:${JSON.stringify(family)};font-style:${file.style};font-weight:${file.weight};src:url(${data}) format("woff2")}`
          : "";
      }),
    ),
  );
  return rules.filter(Boolean).join("\n");
}
