type Highlighter = (code: string, path: string, dark: boolean) => Promise<string>;

let loading: Promise<Highlighter> | null = null;

const aliases: Record<string, string> = {
  mjs: "js",
  cjs: "js",
  mts: "ts",
  cts: "ts",
  yml: "yaml",
  htm: "html",
  zsh: "bash",
  sh: "bash",
  dockerfile: "docker",
};

export function languageOf(path: string): string {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  if (name === "dockerfile") return "docker";
  if (name === "makefile") return "make";
  const extension = name.includes(".") ? (name.split(".").pop() ?? "") : "";
  return aliases[extension] ?? extension;
}

export function highlight(code: string, path: string, dark: boolean): Promise<string> {
  loading ??= import("shiki").then((shiki) => async (text, file, isDark) => {
    const wanted = languageOf(file);
    const language = (shiki.bundledLanguages as Record<string, unknown>)[wanted] ? wanted : "text";
    return shiki.codeToHtml(text, { lang: language, theme: isDark ? "github-dark-default" : "github-light-default" });
  });
  return loading.then((run) => run(code, path, dark));
}
